<script setup lang="ts">
/**
 * 同屏模态卡片（reka-ui Dialog）：焦点圈闭 + Esc/外点关闭。
 * 保持既有 props/slots API（title/width/@close + footer 插槽）；
 * 新增 size/description/flush/dismissible 与 description/subheader/footer-left 插槽。
 * 插槽职责：subheader=固定工具区（步骤条/页签，不随正文滚动）；default=唯一主滚动区；
 * footer-left=左侧辅助（向导上一步/状态文字）；footer=右侧主操作（次要左、主要/危险右）。
 */
import { computed, useSlots } from 'vue'
import {
  DialogContent,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogRoot,
  DialogTitle,
} from 'reka-ui'

type ModalSize = 'sm' | 'md' | 'lg' | 'xl'

const SIZE_WIDTH: Record<ModalSize, number> = {
  sm: 420,
  md: 520,
  lg: 640,
  xl: 760,
}

const props = withDefaults(
  defineProps<{
    /** 主标题（渲染为 DialogTitle） */
    title: string
    /** 副标题说明（渲染为 DialogDescription；富文本可用 #description 插槽） */
    description?: string
    /** 语义宽度档位 sm=420 / md=520 / lg=640 / xl=760 */
    size?: ModalSize
    /** 显式宽度（px），优先于 size；始终受视口保护 */
    width?: number
    /** 移除正文默认内边距（列表型/分栏型正文自行控制边距） */
    flush?: boolean
    /** 允许 Esc / 点遮罩 / 右上角关闭；上传、迁移等不可中断流程置 false */
    dismissible?: boolean
  }>(),
  { size: 'md', flush: false, dismissible: true },
)

const emit = defineEmits<{ close: [] }>()
const slots = useSlots()

const resolvedWidth = computed(() => `${props.width ?? SIZE_WIDTH[props.size]}px`)
const hasDescription = computed(() => Boolean(props.description || slots.description))
const hasFooter = computed(() => Boolean(slots.footer || slots['footer-left']))

function requestClose(): void {
  if (props.dismissible) emit('close')
}
</script>

<template>
  <!-- 由调用方 v-if 控制挂载，挂载即开 -->
  <DialogRoot :open="true">
    <DialogPortal>
      <DialogOverlay class="modal-backdrop" />
      <DialogContent
        class="modal-card"
        :style="{ '--modal-w': resolvedWidth }"
        v-bind="hasDescription ? {} : { 'aria-describedby': undefined }"
        @escape-key-down.prevent="requestClose"
        @pointer-down-outside.prevent="requestClose"
      >
        <header class="modal-header" :class="{ 'has-desc': hasDescription }">
          <div class="modal-title-group">
            <DialogTitle class="modal-title">{{ props.title }}</DialogTitle>
            <DialogDescription v-if="hasDescription" class="modal-description">
              <slot name="description">{{ props.description }}</slot>
            </DialogDescription>
          </div>
          <!-- 受控模式（:open 恒 true）下 DialogClose 的内部关闭会被弹回，须直接 emit 由调用方 v-if 卸载 -->
          <button
            v-if="props.dismissible"
            type="button"
            class="modal-close"
            title="关闭"
            aria-label="关闭"
            @click="requestClose"
          >
            <i-codicon-close />
          </button>
        </header>
        <div v-if="$slots.subheader" class="modal-subheader">
          <slot name="subheader" />
        </div>
        <div class="modal-body" :class="{ 'is-flush': props.flush }">
          <slot />
        </div>
        <footer v-if="hasFooter" class="modal-footer">
          <div v-if="$slots['footer-left']" class="modal-footer-left">
            <slot name="footer-left" />
          </div>
          <div class="modal-footer-right">
            <slot name="footer" />
          </div>
        </footer>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
