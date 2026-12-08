<script setup lang="ts">
/** 主编辑区：多标签 + Monaco + 欢迎页 + 脏关闭确认 + 磁盘变更横幅 + 409 冲突流。 */

import { ref, onMounted, onBeforeUnmount } from 'vue'
import {
  editor,
  activeTab,
  openFile,
  closeTab,
  save,
  reloadFromDisk,
  ignoreExternalChange,
  type EditorTab,
} from '@/stores/editor'
import { focusEditor } from '@/stores/workspace'
import { connection } from '@/stores/connection'
import AppModal from '@/components/ui/AppModal.vue'
import AppButton from '@/components/ui/AppButton.vue'
import MonacoPane from './MonacoPane.vue'
import ConflictDialog from './ConflictDialog.vue'

const closeCandidate = ref<EditorTab | null>(null)

function switchTo(path: string): void {
  editor.activePath = path
  focusEditor()
}

function requestClose(tab: EditorTab): void {
  if (tab.dirty) {
    closeCandidate.value = tab
  } else {
    closeTab(tab.path)
  }
}

async function closeAndSave(): Promise<void> {
  const tab = closeCandidate.value
  if (!tab) return
  const ok = await save(tab.path)
  if (ok) {
    closeTab(tab.path)
    closeCandidate.value = null
  } else {
    closeCandidate.value = null // 保存失败（如冲突），留在编辑器处理
  }
}

function closeWithoutSave(): void {
  const tab = closeCandidate.value
  if (!tab) return
  tab.buffer = tab.content // 丢弃缓冲
  tab.dirty = false
  closeTab(tab.path)
  closeCandidate.value = null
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
    <!-- 标签栏（VS Code 式：active 底=编辑器色 + 顶部 1px 主调线） -->
    <div v-if="editor.tabs.length > 0" class="tabs-bar">
      <button
        v-for="tab in editor.tabs"
        :key="tab.path"
        class="tab"
        :class="{ active: tab.path === editor.activePath }"
        :title="tab.definition ? `${tab.path}（类型定义，只读）` : tab.path"
        @click="switchTo(tab.path)"
        @auxclick.middle="requestClose(tab)"
      >
        <i-codicon-file-code v-if="tab.language === 'javascript'" class="tab-icon" />
        <i-codicon-json v-else-if="tab.language === 'json'" class="tab-icon" />
        <i-codicon-file v-else class="tab-icon" />
        <span class="tab-title" :class="{ def: tab.definition }">{{ tab.title }}</span>
        <span class="close" role="button" title="关闭" @click.stop="requestClose(tab)">
          <span v-if="tab.dirty" class="dirty-dot" />
          <i-codicon-close v-else class="close-icon" />
        </span>
      </button>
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

    <!-- 脏关闭确认 -->
    <AppModal
      v-if="closeCandidate"
      :title="`关闭「${closeCandidate.title}」`"
      :width="420"
      @close="closeCandidate = null"
    >
      <p>有未保存的更改，关闭前要保存吗？</p>
      <template #footer>
        <AppButton variant="ghost" @click="closeCandidate = null">取消</AppButton>
        <AppButton @click="closeWithoutSave">不保存</AppButton>
        <AppButton variant="primary" @click="closeAndSave">保存并关闭</AppButton>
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
  display: flex;
  align-items: center;
  gap: 7px;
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

.tab-title {
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
}

.tab-title.def {
  font-style: italic;
  color: var(--text-2);
}

.close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  border-radius: var(--radius-sm);
}

.close:hover {
  background: var(--control-hover);
}

.close-icon {
  width: 12px;
  height: 12px;
}

.dirty-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--text-1);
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
