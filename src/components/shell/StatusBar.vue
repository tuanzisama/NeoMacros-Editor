<script setup lang="ts">
import { computed, type Component } from 'vue'
import { workspace, toggleDevTools } from '@/stores/workspace'
import { counts } from '@/stores/macros'
import { editor, activeTab, cursor } from '@/stores/editor'
import { levelCounts } from '@/stores/logs'
import { sse } from '@/api/sse'
import { connection } from '@/stores/connection'
import { settings, type ThemePref } from '@/stores/settings'
import AppDropdownMenu from '@/components/ui/AppDropdownMenu.vue'
import type { MenuItem } from '@/components/ui/AppDropdownMenu.vue'
import IconMonitor from '~icons/lucide/monitor'
import IconSun from '~icons/lucide/sun'
import IconMoon from '~icons/lucide/moon'

const sseLabel = computed(() => {
  if (connection.status !== 'online') return '—'
  switch (sse.status.value) {
    case 'off':
      return '—'
    case 'connecting':
      return '事件流连接中'
    case 'open':
      return '事件流已连接'
    case 'reconnecting':
      return '事件流重连中'
  }
})

const saveLabel = computed(() => {
  const tab = activeTab.value
  if (!tab || tab.definition) return ''
  if (tab.saving) return '保存中…'
  if (tab.dirty) return '未保存'
  return '已保存'
})

const langLabel = computed(() => {
  if (activeTab.value?.definition) return 'TypeScript'
  switch (activeTab.value?.language) {
    case 'javascript':
      return 'JavaScript'
    case 'yaml':
      return 'YAML'
    case 'plaintext':
      return '纯文本'
    default:
      return ''
  }
})

const feedbackClass = computed(() => workspace.feedback?.kind ?? 'info')

/* ---- 主题切换（状态栏入口，与设置页共用 settings.theme） ---- */

const themeIcon = computed<Component>(() =>
  settings.theme === 'light' ? IconSun : settings.theme === 'dark' ? IconMoon : IconMonitor,
)

const themeItems = computed<MenuItem[]>(() => [
  { id: 'auto', label: '自动（跟随系统）', icon: IconMonitor, checked: settings.theme === 'auto' },
  { id: 'light', label: '浅色', icon: IconSun, checked: settings.theme === 'light' },
  { id: 'dark', label: '深色', icon: IconMoon, checked: settings.theme === 'dark' },
])

function onThemeSelect(id: string): void {
  settings.theme = id as ThemePref
}
</script>

<template>
  <footer class="status-bar">
    <div class="left">
      <button class="devtools-btn" :class="{ open: workspace.bottomPanelOpen }" @click="toggleDevTools">
        <i-codicon-terminal class="dt-icon" />
        <span>DevTools</span>
        <span class="badges">
          <span class="cnt info" :class="{ zero: levelCounts.info === 0 }">{{ levelCounts.info }}</span>
          <span class="cnt warn" :class="{ zero: levelCounts.warn === 0 }">{{ levelCounts.warn }}</span>
          <span class="cnt err" :class="{ zero: levelCounts.error === 0 }">{{
            levelCounts.error
          }}</span>
        </span>
      </button>
      <span v-if="workspace.feedback" class="feedback" :class="feedbackClass">
        {{ workspace.feedback.text }}
      </span>
      <span v-else-if="connection.status === 'online'" class="stats">
        {{ counts.total }} 宏 · {{ counts.enabled }} 已启用 · {{ counts.running }} 运行中
      </span>
      <span v-else-if="connection.status === 'reconnecting'" class="stats reconnecting">
        游戏离线，自动重连中…
      </span>
      <span v-else class="stats">未连接到 NeoMacros 服务</span>
    </div>
    <div class="right">
      <template v-if="activeTab">
        <span>行 {{ cursor.line }}, 列 {{ cursor.column }}</span>
        <span :class="{ dirty: activeTab.dirty }">{{ saveLabel }}</span>
        <span>{{ langLabel }}</span>
        <span>UTF-8</span>
      </template>
      <span :class="{ live: sse.status.value === 'open' }">{{ sseLabel }}</span>
      <span v-if="editor.tabs.length > 0">{{ editor.tabs.length }} 个文件</span>
      <AppDropdownMenu :items="themeItems" @select="onThemeSelect">
        <button class="sb-btn" title="主题">
          <component :is="themeIcon" class="sb-icon" />
        </button>
      </AppDropdownMenu>
    </div>
  </footer>
</template>

<style scoped>
.status-bar {
  height: var(--statusbar-h);
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-right: 4px;
  background: var(--bg-chrome);
  border-top: 1px solid var(--border);
  font-size: 11px;
  color: var(--text-2);
  flex: none;
}

.left,
.right {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.left {
  align-self: stretch;
}

/* 状态栏条目：贴满高度，悬停反白（VS Code 式） */
.devtools-btn,
.sb-btn {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  align-self: stretch;
  padding: 0 10px;
  color: var(--text-2);
  font-size: 11px;
  flex: none;
  transition:
    color var(--dur) var(--ease),
    background var(--dur) var(--ease);
}

.devtools-btn:hover,
.sb-btn:hover {
  background: var(--hover);
  color: var(--text-1);
}

.devtools-btn.open {
  background: var(--active);
  color: var(--text-1);
}

.dt-icon {
  width: 13px;
  height: 13px;
}

.sb-btn {
  padding: 0 8px;
}

.sb-icon {
  width: 13px;
  height: 13px;
}

/* 徽章组：与文字拉开一档，组内更紧 */
.badges {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.cnt {
  min-width: 17px;
  height: 14px;
  line-height: 14px;
  padding: 0 5px;
  border-radius: 7px;
  font-size: 10px;
  font-weight: 600;
  text-align: center;
}

/* info 计数常态中性（绿只留给关键状态），warn/err 保留语义色 */
.cnt.info {
  background: var(--control);
  color: var(--text-2);
}

.cnt.warn {
  background: var(--warning);
  color: var(--on-accent);
}

.cnt.err {
  background: var(--danger);
  color: var(--on-danger);
}

.cnt.zero {
  background: var(--control);
  color: var(--text-3);
}

.feedback {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.feedback.success {
  color: var(--success);
}

.feedback.warning {
  color: var(--warning);
}

.feedback.error {
  color: var(--danger);
}

.stats {
  color: var(--text-2);
}

.stats.reconnecting {
  color: var(--warning);
}

.dirty {
  color: var(--warning);
}

.live {
  color: var(--success);
}
</style>
