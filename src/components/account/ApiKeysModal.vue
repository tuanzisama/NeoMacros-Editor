<script setup lang="ts">
/**
 * 「我的 API keys」（E-R-2）：创建 / 复制 / 撤销。
 * key 只显示一次：创建响应的全文展示一次并提示复制保存；list 契约只有 start/prefix
 * （服务端强制不回全文），列表页只显示掩码。
 */
import { onMounted, ref } from 'vue'
import { apiKeysCreate, apiKeysDelete, apiKeysList } from '@/api/registry'
import { account } from '@/stores/account'
import { notify } from '@/stores/workspace'
import type { RegistryApiKey } from '@/types/registry'
import AppModal from '@/components/ui/AppModal.vue'
import AppButton from '@/components/ui/AppButton.vue'
import AppInput from '@/components/ui/AppInput.vue'

const emit = defineEmits<{ close: [] }>()

const keys = ref<RegistryApiKey[]>([])
const loading = ref(false)
const listError = ref('')
const newName = ref('editor')
const creating = ref(false)
const createError = ref('')

/** 创建成功后的一次性全文（null = 无待展示 key） */
const freshKey = ref<{ key: string; id: string; name: string | null } | null>(null)
const copied = ref(false)

async function load(): Promise<void> {
  loading.value = true
  listError.value = ''
  try {
    keys.value = await apiKeysList()
  } catch (e) {
    listError.value = e instanceof Error ? e.message : String(e)
  } finally {
    loading.value = false
  }
}

async function create(): Promise<void> {
  if (creating.value) return
  creating.value = true
  createError.value = ''
  try {
    const created = await apiKeysCreate(newName.value.trim() || 'editor')
    // key 全文只在此处出现一次：交由 freshKey 卡片展示 + 复制，随后不可再取回
    freshKey.value = { key: created.key, id: created.id, name: created.name }
    newName.value = 'editor'
    await load()
  } catch (e) {
    createError.value = e instanceof Error ? e.message : String(e)
  } finally {
    creating.value = false
  }
}

async function copyFresh(): Promise<void> {
  if (!freshKey.value) return
  try {
    await navigator.clipboard.writeText(freshKey.value.key)
    copied.value = true
    setTimeout(() => (copied.value = false), 1500)
  } catch {
    notify('复制失败（剪贴板权限）', 'warning')
  }
}

function dismissFresh(): void {
  // 用户确认已保存后才丢弃全文；丢弃后服务端与本地都不再有全文副本
  freshKey.value = null
}

async function revoke(k: RegistryApiKey): Promise<void> {
  try {
    await apiKeysDelete(k.id)
    await load()
    notify(`已撤销 key ${k.name ?? k.id}`, 'success')
  } catch (e) {
    notify(e instanceof Error ? e.message : String(e), 'error')
  }
}

/** 掩码展示：list 契约只有 start/prefix（服务端根本不回全文 key），前端只显示掩码 */
function masked(k: RegistryApiKey): string {
  const start = k.start ?? k.prefix ?? ''
  return start ? `${start}${'•'.repeat(8)}` : '••••••••••••'
}

function fmtDate(iso?: string): string {
  if (!iso) return ''
  return iso.slice(0, 10)
}

onMounted(load)
</script>

<template>
  <AppModal title="我的 API keys" :width="520" @close="emit('close')">
    <p class="page-hint">
      API key 用于 editor 数据面（发布、我的包）与「给市场源用的下载 token」。
      <template v-if="account.user">当前账号：<strong>@{{ account.user.username }}</strong></template>
    </p>

    <!-- 一次性全文卡片 -->
    <div v-if="freshKey" class="fresh-key">
      <div class="fresh-head">
        <i-codicon-check />
        <strong>key 已创建（{{ freshKey.name ?? '未命名' }}）——仅此一次展示，请立即复制保存</strong>
      </div>
      <div class="fresh-body">
        <code class="mono">{{ freshKey.key }}</code>
        <AppButton variant="primary" class="sm" @click="copyFresh">
          <i-codicon-check v-if="copied" />
          <i-codicon-copy v-else />
          {{ copied ? '已复制' : '复制' }}
        </AppButton>
      </div>
      <AppButton variant="ghost" class="sm" @click="dismissFresh">我已保存，关闭</AppButton>
    </div>

    <!-- 创建表单 -->
    <div class="create-row">
      <AppInput v-model="newName" class="grow" placeholder="key 名称（如 editor）" @keydown.enter="create" />
      <AppButton variant="primary" :disabled="creating" @click="create">
        <i-codicon-add />
        {{ creating ? '创建中…' : '创建 key' }}
      </AppButton>
    </div>
    <p v-if="createError" class="error-text">{{ createError }}</p>

    <!-- 列表 -->
    <div class="keys-list">
      <div v-if="loading" class="dim">读取中…</div>
      <div v-else-if="listError" class="error-text">{{ listError }}</div>
      <div v-else-if="keys.length === 0" class="dim">还没有 API key。</div>
      <template v-else>
        <div v-for="k in keys" :key="k.id" class="key-row">
          <i-codicon-key class="key-icon" />
          <span class="key-name">{{ k.name ?? '未命名' }}</span>
          <code class="key-mask mono" :title="masked(k)">{{ masked(k) }}</code>
          <span class="key-date mono">{{ fmtDate(k.createdAt) }}</span>
          <AppButton variant="ghost" class="sm danger-txt" @click="revoke(k)">
            <i-codicon-trash />
            撤销
          </AppButton>
        </div>
      </template>
    </div>
    <p class="page-hint">撤销 editor 正在使用的 key 会导致 registry 数据面 401（下次请求会弹出重新登录）。</p>

    <template #footer>
      <AppButton variant="ghost" @click="emit('close')">关闭</AppButton>
    </template>
  </AppModal>
</template>

<style scoped>
.mono {
  font-family: var(--font-mono);
}

.page-hint {
  margin: 0 0 12px;
  font-size: 11.5px;
  color: var(--text-3);
  line-height: 1.7;
}

.fresh-key {
  border: 1px solid color-mix(in srgb, var(--success) 40%, transparent);
  background: color-mix(in srgb, var(--success) 8%, transparent);
  border-radius: var(--radius-sm);
  padding: 10px 12px;
  margin-bottom: 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.fresh-head {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--success);
}

.fresh-head svg {
  width: 14px;
  height: 14px;
  flex: none;
}

.fresh-body {
  display: flex;
  align-items: center;
  gap: 8px;
}

.fresh-body code {
  flex: 1;
  padding: 6px 8px;
  border-radius: var(--radius-sm);
  background: var(--bg-app);
  font-size: 11px;
  word-break: break-all;
  user-select: text;
}

.create-row {
  display: flex;
  gap: 8px;
  margin-bottom: 6px;
}

.grow {
  flex: 1;
  min-width: 0;
}

.error-text {
  margin: 4px 0;
  font-size: 12px;
  color: var(--danger);
}

.keys-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 10px;
}

.key-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 7px 10px;
  border-radius: var(--radius-sm);
  background: var(--bg-app);
  border: 1px solid var(--border);
  font-size: 12px;
}

.key-icon {
  width: 13px;
  height: 13px;
  color: var(--text-3);
  flex: none;
}

.key-name {
  font-weight: 600;
  color: var(--text-1);
}

.key-mask {
  color: var(--text-3);
  font-size: 11px;
  overflow: hidden;
  text-overflow: ellipsis;
}

.key-date {
  margin-left: auto;
  color: var(--text-3);
  font-size: 11px;
  flex: none;
}

.danger-txt:hover:not(:disabled) {
  color: var(--danger);
}

.dim {
  font-size: 12px;
  color: var(--text-3);
}

/* AppButton 内图标：14px（按钮档） */
.app-btn svg {
  width: 14px;
  height: 14px;
}

/* AppButton 紧凑档（行内小按钮） */
.sm {
  height: 22px;
  padding: 0 8px;
  font-size: 11.5px;
}
</style>
