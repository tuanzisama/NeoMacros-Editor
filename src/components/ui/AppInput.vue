<script setup lang="ts">
/** 文本输入框：token 化原生 input 包装（reka-ui 无 Input 原语），v-model + invalid 态。 */
withDefaults(
  defineProps<{
    modelValue?: string
    type?: string
    placeholder?: string
    disabled?: boolean
    invalid?: boolean
  }>(),
  { modelValue: '', type: 'text' },
)

const emit = defineEmits<{ 'update:modelValue': [v: string] }>()
</script>

<template>
  <input
    class="app-input"
    :class="{ invalid }"
    :type="type"
    :value="modelValue"
    :placeholder="placeholder"
    :disabled="disabled"
    spellcheck="false"
    @input="emit('update:modelValue', ($event.target as HTMLInputElement).value)"
  />
</template>

<style scoped>
.app-input {
  font-family: inherit;
  font-size: inherit;
  color: var(--text-1);
  background: var(--bg-elevated);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  padding: 3px 8px;
  outline: none;
  min-width: 0;
}

.app-input:focus-visible {
  border-color: var(--focus);
}

.app-input::placeholder {
  color: var(--text-3);
}

.app-input:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.app-input.invalid,
.app-input.invalid:focus-visible {
  border-color: var(--danger);
}
</style>
