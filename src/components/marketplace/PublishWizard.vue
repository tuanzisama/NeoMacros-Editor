<script setup lang="ts">
/**
 * 发布向导六步（E-R-3，§10.2）：
 * ① 选本地包 → ② mod publish/status 前置检查 → ③ changelog/visibility（visibility 仅
 * registry-info.capabilities.privatePackages=true 才显示；版本号读清单不可改）→
 * ④ mod publish/pack（sha256/size/文件数展示）→ ⑤ 直连 registry PUT /packages/:id
 * （Bearer；409 version_conflict 明确文案）→ ⑥ 成功页 + 触发 mod 源刷新。
 * 未登录先弹登录（requireSignIn 续跑）。
 */
import { computed, onMounted, ref } from 'vue'
import { macros, refresh as refreshMacros } from '@/stores/macros'
import { marketplace, refreshAllSources } from '@/stores/marketplace'
import { notify } from '@/stores/workspace'
import { account, requireSignIn, USERNAME_RE } from '@/stores/account'
import { publishStatus, publishPack } from '@/api/marketplace'
import { readFile } from '@/api/endpoints'
import { fetchRegistryInfo, publishPackage, isVersionConflict, registryConfig } from '@/api/registry'
import type { PublishStatusResponse, PublishPackResult } from '@/types/marketplace'
import type { RegistryInfo } from '@/types/registry'
import AppModal from '@/components/ui/AppModal.vue'
import AppButton from '@/components/ui/AppButton.vue'
import AppInput from '@/components/ui/AppInput.vue'
import AppCheckbox from '@/components/ui/AppCheckbox.vue'

const emit = defineEmits<{ close: [] }>()

type Step = 1 | 2 | 3 | 4 | 5 | 6
const step = ref<Step>(1)

const STEPS = ['选择包', '前置检查', '填写', '打包', '上传', '完成']

const selectedId = ref('')
const status = ref<PublishStatusResponse | null>(null)
const registryInfo = ref<RegistryInfo | null>(null)
const infoError = ref('')
const changelog = ref('')
const privateVisibility = ref(false)
const visibility = ref<'public' | 'private'>('public')
const packed = ref<PublishPackResult | null>(null)
const tarballBlob = ref<Blob | null>(null)
const published = ref<{ id: string; version: string } | null>(null)
const busy = ref(false)
const error = ref('')

const allowPrivate = computed(() => registryInfo.value?.capabilities.privatePackages === true)

/** 本地包列表（排除待迁移 compat != ok） */
const candidates = computed(() =>
  macros.macros
    .filter((m) => m.compat === 'ok')
    .map((m) => {
      const installed = marketplace.installed.find((r) => r.macroId === m.id || r.packageId === m.packageId)
      return {
        id: m.packageId ?? m.id,
        macroId: m.id,
        version: m.version,
        author: m.author,
        fromMarketplace: Boolean(installed),
        locallyModified: installed?.locallyModified ?? false,
      }
    }),
)

const authorSegmentOk = computed(() => {
  const author = selectedId.value.split('.')[0] ?? ''
  return USERNAME_RE.test(author)
})

/** 发布归属：author 段应等于登录 username（服务端 403 namespace_mismatch 兜底） */
const namespaceHint = computed(() => {
  const user = account.user?.username ?? ''
  if (!user) return ''
  const author = selectedId.value.split('.')[0] ?? ''
  return author && author !== user
    ? `包的 author 段是 ${author}，与当前账号 @${user} 不同——registry 将拒绝发布（403 namespace_mismatch）`
    : ''
})

function fmtBytes(n: number): string {
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MiB`
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KiB`
  return `${n} B`
}

function pick(id: string): void {
  selectedId.value = id
  status.value = null
  packed.value = null
  error.value = ''
}

/* ---- 步骤推进 ---- */

async function toStatus(): Promise<void> {
  if (!selectedId.value || busy.value) return
  step.value = 2
  busy.value = true
  error.value = ''
  try {
    const [st, info] = await Promise.all([
      publishStatus(selectedId.value),
      fetchRegistryInfo().catch((e) => {
        infoError.value = e instanceof Error ? e.message : String(e)
        return null
      }),
    ])
    status.value = st
    registryInfo.value = info
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    busy.value = false
  }
}

function toFill(): void {
  if (!status.value?.ok) return
  visibility.value = 'public'
  step.value = 3
}

async function toPack(): Promise<void> {
  if (busy.value) return
  step.value = 4
  busy.value = true
  error.value = ''
  try {
    const result = await publishPack(selectedId.value)
    packed.value = result
    tarballBlob.value = new Blob([result.bytes], { type: 'application/gzip' })
    // X-Neo-Manifest 缺失时回落文件 API（内容同源：mod 打包读取的就是这份清单）
    if (!result.manifest) {
      try {
        const file = await readFile(`${selectedId.value}/neomacro.json`)
        packed.value = { ...result, manifest: file.text }
      } catch {
        /* 上传步骤再报错 */
      }
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    busy.value = false
  }
}

async function toUpload(): Promise<void> {
  if (!packed.value || busy.value) return
  step.value = 5
  busy.value = true
  error.value = ''
  try {
    if (!packed.value.manifest) throw new Error('缺少 manifest（mod 打包响应缺失且本地读取失败），无法上传')
    const res = await publishPackage(selectedId.value, {
      manifest: packed.value.manifest,
      tarball: tarballBlob.value ?? new Blob([packed.value.bytes]),
      changelog: changelog.value.trim() || undefined,
      visibility: allowPrivate.value && privateVisibility.value ? 'private' : undefined,
    })
    published.value = { id: res.id, version: res.version }
    step.value = 6
  } catch (e) {
    if (isVersionConflict(e)) {
      error.value = '版本已存在且不可变，请升版本号（409 version_conflict：到清单表单修改 version 后重试）'
    } else {
      error.value = e instanceof Error ? e.message : String(e)
    }
  } finally {
    busy.value = false
  }
}

async function finish(): Promise<void> {
  // 发布成功 → 触发 mod 源刷新（现有 refresh 端点），「我的包」立即可见
  try {
    await refreshAllSources()
    notify('发布完成，市场源已刷新', 'success')
  } catch (e) {
    notify(`发布成功，但刷新市场源失败：${e instanceof Error ? e.message : String(e)}`, 'warning')
  }
  emit('close')
}

function openPackument(): void {
  if (published.value) {
    window.open(`${registryConfig.baseUrl}/packages/${published.value.id}`, '_blank', 'noopener')
  }
}

function goBack(): void {
  error.value = ''
  if (step.value === 2) step.value = 1
  else if (step.value === 3) step.value = 2
  else if (step.value === 4) step.value = 3
  else if (step.value === 5) step.value = 4
}

onMounted(() => {
  if (macros.macros.length === 0) void refreshMacros()
})

/** 发布入口已在 MarketplaceView 用 requireSignIn 包裹；这里只兜底（弹层直接打开的路径） */
requireSignIn()
</script>

<template>
  <AppModal title="发布到 registry" :width="640" @close="emit('close')">
    <!-- 步骤条 -->
    <ol class="stepper">
      <li
        v-for="(label, i) in STEPS"
        :key="label"
        class="step-chip"
        :class="{ active: step === i + 1, done: step > i + 1 }"
      >
        {{ i + 1 }}. {{ label }}
      </li>
    </ol>

    <!-- ① 选包 -->
    <div v-if="step === 1" class="pane">
      <p class="pane-hint">选择一个本地包（package_id 的 author 段即你的命名空间；待迁移的旧格式包不在列表中）。</p>
      <div class="pick-list">
        <div v-if="candidates.length === 0" class="dim">本地没有可发布的包模型宏（compat=ok）。</div>
        <button
          v-for="c in candidates"
          :key="c.macroId"
          class="pick-row"
          :class="{ active: selectedId === c.id }"
          @click="pick(c.id)"
        >
          <i-codicon-package />
          <span class="mono pick-id">{{ c.id }}</span>
          <span class="dim mono">v{{ c.version }}</span>
          <span v-if="c.locallyModified" class="chip warn" title="本地有未提交修改，打包将包含这些改动">本地已修改</span>
          <span v-else-if="c.fromMarketplace" class="chip">来自市场</span>
        </button>
      </div>
      <p v-if="selectedId && !authorSegmentOk" class="error-text">package_id 的 author 段不合法（应为 [a-z0-9_]）。</p>
      <p v-if="namespaceHint" class="warn-text">{{ namespaceHint }}</p>
    </div>

    <!-- ② 前置检查 -->
    <div v-else-if="step === 2" class="pane">
      <p class="pane-hint mono">{{ selectedId }}</p>
      <div v-if="busy" class="dim">检查中…（清单合法性、engines、依赖在 registry 上是否存在）</div>
      <template v-else-if="status">
        <div v-if="status.ok" class="ok-line">
          <i-codicon-check />
          前置检查通过
        </div>
        <ul v-else class="problem-list">
          <li v-for="(p, i) in status.problems" :key="i">
            <i-codicon-warning />
            <span class="mono">{{ p.code }}</span>
            <span class="grow">{{ p.message }}</span>
          </li>
        </ul>
        <dl v-if="status.manifest" class="kv">
          <span>版本（读清单，不可改）</span><span class="mono">v{{ status.manifest.version }}</span>
          <span>author</span><span class="mono">{{ status.manifest.author }}</span>
          <span v-if="Object.keys(status.manifest.dependencies ?? {}).length">依赖</span>
          <span v-if="Object.keys(status.manifest.dependencies ?? {}).length" class="mono">
            {{ Object.entries(status.manifest.dependencies ?? {}).map(([k, v]) => `${k}@${v}`).join(', ') }}
          </span>
        </dl>
        <p v-if="infoError" class="warn-text">registry 能力探测失败：{{ infoError }}</p>
      </template>
      <p v-else-if="error" class="error-text">{{ error }}</p>
    </div>

    <!-- ③ 填写 -->
    <div v-else-if="step === 3" class="pane">
      <label class="field">
        <span>版本号（读自清单，如需修改请到清单表单）</span>
        <AppInput class="mono" :model-value="`v${status?.manifest?.version ?? '?'}`" disabled />
      </label>
      <label class="field">
        <span>更新日志（可选）</span>
        <textarea v-model="changelog" rows="4" placeholder="这个版本改了什么…" spellcheck="false" />
      </label>
      <div v-if="allowPrivate" class="field">
        <span>可见性</span>
        <label class="check-row">
          <AppCheckbox v-model="privateVisibility" />
          <span>设为私有包（仅你的 API key 可见可装；本 registry 实例已开启私有能力）</span>
        </label>
      </div>
      <p v-else class="dim">当前 registry 实例未开启私有包能力（官方实例全公开），无需选择可见性。</p>
    </div>

    <!-- ④ 打包 -->
    <div v-else-if="step === 4" class="pane">
      <div v-if="busy" class="dim">打包中…（mod 以安装同款规则构建 .tar.gz）</div>
      <template v-else-if="packed">
        <div class="ok-line">
          <i-codicon-check />
          打包完成
        </div>
        <dl class="kv">
          <span>package_id</span><span class="mono">{{ packed.packageId }}</span>
          <span>版本</span><span class="mono">v{{ packed.version }}</span>
          <span>大小</span><span class="mono">{{ fmtBytes(packed.size) }}</span>
          <span>SHA-256</span><span class="mono sha">{{ packed.sha256 || '—' }}</span>
        </dl>
        <p class="dim">上传使用你登录时签发的 API key 直连 registry；mod 不经手账号凭据。</p>
      </template>
      <p v-else-if="error" class="error-text">{{ error }}</p>
    </div>

    <!-- ⑤ 上传 -->
    <div v-else-if="step === 5" class="pane">
      <div v-if="busy" class="dim">上传中…（PUT {{ registryConfig.baseUrl }}/packages/{{ selectedId }}）</div>
      <p v-else-if="error" class="error-text">{{ error }}</p>
      <template v-if="error && !busy">
        <AppButton variant="ghost" @click="goBack">返回重试</AppButton>
      </template>
    </div>

    <!-- ⑥ 成功 -->
    <div v-else class="pane success-pane">
      <div class="ok-line big">
        <i-codicon-check />
        发布成功
      </div>
      <dl v-if="published" class="kv">
        <span>包</span><span class="mono">{{ published.id }}</span>
        <span>版本</span><span class="mono">v{{ published.version }}</span>
      </dl>
      <div class="success-actions">
        <AppButton variant="ghost" @click="openPackument">
          <i-codicon-link-external />
          查看 packument
        </AppButton>
        <AppButton variant="primary" @click="finish">
          <i-codicon-refresh />
          完成并刷新市场源
        </AppButton>
      </div>
    </div>

    <!-- 底部推进按钮 -->
    <template v-if="step < 6" #footer>
      <AppButton v-if="step > 1" variant="ghost" :disabled="busy" @click="goBack">上一步</AppButton>
      <span class="spacer" />
      <AppButton v-if="step === 1" variant="primary" :disabled="!selectedId || !authorSegmentOk" @click="toStatus">
        下一步：前置检查
      </AppButton>
      <AppButton v-else-if="step === 2" variant="primary" :disabled="!status?.ok" @click="toFill">
        下一步：填写
      </AppButton>
      <AppButton v-else-if="step === 3" variant="primary" :disabled="busy" @click="toPack">下一步：打包</AppButton>
      <AppButton v-else-if="step === 4" variant="primary" :disabled="!packed" @click="toUpload">
        上传到 registry
      </AppButton>
    </template>
  </AppModal>
</template>

<style scoped>
.mono {
  font-family: var(--font-mono);
}

.stepper {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 0 0 14px;
  padding: 0;
  list-style: none;
}

.step-chip {
  padding: 3px 9px;
  border-radius: var(--radius-sm);
  font-size: 11px;
  background: var(--control);
  color: var(--text-3);
}

.step-chip.active {
  background: var(--accent);
  color: var(--on-accent);
  font-weight: 600;
}

.step-chip.done {
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 14%, transparent);
}

.pane {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 220px;
}

.pane-hint {
  margin: 0;
  font-size: 12px;
  color: var(--text-3);
  line-height: 1.7;
}

.pick-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 260px;
  overflow-y: auto;
}

.pick-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border);
  background: var(--bg-app);
  font-size: 12.5px;
  text-align: left;
  transition: border-color var(--dur) var(--ease), background var(--dur) var(--ease);
}

.pick-row svg {
  width: 14px;
  height: 14px;
  flex: none;
  color: var(--text-2);
}

.pick-row:hover {
  border-color: var(--border-strong);
  background: var(--hover);
}

.pick-row.active {
  border-color: var(--accent);
  background: var(--active);
}

.pick-id {
  color: var(--text-1);
}

.chip {
  padding: 1px 6px;
  border-radius: var(--radius-sm);
  font-size: 10.5px;
  background: var(--control);
  color: var(--text-2);
}

.chip.warn {
  color: var(--warning);
  background: color-mix(in srgb, var(--warning) 14%, transparent);
}

.dim {
  font-size: 12px;
  color: var(--text-3);
}

.error-text {
  margin: 0;
  font-size: 12px;
  color: var(--danger);
  word-break: break-word;
}

.warn-text {
  margin: 0;
  font-size: 12px;
  color: var(--warning);
}

.ok-line {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  color: var(--success);
  font-weight: 600;
}

.ok-line svg {
  width: 14px;
  height: 14px;
  flex: none;
}

.ok-line.big {
  font-size: 15px;
}

.ok-line.big svg {
  width: 16px;
  height: 16px;
}

.problem-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.problem-list li {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  font-size: 12px;
  padding: 6px 8px;
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--danger) 8%, transparent);
}

.problem-list li svg {
  width: 13px;
  height: 13px;
  color: var(--danger);
  flex: none;
  margin-top: 1px;
}

.problem-list .mono {
  color: var(--danger);
}

.problem-list .grow {
  flex: 1;
}

.kv {
  display: grid;
  grid-template-columns: 150px 1fr;
  gap: 4px 12px;
  font-size: 12px;
}

.kv > span:first-child {
  color: var(--text-3);
}

.kv .sha {
  word-break: break-all;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  color: var(--text-2);
}

.field textarea {
  resize: vertical;
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--text-1);
  background: var(--bg-elevated);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  padding: 3px 8px;
  outline: none;
}

.field textarea:focus-visible {
  border-color: var(--focus);
}

.check-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
}

.success-actions {
  display: flex;
  gap: 10px;
  margin-top: 6px;
}

/* AppButton 内图标：14px（按钮档） */
.app-btn svg {
  width: 14px;
  height: 14px;
}

.spacer {
  flex: 1;
}
</style>
