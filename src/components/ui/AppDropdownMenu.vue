<script setup lang="ts">
/** 下拉菜单（reka-ui DropdownMenu）：触发元素由默认插槽提供，浮层挂 body。 */
import { DropdownMenuContent, DropdownMenuItem, DropdownMenuPortal, DropdownMenuRoot, DropdownMenuTrigger } from 'reka-ui'
import type { Component } from 'vue'

export interface MenuItem {
  id: string
  label: string
  icon?: Component
  /** 前置勾选标记（如主题三选一） */
  checked?: boolean
  danger?: boolean
  disabled?: boolean
  /** 渲染在该项之前的分隔线 */
  separatorBefore?: boolean
}

withDefaults(defineProps<{ items: MenuItem[]; align?: 'start' | 'center' | 'end' }>(), {
  align: 'end',
})

const emit = defineEmits<{ select: [id: string] }>()
</script>

<template>
  <DropdownMenuRoot>
    <DropdownMenuTrigger as-child>
      <slot />
    </DropdownMenuTrigger>
    <DropdownMenuPortal>
      <DropdownMenuContent class="app-menu" :align="align" :side-offset="4">
        <template v-for="item in items" :key="item.id">
          <div v-if="item.separatorBefore" class="sep" />
          <DropdownMenuItem
            class="mi"
            :class="{ danger: item.danger, disabled: item.disabled }"
            :disabled="item.disabled"
            @select="emit('select', item.id)"
          >
            <i-codicon-check v-if="item.checked" class="mi-check" />
            <component :is="item.icon" v-else-if="item.icon" class="mi-icon" />
            <span>{{ item.label }}</span>
          </DropdownMenuItem>
        </template>
      </DropdownMenuContent>
    </DropdownMenuPortal>
  </DropdownMenuRoot>
</template>

<style>
/* 全局（Portal 挂 body，scoped 属性传不到 teleported 元素）：
   与下拉/气泡同层(500)，低于右键菜单(1000) */
.app-menu {
  z-index: 500;
  min-width: 140px;
  padding: 4px;
  background: var(--bg-elevated-2);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-md);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
}

.mi {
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

.mi[data-highlighted] {
  background: var(--hover);
}

.mi.danger {
  color: var(--danger);
}

.mi.disabled {
  color: var(--text-3);
  cursor: default;
  pointer-events: none;
}

.mi-check,
.mi-icon {
  width: 14px;
  height: 14px;
  flex: none;
  color: var(--text-2);
}

.mi-check {
  color: var(--accent);
}

.sep {
  height: 1px;
  margin: 4px 6px;
  background: var(--divider);
}
</style>
