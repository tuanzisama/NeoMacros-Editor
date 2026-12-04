<script setup lang="ts">
/** 活动栏：顶部统一脚本编辑器入口，下方为市场/任务/内存/设置/关于；日志入口在状态栏。 */
import { computed } from 'vue'
import { workspace, selectActivity } from '@/stores/workspace'
import { macros, hasError } from '@/stores/macros'
import { marketplace } from '@/stores/marketplace'
import AppIcon from '@/components/ui/AppIcon.vue'

const errorCount = computed(
  () => macros.macros.filter((m) => hasError(m)).length,
)

const others = [
  { id: 'marketplace', icon: 'marketplace', label: '脚本市场' },
  { id: 'tasks', icon: 'tasks', label: '任务管理器' },
  { id: 'memory', icon: 'memory', label: '内存' },
  { id: 'settings', icon: 'settings', label: '设置' },
  { id: 'about', icon: 'info', label: '关于' },
] as const
</script>

<template>
  <nav class="activity-bar">
    <button
      class="activity-item"
      :class="{ active: workspace.activity === 'editor' }"
      title="脚本"
      @click="selectActivity('editor')"
    >
      <AppIcon name="file-code" :size="20" />
      <span v-if="errorCount > 0" class="badge err">{{
        errorCount > 9 ? '9+' : errorCount
      }}</span>
    </button>

    <div class="divider" role="separator" />

    <button
      v-for="item in others"
      :key="item.id"
      class="activity-item"
      :class="{ active: workspace.activity === item.id }"
      :title="item.label"
      @click="selectActivity(item.id)"
    >
      <AppIcon :name="item.icon" :size="20" />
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
  border-right: 1px solid var(--divider);
  display: flex;
  flex-direction: column;
  align-items: center;
  padding-top: 6px;
  gap: 2px;
}

.activity-item {
  width: 36px;
  height: 36px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--radius-md);
  color: var(--text-3);
  position: relative;
  transition:
    color var(--dur) var(--ease),
    background var(--dur) var(--ease);
}

.activity-item:hover {
  color: var(--text-1);
  background: var(--hover);
}

.activity-item.active {
  color: var(--accent);
  background: var(--active);
}

.divider {
  width: 24px;
  height: 1px;
  margin: 5px 0;
  background: var(--border);
}

.badge {
  position: absolute;
  right: 2px;
  bottom: 1px;
  font-size: 9px;
  line-height: 1;
  padding: 1px 3px;
  border-radius: 6px;
  background: var(--control);
  color: var(--text-2);
}

.badge.err {
  background: var(--danger);
  color: var(--on-danger);
}

.badge.upd {
  background: var(--accent);
  color: var(--on-accent);
}
</style>
