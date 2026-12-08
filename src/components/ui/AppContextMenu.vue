<script setup lang="ts">
/** 右键上下文菜单（reka-ui ContextMenu）：右键目标由 #trigger 插槽提供（as-child），菜单挂 body。 */
import { computed } from 'vue'
import { ContextMenuContent, ContextMenuItem, ContextMenuPortal, ContextMenuRoot, ContextMenuTrigger } from 'reka-ui'
import type { Component } from 'vue'

export interface MenuItem {
  id: string
  label: string
  icon?: Component
  danger?: boolean
  /** 置灰不可点 */
  disabled?: boolean
  /** 禁用原因悬浮提示（仅在 disabled 为 true 时显示） */
  disabledReason?: string
  /** 渲染在该项之前的分隔线 */
  separatorBefore?: boolean
}

const props = defineProps<{ items: MenuItem[] }>()
const emit = defineEmits<{ select: [id: string] }>()

const hasAnyIcon = computed(() => props.items.some((item) => !!item.icon))
</script>

<template>
  <ContextMenuRoot>
    <ContextMenuTrigger as-child>
      <slot name="trigger" />
    </ContextMenuTrigger>
    <ContextMenuPortal>
      <ContextMenuContent class="ctx-menu">
        <template v-for="item in items" :key="item.id">
          <div v-if="item.separatorBefore" class="sep" />
          <ContextMenuItem
            class="item"
            :class="{ danger: item.danger, disabled: item.disabled }"
            :disabled="item.disabled"
            :title="item.disabled ? item.disabledReason : undefined"
            @select="emit('select', item.id)"
          >
            <component :is="item.icon" v-if="item.icon" class="item-icon" />
            <span v-else-if="hasAnyIcon" class="item-icon-spacer" />
            <span>{{ item.label }}</span>
          </ContextMenuItem>
        </template>
      </ContextMenuContent>
    </ContextMenuPortal>
  </ContextMenuRoot>
</template>

<style>
/* 全局（Portal 挂 body，scoped 属性传不到 teleported 元素）：菜单层 z-index 1000 */
.ctx-menu {
  z-index: 1000;
  min-width: 160px;
  padding: 4px;
  background: var(--bg-elevated-2);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-md);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
}

.ctx-menu .item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 10px;
  font-size: 13px;
  color: var(--text-1);
  text-align: left;
  border-radius: var(--radius-sm);
  cursor: pointer;
  outline: none;
  user-select: none;
}

.ctx-menu .item[data-highlighted]:not([data-disabled]) {
  background: var(--hover);
}

.ctx-menu .item.danger {
  color: var(--danger);
}

.ctx-menu .item.danger .item-icon {
  color: var(--danger);
}

.ctx-menu .item.disabled {
  color: var(--text-3);
  cursor: default;
}

.ctx-menu .item.disabled .item-icon {
  color: var(--text-3);
}

.ctx-menu .item-icon {
  width: 14px;
  height: 14px;
  flex: none;
  color: var(--text-2);
}

.ctx-menu .item-icon-spacer {
  width: 14px;
  height: 14px;
  flex: none;
}

.ctx-menu .sep {
  height: 1px;
  margin: 4px 6px;
  background: var(--divider);
}
</style>
