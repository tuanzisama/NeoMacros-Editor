<script setup lang="ts">
/**
 * 标签页切换条（reka-ui Tabs）：VS Code 式激活下划线。
 * 内容区由调用方按 modelValue 自行渲染（面板/侧栏/详情页共用此形态）。
 */
import { TabsList, TabsRoot, TabsTrigger } from 'reka-ui'
import type { Component } from 'vue'

export interface TabDef {
  id: string
  label: string
  icon?: Component
  /** 角标计数（0 隐藏） */
  badge?: string | number
  disabled?: boolean
}

defineProps<{ tabs: TabDef[]; modelValue: string }>()
const emit = defineEmits<{ 'update:modelValue': [id: string] }>()
</script>

<template>
  <TabsRoot
    :model-value="modelValue"
    @update:model-value="(v) => emit('update:modelValue', String(v))"
  >
    <TabsList class="app-tabs">
      <TabsTrigger
        v-for="t in tabs"
        :key="t.id"
        class="tab"
        :value="t.id"
        :disabled="t.disabled"
      >
        <component :is="t.icon" v-if="t.icon" class="tab-icon" />
        <span>{{ t.label }}</span>
        <span v-if="t.badge !== undefined && t.badge !== 0" class="tab-badge">{{ t.badge }}</span>
      </TabsTrigger>
    </TabsList>
  </TabsRoot>
</template>

<style scoped>
.app-tabs {
  display: flex;
  align-items: stretch;
  min-height: 100%;
  border-bottom: 1px solid var(--divider);
}

.tab {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0 10px;
  font-size: 12px;
  color: var(--text-2);
  cursor: pointer;
  user-select: none;
  transition: color var(--dur) var(--ease);
}

.tab:hover:not(:disabled) {
  color: var(--text-1);
}

.tab:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

/* 激活态：文字提亮 + 底部 1px 主调线 */
.tab[data-state='active'] {
  color: var(--text-1);
}

.tab[data-state='active']::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: -1px;
  height: 1px;
  background: var(--accent);
}

.tab-icon {
  width: 14px;
  height: 14px;
  flex: none;
}

.tab-badge {
  min-width: 16px;
  padding: 0 4px;
  border-radius: 8px;
  background: var(--control);
  color: var(--text-2);
  font-size: 10px;
  line-height: 16px;
  text-align: center;
}
</style>
