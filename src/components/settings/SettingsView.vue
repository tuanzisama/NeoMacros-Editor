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
import AppSelect from '@/components/ui/AppSelect.vue'
import AppInput from '@/components/ui/AppInput.vue'
import AppButton from '@/components/ui/AppButton.vue'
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
/** 地址与当前 registry 配置一致（保存按钮禁用态）；放 script 规避模板表达式类型误报 */
const regUrlUnchanged = computed(() => regUrlInput.value.trim() === registryConfig.baseUrl)
/** 关于区 API 文档链接与在线态；放 script 规避模板表达式类型误报 */
const apiDocsHref = computed(() => `http://${connection.host}/api-docs/openapi.json`)
const apiDocsOnline = computed(() => connection.status === 'online')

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
      <AppButton variant="ghost" @click="backToExplorer">
        <i-codicon-close class="btn-ic" />
        关闭
      </AppButton>
    </header>

    <div class="sections">
      <!-- 连接 -->
      <h2 class="section-caption">连接</h2>
      <section class="set-group">
        <div class="set-row">
          <div class="set-main">
            <div class="set-title">服务地址</div>
            <div class="set-desc">修改地址会重新走 meta 首探；本机设备凭据按地址隔离存于 IndexedDB。</div>
          </div>
          <div class="set-control">
            <AppInput v-model="hostInput" class="addr mono" placeholder="127.0.0.1:9454" @keydown.enter="doConnect" />
            <AppButton variant="primary" :disabled="connecting || !hostInput.trim()" @click="doConnect">
              {{ connecting ? '连接中…' : '重新连接' }}
            </AppButton>
          </div>
        </div>

        <div class="set-row">
          <div class="set-main">
            <div class="set-title">本机设备</div>
            <div v-if="connection.device" class="device-line">
              <i-codicon-link class="row-ic" />
              <span>{{ connection.device.label }}</span>
              <span class="mono dim">{{ connection.device.clientId }} · {{ connection.device.algo }}</span>
            </div>
            <div v-else class="set-desc">未配对。回到连接页完成配对。</div>
          </div>
          <AppButton v-if="connection.device" variant="ghost" @click="forget">解除配对</AppButton>
        </div>

        <div class="set-row">
          <div class="set-main">
            <div class="set-title">服务端受信设备</div>
            <p v-if="connection.status !== 'online'" class="set-desc">未连接。</p>
            <p v-else-if="devicesError" class="set-desc">
              无法读取（{{ devicesError }}）。设备管理端点属 mod 侧 W2 里程碑，落地后此处可用。
            </p>
            <template v-else-if="devices">
              <div v-for="d in devices" :key="d.id" class="device-line">
                <i-codicon-key class="row-ic" />
                <span>{{ d.label }}</span>
                <span class="mono dim">{{ d.id }} · {{ d.algo }}</span>
                <AppButton variant="ghost" title="吊销" @click="revoke(d.id)">
                  <i-codicon-trash class="btn-ic" />
                </AppButton>
              </div>
              <p v-if="devices.length === 0" class="set-desc">没有受信设备。</p>
            </template>
          </div>
          <AppButton v-if="connection.status === 'online'" variant="ghost" @click="loadDevices">
            <i-codicon-refresh class="btn-ic" />
            刷新
          </AppButton>
        </div>

        <div v-if="connection.meta" class="set-row">
          <div class="set-main">
            <div class="set-title">服务信息</div>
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
        </div>
      </section>

      <!-- 编辑器 -->
      <h2 class="section-caption">编辑器</h2>
      <section class="set-group">
        <div class="set-row">
          <div class="set-main">
            <div class="set-title">主题</div>
            <div class="set-desc">面板深浅色；「跟随系统」自动切换。</div>
          </div>
          <AppSelect v-model="theme" :options="THEME_OPTIONS" class="sel" />
        </div>
        <div class="set-row">
          <div class="set-main">
            <div class="set-title">语言</div>
            <div class="set-desc">编辑器界面文案；刷新页面后生效。</div>
          </div>
          <AppSelect v-model="language" :options="LANGUAGE_OPTIONS" class="sel" />
        </div>
        <div class="set-row">
          <div class="set-main">
            <div class="set-title">字号</div>
            <div class="set-desc">Monaco 编辑器字体大小（10–28）。</div>
          </div>
          <input v-model.number="settings.fontSize" type="number" min="10" max="28" class="num" />
        </div>
        <div class="set-row">
          <div class="set-main">
            <div class="set-title">缩进宽度</div>
            <div class="set-desc">Tab 对应的空格数。</div>
          </div>
          <AppSelect v-model="tabSize" :options="TAB_OPTIONS" class="sel sel-sm" />
        </div>
        <div class="set-row">
          <div class="set-main">
            <div class="set-title">自动换行</div>
            <div class="set-desc">长行在可视宽度处折行显示。</div>
          </div>
          <AppCheckbox v-model="settings.wordWrap" />
        </div>
        <div class="set-row">
          <div class="set-main">
            <div class="set-title">缩略图（minimap）</div>
            <div class="set-desc">编辑器右侧的代码缩略导航。</div>
          </div>
          <AppCheckbox v-model="settings.minimap" />
        </div>
        <div class="set-row">
          <div class="set-main">
            <div class="set-title">JS 语义诊断（checkJs）</div>
            <div class="set-desc">语法错误恒开；开启后按 neomacros.d.ts 做类型检查。</div>
          </div>
          <AppCheckbox v-model="settings.checkJs" />
        </div>
        <div class="set-row">
          <div class="set-main">
            <div class="set-title">恢复默认</div>
            <div class="set-desc">将编辑器与界面设置重置为默认值。</div>
          </div>
          <AppButton variant="ghost" @click="resetSettings">恢复默认</AppButton>
        </div>
      </section>

      <!-- Registry 实例与账号 -->
      <h2 class="section-caption">Registry 账号</h2>
      <section class="set-group">
        <div class="set-row">
          <div class="set-main">
            <div v-if="account.user" class="set-title account-line">
              <i-codicon-files class="row-ic" />
              <span>
                @{{ account.user.username }}
                <span v-if="accountDisplay !== account.user.username" class="dim">（{{ accountDisplay }}）</span>
              </span>
              <span class="mono dim">{{ account.user.role ?? 'user' }}</span>
            </div>
            <div v-else class="set-title account-line">
              <i-codicon-key class="row-ic" />
              <span class="dim">未登录 registry（登录后可发布包、管理 API keys 与私有源凭据）</span>
            </div>
          </div>
          <div class="set-control">
            <template v-if="account.user">
              <AppButton variant="ghost" @click="account.apiKeysModal = true">API keys</AppButton>
              <AppButton variant="ghost" @click="account.myPackagesModal = true">我的包</AppButton>
              <AppButton variant="ghost" @click="signOut">退出登录</AppButton>
            </template>
            <AppButton v-else variant="primary" @click="account.loginModal = true; account.loginMode = 'login'">登录 / 注册</AppButton>
          </div>
        </div>

        <div class="set-row">
          <div class="set-main">
            <div class="set-title">Registry 实例地址</div>
            <div class="set-desc">
              registry 通道与面板到 mod 的通道完全独立（账号与发布直连 registry）；API key 按实例地址隔离存于 IndexedDB。
            </div>
            <p v-if="regProbeError" class="set-desc err-hint">验证失败：{{ regProbeError }}</p>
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
          <div class="set-control">
            <AppInput v-model="regUrlInput" class="addr mono" placeholder="https://registry.neomacros.tuanzi.ink" @keydown.enter="probeRegistry" />
            <AppButton variant="ghost" :disabled="regProbing || !regUrlInput.trim()" @click="probeRegistry">
              {{ regProbing ? '验证中…' : '验证' }}
            </AppButton>
            <AppButton variant="primary" :disabled="regProbing || regUrlUnchanged" @click="applyRegistryUrl">
              保存
            </AppButton>
          </div>
        </div>
      </section>

      <!-- 脚本市场 -->
      <h2 class="section-caption">脚本市场</h2>
      <section class="set-group">
        <div class="set-row">
          <div class="set-main">
            <div class="set-title">市场来源</div>
            <div class="set-desc">
              支持配置多个 registry 实例来源（可带凭据换下载 token），源列表保存在本机 Mod 配置中，多浏览器共享。
            </div>
          </div>
          <div class="set-control">
            <AppButton variant="primary" @click="selectActivity('marketplace')">
              <i-codicon-extensions class="btn-ic" />
              打开脚本市场
            </AppButton>
            <AppButton variant="ghost" @click="marketplace.showSourcesModal = true; selectActivity('marketplace')">
              <i-codicon-globe class="btn-ic" />
              管理市场来源
            </AppButton>
          </div>
        </div>
      </section>

      <!-- 关于 -->
      <h2 class="section-caption">关于</h2>
      <section class="set-group">
        <div class="set-row">
          <div class="set-main">
            <div class="set-title">NeoMacros 面板</div>
            <div class="set-desc">
              与游戏内 v2 面板同源的网页版宏管理与脚本编辑器。
              密钥仅存于本浏览器（IndexedDB，不可导出）；所有状态来自本机 mod 服务。
            </div>
            <div v-if="apiDocsOnline" class="kv">
              <span>实时 API 契约</span>
              <a class="mono link" :href="apiDocsHref" target="_blank" rel="noopener">
                /api-docs/openapi.json
              </a>
            </div>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
/* VS Code 设置页式样：分区标题 11px 大写弱化 + 行内细分隔线，控件右对齐 */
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

.btn-ic {
  width: 13px;
  height: 13px;
}

.row-ic {
  width: 14px;
  height: 14px;
  color: var(--text-3);
  flex: none;
}

.sections {
  max-width: 760px;
  padding: 0 22px;
  display: flex;
  flex-direction: column;
}

.section-caption {
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.4px;
  color: var(--text-3);
  margin: 18px 0 0;
  padding-bottom: 6px;
  border-bottom: 1px solid var(--divider);
}

.set-group {
  display: flex;
  flex-direction: column;
}

/* 设置行：左标题+描述，右控件（VS Code 同款布局） */
.set-row {
  display: flex;
  align-items: flex-start;
  gap: 16px;
  padding: 10px 0;
  border-bottom: 1px solid var(--divider);
}

.set-row:last-child {
  border-bottom: none;
}

.set-main {
  flex: 1;
  min-width: 0;
}

.set-title {
  font-size: 13px;
  color: var(--text-1);
  line-height: 1.5;
}

.set-desc {
  font-size: 11px;
  color: var(--text-2);
  margin-top: 2px;
  line-height: 1.6;
}

.set-control {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  justify-content: flex-end;
}

.sel {
  min-width: 120px;
}

.sel-sm {
  min-width: 72px;
}

.num {
  width: 72px;
  font-size: 12px;
}

.addr {
  width: 220px;
  font-size: 12px;
}

.device-line {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  margin-top: 4px;
}

.account-line {
  display: flex;
  align-items: center;
  gap: 8px;
}

.mono {
  font-family: var(--font-mono);
  font-size: 12px;
}

.dim {
  color: var(--text-3);
}

.kv {
  display: grid;
  grid-template-columns: 110px 1fr;
  gap: 4px 14px;
  font-size: 12px;
  margin-top: 6px;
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
