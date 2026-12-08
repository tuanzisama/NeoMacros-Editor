<script setup lang="ts">
/**
 * 宏「配置」= neomacro.json 清单的结构化表单（包模型，D-11）。
 * 读取 JSON.parse → 表单字段（description/license/homepage/supportURL/main/
 * lifecycle/permissions/keywords/dependencies/engines）→ 保存时只改写已知字段、
 * 其余键原样保留，JSON.stringify(doc, null, 2) 写回（保存即热重载）。
 * 包身份（package_id/author/name）只读展示；旧版 yml 清单的包提示先迁移。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { readFile, writeFile } from '@/api/endpoints'
import { ensureFiles, invalidateFiles, refresh, MANIFEST_JSON, MANIFEST_LEGACY } from '@/stores/macros'
import type { MacroFiles } from '@/stores/macros'
import { buildTree } from '@/stores/filetree'
import type { TreeNode } from '@/stores/filetree'
import { notify } from '@/stores/workspace'
import { ApiError } from '@/types/api'
import type { MacroView } from '@/types/api'
import {
  listField,
  mapField,
  parseManifest,
  setListField,
  setMapField,
  setStringField,
  stringField,
  stringifyManifest,
  type ManifestDoc,
} from '@/utils/manifest'
import { LIFECYCLE_LABELS } from '@/types/api'
import AppModal from '@/components/ui/AppModal.vue'
import AppButton from '@/components/ui/AppButton.vue'
import AppInput from '@/components/ui/AppInput.vue'
import AppSelect, { type SelectOption } from '@/components/ui/AppSelect.vue'

const props = defineProps<{ macro: MacroView }>()
const emit = defineEmits<{ close: [] }>()

const loading = ref(true)
const loadError = ref('')
const legacyManifest = ref(false)
const saving = ref(false)
const serverError = ref('')

/** 挂载时读取的 ETag（乐观并发） */
let originalEtag = ''
let doc: ManifestDoc | null = null

/* ---- 表单字段 ---- */

const version = ref('')
const description = ref('')
const license = ref('')
const homepage = ref('')
const supportURL = ref('')
const main = ref('')
const lifecycle = ref<'always' | 'world' | 'manual'>('world')
const permissions = ref<string[]>([])
const keywords = ref<string[]>([])
/** dependencies / engines 的表格行（name → range） */
const depRows = ref<{ name: string; range: string }[]>([])
const engineRows = ref<{ name: string; range: string }[]>([])

/* ---- 标签编辑（permissions / keywords） ---- */

const permInput = ref('')
const kwInput = ref('')

function addTag(list: string[], raw: string): string[] {
  return [...new Set([...list, ...raw.split(/[,\s]+/).map((s) => s.trim()).filter(Boolean)])]
}

function addPermission(): void {
  if (!permInput.value.trim()) return
  permissions.value = addTag(permissions.value, permInput.value)
  permInput.value = ''
}

function addKeyword(): void {
  if (!kwInput.value.trim()) return
  keywords.value = addTag(keywords.value, kwInput.value)
  kwInput.value = ''
}

/* ---- 入口文件树选择 ---- */

const filesEntry = ref<MacroFiles | null>(null)
const mainOpen = ref(false)
const pickerRef = ref<HTMLElement | null>(null)
const pickerExpanded = ref(new Set<string>())

const SCRIPT_EXT_RE = /\.(js|mjs|cjs)$/i

onMounted(async () => {
  try {
    const file = await readFile(`${props.macro.id}/${MANIFEST_JSON}`)
    originalEtag = file.etag
    const parsed = parseManifest(file.text)
    if (!parsed.ok) {
      loadError.value = parsed.error
      return
    }
    doc = parsed.doc
    version.value = stringField(doc, 'version')
    description.value = stringField(doc, 'description')
    license.value = stringField(doc, 'license')
    homepage.value = stringField(doc, 'homepage')
    supportURL.value = stringField(doc, 'supportURL')
    main.value = stringField(doc, 'main')
    const lc = stringField(doc, 'lifecycle')
    if (lc === 'always' || lc === 'world' || lc === 'manual') lifecycle.value = lc
    permissions.value = listField(doc, 'permissions')
    keywords.value = listField(doc, 'keywords')
    depRows.value = Object.entries(mapField(doc, 'dependencies')).map(([name, range]) => ({ name, range }))
    engineRows.value = Object.entries(mapField(doc, 'engines')).map(([name, range]) => ({ name, range }))
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) {
      // 无 JSON 清单：旧版 yml 包 → 引导迁移；彻底没有 → 报缺失
      try {
        await readFile(`${props.macro.id}/${MANIFEST_LEGACY}`)
        legacyManifest.value = true
      } catch {
        loadError.value = `未找到 ${MANIFEST_JSON}（该目录不是包模型宏）`
      }
    } else {
      loadError.value = e instanceof ApiError ? e.label : e instanceof Error ? e.message : String(e)
    }
  } finally {
    loading.value = false
  }
  filesEntry.value = await ensureFiles(props.macro.id)
})

/* ---- 入口树 ---- */

type PickerRow =
  | { kind: 'default' }
  | { kind: 'dir'; node: TreeNode; depth: number }
  | { kind: 'file'; node: TreeNode; depth: number }

const isScript = (node: TreeNode): boolean => SCRIPT_EXT_RE.test(node.name)

const pickerRows = computed<PickerRow[]>(() => {
  const listing = filesEntry.value
  if (!listing || listing.loading) return []
  const out: PickerRow[] = [{ kind: 'default' }]
  const walk = (nodes: TreeNode[], depth: number): void => {
    for (const n of nodes) {
      if (n.type === 'dir') {
        out.push({ kind: 'dir', node: n, depth })
        if (pickerExpanded.value.has(n.rel)) walk(n.children ?? [], depth + 1)
      } else {
        out.push({ kind: 'file', node: n, depth })
      }
    }
  }
  walk(buildTree(listing), 0)
  return out
})

function pickerIndent(depth: number): string {
  return `${6 + depth * 14}px`
}

function toggleMainPicker(): void {
  if (mainOpen.value) {
    mainOpen.value = false
    return
  }
  // 展开当前入口的祖先目录，选中项可见
  const parts = main.value.split('/')
  for (let i = 1; i < parts.length; i++) pickerExpanded.value.add(parts.slice(0, i).join('/'))
  mainOpen.value = true
}

function onPickerRow(row: PickerRow): void {
  if (row.kind === 'default') {
    main.value = ''
    mainOpen.value = false
  } else if (row.kind === 'dir') {
    const key = row.node.rel
    if (pickerExpanded.value.has(key)) pickerExpanded.value.delete(key)
    else pickerExpanded.value.add(key)
  } else if (isScript(row.node)) {
    main.value = row.node.rel
    mainOpen.value = false
  }
}

function onDocPointer(e: PointerEvent): void {
  if (pickerRef.value && !pickerRef.value.contains(e.target as Node)) mainOpen.value = false
}

watch(mainOpen, (open) => {
  if (open) document.addEventListener('pointerdown', onDocPointer, true)
  else document.removeEventListener('pointerdown', onDocPointer, true)
})

onBeforeUnmount(() => document.removeEventListener('pointerdown', onDocPointer, true))

/* ---- 保存 ---- */

const canSave = computed(() => !loading.value && !saving.value && doc !== null)

async function save(): Promise<void> {
  if (doc === null || !canSave.value) return
  saving.value = true
  serverError.value = ''
  try {
    setStringField(doc, 'version', version.value)
    setStringField(doc, 'description', description.value)
    setStringField(doc, 'license', license.value)
    setStringField(doc, 'homepage', homepage.value)
    setStringField(doc, 'supportURL', supportURL.value)
    setStringField(doc, 'main', main.value)
    if (lifecycle.value === 'world') delete doc.lifecycle // world 为缺省，不写冗余键
    else doc.lifecycle = lifecycle.value
    setListField(doc, 'permissions', permissions.value)
    setListField(doc, 'keywords', keywords.value)
    setMapField(
      doc,
      'dependencies',
      Object.fromEntries(depRows.value.map((r) => [r.name, r.range])),
    )
    setMapField(
      doc,
      'engines',
      Object.fromEntries(engineRows.value.map((r) => [r.name, r.range])),
    )
    const result = await writeFile(
      `${props.macro.id}/${MANIFEST_JSON}`,
      stringifyManifest(doc),
      originalEtag,
    )
    if (result.error) {
      notify(`已保存，但热重载报错：${result.error.message}`, 'warning')
    } else {
      notify('配置已保存并热重载', 'success')
    }
    // main 可能变化 → 文件列表失效；树显示跟随声明
    invalidateFiles(props.macro.id)
    void refresh()
    emit('close')
  } catch (e) {
    serverError.value = e instanceof ApiError ? e.label : e instanceof Error ? e.message : String(e)
  } finally {
    saving.value = false
  }
}

const LIFECYCLE_OPTIONS: SelectOption[] = Object.entries(LIFECYCLE_LABELS).map(([value, label]) => ({
  value,
  label: `${label}（${value}）`,
}))
</script>

<template>
  <AppModal title="配置" :width="540" @close="emit('close')">
    <div v-if="loading" class="hint">读取中…</div>

    <!-- 旧版 yml 清单：先迁移 -->
    <template v-else-if="legacyManifest">
      <div class="legacy-box">
        <i-codicon-warning />
        <div>
          <strong>旧版清单（{{ MANIFEST_LEGACY }}）</strong>
          <p>
            该包尚未迁移到包模型（{{ MANIFEST_JSON }}）。请在侧栏「需要迁移」组中使用一键迁移，
            或参照迁移指南手动改写后再编辑配置。
          </p>
        </div>
      </div>
    </template>

    <div v-else-if="loadError" class="error-text">{{ loadError }}</div>

    <template v-else>
      <!-- 包身份（只读） -->
      <div class="identity-banner">
        <div class="id-item">
          <span class="id-label">package_id</span>
          <code class="id-val">{{ stringField(doc ?? {}, 'package_id') || macro.packageId || macro.id }}</code>
        </div>
        <div class="id-item">
          <span class="id-label">author</span>
          <code class="id-val">{{ stringField(doc ?? {}, 'author') || macro.author }}</code>
        </div>
        <div class="id-item">
          <span class="id-label">name</span>
          <code class="id-val">{{ stringField(doc ?? {}, 'name') || macro.name }}</code>
        </div>
        <span class="hint">包身份与包目录名强绑定，不可原地修改。</span>
      </div>

      <div class="field-grid">
        <div class="field">
          <label>版本</label>
          <AppInput v-model="version" placeholder="1.0.0" />
        </div>
        <div class="field">
          <label>装载时机（lifecycle）</label>
          <AppSelect v-model="lifecycle" :options="LIFECYCLE_OPTIONS" />
        </div>
      </div>

      <div class="field">
        <label>入口（main）</label>
        <div ref="pickerRef" class="picker">
          <button class="picker-toggle" type="button" @click="toggleMainPicker">
            <i-codicon-file-code class="picker-icon" />
            <span class="picker-value mono" :class="{ placeholder: !main }">{{
              main || 'index.js'
            }}</span>
            <span v-if="!main" class="def-tag">默认</span>
            <i-codicon-chevron-right class="chevron" :class="{ open: mainOpen }" />
          </button>
          <div v-if="mainOpen" class="picker-menu">
            <button
              v-for="(row, i) in pickerRows"
              :key="i"
              type="button"
              class="picker-row"
              :class="{
                selected:
                  row.kind === 'default' ? main === '' : row.kind === 'file' && row.node.rel === main,
                disabled: row.kind === 'file' && !isScript(row.node),
                dir: row.kind === 'dir',
              }"
              :style="{ paddingLeft: row.kind === 'default' ? '6px' : pickerIndent(row.depth) }"
              @click="onPickerRow(row)"
            >
              <template v-if="row.kind === 'default'">
                <i-codicon-file-code class="row-icon" />
                <span class="name">index.js</span>
                <span class="def-tag">默认</span>
              </template>
              <template v-else-if="row.kind === 'dir'">
                <i-codicon-chevron-right
                  class="chevron row-chevron"
                  :class="{ open: pickerExpanded.has(row.node.rel) }"
                />
                <i-codicon-folder class="dir-icon" />
                <span class="name">{{ row.node.name }}</span>
              </template>
              <template v-else>
                <i-codicon-file-code class="file-icon" />
                <span class="name">{{ row.node.name }}</span>
              </template>
            </button>
            <div v-if="pickerRows.length === 1" class="picker-empty">读取中…</div>
          </div>
        </div>
      </div>

      <div class="field">
        <label>描述</label>
        <textarea
          v-model="description"
          class="desc-input"
          rows="3"
          placeholder="一句话说明用途"
          spellcheck="false"
        />
      </div>

      <div class="field-grid">
        <div class="field">
          <label>许可证（license）</label>
          <AppInput v-model="license" placeholder="MIT" />
        </div>
        <div class="field">
          <label>主页（homepage）</label>
          <AppInput v-model="homepage" placeholder="https://…" />
        </div>
      </div>

      <div class="field">
        <label>反馈地址（supportURL）</label>
        <AppInput v-model="supportURL" placeholder="https://…" />
      </div>

      <div class="field">
        <label>权限（permissions）</label>
        <div class="chip-editor">
          <span v-for="p in permissions" :key="p" class="tag-chip perm">
            {{ p }}
            <button class="tag-x" :title="`移除 ${p}`" @click="permissions = permissions.filter((x) => x !== p)">
              <i-codicon-close />
            </button>
          </span>
          <input
            v-model="permInput"
            class="tag-input"
            placeholder="输入权限后回车（如 net / fs / command / java）"
            spellcheck="false"
            @keydown.enter.prevent="addPermission"
          />
        </div>
        <span class="hint">仅声明受控 API 所需的最小权限；未声明的能力不可调用。</span>
      </div>

      <div class="field">
        <label>关键词（keywords）</label>
        <div class="chip-editor">
          <span v-for="k in keywords" :key="k" class="tag-chip">
            #{{ k }}
            <button class="tag-x" :title="`移除 ${k}`" @click="keywords = keywords.filter((x) => x !== k)">
              <i-codicon-close />
            </button>
          </span>
          <input
            v-model="kwInput"
            class="tag-input"
            placeholder="输入关键词后回车（用于市场检索）"
            spellcheck="false"
            @keydown.enter.prevent="addKeyword"
          />
        </div>
      </div>

      <div class="field">
        <label>依赖（dependencies）</label>
        <table v-if="depRows.length > 0" class="map-table">
          <thead>
            <tr>
              <th>包 ID</th>
              <th>版本范围</th>
              <th class="col-x" />
            </tr>
          </thead>
          <tbody>
            <tr v-for="(r, i) in depRows" :key="i">
              <td><input v-model="r.name" class="mono" spellcheck="false" /></td>
              <td><input v-model="r.range" class="mono" placeholder="^1.0.0" spellcheck="false" /></td>
              <td class="col-x">
                <button class="tag-x" title="移除" @click="depRows.splice(i, 1)">
                  <i-codicon-close />
                </button>
              </td>
            </tr>
          </tbody>
        </table>
        <button class="add-row" type="button" @click="depRows.push({ name: '', range: '' })">
          <i-codicon-add />
          添加依赖
        </button>
        <span class="hint">依赖其他包时填写 package_id 与 npm 语义版本范围（如 ^1.2.0）。</span>
      </div>

      <div class="field">
        <label>引擎约束（engines）</label>
        <table v-if="engineRows.length > 0" class="map-table">
          <thead>
            <tr>
              <th>引擎</th>
              <th>版本范围</th>
              <th class="col-x" />
            </tr>
          </thead>
          <tbody>
            <tr v-for="(r, i) in engineRows" :key="i">
              <td><input v-model="r.name" class="mono" placeholder="neomacros" spellcheck="false" /></td>
              <td><input v-model="r.range" class="mono" placeholder=">=0.9.0" spellcheck="false" /></td>
              <td class="col-x">
                <button class="tag-x" title="移除" @click="engineRows.splice(i, 1)">
                  <i-codicon-close />
                </button>
              </td>
            </tr>
          </tbody>
        </table>
        <button class="add-row" type="button" @click="engineRows.push({ name: '', range: '' })">
          <i-codicon-add />
          添加引擎约束
        </button>
      </div>

      <p class="hint">其余清单字段（扩展键）在保存时原样保留，也可直接打开 {{ MANIFEST_JSON }} 编辑。</p>
    </template>
    <p v-if="serverError" class="error-text">{{ serverError }}</p>
    <template #footer>
      <AppButton variant="ghost" @click="emit('close')">取消</AppButton>
      <AppButton variant="primary" :disabled="!canSave" @click="save">
        {{ saving ? '保存中…' : '保存' }}
      </AppButton>
    </template>
  </AppModal>
</template>

<style scoped>
.field {
  margin-bottom: 12px;
}

.field-grid {
  display: flex;
  gap: 10px;
}

.field-grid .field {
  flex: 1;
  min-width: 0;
}

.field label {
  display: block;
  font-size: 12px;
  color: var(--text-2);
  margin-bottom: 4px;
}

.identity-banner {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 9px 11px;
  margin-bottom: 12px;
  border-radius: var(--radius-sm);
  background: var(--bg-app);
  border: 1px solid var(--border);
}

.id-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
}

.id-label {
  color: var(--text-3);
}

.id-val {
  font-family: var(--font-mono);
  color: var(--text-2);
}

textarea.desc-input {
  resize: vertical;
  min-height: 56px;
  font-size: 12.5px;
  line-height: 1.5;
}

.hint {
  font-size: 11px;
  color: var(--text-3);
  margin: 8px 0 0;
}

.field .hint {
  margin-top: 4px;
}

.error-text {
  font-size: 12px;
  color: var(--danger);
  margin: 8px 0 0;
}

.legacy-box {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  font-size: 12.5px;
  line-height: 1.6;
  background: color-mix(in srgb, var(--warning) 12%, transparent);
  border: 1px solid color-mix(in srgb, var(--warning) 35%, transparent);
}

.legacy-box svg {
  width: 15px;
  height: 15px;
  color: var(--warning);
  flex: none;
  margin-top: 2px;
}

.legacy-box p {
  margin: 4px 0 0;
  color: var(--text-2);
}

.mono {
  font-family: var(--font-mono);
}

/* ---- 标签编辑 ---- */

.chip-editor {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
  padding: 5px 7px;
  background: var(--bg-elevated);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
}

.tag-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border-radius: 999px;
  font-size: 11px;
  font-family: var(--font-mono);
  background: color-mix(in srgb, var(--accent) 12%, transparent);
  color: var(--text-1);
}

.tag-chip.perm {
  background: color-mix(in srgb, var(--warning) 14%, transparent);
}

.tag-x {
  display: inline-flex;
  align-items: center;
  color: var(--text-3);
  background: transparent;
  padding: 1px;
  border-radius: var(--radius-sm);
}

.tag-x svg {
  width: 10px;
  height: 10px;
}

.tag-x:hover {
  color: var(--danger);
}

.tag-input {
  flex: 1;
  min-width: 140px;
  background: transparent;
  border: none;
  outline: none;
  font-size: 12px;
  color: var(--text-1);
}

/* ---- 映射表格 ---- */

.map-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
  margin-bottom: 6px;
}

.map-table th {
  text-align: left;
  font-weight: 500;
  font-size: 11px;
  color: var(--text-3);
  padding: 3px 6px 3px 0;
}

.map-table td {
  padding: 2px 6px 2px 0;
}

.map-table input {
  width: 100%;
  font-size: 12px;
  padding: 3px 6px;
}

.map-table .tag-x svg {
  width: 11px;
  height: 11px;
}

.col-x {
  width: 24px;
  text-align: center;
}

.add-row {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  color: var(--accent);
  background: transparent;
  padding: 3px 4px;
}

.add-row svg {
  width: 12px;
  height: 12px;
}

.add-row:hover {
  text-decoration: underline;
}

/* ---- 入口树选择 ---- */

.picker {
  position: relative;
}

.picker-toggle {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 4px 8px;
  background: var(--bg-elevated);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  text-align: left;
  transition: border-color var(--dur) var(--ease);
}

.picker-toggle:hover {
  border-color: var(--text-3);
}

.picker-toggle:focus-visible {
  border-color: var(--focus);
}

.picker-icon {
  flex: none;
  width: 14px;
  height: 14px;
  color: var(--text-2);
}

.picker-value {
  flex: 1;
  min-width: 0;
  font-size: 12.5px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.picker-value.placeholder {
  color: var(--text-1);
}

.def-tag {
  flex: none;
  font-size: 10px;
  line-height: 1;
  padding: 2px 5px;
  border-radius: var(--radius-sm);
  background: var(--control);
  color: var(--text-3);
}

.chevron {
  flex: none;
  width: 12px;
  height: 12px;
  color: var(--text-3);
  transition: transform var(--dur) var(--ease);
}

.chevron.open {
  transform: rotate(90deg);
}

/* 下拉面板：悬浮层底 + 允许的投影 */
.picker-menu {
  position: absolute;
  top: calc(100% + 4px);
  left: 0;
  right: 0;
  max-height: 240px;
  overflow-y: auto;
  padding: 4px;
  background: var(--bg-elevated-2);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
  z-index: 10;
}

.picker-row {
  display: flex;
  align-items: center;
  gap: 5px;
  width: 100%;
  padding: 3px 6px;
  border-radius: var(--radius-sm);
  text-align: left;
  font-size: 12px;
  color: var(--text-1);
}

.picker-row:hover {
  background: var(--hover);
}

.picker-row.selected {
  background: var(--selected);
}

.picker-row.disabled {
  opacity: 0.4;
}

.picker-row .name {
  flex: 1;
  min-width: 0;
  font-family: var(--font-mono);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.row-icon,
.dir-icon,
.file-icon {
  flex: none;
  width: 14px;
  height: 14px;
}

.dir-icon {
  color: var(--accent);
}

.file-icon {
  color: var(--text-2);
}

.picker-row .file-icon {
  margin-left: 17px;
}

.picker-empty {
  padding: 8px;
  font-size: 11px;
  color: var(--text-3);
  text-align: center;
}
</style>
