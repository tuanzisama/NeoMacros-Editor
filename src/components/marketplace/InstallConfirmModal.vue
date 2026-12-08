<script setup lang="ts">
/**
 * 安装 / 更新确认弹窗（D-14 依赖解析版）：
 * - 打开即 POST /marketplace/resolve 拿安装计划：依赖步骤表（复用/安装/替换徽标、
 *   版本、来源、大小）+ 权限并集 + 新来源同意勾选 + 计划警告/问题；
 * - 确认时回带 planId + installDependencies + acceptSources（旧版 mod 无 resolve
 *   端点时 404 → 直接按无依赖路径安装）；
 * - 明示来源、package_id、版本、SHA-256 与权限风险（绝不静默写 core.trust）；
 * - 遇到 409 package_conflict 仅提供「覆盖安装 / 取消」；
 * - 遇到 409 local_modified 列出被修改文件，允许跳编辑器备份或勾选强制覆盖。
 */
import { computed, onMounted, ref } from 'vue'
import { resolveMarketplace } from '@/api/marketplace'
import { describePermission, type MarketplaceConflictPayload, type ResolvePlan } from '@/types/marketplace'
import { marketplaceConflictFrom } from '@/api/marketplace'
import { runInstall } from '@/stores/marketplace'
import { openFile } from '@/stores/editor'
import { focusEditor, notify } from '@/stores/workspace'
import { ApiError } from '@/types/api'
import AppModal from '@/components/ui/AppModal.vue'
import AppButton from '@/components/ui/AppButton.vue'
import AppCheckbox from '@/components/ui/AppCheckbox.vue'

export interface InstallIntent {
  sourceId: string
  sourceName: string
  scriptId: string
  title: string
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

/* ---- 依赖解析计划 ---- */

const planLoading = ref(false)
const plan = ref<ResolvePlan | null>(null)
const planFailed = ref(false) // resolve 端点不可用（旧版 mod）→ 无依赖直装
const planError = ref('')
/** 用户同意引入的新来源 id */
const acceptedSources = ref(new Set<string>())
/** 是否一并安装计划中的依赖步骤 */
const installDeps = ref(true)

const hasDeps = computed(() => (plan.value?.steps.length ?? 0) > 0)

const planExpired = computed(() => {
  const exp = plan.value?.expiresAt
  return typeof exp === 'number' && exp > 0 && Date.now() > exp
})

const permissionItems = computed(() =>
  (plan.value ? plan.value.permissionUnion : props.intent.permissions).map((p) => ({
    key: p,
    ...describePermission(p),
  })),
)

const modalTitle = computed(() => (props.intent.isUpdate ? '确认更新脚本' : '确认安装脚本'))

const ACTION_LABELS: Record<string, string> = {
  satisfied: '复用',
  install: '安装',
  replace: '替换',
}

const ACTION_CLASS: Record<string, string> = {
  satisfied: 'ok',
  install: 'new',
  replace: 'warn',
}

function fmtBytes(n: number): string {
  if (!n || n <= 0) return '—'
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MiB`
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KiB`
  return `${n} B`
}

/** 勾选/取消一个待引入来源（AppCheckbox 回传布尔） */
function toggleSource(id: string, v: boolean): void {
  if (v) acceptedSources.value.add(id)
  else acceptedSources.value.delete(id)
}

async function loadPlan(): Promise<void> {
  planLoading.value = true
  planError.value = ''
  planFailed.value = false
  try {
    const res = await resolveMarketplace({
      sourceId: props.intent.sourceId,
      scriptId: props.intent.scriptId,
      version: props.intent.version,
    })
    plan.value = res
    acceptedSources.value = new Set()
  } catch (e) {
    plan.value = null
    if (e instanceof ApiError && e.status === 404) {
      // 旧版 mod 无 resolve：按无依赖路径直接安装
      planFailed.value = true
    } else {
      planError.value = e instanceof ApiError ? e.message || e.label : String(e)
    }
  } finally {
    planLoading.value = false
  }
}

onMounted(() => {
  void loadPlan()
})

const canConfirm = computed(() => {
  if (submitting.value || planLoading.value) return false
  if (conflict.value?.reason === 'local_modified') return confirmForce.value
  if (plan.value && !plan.value.ok) return false
  if (planExpired.value) return false
  // 计划引入了新来源时必须全部勾选同意
  if (plan.value && plan.value.newSources.length > 0) {
    if (plan.value.newSources.some((s) => !acceptedSources.value.has(s.id))) return false
  }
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
      planId: plan.value?.planId ?? undefined,
      installDependencies: plan.value ? installDeps.value : undefined,
      acceptSources:
        plan.value && plan.value.newSources.length > 0
          ? plan.value.newSources.filter((s) => acceptedSources.value.has(s.id)).map((s) => s.id)
          : undefined,
    })
    const depNote = res.dependencies && res.dependencies.length > 0 ? `（连同 ${res.dependencies.length} 个依赖）` : ''
    const trustNote = res.requiresTrust ? '（含高危权限，运行前需在游戏内确认授权）' : ''
    notify(
      `${props.intent.isUpdate ? '已更新' : '已安装'} ${res.record.packageId} v${res.record.installedVersion}${depNote}${trustNote}`,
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
  focusEditor()
  await openFile(`${macroId}/${relPath}`, macroId)
}
</script>

<template>
  <AppModal
    :title="modalTitle"
    size="lg"
    :description="`${intent.scriptId} · v${intent.version}`"
    :dismissible="!submitting"
    @close="emit('close')"
  >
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
        <span class="k">来源</span>
        <span class="v">{{ intent.sourceName }} · <code class="mono">{{ intent.scriptId }}/</code></span>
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
      <i-codicon-warning />
      <span>兼容性警告：{{ intent.compatibilityReason || '当前游戏或 Mod 版本不在声明的兼容范围内。' }}</span>
    </div>

    <!-- 依赖解析状态 -->
    <div v-if="planLoading" class="resolve-state">
      <i-codicon-refresh class="spin" />
      正在解析依赖…
    </div>
    <div v-else-if="planFailed" class="resolve-state dim">
      当前 mod 未提供依赖解析，将按无依赖方式安装。
    </div>
    <div v-else-if="planError" class="alert warn">
      <i-codicon-warning />
      <div>
        <span>依赖解析失败：{{ planError }}</span>
        <button class="link-btn" type="button" @click="loadPlan">重试</button>
      </div>
    </div>

    <!-- 依赖项区块 -->
    <div v-else-if="plan && hasDeps" class="deps-section">
      <h4>
        依赖项（{{ plan.steps.length }}）
        <span v-if="planExpired" class="expired-tag">计划已过期</span>
      </h4>
      <table class="dep-table">
        <thead>
          <tr>
            <th>包</th>
            <th>动作</th>
            <th>版本</th>
            <th>来源</th>
            <th>大小</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="s in plan.steps" :key="`${s.packageId}@${s.range}`" :title="`范围 ${s.range}（要求者：${s.requiredBy.join(', ')}）`">
            <td class="mono" :title="s.packageId">{{ s.title || s.packageId }}</td>
            <td>
              <span class="action-badge" :class="ACTION_CLASS[s.action]">{{ ACTION_LABELS[s.action] ?? s.action }}</span>
            </td>
            <td class="mono">
              <template v-if="s.action === 'replace'">
                <span class="dim">{{ s.installedVersion }} → </span>{{ s.version }}
              </template>
              <template v-else>{{ s.installedVersion ?? s.version }}</template>
            </td>
            <td class="dim">{{ s.sourceName }}</td>
            <td class="dim">{{ fmtBytes(s.size) }}</td>
          </tr>
        </tbody>
      </table>

      <label v-if="planExpired" class="retry-row">
        计划有效期已过，需重新解析后安装。
        <button class="link-btn" type="button" @click="loadPlan">重新解析</button>
      </label>
      <label v-else class="opt-row">
        <AppCheckbox v-model="installDeps" />
        <span class="opt-label" @click="installDeps = !installDeps">同时安装 / 更新上述依赖</span>
      </label>

      <div v-if="plan.newSources.length > 0" class="new-sources">
        <div class="ns-title">本计划将引入新的市场来源，需逐个同意：</div>
        <label v-for="s in plan.newSources" :key="s.id" class="ns-row">
          <AppCheckbox
            :model-value="acceptedSources.has(s.id)"
            @update:model-value="toggleSource(s.id, $event)"
          />
          <span class="ns-name">{{ s.name }}</span>
          <span v-if="s.url" class="mono dim ns-url" :title="s.url">{{ s.url }}</span>
        </label>
      </div>

      <ul v-if="plan.warnings.length > 0" class="plan-notes warn">
        <li v-for="(w, i) in plan.warnings" :key="i">{{ w.message }}</li>
      </ul>
    </div>

    <div class="perm-section">
      <h4>权限声明</h4>
      <template v-if="permissionItems.length > 0">
        <ul class="perm-list">
          <li v-for="p in permissionItems" :key="p.key" class="perm-item" :class="p.risk">
            <i-codicon-shield />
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
        <i-codicon-check />
        <span>此脚本{{ plan ? '与依赖均未' : '' }}声明任何高危权限（fs / net / command / java / packet）。</span>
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
      <i-codicon-warning />
      <div class="conflict-body">
        <strong>本地已存在同身份宏（{{ conflict.existingMacroId }}）</strong>
        <p>该目录不是由当前市场包托管。因为目录名固定等于 <code>package_id</code>，只能选择覆盖安装或取消。</p>
      </div>
    </div>

    <div v-if="conflict?.reason === 'local_modified'" class="alert warn">
      <i-codicon-warning />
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
      <AppButton variant="ghost" @click="emit('close')">取消</AppButton>
      <AppButton
        v-if="conflict?.reason === 'package_conflict'"
        variant="danger"
        :disabled="submitting"
        @click="submit({ overwrite: true })"
      >
        {{ submitting ? '覆盖安装中…' : '覆盖安装' }}
      </AppButton>
      <AppButton
        v-else-if="conflict?.reason === 'local_modified'"
        variant="danger"
        :disabled="!canConfirm"
        @click="submit({ force: true })"
      >
        {{ submitting ? '更新中…' : '强制覆盖更新' }}
      </AppButton>
      <AppButton v-else variant="primary" :disabled="!canConfirm" @click="submit()">
        {{ submitting ? (intent.isUpdate ? '更新中…' : '安装中…') : intent.isUpdate ? '确认更新' : '确认安装' }}
      </AppButton>
    </template>
  </AppModal>
</template>

<style scoped>
.mono {
  font-family: var(--font-mono);
}

.summary-box {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  border-radius: var(--radius-sm);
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

.resolve-state {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
  color: var(--text-2);
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  background: var(--bg-app);
  border: 1px solid var(--border);
  margin-bottom: 12px;
}

.resolve-state.dim {
  color: var(--text-3);
}

.resolve-state svg {
  width: 13px;
  height: 13px;
  flex: none;
}

.spin {
  animation: spin 1s linear infinite;
}

@keyframes spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}

.deps-section {
  margin-bottom: 12px;
}

.deps-section h4 {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 8px;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text-2);
}

.expired-tag {
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 400;
  color: var(--warning);
  background: color-mix(in srgb, var(--warning) 16%, transparent);
}

.dep-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
  margin-bottom: 8px;
}

.dep-table th {
  text-align: left;
  font-weight: 500;
  font-size: 11px;
  color: var(--text-3);
  padding: 3px 8px 3px 0;
  border-bottom: 1px solid var(--divider);
}

.dep-table td {
  padding: 5px 8px 5px 0;
  border-bottom: 1px solid var(--divider);
  vertical-align: middle;
}

.action-badge {
  display: inline-flex;
  padding: 1px 8px;
  border-radius: 999px;
  font-size: 11px;
}

.action-badge.ok {
  color: var(--success);
  background: color-mix(in srgb, var(--success) 14%, transparent);
}

.action-badge.new {
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 14%, transparent);
}

.action-badge.warn {
  color: var(--warning);
  background: color-mix(in srgb, var(--warning) 16%, transparent);
}

.retry-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--warning);
}

.new-sources {
  margin-top: 8px;
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--warning) 10%, transparent);
  border: 1px solid color-mix(in srgb, var(--warning) 30%, transparent);
}

.ns-title {
  font-size: 12px;
  color: var(--text-2);
  margin-bottom: 6px;
}

.ns-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  padding: 2px 0;
}

.ns-name {
  color: var(--text-1);
  flex: none;
}

.ns-url {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.plan-notes {
  margin: 8px 0 0;
  padding-left: 18px;
  font-size: 12px;
  color: var(--warning);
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
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--warning) 10%, transparent);
  border: 1px solid color-mix(in srgb, var(--warning) 30%, transparent);
}

.perm-item.high {
  background: color-mix(in srgb, var(--danger) 10%, transparent);
  border-color: color-mix(in srgb, var(--danger) 35%, transparent);
}

.perm-item svg {
  width: 14px;
  height: 14px;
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
  border-radius: var(--radius-sm);
  font-size: 12.5px;
  color: var(--success);
  background: color-mix(in srgb, var(--success) 10%, transparent);
}

.safe-box svg {
  width: 14px;
  height: 14px;
  flex: none;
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
  border-radius: var(--radius-sm);
  margin-bottom: 12px;
  font-size: 12.5px;
  line-height: 1.5;
}

.alert svg {
  width: 14px;
  height: 14px;
  flex: none;
  margin-top: 2px;
}

.alert.warn {
  color: var(--text-1);
  background: color-mix(in srgb, var(--warning) 14%, transparent);
  border: 1px solid color-mix(in srgb, var(--warning) 40%, transparent);
}

.alert.warn > svg {
  color: var(--warning);
}

.alert.danger {
  color: var(--text-1);
  background: color-mix(in srgb, var(--danger) 14%, transparent);
  border: 1px solid color-mix(in srgb, var(--danger) 40%, transparent);
}

.alert.danger > svg {
  color: var(--danger);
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

.hint {
  font-size: 11px;
  color: var(--text-3);
}

.error-text {
  margin: 8px 0 0;
  font-size: 12px;
  color: var(--danger);
}
</style>
