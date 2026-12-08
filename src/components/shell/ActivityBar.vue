<script setup lang="ts">
/** 活动栏：顶部统一脚本编辑器入口，下方为市场/任务/内存/设置/关于；日志入口在状态栏。 */
import { computed, type Component } from 'vue'
import { workspace, selectActivity, type Activity } from '@/stores/workspace'
import { macros, hasError } from '@/stores/macros'
import { marketplace } from '@/stores/marketplace'
import IconExtensions from '~icons/codicon/extensions'
import IconChecklist from '~icons/codicon/checklist'
import IconVm from '~icons/codicon/vm'
import IconSettingsGear from '~icons/codicon/settings-gear'
import IconInfo from '~icons/codicon/info'

const errorCount = computed(
  () => macros.macros.filter((m) => hasError(m)).length,
)

const others: { id: Activity; label: string; icon: Component }[] = [
  { id: 'marketplace', label: '脚本市场', icon: IconExtensions },
  { id: 'tasks', label: '任务管理器', icon: IconChecklist },
  { id: 'memory', label: '内存', icon: IconVm },
  { id: 'settings', label: '设置', icon: IconSettingsGear },
  { id: 'about', label: '关于', icon: IconInfo },
]
</script>

<template>
  <nav class="activity-bar">
    <button
      class="activity-item"
      :class="{ active: workspace.activity === 'editor' }"
      title="脚本"
      @click="selectActivity('editor')"
    >
      <i-codicon-file-code class="activity-icon" />
      <span v-if="errorCount > 0" class="badge err">{{
        errorCount > 9 ? '9+' : errorCount
      }}</span>
    </button>

    <button
      v-for="item in others"
      :key="item.id"
      class="activity-item"
      :class="{ active: workspace.activity === item.id }"
      :title="item.label"
      @click="selectActivity(item.id)"
    >
      <component :is="item.icon" class="activity-icon" />
      <span
        v-if="item.id === 'marketplace' && marketplace.updatableCount > 0"
        class="badge upd"
        :title="`${marketplace.updatableCount} 个脚本有可用更新`"
      >{{ marketplace.updatableCount > 9 ? '9+' : marketplace.updatableCount }}</span>
    </button>
  </nav>
</template>

<style scoped>
.activity-bar {
  width: var(--activitybar-w);
  background: var(--bg-chrome);
  border-right: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  align-items: stretch;
  padding-top: 4px;
  flex: none;
}

/* VS Code 式：整行可点，active 左侧 2px 主调条 + 图标提亮（无底色块） */
.activity-item {
  position: relative;
  width: 100%;
  height: 48px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-3);
  transition: color var(--dur) var(--ease);
}

.activity-item:hover {
  color: var(--text-2);
}

.activity-item.active {
  color: var(--text-1);
}

.activity-item.active::before {
  content: '';
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  width: 2px;
  background: var(--accent);
}

.activity-icon {
  width: 24px;
  height: 24px;
}

.badge {
  position: absolute;
  right: 6px;
  bottom: 6px;
  min-width: 16px;
  height: 16px;
  padding: 0 4px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 9px;
  line-height: 1;
  border-radius: 8px;
  background: var(--accent-strong);
  color: var(--on-accent);
  border: 1px solid var(--bg-chrome);
  box-sizing: border-box;
}

.badge.err {
  background: var(--danger);
  color: var(--on-danger);
}

.badge.upd {
  background: var(--accent-strong);
}
</style>
