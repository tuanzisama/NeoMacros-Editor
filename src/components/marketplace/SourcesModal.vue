<script setup lang="ts">
/**
 * 多来源与私有源管理弹窗：启停、优先级排序、编辑、删除自定义源，以及脱敏的自定义 HTTP 请求头配置。
 */
import { ref } from 'vue'
import {
  createSource,
  editSource,
  marketplace,
  refreshAllSources,
  removeSource,
} from '@/stores/marketplace'
import type { MarketplaceSource } from '@/types/marketplace'
import { notify } from '@/stores/workspace'
import AppModal from '@/components/ui/AppModal.vue'
import AppIcon from '@/components/ui/AppIcon.vue'
import AppCheckbox from '@/components/ui/AppCheckbox.vue'
import ToggleSwitch from '@/components/ui/ToggleSwitch.vue'

const emit = defineEmits<{ close: [] }>()

interface HeaderDraft {
  key: string
  value: string
}

const newUrl = ref('')
const newName = ref('')
const newSkipProbe = ref(false)
const newHeaders = ref<HeaderDraft[]>([])
const adding = ref(false)
const addError = ref('')

const editingId = ref<string | null>(null)
const editName = ref('')
const editUrl = ref('')
const editKeepHeaderNames = ref<string[]>([])
const editRemovedHeaders = ref<string[]>([])
const editNewHeaders = ref<HeaderDraft[]>([])
const savingEdit = ref(false)
const editError = ref('')

function addHeaderRow(list: HeaderDraft[]): void {
  list.push({ key: '', value: '' })
}

function removeHeaderRow(list: HeaderDraft[], index: number): void {
  list.splice(index, 1)
}

function collectHeaders(list: HeaderDraft[]): Record<string, string> | undefined {
  const out: Record<string, string> = {}
  for (const row of list) {
    const k = row.key.trim()
    const v = row.value.trim()
    if (k && v) out[k] = v
  }
  return Object.keys(out).length > 0 ? out : undefined
}

async function onAdd(): Promise<void> {
  if (!newUrl.value.trim() || adding.value) return
  adding.value = true
  addError.value = ''
  try {
    const created = await createSource({
      url: newUrl.value.trim(),
      name: newName.value.trim() || undefined,
      headers: collectHeaders(newHeaders.value),
      skipProbe: newSkipProbe.value,
    })
    newUrl.value = ''
    newName.value = ''
    newHeaders.value = []
    newSkipProbe.value = false
    notify(`已添加市场源：${created.name}`, 'success')
  } catch (e) {
    addError.value = e instanceof Error ? e.message : String(e)
  } finally {
    adding.value = false
  }
}

function startEdit(src: MarketplaceSource): void {
  editingId.value = src.id
  editName.value = src.name
  editUrl.value = src.url
  editKeepHeaderNames.value = [...src.headerNames]
  editRemovedHeaders.value = []
  editNewHeaders.value = []
  editError.value = ''
}

function cancelEdit(): void {
  editingId.value = null
  editError.value = ''
}

function markRemoveExistingHeader(key: string): void {
  editKeepHeaderNames.value = editKeepHeaderNames.value.filter((k) => k !== key)
  if (!editRemovedHeaders.value.includes(key)) {
    editRemovedHeaders.value.push(key)
  }
}

async function saveEdit(): Promise<void> {
  if (!editingId.value || savingEdit.value) return
  savingEdit.value = true
  editError.value = ''
  try {
    await editSource(editingId.value, {
      name: editName.value.trim(),
      url: editUrl.value.trim(),
      headers: collectHeaders(editNewHeaders.value),
      removeHeaders: editRemovedHeaders.value.length > 0 ? editRemovedHeaders.value : undefined,
    })
    notify('市场源已更新', 'success')
    editingId.value = null
  } catch (e) {
    editError.value = e instanceof Error ? e.message : String(e)
  } finally {
    savingEdit.value = false
  }
}

async function toggleEnabled(src: MarketplaceSource, val: boolean): Promise<void> {
  try {
    await editSource(src.id, { enabled: val })
  } catch (e) {
    notify(e instanceof Error ? e.message : String(e), 'error')
  }
}

async function movePriority(index: number, delta: -1 | 1): Promise<void> {
  const list = marketplace.sources
  const targetIdx = index + delta
  if (targetIdx < 0 || targetIdx >= list.length) return
  const a = list[index]
  const b = list[targetIdx]
  if (!a || !b) return
  const prioA = b.priority
  const prioB = a.priority === b.priority ? a.priority + (delta > 0 ? -1 : 1) : a.priority
  try {
    await editSource(a.id, { priority: prioA })
    await editSource(b.id, { priority: prioB })
  } catch (e) {
    notify(e instanceof Error ? e.message : String(e), 'error')
  }
}

async function onDelete(src: MarketplaceSource): Promise<void> {
  try {
    await removeSource(src.id)
    notify(`已移除市场源：${src.name}`, 'success')
  } catch (e) {
    notify(e instanceof Error ? e.message : String(e), 'error')
  }
}

async function onRefreshOne(id: string): Promise<void> {
  try {
    await refreshAllSources(id)
    notify('已刷新索引', 'success')
  } catch (e) {
    notify(e instanceof Error ? e.message : String(e), 'error')
  }
}
</script>

<template>
  <AppModal title="管理市场来源" :width="640" @close="emit('close')">
    <div class="sources-list">
      <div v-for="(src, idx) in marketplace.sources" :key="src.id" class="source-item">
        <template v-if="editingId === src.id">
          <div class="edit-form">
            <div class="field-row">
              <div class="field grow">
                <label>名称</label>
                <input v-model="editName" spellcheck="false" />
              </div>
              <div class="field grow2">
                <label>索引 URL</label>
                <input v-model="editUrl" class="mono" spellcheck="false" />
              </div>
            </div>

            <div class="headers-box">
              <div class="headers-head">
                <span class="sub-label">私有源自定义请求头（同源隔离，不回显旧密钥）</span>
                <button class="btn btn-ghost sm" type="button" @click="addHeaderRow(editNewHeaders)">
                  <AppIcon name="plus" :size="12" />
                  新增 / 覆盖 Header
                </button>
              </div>
              <div v-if="editKeepHeaderNames.length > 0" class="existing-headers">
                <span v-for="k in editKeepHeaderNames" :key="k" class="header-chip mono">
                  <AppIcon name="lock" :size="10" />
                  {{ k }}
                  <button type="button" title="移除此请求头" @click="markRemoveExistingHeader(k)">×</button>
                </span>
              </div>
              <div v-for="(h, i) in editNewHeaders" :key="i" class="header-draft-row">
                <input v-model="h.key" placeholder="Header 名称（如 Authorization）" class="mono" spellcheck="false" />
                <input v-model="h.value" type="password" placeholder="新值（如 Bearer xxx）" class="mono" spellcheck="false" />
                <button class="btn btn-ghost sm" type="button" @click="removeHeaderRow(editNewHeaders, i)">
                  <AppIcon name="close" :size="12" />
                </button>
              </div>
            </div>

            <p v-if="editError" class="error-text">{{ editError }}</p>
            <div class="edit-actions">
              <button class="btn btn-ghost sm" type="button" @click="cancelEdit">取消</button>
              <button class="btn btn-primary sm" type="button" :disabled="savingEdit" @click="saveEdit">
                {{ savingEdit ? '保存中…' : '保存' }}
              </button>
            </div>
          </div>
        </template>

        <template v-else>
          <div class="src-main">
            <span class="status-dot" :class="{ ok: src.ok && src.enabled, err: !src.ok && src.enabled }" />
            <div class="src-info">
              <div class="src-title-row">
                <span class="src-name">{{ src.name }}</span>
                <span v-if="src.builtin" class="tag official">内置官方</span>
                <span v-if="src.supportsRemoteSearch" class="tag">动态 API</span>
                <span v-if="src.headerNames.length > 0" class="tag mono" :title="`已配置请求头: ${src.headerNames.join(', ')}`">
                  <AppIcon name="lock" :size="10" />
                  {{ src.headerNames.join(', ') }}
                </span>
                <span v-if="src.enabled && src.ok" class="dim">{{ src.scriptCount }} 个脚本</span>
              </div>
              <div class="src-url mono">{{ src.url }}</div>
              <div v-if="src.error && src.enabled" class="src-err">{{ src.error }}</div>
            </div>
            <div class="src-controls">
              <button class="icon-btn" title="提高优先级" :disabled="idx === 0" @click="movePriority(idx, -1)">
                <AppIcon name="arrow-up" :size="13" />
              </button>
              <button
                class="icon-btn"
                title="降低优先级"
                :disabled="idx === marketplace.sources.length - 1"
                @click="movePriority(idx, 1)"
              >
                <AppIcon name="arrow-down" :size="13" />
              </button>
              <button class="icon-btn" title="刷新此源" @click="onRefreshOne(src.id)">
                <AppIcon name="refresh" :size="13" />
              </button>
              <button class="icon-btn" title="编辑" @click="startEdit(src)">
                <AppIcon name="pencil" :size="13" />
              </button>
              <button
                class="icon-btn danger"
                :title="src.builtin ? '内置源不可删除（可停用）' : '删除此源'"
                :disabled="src.builtin"
                @click="onDelete(src)"
              >
                <AppIcon name="trash" :size="13" />
              </button>
              <ToggleSwitch
                :model-value="src.enabled"
                @update:model-value="(v: boolean) => toggleEnabled(src, v)"
              />
            </div>
          </div>
        </template>
      </div>
    </div>

    <div class="add-section">
      <h4>添加自定义市场源</h4>
      <div class="field-row">
        <div class="field grow2">
          <label>索引 URL（index.json）</label>
          <input
            v-model="newUrl"
            class="mono"
            placeholder="https://example.com/marketplace/index.json"
            spellcheck="false"
            @keydown.enter="onAdd"
          />
        </div>
        <div class="field grow">
          <label>显示名称（可选）</label>
          <input v-model="newName" placeholder="自动读取索引名称" spellcheck="false" @keydown.enter="onAdd" />
        </div>
      </div>

      <div class="headers-box">
        <div class="headers-head">
          <span class="sub-label">自定义 HTTP 请求头（可选，用于私有源鉴权）</span>
          <button class="btn btn-ghost sm" type="button" @click="addHeaderRow(newHeaders)">
            <AppIcon name="plus" :size="12" />
            添加 Header
          </button>
        </div>
        <div v-for="(h, i) in newHeaders" :key="i" class="header-draft-row">
          <input v-model="h.key" placeholder="如 Authorization" class="mono" spellcheck="false" />
          <input v-model="h.value" type="password" placeholder="如 Bearer your-token" class="mono" spellcheck="false" />
          <button class="btn btn-ghost sm" type="button" @click="removeHeaderRow(newHeaders, i)">
            <AppIcon name="close" :size="12" />
          </button>
        </div>
      </div>

      <div class="add-footer">
        <label class="skip-probe">
          <AppCheckbox v-model="newSkipProbe" />
          <span>跳过即时探测（允许添加暂时离线的源）</span>
        </label>
        <button class="btn btn-primary" type="button" :disabled="!newUrl.trim() || adding" @click="onAdd">
          <AppIcon name="plus" :size="13" />
          {{ adding ? '探测并添加中…' : '添加来源' }}
        </button>
      </div>
      <p v-if="addError" class="error-text">{{ addError }}</p>
    </div>

    <template #footer>
      <button class="btn btn-ghost" @click="emit('close')">关闭</button>
    </template>
  </AppModal>
</template>

<style scoped>
.sources-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 280px;
  overflow-y: auto;
  margin-bottom: 16px;
}

.source-item {
  padding: 10px 12px;
  border-radius: var(--radius-md);
  background: var(--bg-app);
  border: 1px solid var(--border);
}

.src-main {
  display: flex;
  align-items: center;
  gap: 10px;
}

.status-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex: none;
  background: var(--text-3);
}

.status-dot.ok {
  background: var(--success);
}

.status-dot.err {
  background: var(--danger);
}

.src-info {
  flex: 1;
  min-width: 0;
}

.src-title-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  font-size: 13px;
}

.src-name {
  font-weight: 600;
  color: var(--text-1);
}

.tag {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 1px 6px;
  border-radius: var(--radius-sm);
  font-size: 10.5px;
  background: var(--control);
  color: var(--text-2);
}

.tag.official {
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 14%, transparent);
}

.dim {
  font-size: 11.5px;
  color: var(--text-3);
}

.src-url {
  font-size: 11.5px;
  color: var(--text-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  margin-top: 2px;
}

.src-err {
  font-size: 11.5px;
  color: var(--danger);
  margin-top: 3px;
}

.src-controls {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: none;
}

.icon-btn {
  width: 26px;
  height: 26px;
  border-radius: var(--radius-sm);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--text-2);
  background: transparent;
}

.icon-btn:hover:not(:disabled) {
  background: var(--hover);
  color: var(--text-1);
}

.icon-btn.danger:hover:not(:disabled) {
  color: var(--danger);
}

.icon-btn:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.add-section {
  border-top: 1px solid var(--divider);
  padding-top: 14px;
}

.add-section h4 {
  margin: 0 0 10px;
  font-size: 13px;
  font-weight: 600;
}

.field-row {
  display: flex;
  gap: 10px;
}

.grow {
  flex: 1;
}

.grow2 {
  flex: 1.7;
}

.headers-box {
  margin: 8px 0 10px;
  padding: 8px 10px;
  border-radius: var(--radius-md);
  background: var(--bg-elevated);
  border: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.headers-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.sub-label {
  font-size: 11.5px;
  color: var(--text-3);
}

.existing-headers {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.header-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border-radius: var(--radius-sm);
  background: var(--control);
  font-size: 11.5px;
  color: var(--text-2);
}

.header-chip button {
  background: transparent;
  color: var(--text-3);
  padding: 0 2px;
  font-size: 13px;
  line-height: 1;
}

.header-chip button:hover {
  color: var(--danger);
}

.header-draft-row {
  display: flex;
  gap: 6px;
  align-items: center;
}

.header-draft-row input {
  flex: 1;
  font-size: 12px;
}

.add-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.skip-probe {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--text-2);
  cursor: pointer;
}

.edit-form {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.edit-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.btn.sm {
  padding: 4px 8px;
  font-size: 11.5px;
}
</style>
