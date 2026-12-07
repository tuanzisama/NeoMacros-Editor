<script setup lang="ts">
/** 设置页：连接（地址/本机设备/服务端设备）+ 编辑器 + Registry 账号与实例 + 脚本市场 + 关于。 */
import { ref, computed, onMounted } from 'vue'
import { connection, connect as apiConnect, forgetDevice } from '@/stores/connection'
import { macros } from '@/stores/macros'
import { settings, resetSettings } from '@/stores/settings'
import { MONACO_LOCALES, LOCALE_LABELS } from '@/monaco/locale'
import { notify, backToExplorer, selectActivity } from '@/stores/workspace'
import { marketplace } from '@/stores/marketplace'
import { account, signOut, switchRegistryBase } from '@/stores/account'
import { fetchRegistryInfo, registryConfig } from '@/api/registry'
import { listDevices, revokeDevice } from '@/api/endpoints'
import type { DeviceRecord } from '@/types/api'
import type { RegistryInfo } from '@/types/registry'
import AppIcon from '@/components/ui/AppIcon.vue'
import AppSelect from '@/components/ui/AppSelect.vue'
import AppCheckbox from '@/components/ui/AppCheckbox.vue'

const hostInput = ref(connection.host)
const connecting = ref(false)

const devices = ref<DeviceRecord[] | null>(null)
const devicesError = ref('')

/* AppSelect 以字符串为值：联合/数字型设置经 computed 桥接 */
const theme = computed<string>({
  get: () => settings.theme,
  set: (v) => {
    settings.theme = v as typeof settings.theme
  },
})
const language = computed<string>({
  get: () => settings.language,
  set: (v) => {
    settings.language = v as typeof settings.language
  },
})
const tabSize = computed<string>({
  get: () => String(settings.tabSize),
  set: (v) => {
    settings.tabSize = Number(v)
  },
})

const THEME_OPTIONS = [
  { value: 'dark', label: '深色' },
  { value: 'light', label: '浅色' },
  { value: 'auto', label: '跟随系统' },
]
const TAB_OPTIONS = [
  { value: '2', label: '2' },
  { value: '4', label: '4' },
  { value: '8', label: '8' },
]
const LANGUAGE_OPTIONS = computed(() => [
  { value: 'auto', label: '自动识别' },
  ...MONACO_LOCALES.map((l) => ({ value: l, label: LOCALE_LABELS[l] })),
])

async function doConnect(): Promise<void> {
  connecting.value = true
  try {
    await apiConnect(hostInput.value.trim())
    notify(connection.status === 'online' ? '已连接' : connection.error || '未连接', connection.status === 'online' ? 'success' : 'error')
  } finally {
    connecting.value = false
  }
}

async function loadDevices(): Promise<void> {
  devicesError.value = ''
  devices.value = null
  try {
    devices.value = await listDevices()
  } catch (e) {
    devicesError.value = e instanceof Error ? e.message : String(e)
  }
}

async function forget(): Promise<void> {
  await forgetDevice()
  notify('已解除本机配对（服务端记录仍在，可重新配对或吊销）', 'info')
}

async function revoke(id: string): Promise<void> {
  const self = connection.device?.clientId === id
  try {
    await revokeDevice(id)
    notify(`已吊销设备 ${id}`, 'success')
    if (!self) await loadDevices()
  } catch (e) {
    notify(e instanceof Error ? e.message : String(e), 'error')
  }
}

/* ---- Registry 实例与账号（E-R-2） ---- */

const regUrlInput = ref(registryConfig.baseUrl)
const regProbing = ref(false)
const regProbeInfo = ref<RegistryInfo | null>(null)
const regProbeError = ref('')

async function probeRegistry(): Promise<void> {
  const candidate = regUrlInput.value.trim()
  if (!candidate || regProbing.value) return
  regProbing.value = true
  regProbeInfo.value = null
  regProbeError.value = ''
  try {
    regProbeInfo.value = await fetchRegistryInfo(candidate)
  } catch (e) {
    regProbeError.value = e instanceof Error ? e.message : String(e)
  } finally {
    regProbing.value = false
  }
}

async function applyRegistryUrl(): Promise<void> {
  const candidate = regUrlInput.value.trim()
  if (!candidate) return
  try {
    await switchRegistryBase(candidate)
    notify(`registry 地址已更新：${registryConfig.baseUrl}`, 'success')
    await probeRegistry()
  } catch (e) {
    notify(e instanceof Error ? e.message : String(e), 'error')
  }
}

const accountDisplay = computed(() => account.user?.displayName || account.user?.username || '')

onMounted(() => {
  if (connection.status === 'online') void loadDevices()
  regUrlInput.value = registryConfig.baseUrl
})

function fmtUptime(ms: number): string {
  const s = Math.floor(ms / 1000)
  const m = Math.floor(s / 60)
  const h = Math.floor(m / 60)
  if (h > 0) return `${h} 时 ${m % 60} 分`
  if (m > 0) return `${m} 分 ${s % 60} 秒`
  return `${s} 秒`
}
</script>

<template>
  <div class="settings-view">
    <header class="view-header">
      <h1>设置</h1>
      <button class="btn btn-ghost" @click="backToExplorer">
        <AppIcon name="close" :size="13" />
        关闭
      </button>
    </header>

    <div class="sections">
      <!-- 连接 -->
      <section class="card">
        <h2>连接</h2>
        <div class="row">
          <input v-model="hostInput" class="grow mono" placeholder="127.0.0.1:9454" spellcheck="false" @keydown.enter="doConnect" />
          <button class="btn btn-primary" :disabled="connecting || !hostInput.trim()" @click="doConnect">
            {{ connecting ? '连接中…' : '重新连接' }}
          </button>
        </div>
        <p class="hint">修改地址会重新走 meta 首探；本机设备凭据按地址隔离存于 IndexedDB。</p>

        <div class="sub">
          <h3>本机设备</h3>
          <template v-if="connection.device">
            <div class="device-row">
              <AppIcon name="link" :size="14" />
              <span class="grow">{{ connection.device.label }}</span>
              <span class="mono dim">{{ connection.device.clientId }} · {{ connection.device.algo }}</span>
              <button class="btn btn-ghost" @click="forget">解除配对</button>
            </div>
          </template>
          <p v-else class="hint">未配对。回到连接页完成配对。</p>
        </div>

        <div class="sub">
          <div class="sub-head">
            <h3>服务端受信设备</h3>
            <button v-if="connection.status === 'online'" class="btn btn-ghost" @click="loadDevices">
              <AppIcon name="refresh" :size="13" />
              刷新
            </button>
          </div>
          <p v-if="connection.status !== 'online'" class="hint">未连接。</p>
          <p v-else-if="devicesError" class="hint">
            无法读取（{{ devicesError }}）。设备管理端点属 mod 侧 W2 里程碑，落地后此处可用。
          </p>
          <template v-else-if="devices">
            <div v-for="d in devices" :key="d.id" class="device-row">
              <AppIcon name="key" :size="14" />
              <span class="grow">{{ d.label }}</span>
              <span class="mono dim">{{ d.id }} · {{ d.algo }}</span>
              <button class="btn btn-ghost" title="吊销" @click="revoke(d.id)">
                <AppIcon name="trash" :size="13" />
              </button>
            </div>
            <p v-if="devices && devices.length === 0" class="hint">没有受信设备。</p>
          </template>
        </div>

        <div v-if="connection.meta" class="sub">
          <h3>服务信息</h3>
          <div class="kv">
            <span>mod 版本</span><span class="mono">{{ connection.meta.modVersion }}</span>
            <span>游戏版本</span><span class="mono">{{ connection.meta.gameVersion }}</span>
            <span v-if="connection.meta.channel">渠道</span>
            <span v-if="connection.meta.channel" class="mono">{{ connection.meta.channel }}</span>
            <span>API</span><span class="mono">v{{ connection.meta.api.join(' · v') }}</span>
            <template v-if="macros.server">
              <span>监听</span><span class="mono">{{ macros.server.listen }} :{{ macros.server.port }}</span>
              <span>运行时长</span><span class="mono">{{ fmtUptime(macros.server.uptimeMs) }}</span>
            </template>
          </div>
        </div>
      </section>

      <!-- 编辑器 -->
      <section class="card">
        <h2>编辑器</h2>
        <div class="opt-row">
          <label class="grow">主题</label>
          <AppSelect v-model="theme" :options="THEME_OPTIONS" class="num" />
        </div>
        <div class="opt-row">
          <label class="grow">
            语言
            <span class="hint-inline">编辑器界面文案；刷新页面后生效</span>
          </label>
          <AppSelect v-model="language" :options="LANGUAGE_OPTIONS" class="num" />
        </div>
        <div class="opt-row">
          <label class="grow">字号</label>
          <input v-model.number="settings.fontSize" type="number" min="10" max="28" class="num" />
        </div>
        <div class="opt-row">
          <label class="grow">缩进宽度</label>
          <AppSelect v-model="tabSize" :options="TAB_OPTIONS" class="num" />
        </div>
        <div class="opt-row">
          <label class="grow">自动换行</label>
          <AppCheckbox v-model="settings.wordWrap" />
        </div>
        <div class="opt-row">
          <label class="grow">缩略图（minimap）</label>
          <AppCheckbox v-model="settings.minimap" />
        </div>
        <div class="opt-row">
          <label class="grow">
            JS 语义诊断（checkJs）
            <span class="hint-inline">语法错误恒开；开启后按 neomacros.d.ts 做类型检查</span>
          </label>
          <AppCheckbox v-model="settings.checkJs" />
        </div>
        <div class="opt-row">
          <span class="grow" />
          <button class="btn btn-ghost" @click="resetSettings">恢复默认</button>
        </div>
      </section>

      <!-- Registry 实例与账号 -->
      <section class="card">
        <h2>Registry 账号</h2>
        <div v-if="account.user" class="device-row">
          <AppIcon name="explorer" :size="14" />
          <span class="grow">
            @{{ account.user.username }}
            <span v-if="accountDisplay !== account.user.username" class="dim">（{{ accountDisplay }}）</span>
          </span>
          <span class="mono dim">{{ account.user.role ?? 'user' }}</span>
          <button class="btn btn-ghost" @click="account.apiKeysModal = true">API keys</button>
          <button class="btn btn-ghost" @click="account.myPackagesModal = true">我的包</button>
          <button class="btn btn-ghost" @click="signOut">退出登录</button>
        </div>
        <div v-else class="device-row">
          <AppIcon name="key" :size="14" />
          <span class="grow dim">未登录 registry（登录后可发布包、管理 API keys 与私有源凭据）</span>
          <button class="btn btn-primary" @click="account.loginModal = true; account.loginMode = 'login'">登录 / 注册</button>
        </div>

        <div class="sub">
          <h3>Registry 实例地址</h3>
          <div class="row">
            <input v-model="regUrlInput" class="grow mono" placeholder="https://registry.neomacros.tuanzi.ink" spellcheck="false" @keydown.enter="probeRegistry" />
            <button class="btn btn-ghost" :disabled="regProbing || !regUrlInput.trim()" @click="probeRegistry">
              {{ regProbing ? '验证中…' : '验证' }}
            </button>
            <button class="btn btn-primary" :disabled="regProbing || regUrlInput.trim() === registryConfig.baseUrl" @click="applyRegistryUrl">
              保存
            </button>
          </div>
          <p class="hint">
            registry 通道与面板到 mod 的通道完全独立（账号与发布直连 registry）；API key 按实例地址隔离存于 IndexedDB。
          </p>
          <p v-if="regProbeError" class="hint err-hint">验证失败：{{ regProbeError }}</p>
          <div v-else-if="regProbeInfo" class="kv">
            <span>实例名</span><span class="mono">{{ regProbeInfo.name }}</span>
            <span>协议</span><span class="mono">schema {{ regProbeInfo.schema }}</span>
            <span>能力</span>
            <span>
              <span class="cap-chip" :class="{ off: !regProbeInfo.capabilities.search }">search</span>
              <span class="cap-chip" :class="{ off: !regProbeInfo.capabilities.distTags }">distTags</span>
              <span class="cap-chip" :class="{ off: !regProbeInfo.capabilities.deprecate }">deprecate</span>
              <span class="cap-chip" :class="{ off: !regProbeInfo.capabilities.privatePackages }">privatePackages</span>
            </span>
            <span>鉴权</span><span class="mono">{{ regProbeInfo.authModes.join(', ') }}</span>
          </div>
        </div>
      </section>

      <!-- 脚本市场 -->
      <section class="card">
        <h2>脚本市场</h2>
        <p class="hint">
          支持配置多个 registry 实例来源（可带凭据换下载 token），源列表保存在本机 Mod 配置中，多浏览器共享。
        </p>
        <div class="row">
          <button
            class="btn btn-primary"
            @click="selectActivity('marketplace')"
          >
            <AppIcon name="marketplace" :size="14" />
            打开脚本市场
          </button>
          <button
            class="btn btn-ghost"
            @click="marketplace.showSourcesModal = true; selectActivity('marketplace')"
          >
            <AppIcon name="globe" :size="14" />
            管理市场来源
          </button>
        </div>
      </section>

      <!-- 关于 -->
      <section class="card">
        <h2>关于</h2>
        <p class="hint">
          NeoMacros 面板 —— 与游戏内 v2 面板同源的网页版宏管理与脚本编辑器。
          密钥仅存于本浏览器（IndexedDB，不可导出）；所有状态来自本机 mod 服务。
        </p>
        <div v-if="connection.status === 'online'" class="kv">
          <span>实时 API 契约</span>
          <a class="mono link" :href="`http://${connection.host}/api-docs/openapi.json`" target="_blank" rel="noopener">
            /api-docs/openapi.json
          </a>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.settings-view {
  height: 100%;
  overflow-y: auto;
  padding: 0 0 32px;
}

.view-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 22px 8px;
  position: sticky;
  top: 0;
  background: var(--bg-app);
  z-index: 2;
}

h1 {
  font-size: 18px;
  margin: 0;
  font-weight: 600;
}

.sections {
  max-width: 720px;
  padding: 0 22px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.card {
  background: var(--bg-elevated);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  padding: 16px 18px;
}

h2 {
  font-size: 13px;
  font-weight: 600;
  margin: 0 0 12px;
  color: var(--text-1);
}

h3 {
  font-size: 12px;
  font-weight: 600;
  margin: 0 0 8px;
  color: var(--text-2);
}

.sub {
  margin-top: 16px;
  padding-top: 12px;
  border-top: 1px solid var(--divider);
}

.sub-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
}

.sub-head h3 {
  margin: 0;
}

.row {
  display: flex;
  gap: 8px;
  margin-bottom: 6px;
}

.grow {
  flex: 1;
  min-width: 0;
}

.mono {
  font-family: var(--font-mono);
  font-size: 12px;
}

.dim {
  color: var(--text-3);
}

.hint {
  font-size: 11px;
  color: var(--text-3);
  margin: 4px 0 0;
  line-height: 1.7;
}

.hint-inline {
  display: block;
  font-size: 10px;
  color: var(--text-3);
  font-weight: 400;
}

.device-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 0;
  font-size: 12px;
}

.device-row svg {
  color: var(--text-3);
}

.kv {
  display: grid;
  grid-template-columns: 110px 1fr;
  gap: 4px 14px;
  font-size: 12px;
}

.kv > span:first-child {
  color: var(--text-3);
}

.link {
  color: var(--accent);
  text-decoration: none;
  user-select: text;
}

.link:hover {
  text-decoration: underline;
}

.opt-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 0;
  font-size: 13px;
}

.num {
  width: 72px;
}

.checkbox {
  width: 15px;
  height: 15px;
  accent-color: var(--accent);
  padding: 0;
}

.err-hint {
  color: var(--danger);
}

.cap-chip {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  margin-right: 4px;
  border-radius: var(--radius-sm);
  font-size: 10.5px;
  font-family: var(--font-mono);
  background: color-mix(in srgb, var(--success) 14%, transparent);
  color: var(--success);
}

.cap-chip.off {
  background: var(--control);
  color: var(--text-3);
  text-decoration: line-through;
}
</style>
