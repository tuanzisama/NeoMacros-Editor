<script setup lang="ts">
/**
 * 多来源管理弹窗（E-R-4）：添加源 = registry 表单（URL + 可选 identifier/password +
 * 「验证并添加」——走 mod 的 sources 端点做 registry-info 探测与 /-/v1/login 换 token，
 * 错误契约英文直出）；旧 headers 编辑保留（通用兜底）；registry 源显示实例名/能力徽标。
 */
import { computed, ref } from 'vue'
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
import AppButton from '@/components/ui/AppButton.vue'
import AppInput from '@/components/ui/AppInput.vue'
import AppCheckbox from '@/components/ui/AppCheckbox.vue'
import ToggleSwitch from '@/components/ui/ToggleSwitch.vue'

const emit = defineEmits<{ close: [] }>()

const sourceCount = computed(() => marketplace.sources.length)

interface HeaderDraft {
  key: string
  value: string
}

const newUrl = ref('')
const newName = ref('')
const newIdentifier = ref('')
const newPassword = ref('')
const newSkipProbe = ref(false)
const newHeaders = ref<HeaderDraft[]>([])
const showAdvanced = ref(false)
const adding = ref(false)
const addError = ref('')

const editingId = ref<string | null>(null)
const editName = ref('')
const editUrl = ref('')
const editKeepHeaderNames = ref<string[]>([])
const editRemovedHeaders = ref<string[]>([])
const editNewHeaders = ref<HeaderDraft[]>([])
const editIdentifier = ref('')
const editPassword = ref('')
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
    const identifier = newIdentifier.value.trim()
    const password = newPassword.value
    const created = await createSource({
      url: newUrl.value.trim(),
      name: newName.value.trim() || undefined,
      // registry 凭据（§5.3）：mod 用它探测 + 换 token；identifier/password 不落盘
      credentials: identifier && password ? { identifier, password } : undefined,
      headers: collectHeaders(newHeaders.value),
      skipProbe: newSkipProbe.value,
    })
    newUrl.value = ''
    newName.value = ''
    newIdentifier.value = ''
    newPassword.value = ''
    newHeaders.value = []
    newSkipProbe.value = false
    notify(`已添加市场源：${created.name}`, 'success')
  } catch (e) {
    // 401 invalid_credentials / 404 registry_unreachable 等契约英文直出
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
  editIdentifier.value = ''
  editPassword.value = ''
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
    const identifier = editIdentifier.value.trim()
    const password = editPassword.value
    await editSource(editingId.value, {
      name: editName.value.trim(),
      url: editUrl.value.trim(),
      // registry 凭据补登/重验证（可选）：mod 用它换新 token，密码不落盘
      credentials: identifier && password ? { identifier, password } : undefined,
      headers: collectHeaders(editNewHeaders.value),
      removeHeaders: editRemovedHeaders.value.length > 0 ? editRemovedHeaders.value : undefined,
    })
    notify('市场源已更新', 'success')
    editingId.value = null
  } catch (e) {
    // 401 invalid_credentials 等契约英文直出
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
  <AppModal title="管理市场来源" size="lg" @close="emit('close')">
    <div class="sources-list">
      <div v-for="(src, idx) in marketplace.sources" :key="src.id" class="source-item">
        <template v-if="editingId === src.id">
          <div class="edit-form">
            <div class="field-row">
              <div class="field grow">
                <label>名称</label>
                <AppInput v-model="editName" />
              </div>
              <div class="field grow2">
                <label>registry 地址</label>
                <AppInput v-model="editUrl" class="mono" />
              </div>
            </div>

            <div v-if="src.supportsRemoteSearch" class="cred-row">
              <div class="field grow">
                <label>凭据 identifier（可选，重验证用）</label>
                <AppInput v-model="editIdentifier" class="mono" placeholder="留空 = 保持现有 token" />
              </div>
              <div class="field grow">
                <label>密码（可选）</label>
                <AppInput v-model="editPassword" type="password" placeholder="••••••••" />
              </div>
            </div>

            <div class="headers-box">
              <div class="headers-head">
                <span class="sub-label">私有源自定义请求头（同源隔离，不回显旧密钥）</span>
                <AppButton variant="ghost" class="sm" type="button" @click="addHeaderRow(editNewHeaders)">
                  <i-codicon-add />
                  新增 / 覆盖 Header
                </AppButton>
              </div>
              <div v-if="editKeepHeaderNames.length > 0" class="existing-headers">
                <span v-for="k in editKeepHeaderNames" :key="k" class="header-chip mono">
                  <i-codicon-lock />
                  {{ k }}
                  <button type="button" title="移除此请求头" @click="markRemoveExistingHeader(k)">×</button>
                </span>
              </div>
              <div v-for="(h, i) in editNewHeaders" :key="i" class="header-draft-row">
                <AppInput v-model="h.key" placeholder="Header 名称（如 Authorization）" class="mono grow" />
                <AppInput v-model="h.value" type="password" placeholder="新值（如 Bearer xxx）" class="mono grow" />
                <AppButton variant="ghost" class="sm" type="button" @click="removeHeaderRow(editNewHeaders, i)">
                  <i-codicon-close />
                </AppButton>
              </div>
            </div>

            <p v-if="editError" class="error-text">{{ editError }}</p>
            <div class="edit-actions">
              <AppButton variant="ghost" class="sm" type="button" @click="cancelEdit">取消</AppButton>
              <AppButton variant="primary" class="sm" type="button" :disabled="savingEdit" @click="saveEdit">
                {{ savingEdit ? '保存中…' : '保存' }}
              </AppButton>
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
                <span v-if="src.registryInfo" class="tag registry" :title="`registry 实例：${src.registryInfo.name}`">
                  <i-codicon-shield />
                  {{ src.registryInfo.name }}
                </span>
                <span v-if="src.supportsRemoteSearch" class="tag">动态搜索</span>
                <span v-if="src.registryInfo?.capabilities.privatePackages" class="tag">私有包</span>
                <span v-if="src.registryInfo?.capabilities.distTags" class="tag">dist-tags</span>
                <span v-if="src.headerNames.length > 0" class="tag mono" :title="`已配置请求头: ${src.headerNames.join(', ')}`">
                  <i-codicon-lock />
                  {{ src.headerNames.join(', ') }}
                </span>
                <span v-if="src.enabled && src.ok" class="dim">{{ src.scriptCount }} 个脚本</span>
              </div>
              <div class="src-url mono">{{ src.url }}</div>
              <div v-if="src.error && src.enabled" class="src-err">{{ src.error }}</div>
            </div>
            <div class="src-controls">
              <button class="icon-btn" title="提高优先级" :disabled="idx === 0" @click="movePriority(idx, -1)">
                <i-codicon-arrow-up />
              </button>
              <button
                class="icon-btn"
                title="降低优先级"
                :disabled="idx === marketplace.sources.length - 1"
                @click="movePriority(idx, 1)"
              >
                <i-codicon-arrow-down />
              </button>
              <button class="icon-btn" title="刷新此源" @click="onRefreshOne(src.id)">
                <i-codicon-refresh />
              </button>
              <button class="icon-btn" title="编辑" @click="startEdit(src)">
                <i-codicon-edit />
              </button>
              <button
                class="icon-btn danger"
                :title="src.builtin ? '内置源不可删除（可停用）' : '删除此源'"
                :disabled="src.builtin"
                @click="onDelete(src)"
              >
                <i-codicon-trash />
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
      <h4>添加 registry 源</h4>
      <div class="field-row">
        <div class="field grow2">
          <label>registry 地址（实例 base URL）</label>
          <AppInput
            v-model="newUrl"
            class="mono"
            placeholder="https://registry.neomacros.tuanzi.ink"
            @keydown.enter="onAdd"
          />
        </div>
        <div class="field grow">
          <label>显示名称（可选）</label>
          <AppInput v-model="newName" placeholder="自动读取实例名" @keydown.enter="onAdd" />
        </div>
      </div>

      <div class="cred-row">
        <div class="field grow">
          <label>凭据 identifier（可选，邮箱或用户名）</label>
          <AppInput v-model="newIdentifier" class="mono" placeholder="you@example.com" @keydown.enter="onAdd" />
        </div>
        <div class="field grow">
          <label>密码（可选；私有包下载 token）</label>
          <AppInput v-model="newPassword" type="password" placeholder="仅用于换 token，不落盘" @keydown.enter="onAdd" />
        </div>
      </div>

      <details class="advanced" :open="showAdvanced">
        <summary @click.prevent="showAdvanced = !showAdvanced">高级：自定义 HTTP 请求头（通用兜底）</summary>
        <div class="headers-box">
          <div class="headers-head">
            <span class="sub-label">同源隔离；registry 源通常无需手动配置（凭据自动换 token）</span>
            <AppButton variant="ghost" class="sm" type="button" @click="addHeaderRow(newHeaders)">
              <i-codicon-add />
              添加 Header
            </AppButton>
          </div>
          <div v-for="(h, i) in newHeaders" :key="i" class="header-draft-row">
            <AppInput v-model="h.key" placeholder="如 Authorization" class="mono grow" />
            <AppInput v-model="h.value" type="password" placeholder="如 Bearer your-token" class="mono grow" />
            <AppButton variant="ghost" class="sm" type="button" @click="removeHeaderRow(newHeaders, i)">
              <i-codicon-close />
            </AppButton>
          </div>
        </div>
      </details>

      <div class="add-footer">
        <label class="skip-probe">
          <AppCheckbox v-model="newSkipProbe" />
          <span>跳过即时探测（允许添加暂时离线的源）</span>
        </label>
        <AppButton variant="primary" type="button" :disabled="!newUrl.trim() || adding" @click="onAdd">
          <i-codicon-add />
          {{ adding ? '验证中…' : '验证并添加' }}
        </AppButton>
      </div>
      <p v-if="addError" class="error-text">{{ addError }}</p>
    </div>

    <template #footer-left>
      共 {{ sourceCount }} 个来源
    </template>
    <template #footer>
      <AppButton variant="ghost" @click="emit('close')">关闭</AppButton>
    </template>
  </AppModal>
</template>

<style scoped>
.mono {
  font-family: var(--font-mono);
}

/* 滚动统一交给 .modal-body，这里不再自设 max-height 造成双滚动条 */
.sources-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-bottom: 12px;
}

.source-item {
  padding: 10px 12px;
  border-radius: var(--radius-sm);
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

.tag svg {
  width: 12px;
  height: 12px;
  flex: none;
}

.tag.official {
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 14%, transparent);
}

.tag.registry {
  color: var(--success);
  background: color-mix(in srgb, var(--success) 14%, transparent);
}

.cred-row {
  display: flex;
  gap: 10px;
  margin-bottom: 10px;
}

.advanced {
  margin: 4px 0 10px;
  font-size: 12px;
}

.advanced summary {
  color: var(--text-3);
  cursor: pointer;
  font-size: 11.5px;
  user-select: none;
}

.advanced[open] summary {
  margin-bottom: 8px;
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

.icon-btn svg {
  width: 14px;
  height: 14px;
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
  margin-bottom: 10px;
}

/* 行内字段间距由 .field-row/.cred-row 的 gap/margin 承担，屏蔽全局 .field 的 margin-bottom */
.field-row .field,
.cred-row .field,
.edit-form .field {
  margin-bottom: 0;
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
  border-radius: var(--radius-sm);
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

.header-chip svg {
  width: 12px;
  height: 12px;
  flex: none;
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

.header-draft-row .app-input {
  flex: 1;
  font-size: 12px;
}

/* AppButton 内图标：14px（按钮档） */
.app-btn svg {
  width: 14px;
  height: 14px;
}

/* AppButton 紧凑档（行内/表头小按钮） */
.sm {
  height: 22px;
  padding: 0 8px;
  font-size: 11.5px;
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

.error-text {
  margin: 8px 0 0;
  font-size: 12px;
  color: var(--danger);
}
</style>
