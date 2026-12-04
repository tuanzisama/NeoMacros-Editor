<script setup lang="ts">
/** 新建宏向导：author + name 实时校验（[a-z0-9_]+）+ package_id 预览 + 类型三选 + 可选描述 → 服务端脚手架 → 直达编辑器。 */
import { ref, computed } from 'vue'
import { createNew, validateName, validateSlug, validatePackageId } from '@/stores/macros'
import { settings } from '@/stores/settings'
import { openMacro } from '@/stores/editor'
import { workspace, notify } from '@/stores/workspace'
import { MACRO_CATEGORIES, CATEGORY_ICONS, CATEGORY_LABELS } from '@/types/api'
import type { MacroCategory } from '@/types/api'
import AppModal from '@/components/ui/AppModal.vue'
import AppIcon from '@/components/ui/AppIcon.vue'

const TYPE_HINTS: Record<MacroCategory, string> = {
  keypress: '按键触发，可绑定键位',
  event: '订阅游戏事件自动执行',
  services: '常驻后台服务，可启停',
}

/** 记住上次选择的类型（会话级） */
let lastCategory: MacroCategory = 'keypress'

const author = ref(settings.defaultAuthor || '')
const name = ref('')
const category = ref<MacroCategory>(lastCategory)
const description = ref('')
const submitting = ref(false)
const serverError = ref('')

const cleanAuthor = computed(() => author.value.trim())
const cleanName = computed(() => name.value.trim())

const authorError = computed(() => (author.value.length > 0 ? validateSlug(cleanAuthor.value, '作者') : ''))
const nameError = computed(() => (name.value.length > 0 ? validateName(cleanName.value) : ''))
const pkgError = computed(() =>
  !authorError.value && !nameError.value ? validatePackageId(cleanAuthor.value, cleanName.value) : '',
)

const packageIdPreview = computed(() =>
  `${cleanAuthor.value || 'author'}.${cleanName.value || 'name'}`,
)

const canSubmit = computed(
  () =>
    cleanAuthor.value.length > 0 &&
    cleanName.value.length > 0 &&
    !validateSlug(cleanAuthor.value, '作者') &&
    !validateName(cleanName.value) &&
    !pkgError.value &&
    !submitting.value,
)

function close(): void {
  workspace.showNewMacro = false
}

async function submit(): Promise<void> {
  if (!canSubmit.value) return
  submitting.value = true
  serverError.value = ''
  try {
    settings.defaultAuthor = cleanAuthor.value
    lastCategory = category.value
    const view = await createNew({
      category: category.value,
      author: cleanAuthor.value,
      name: cleanName.value,
      description: description.value.trim() || undefined,
    })
    close()
    notify(`已创建 ${view.packageId ?? view.id}`, 'success')
    await openMacro(view)
  } catch (e) {
    serverError.value = e instanceof Error ? e.message : String(e)
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <AppModal title="新建宏" :width="500" @close="close">
    <div class="identity-grid">
      <div class="field">
        <label>作者（author）<span class="req">*</span></label>
        <input
          v-model="author"
          placeholder="如 tuanzi"
          spellcheck="false"
          :autofocus="!author"
          @keydown.enter="submit"
        />
        <span v-if="authorError" class="error-text">{{ authorError }}</span>
      </div>
      <div class="field">
        <label>名称（name）<span class="req">*</span></label>
        <input
          v-model="name"
          placeholder="如 shop_reporter"
          spellcheck="false"
          :autofocus="!!author"
          @keydown.enter="submit"
        />
        <span v-if="nameError" class="error-text">{{ nameError }}</span>
      </div>
    </div>

    <div class="pkg-preview">
      <div class="pkg-row">
        <span class="pkg-label">package_id</span>
        <code class="pkg-value">{{ packageIdPreview }}</code>
      </div>
      <div class="pkg-row">
        <span class="pkg-label">宏目录</span>
        <code class="pkg-path">{{ packageIdPreview }}/</code>
      </div>
      <span v-if="pkgError" class="error-text">{{ pkgError }}</span>
      <span v-else class="hint">
        author 与 name 仅支持小写英文字母、数字和下划线（[a-z0-9_]）；目录名将固定为 package_id，创建后不可修改。
      </span>
    </div>

    <div class="field">
      <label>类型</label>
      <div class="type-grid">
        <button
          v-for="c in MACRO_CATEGORIES"
          :key="c"
          class="type-card"
          :class="{ selected: category === c }"
          type="button"
          @click="category = c"
        >
          <AppIcon :name="CATEGORY_ICONS[c]" :size="16" />
          <span class="type-name">{{ CATEGORY_LABELS[c] }}宏</span>
          <span class="type-hint">{{ TYPE_HINTS[c] }}</span>
        </button>
      </div>
    </div>

    <div class="field">
      <label>描述（可选）</label>
      <input v-model="description" placeholder="一句话说明用途" @keydown.enter="submit" />
    </div>

    <p v-if="serverError" class="error-text">{{ serverError }}</p>

    <template #footer>
      <button class="btn btn-ghost" @click="close">取消</button>
      <button class="btn btn-primary" :disabled="!canSubmit" @click="submit">
        {{ submitting ? '创建中…' : '创建并编辑' }}
      </button>
    </template>
  </AppModal>
</template>

<style scoped>
.identity-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}

.req {
  color: var(--danger);
  margin-left: 2px;
}

.pkg-preview {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 10px 12px;
  margin-bottom: 12px;
  border-radius: var(--radius-md);
  background: var(--bg-app);
  border: 1px solid var(--border);
}

.pkg-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
}

.pkg-label {
  color: var(--text-3);
}

.pkg-value {
  font-family: var(--font-mono);
  font-weight: 600;
  color: var(--accent);
}

.pkg-path {
  font-family: var(--font-mono);
  color: var(--text-2);
}

.type-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
}

.type-card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  padding: 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--bg-app);
  text-align: left;
  transition:
    border-color var(--dur) var(--ease),
    background var(--dur) var(--ease);
}

.type-card:hover {
  border-color: var(--border-strong);
}

.type-card.selected {
  border-color: var(--accent);
  background: var(--active);
}

.type-card svg {
  color: var(--accent);
}

.type-name {
  font-size: 13px;
  font-weight: 600;
}

.type-hint {
  font-size: 11px;
  color: var(--text-3);
  line-height: 1.5;
}
</style>
