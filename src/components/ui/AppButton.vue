<script setup lang="ts">
/** VS Code 命令按钮：26px 高、2px 圆角。primary 实心绿 / secondary 灰底 / ghost 透明 / danger 实心红。 */
withDefaults(defineProps<{ variant?: 'primary' | 'secondary' | 'ghost' | 'danger' }>(), {
  variant: 'secondary',
})
</script>

<template>
  <button class="app-btn" :class="`v-${variant}`" type="button">
    <slot />
  </button>
</template>

<style scoped>
.app-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 26px;
  padding: 0 12px;
  border-radius: var(--radius-sm);
  background: var(--control);
  color: var(--text-1);
  transition: background var(--dur) var(--ease);
  white-space: nowrap;
}

.app-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.v-primary {
  background: var(--accent-strong);
  color: var(--on-accent);
  font-weight: 600;
}

.v-primary:hover:not(:disabled) {
  background: var(--accent-hover);
}

.v-danger {
  background: var(--danger);
  color: var(--on-danger);
  font-weight: 600;
}

.v-danger:hover:not(:disabled) {
  filter: brightness(1.08);
}

.v-ghost {
  background: transparent;
  color: var(--text-2);
}

.v-ghost:hover:not(:disabled) {
  background: var(--hover);
  color: var(--text-1);
}
</style>
