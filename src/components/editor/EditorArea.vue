<script setup lang="ts">
/** 主编辑区：多标签（按需消歧 + 固定 + VS Code 右键菜单）+ Monaco + 欢迎页 + 脏关闭确认 + 磁盘变更横幅 + 409 冲突流。 */

import { computed, ref, onMounted, onBeforeUnmount } from 'vue'
import {
  editor,
  activeTab,
  openFile,
  closeTabs,
  unpinTab,
  togglePinTab,
  save,
  reloadFromDisk,
  ignoreExternalChange,
  type EditorTab,
} from '@/stores/editor'
import { focusEditor, notify } from '@/stores/workspace'
import { connection } from '@/stores/connection'
import { macros } from '@/stores/macros'
import { revealFileInExplorer } from '@/stores/filetree'
import { revealPath } from '@/api/endpoints'
import { ApiError, MACROS_ROOT_REL } from '@/types/api'
import { copyText } from '@/utils/clipboard'
import { disambiguateTabs } from '@/utils/tabDisambiguate'
import IconClose from '~icons/codicon/close'
import IconCloseAll from '~icons/codicon/close-all'
import IconCopy from '~icons/codicon/copy'
import IconListTree from '~icons/codicon/list-tree'
import IconFolder from '~icons/codicon/folder'
import IconPin from '~icons/codicon/pin'
import IconPinned from '~icons/codicon/pinned'
import AppModal from '@/components/ui/AppModal.vue'
import AppButton from '@/components/ui/AppButton.vue'
import AppContextMenu from '@/components/ui/AppContextMenu.vue'
import type { MenuItem } from '@/components/ui/AppContextMenu.vue'
import MonacoPane from './MonacoPane.vue'
import ConflictDialog from './ConflictDialog.vue'

interface ClosePending {
  /** 本次关闭涉及的全部标签 */
  all: EditorTab[]
  /** 其中含未保存改动的标签 */
  dirty: EditorTab[]
}

const closePending = ref<ClosePending | null>(null)
const closingBusy = ref(false)

/** 按需最短路径消歧：仅在多个标签同名时产生副标签 */
const disambig = computed(() => disambiguateTabs(editor.tabs))

const pendingSingle = computed(() =>
  closePending.value && closePending.value.dirty.length === 1 ? closePending.value.dirty[0] : null,
)

const closeModalTitle = computed(() => {
  const p = closePending.value
  if (!p) return ''
  return p.dirty.length === 1 ? `关闭「${p.dirty[0].title}」` : `关闭 ${p.dirty.length} 个未保存的文件`
})

const closeModalDesc = computed(() => (pendingSingle.value ? pendingSingle.value.path : undefined))

function tabSuffix(tab: EditorTab): string {
  return disambig.value.get(tab.path) ?? ''
}

function tabTooltip(tab: EditorTab): string {
  if (tab.definition) return `${tab.path}（类型定义，只读）`
  return tab.pinned ? `${tab.path}（已固定）` : tab.path
}

function isLastPinned(idx: number): boolean {
  const tab = editor.tabs[idx]
  if (!tab?.pinned) return false
  const next = editor.tabs[idx + 1]
  return !!next && !next.pinned
}

function switchTo(path: string): void {
  editor.activePath = path
  focusEditor()
}

/* ---- 批量关闭目标计算（均跳过固定标签；单个关闭显式指向该标签除外） ---- */

function tabsForCloseOthers(target: EditorTab): EditorTab[] {
  return editor.tabs.filter((t) => t.path !== target.path && !t.pinned)
}

function tabsForCloseRight(target: EditorTab): EditorTab[] {
  const idx = editor.tabs.findIndex((t) => t.path === target.path)
  if (idx < 0) return []
  return editor.tabs.slice(idx + 1).filter((t) => !t.pinned)
}

function tabsForCloseSaved(): EditorTab[] {
  return editor.tabs.filter((t) => !t.dirty && !t.pinned)
}

function tabsForCloseAll(): EditorTab[] {
  return editor.tabs.filter((t) => !t.pinned)
}

function requestClose(tab: EditorTab): void {
  requestCloseTabs([tab])
}

function requestCloseTabs(targets: EditorTab[]): void {
  if (targets.length === 0) return
  const dirty = targets.filter((t) => t.dirty)
  if (dirty.length === 0) {
    closeTabs(targets.map((t) => t.path))
    return
  }
  closePending.value = { all: targets, dirty }
}

async function closeAndSave(): Promise<void> {
  const pending = closePending.value
  if (!pending || closingBusy.value) return
  closingBusy.value = true
  try {
    const toClose: string[] = pending.all.filter((t) => !t.dirty).map((t) => t.path)
    let firstFailed: string | null = null
    for (const tab of pending.dirty) {
      const ok = await save(tab.path)
      if (ok) {
        toClose.push(tab.path)
      } else if (!firstFailed) {
        firstFailed = tab.path
      }
    }
    closeTabs(toClose)
    // 保存失败（如 409 冲突）的标签留在编辑器并聚焦，方便立即处理
    if (firstFailed) editor.activePath = firstFailed
    closePending.value = null
  } finally {
    closingBusy.value = false
  }
}

function closeWithoutSave(): void {
  const pending = closePending.value
  if (!pending || closingBusy.value) return
  for (const tab of pending.dirty) {
    tab.buffer = tab.content // 丢弃缓冲
    tab.dirty = false
  }
  closeTabs(pending.all.map((t) => t.path))
  closePending.value = null
}

/* ---- 右键菜单（仿 VS Code 标签菜单） ---- */

function menuItemsFor(tab: EditorTab): MenuItem[] {
  const isDef = !!tab.definition
  return [
    { id: 'close', label: '关闭', icon: IconClose },
    { id: 'close-others', label: '关闭其他', disabled: tabsForCloseOthers(tab).length === 0 },
    { id: 'close-right', label: '关闭右侧', disabled: tabsForCloseRight(tab).length === 0 },
    { id: 'close-saved', label: '关闭已保存', disabled: tabsForCloseSaved().length === 0 },
    {
      id: 'close-all',
      label: '全部关闭',
      icon: IconCloseAll,
      disabled: tabsForCloseAll().length === 0,
    },
    {
      id: 'copy-path',
      label: '复制路径',
      icon: IconCopy,
      disabled: isDef,
      disabledReason: isDef ? '类型定义文件无磁盘路径' : undefined,
      separatorBefore: true,
    },
    {
      id: 'copy-abs-path',
      label: '复制绝对路径',
      icon: IconCopy,
      disabled: isDef,
      disabledReason: isDef ? '类型定义文件无磁盘路径' : undefined,
    },
    {
      id: 'reveal-explorer',
      label: '在资源管理器中显示',
      icon: IconListTree,
      disabled: isDef,
      disabledReason: isDef ? '类型定义文件不在资源管理器中' : undefined,
      separatorBefore: true,
    },
    {
      id: 'reveal-local',
      label: '在本地打开',
      icon: IconFolder,
      disabled: isDef,
      disabledReason: isDef ? '类型定义文件无磁盘路径' : undefined,
    },
    {
      id: 'toggle-pin',
      label: tab.pinned ? '取消固定' : '固定',
      icon: tab.pinned ? IconPinned : IconPin,
      separatorBefore: true,
    },
  ]
}

async function copyTabPath(tab: EditorTab, abs: boolean): Promise<void> {
  if (tab.definition) return
  const root = abs ? macros.root || MACROS_ROOT_REL : ''
  const ok = await copyText(abs ? `${root}/${tab.path}` : tab.path)
  notify(ok ? '已复制' : '复制失败', ok ? 'success' : 'error')
}

async function revealTabLocally(tab: EditorTab): Promise<void> {
  if (tab.definition) return
  try {
    await revealPath(tab.path)
  } catch (e) {
    notify(e instanceof ApiError ? e.label : String(e), 'error')
  }
}

function onTabMenuSelect(tab: EditorTab, id: string): void {
  switch (id) {
    case 'close':
      requestClose(tab)
      break
    case 'close-others':
      requestCloseTabs(tabsForCloseOthers(tab))
      break
    case 'close-right':
      requestCloseTabs(tabsForCloseRight(tab))
      break
    case 'close-saved':
      requestCloseTabs(tabsForCloseSaved())
      break
    case 'close-all':
      requestCloseTabs(tabsForCloseAll())
      break
    case 'copy-path':
      void copyTabPath(tab, false)
      break
    case 'copy-abs-path':
      void copyTabPath(tab, true)
      break
    case 'reveal-explorer':
      void revealFileInExplorer(tab.path, tab.macroId)
      break
    case 'reveal-local':
      void revealTabLocally(tab)
      break
    case 'toggle-pin':
      togglePinTab(tab.path)
      break
  }
}

/** 标签栏滚轮横向滚动（仿 VS Code） */
function onTabsWheel(e: WheelEvent): void {
  const el = e.currentTarget as HTMLElement
  if (el.scrollWidth <= el.clientWidth) return
  if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
    el.scrollLeft += e.deltaY
    e.preventDefault()
  }
}

async function retryOpen(tab: EditorTab): Promise<void> {
  await openFile(tab.path, tab.macroId)
}

function onGlobalKeydown(e: KeyboardEvent): void {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    const tab = activeTab.value
    if (tab) {
      e.preventDefault()
      void save(tab.path)
    }
  }
}

onMounted(() => window.addEventListener('keydown', onGlobalKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onGlobalKeydown))
</script>

<template>
  <section class="editor-area">
    <!-- 标签栏（VS Code 式：active 底=编辑器色 + 顶部 1px 主调线 + 按需消歧 + 固定 + 右键菜单） -->
    <div v-if="editor.tabs.length > 0" class="tabs-bar" @wheel="onTabsWheel">
      <AppContextMenu
        v-for="(tab, idx) in editor.tabs"
        :key="tab.path"
        :items="menuItemsFor(tab)"
        @select="onTabMenuSelect(tab, $event)"
      >
        <template #trigger>
          <button
            class="tab"
            :class="{
              active: tab.path === editor.activePath,
              pinned: tab.pinned,
              'last-pinned': isLastPinned(idx),
            }"
            :title="tabTooltip(tab)"
            @click="switchTo(tab.path)"
            @mousedown.middle.prevent
            @auxclick.middle.prevent="requestClose(tab)"
          >
            <i-codicon-file-code v-if="tab.language === 'javascript'" class="tab-icon" />
            <i-codicon-json v-else-if="tab.language === 'json'" class="tab-icon" />
            <i-codicon-file v-else class="tab-icon" />
            <span class="tab-label">
              <span class="tab-title" :class="{ def: tab.definition }">{{ tab.title }}</span>
              <span v-if="tabSuffix(tab)" class="tab-dir">{{ tabSuffix(tab) }}</span>
            </span>
            <span v-if="tab.pinned && tab.dirty" class="dirty-dot pinned-dirty" title="有未保存的更改" />
            <span
              v-if="tab.pinned"
              class="close pin-btn"
              role="button"
              title="取消固定"
              @click.stop="unpinTab(tab.path)"
            >
              <i-codicon-pinned class="close-icon" />
            </span>
            <span
              v-else
              class="close"
              :class="{ dirty: tab.dirty }"
              role="button"
              title="关闭"
              @click.stop="requestClose(tab)"
            >
              <span v-if="tab.dirty" class="dirty-dot" />
              <i-codicon-close class="close-icon" :class="{ 'hover-only': tab.dirty }" />
            </span>
          </button>
        </template>
      </AppContextMenu>
    </div>

    <!-- 磁盘外部修改横幅 -->
    <div v-if="activeTab?.externalChange" class="banner">
      <i-codicon-warning class="banner-icon" />
      <span>文件已在磁盘上被修改（游戏内或外部编辑器）。</span>
      <AppButton class="banner-btn" @click="reloadFromDisk(activeTab!.path)">重新加载</AppButton>
      <AppButton variant="ghost" class="banner-btn" @click="ignoreExternalChange(activeTab!.path)">
        忽略
      </AppButton>
    </div>

    <!-- 编辑器主体 -->
    <div class="editor-body">
      <MonacoPane v-show="activeTab && !activeTab.loading && !activeTab.loadError" />

      <!-- 加载中 -->
      <div v-if="activeTab?.loading" class="state-overlay">
        <span class="spin" /> 正在读取文件…
      </div>

      <!-- 读取失败 -->
      <div v-else-if="activeTab?.loadError" class="state-overlay error">
        <i-codicon-warning class="state-icon" />
        <p>{{ activeTab.loadError }}</p>
        <AppButton @click="retryOpen(activeTab!)">重试</AppButton>
      </div>

      <!-- 欢迎页（VS Code welcome 形态：轻字重大字标 + 快捷提示） -->
      <div v-else-if="!activeTab" class="welcome">
        <span class="mark"><i-lucide-zap /></span>
        <h2>NeoMacros</h2>
        <p class="sub">宏脚本编辑器</p>
        <template v-if="connection.status === 'online'">
          <p class="lead">从左侧选择一个宏开始编辑，或新建一个宏。</p>
          <p class="tips">
            <span><b>Ctrl+S</b> 保存并热重载</span>
            <span><b>neo.</b> 唤出 API 补全</span>
          </p>
        </template>
        <template v-else>
          <p class="lead">先连接到游戏内的 NeoMacros 服务。</p>
        </template>
      </div>
    </div>

    <!-- 脏关闭确认（单文件 / 批量关闭共用） -->
    <AppModal
      v-if="closePending"
      :title="closeModalTitle"
      :description="closeModalDesc"
      size="sm"
      :dismissible="!closingBusy"
      @close="closePending = null"
    >
      <template v-if="pendingSingle">
        <p>有未保存的更改，关闭前要保存吗？</p>
      </template>
      <template v-else>
        <p>以下文件有未保存的更改，关闭前要保存吗？</p>
        <ul class="dirty-list">
          <li v-for="t in closePending.dirty" :key="t.path">{{ t.path }}</li>
        </ul>
      </template>
      <template #footer>
        <AppButton variant="ghost" :disabled="closingBusy" @click="closePending = null">
          取消
        </AppButton>
        <AppButton :disabled="closingBusy" @click="closeWithoutSave">
          {{ pendingSingle ? '不保存' : '全部不保存' }}
        </AppButton>
        <AppButton variant="primary" :disabled="closingBusy" @click="closeAndSave">
          {{ closingBusy ? '保存中…' : pendingSingle ? '保存并关闭' : '全部保存并关闭' }}
        </AppButton>
      </template>
    </AppModal>

    <!-- 409 冲突 -->
    <ConflictDialog v-if="activeTab?.conflict" :tab="activeTab" />
  </section>
</template>

<style scoped>
.editor-area {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-width: 0;
  min-height: 0;
  background: var(--bg-editor);
}

.tabs-bar {
  height: var(--tabsbar-h);
  display: flex;
  align-items: stretch;
  background: var(--bg-chrome);
  border-bottom: 1px solid var(--border);
  overflow-x: auto;
  flex: none;
}

.tabs-bar::-webkit-scrollbar {
  height: 0;
}

.tab {
  flex: none;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 10px 0 12px;
  font-size: 12px;
  color: var(--text-3);
  border-right: 1px solid var(--divider);
  white-space: nowrap;
  position: relative;
  transition:
    color var(--dur) var(--ease),
    background var(--dur) var(--ease);
}

.tab.last-pinned {
  border-right-color: var(--border-strong);
}

.tab:hover {
  color: var(--text-2);
  background: var(--hover);
}

.tab.active {
  color: var(--text-1);
  background: var(--bg-editor);
}

/* VS Code 式激活指示：顶部 1px 主调线 */
.tab.active::after {
  content: '';
  position: absolute;
  top: -1px;
  left: 0;
  right: 0;
  height: 1px;
  background: var(--accent);
}

.tab-icon {
  width: 14px;
  height: 14px;
  flex: none;
}

.tab-label {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  line-height: 1.35;
  min-width: 0;
}

.tab-title {
  max-width: 180px;
  overflow: clip;
  text-overflow: ellipsis;
}

.tab-title.def {
  font-style: italic;
  color: var(--text-2);
}

/* 按需消歧副标签（弱化展示，对齐 VS Code tab description；overflow: clip 保留文本基线对齐） */
.tab-dir {
  font-size: 11px;
  color: var(--text-3);
  max-width: 140px;
  overflow: clip;
  text-overflow: ellipsis;
}

.tab.active .tab-dir {
  color: var(--text-2);
  opacity: 0.78;
}

.close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  border-radius: var(--radius-sm);
  margin-left: 1px;
}

.close:hover {
  background: var(--control-hover);
}

.close-icon {
  width: 12px;
  height: 12px;
}

.pin-btn {
  color: var(--text-2);
}

.pin-btn:hover {
  color: var(--text-1);
}

.dirty-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--text-1);
  flex: none;
}

.pinned-dirty {
  margin-left: 2px;
}

/* 脏未固定标签：默认显示圆点，悬浮关闭位切回 ×（VS Code 惯例） */
.close.dirty .hover-only {
  display: none;
}

.close.dirty:hover .dirty-dot {
  display: none;
}

.close.dirty:hover .hover-only {
  display: block;
}

.dirty-list {
  margin: 8px 0 0;
  padding: 8px 10px;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: 180px;
  overflow-y: auto;
  background: var(--bg-elevated);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--text-2);
}

.dirty-list li {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.banner {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 14px;
  background: color-mix(in srgb, var(--warning) 10%, transparent);
  border-bottom: 1px solid color-mix(in srgb, var(--warning) 30%, transparent);
  color: var(--text-1);
  font-size: 12px;
  flex: none;
}

.banner-icon {
  width: 14px;
  height: 14px;
  color: var(--warning);
  flex: none;
}

.banner > span {
  flex: 1;
}

.banner-btn {
  height: 22px;
  padding: 0 10px;
  font-size: 12px;
}

.editor-body {
  position: relative;
  flex: 1;
  min-height: 0;
}

.state-overlay {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  color: var(--text-2);
  background: var(--bg-editor);
}

.state-overlay.error {
  color: var(--text-1);
}

.state-icon {
  width: 20px;
  height: 20px;
  color: var(--danger);
}

.state-overlay p {
  margin: 0;
  max-width: 480px;
  text-align: center;
  line-height: 1.7;
}

.spin {
  width: 18px;
  height: 18px;
  border: 2px solid var(--control);
  border-top-color: var(--accent);
  border-radius: 50%;
  animation: spin 0.9s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .spin {
    animation-duration: 3s;
  }
}

.welcome {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  color: var(--text-2);
  text-align: center;
}

.welcome .mark {
  width: 56px;
  height: 56px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--accent-strong);
  color: var(--on-accent);
  border-radius: var(--radius-lg);
  margin-bottom: 6px;
}

.welcome .mark svg {
  width: 30px;
  height: 30px;
}

.welcome h2 {
  margin: 0;
  font-size: 30px;
  color: var(--text-1);
  font-weight: 300;
  letter-spacing: 0.5px;
}

.welcome .sub {
  margin: 0 0 14px;
  font-size: 12px;
  color: var(--text-3);
  letter-spacing: 2px;
}

.welcome .lead {
  margin: 0;
  font-size: 13px;
}

.tips {
  display: flex;
  gap: 22px;
  margin-top: 14px !important;
  font-size: 12px;
  color: var(--text-3);
}

.tips b {
  color: var(--text-2);
  font-weight: 600;
  font-family: var(--font-mono);
}
</style>
