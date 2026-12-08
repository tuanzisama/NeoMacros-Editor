<script setup lang="ts">
/** 轻量提示（reka-ui Tooltip；TooltipProvider 挂于 App 根）：替代原生 title。 */
import { TooltipContent, TooltipPortal, TooltipRoot, TooltipTrigger } from 'reka-ui'

withDefaults(defineProps<{ content: string; side?: 'top' | 'right' | 'bottom' | 'left' }>(), {
  side: 'bottom',
})
</script>

<template>
  <TooltipRoot>
    <TooltipTrigger as-child>
      <slot />
    </TooltipTrigger>
    <TooltipPortal>
      <TooltipContent class="app-tooltip" :side="side" :side-offset="6">
        {{ content }}
      </TooltipContent>
    </TooltipPortal>
  </TooltipRoot>
</template>

<style>
/* 全局（Portal 挂 body，scoped 属性传不到 teleported 元素）：
   z-index 低于右键菜单(1000)、与下拉同层(500)、压过模态(100) */
.app-tooltip {
  z-index: 500;
  max-width: 280px;
  background: var(--bg-elevated-2);
  color: var(--text-1);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  padding: 3px 8px;
  font-size: 12px;
  line-height: 1.5;
}
</style>
