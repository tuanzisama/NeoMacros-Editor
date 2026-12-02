<script setup lang="ts">
/**
 * 安装 / 更新确认弹窗：
 * - 明示来源、目标分类、package_id、版本、SHA-256 与权限风险（绝不静默写 core.trust）；
 * - 初次安装默认勾选「安装后立即启用」，更新时保留现有启停与键位；
 * - 遇到 409 package_conflict 仅提供「覆盖安装 / 取消」；
 * - 遇到 409 local_modified 列出被修改文件，允许跳编辑器备份或勾选强制覆盖。
 */
import { computed, ref } from 'vue'
import { CATEGORY_LABELS } from '@/types/api'
import type { MacroCategory } from '@/types/api'
import { describePermission, type MarketplaceConflictPayload } from '@/types/marketplace'
import { marketplaceConflictFrom } from '@/api/marketplace'
import { runInstall } from '@/stores/marketplace'
import { openFile } from '@/stores/editor'
import { focusEditor, notify } from '@/stores/workspace'
import AppModal from '@/components/ui/AppModal.vue'
import AppIcon from '@/components/ui/AppIcon.vue'
import AppCheckbox from '@/components/ui/AppCheckbox.vue'

export interface InstallIntent {
  sourceId: string
  sourceName: string
  scriptId: string
  title: string
  category: MacroCategory
  version: string
  sha256: string
  permissions: string[]
  isUpdate: boolean
  compatibility?: string
  compatibilityReason?: string
}

const props = defineProps<{ intent: InstallIntent }>()
const emit = defineEmits<{ close: []; done: [] }>()

const enableAfter = ref(true)
const submitting = ref(false)
const errorText = ref('')
const conflict = ref<MarketplaceConflictPayload | null>(null)
const confirmForce = ref(false)

const permissionItems = computed(() =>
  props.intent.permissions.map((p) => ({ key: p, ...describePermission(p) })),
)

const modalTitle = computed(() => (props.intent.isUpdate ? '确认更新脚本' : '确认安装脚本'))

const canConfirm = computed(() => {
  if (submitting.value) return false
  if (conflict.value?.reason === 'local_modified') return confirmForce.value
  return true
})

async function submit(options?: { overwrite?: boolean; force?: boolean }): Promise<void> {
  submitting.value = true
  errorText.value = ''
  try {
    const res = await runInstall({
      sourceId: props.intent.sourceId,
      scriptId: props.intent.scriptId,
      version: props.intent.version,
      enabled: props.intent.isUpdate ? undefined : enableAfter.value,
      overwrite: options?.overwrite ?? conflict.value?.reason === 'package_conflict',
      force: options?.force ?? (conflict.value?.reason === 'local_modified' && confirmForce.value),
    })
    const trustNote = res.requiresTrust ? '（含高危权限，运行前需在游戏内确认授权）' : ''
    notify(
      `${props.intent.isUpdate ? '已更新' : '已安装'} ${res.record.packageId} v${res.record.installedVersion}${trustNote}`,
      'success',
    )
    emit('done')
    emit('close')
  } catch (e) {
    const parsed = marketplaceConflictFrom(e)
    if (parsed) {
      conflict.value = parsed
      confirmForce.value = false
    } else {
      errorText.value = e instanceof Error ? e.message : String(e)
    }
  } finally {
    submitting.value = false
  }
}

async function inspectModifiedFile(relPath: string): Promise<void> {
  const macroId = conflict.value?.existingMacroId
  if (!macroId) return
  emit('close')
  focusEditor(macroId)
  await openFile(`${macroId}/${relPath}`, macroId)
}
</script>

<template>
  <AppModal :title="modalTitle" :width="520" @close="emit('close')">
    <div class="summary-box">
      <div class="kv-row">
        <span class="k">脚本</span>
        <span class="v"><strong>{{ intent.title }}</strong> <span class="mono dim">v{{ intent.version }}</span></span>
      </div>
      <div class="kv-row">
        <span class="k">package_id</span>
        <code class="v mono">{{ intent.scriptId }}</code>
      </div>
      <div class="kv-row">
        <span class="k">来源 / 目录</span>
        <span class="v">{{ intent.sourceName }} · <code class="mono">{{ intent.category }}/{{ intent.scriptId }}/</code> ({{ CATEGORY_LABELS[intent.category] }})</span>
      </div>
      <div v-if="intent.sha256" class="kv-row">
        <span class="k">SHA-256</span>
        <code class="v mono sha" :title="intent.sha256">{{ intent.sha256 }}</code>
      </div>
    </div>

    <div
      v-if="intent.compatibility === 'incompatible_mc' || intent.compatibility === 'incompatible_mod'"
      class="alert warn"
    >
      <AppIcon name="warn" :size="15" />
      <span>兼容性警告：{{ intent.compatibilityReason || '当前游戏或 Mod 版本不在声明的兼容范围内。' }}</span>
    </div>

    <div class="perm-section">
      <h4>权限声明</h4>
      <template v-if="permissionItems.length > 0">
        <ul class="perm-list">
          <li v-for="p in permissionItems" :key="p.key" class="perm-item" :class="p.risk">
            <AppIcon name="shield" :size="14" />
            <div>
              <div class="perm-name">{{ p.label }}</div>
              <div class="perm-desc">{{ p.summary }}</div>
            </div>
          </li>
        </ul>
        <p class="hint">
          安全说明：从市场安装不会自动授予高危权限；脚本首次调用受控 API 时仍会触发游戏内内容哈希信任弹窗。
        </p>
      </template>
      <div v-else class="safe-box">
        <AppIcon name="check" :size="14" />
        <span>此脚本未声明任何高危权限（fs / net / command / java / packet）。</span>
      </div>
    </div>

    <div v-if="!intent.isUpdate && !conflict" class="opt-row">
      <AppCheckbox v-model="enableAfter" />
      <span class="opt-label" @click="enableAfter = !enableAfter">安装后立即启用</span>
    </div>
    <p v-else-if="intent.isUpdate && !conflict" class="hint">
      更新过程将保留当前宏的启用状态与键位绑定。
    </p>

    <div v-if="conflict?.reason === 'package_conflict'" class="alert danger">
      <AppIcon name="warn" :size="15" />
      <div class="conflict-body">
        <strong>本地已存在同身份宏（{{ conflict.existingMacroId }}）</strong>
        <p>该目录不是由当前市场包托管。因为目录名固定等于 <code>package_id</code>，只能选择覆盖安装或取消。</p>
      </div>
    </div>

    <div v-if="conflict?.reason === 'local_modified'" class="alert warn">
      <AppIcon name="warn" :size="15" />
      <div class="conflict-body">
        <strong>检测到本地文件已被修改</strong>
        <p>以下文件与上次市场安装的 SHA-256 不一致，直接更新会覆盖你的改动：</p>
        <ul class="mod-files">
          <li v-for="f in conflict.modifiedFiles" :key="f">
            <code class="mono">{{ f }}</code>
            <button class="link-btn" type="button" @click="inspectModifiedFile(f)">在编辑器中查看</button>
          </li>
        </ul>
        <label class="force-row">
          <AppCheckbox v-model="confirmForce" />
          <span>我已确认或备份改动，强制覆盖更新</span>
        </label>
      </div>
    </div>

    <p v-if="errorText" class="error-text">{{ errorText }}</p>

    <template #footer>
      <button class="btn btn-ghost" @click="emit('close')">取消</button>
      <button
        v-if="conflict?.reason === 'package_conflict'"
        class="btn btn-danger"
        :disabled="submitting"
        @click="submit({ overwrite: true })"
      >
        {{ submitting ? '覆盖安装中…' : '覆盖安装' }}
      </button>
      <button
        v-else-if="conflict?.reason === 'local_modified'"
        class="btn btn-danger"
        :disabled="!canConfirm"
        @click="submit({ force: true })"
      >
        {{ submitting ? '更新中…' : '强制覆盖更新' }}
      </button>
      <button v-else class="btn btn-primary" :disabled="!canConfirm" @click="submit()">
        {{ submitting ? (intent.isUpdate ? '更新中…' : '安装中…') : intent.isUpdate ? '确认更新' : '确认安装' }}
      </button>
    </template>
  </AppModal>
</template>

<style scoped>
.summary-box {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  border-radius: var(--radius-md);
  background: var(--bg-app);
  border: 1px solid var(--border);
  margin-bottom: 12px;
}

.kv-row {
  display: flex;
  align-items: baseline;
  gap: 10px;
  font-size: 12.5px;
}

.kv-row .k {
  width: 82px;
  flex: none;
  color: var(--text-3);
}

.kv-row .v {
  flex: 1;
  min-width: 0;
  color: var(--text-1);
  word-break: break-all;
}

.sha {
  font-size: 11px;
  color: var(--text-2);
}

.dim {
  color: var(--text-3);
}

.perm-section {
  margin-bottom: 12px;
}

.perm-section h4 {
  margin: 0 0 8px;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text-2);
}

.perm-list {
  list-style: none;
  margin: 0 0 8px;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.perm-item {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 8px 10px;
  border-radius: var(--radius-md);
  background: color-mix(in srgb, var(--warning) 10%, transparent);
  border: 1px solid color-mix(in srgb, var(--warning) 30%, transparent);
}

.perm-item.high {
  background: color-mix(in srgb, var(--danger) 10%, transparent);
  border-color: color-mix(in srgb, var(--danger) 35%, transparent);
}

.perm-item svg {
  flex: none;
  margin-top: 2px;
  color: var(--warning);
}

.perm-item.high svg {
  color: var(--danger);
}

.perm-name {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text-1);
}

.perm-desc {
  font-size: 11.5px;
  color: var(--text-2);
  margin-top: 2px;
}

.safe-box {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border-radius: var(--radius-md);
  font-size: 12.5px;
  color: var(--success);
  background: color-mix(in srgb, var(--success) 10%, transparent);
}

.opt-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 6px;
}

.opt-label {
  font-size: 13px;
  cursor: pointer;
}

.alert {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 12px;
  border-radius: var(--radius-md);
  margin-bottom: 12px;
  font-size: 12.5px;
  line-height: 1.5;
}

.alert.warn {
  color: var(--text-1);
  background: color-mix(in srgb, var(--warning) 14%, transparent);
  border: 1px solid color-mix(in srgb, var(--warning) 40%, transparent);
}

.alert.warn > svg {
  color: var(--warning);
  flex: none;
  margin-top: 2px;
}

.alert.danger {
  color: var(--text-1);
  background: color-mix(in srgb, var(--danger) 14%, transparent);
  border: 1px solid color-mix(in srgb, var(--danger) 40%, transparent);
}

.alert.danger > svg {
  color: var(--danger);
  flex: none;
  margin-top: 2px;
}

.conflict-body {
  flex: 1;
  min-width: 0;
}

.conflict-body p {
  margin: 4px 0 0;
  color: var(--text-2);
}

.mod-files {
  margin: 8px 0;
  padding-left: 16px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.mod-files li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.link-btn {
  color: var(--accent);
  font-size: 12px;
  background: transparent;
  padding: 2px 4px;
}

.link-btn:hover {
  text-decoration: underline;
}

.force-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
  cursor: pointer;
}
</style>
