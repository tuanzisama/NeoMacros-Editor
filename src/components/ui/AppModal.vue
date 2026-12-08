<script setup lang="ts">
/** 同屏模态卡片（reka-ui Dialog）：焦点圈闭 + Esc/外点关闭。保持既有 props/slots API（title/width/@close + footer 插槽）。 */
import { DialogContent, DialogOverlay, DialogPortal, DialogRoot, DialogTitle } from 'reka-ui'

const props = defineProps<{ title: string; width?: number }>()
const emit = defineEmits<{ close: [] }>()
</script>

<template>
  <!-- 由调用方 v-if 控制挂载，挂载即开 -->
  <DialogRoot :open="true">
    <DialogPortal>
      <DialogOverlay class="modal-backdrop" />
      <DialogContent
        class="modal-card"
        :style="{ minWidth: (props.width ?? 420) + 'px', maxWidth: '92vw' }"
        :aria-describedby="undefined"
        @escape-key-down.prevent="emit('close')"
        @pointer-down-outside.prevent="emit('close')"
      >
        <div class="modal-header">
          <DialogTitle>{{ props.title }}</DialogTitle>
          <!-- 受控模式（:open 恒 true）下 DialogClose 的内部关闭会被弹回，须直接 emit 由调用方 v-if 卸载 -->
          <button class="btn-ghost close-btn" title="关闭" @click="emit('close')">
            <i-codicon-close />
          </button>
        </div>
        <div class="modal-body">
          <slot />
        </div>
        <div v-if="$slots.footer" class="modal-footer">
          <slot name="footer" />
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<style scoped>
.close-btn {
  padding: 4px;
  border-radius: var(--radius-sm);
  display: inline-flex;
}

.close-btn svg {
  width: 14px;
  height: 14px;
}

.close-btn:hover {
  color: var(--text-1);
}
</style>
