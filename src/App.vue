<script setup lang="ts">
/**
 * 应用外壳：标题栏 / 活动栏 / 侧栏（资源管理器）/ 主区（RouterView）/ DevTools 面板 / 状态栏 + 全局模态。
 * 启动编排（契约 §2）：query 深链（host+pair）→ meta 首探 → 自动配对 → 在线拉快照/日志/事件流。
 * 页面切换走 vue-router（hash）；连接守卫在 router/index.ts，连接页是 /connect 路由。
 */

import { computed, ref, watch, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { TooltipProvider } from 'reka-ui'
import TitleBar from '@/components/shell/TitleBar.vue'
import ActivityBar from '@/components/shell/ActivityBar.vue'
import StatusBar from '@/components/shell/StatusBar.vue'
import ReconnectBanner from '@/components/shell/ReconnectBanner.vue'
import UpdateBanner from '@/components/shell/UpdateBanner.vue'
import MacroSideBar from '@/components/explorer/MacroSideBar.vue'
import NewMacroWizard from '@/components/editor/NewMacroWizard.vue'
import DeleteConfirm from '@/components/editor/DeleteConfirm.vue'
import DevToolsPanel from '@/components/devtools/DevToolsPanel.vue'
import {
  connection,
  connect,
  consumeDeepLink,
  handleDeviceRevoked,
  lastHost,
  pair,
  startReconnectLoop,
  type DeepLink,
} from '@/stores/connection'
import { workspace, notify } from '@/stores/workspace'
import { settings } from '@/stores/settings'
import { refresh, bindSse as bindMacroSse } from '@/stores/macros'
import { bindSse as bindEditorSse } from '@/stores/editor'
import { startLogs, stopLogs, bindSse as bindLogSse } from '@/stores/logs'
import {
  startConsole,
  stopConsole,
  bindConsoleSse,
} from '@/stores/console'
import { startNetwork, stopNetwork, bindNetworkSse } from '@/stores/network'
import { startMemory, stopMemory, bindMemorySse } from '@/stores/memory'
import { startTasks, stopTasks, bindTasksSse } from '@/stores/tasks'
import { bindUpdateSse } from '@/stores/updates'
import { bindMarketplaceSse, loadInstalled as loadMarketplaceInstalled } from '@/stores/marketplace'
import { initAccount, handleOAuthPopupLanding, account } from '@/stores/account'
import { upsertInstance } from '@/stores/instances'
import { initWorkspaceState, restoreWorkspaceState } from '@/stores/workspaceState'
import { sse } from '@/api/sse'
import AccountModal from '@/components/account/AccountModal.vue'
import ApiKeysModal from '@/components/account/ApiKeysModal.vue'
import MyPackagesModal from '@/components/account/MyPackagesModal.vue'

const route = useRoute()
const router = useRouter()

// 工作区快照持久化（按实例）：防抖 watch + 路由钩子 + 关页 flush
initWorkspaceState()

// SSE 事件绑定（幂等注册）
bindMacroSse()
bindEditorSse()
bindLogSse()
bindConsoleSse()
bindNetworkSse()
bindMemorySse()
bindTasksSse()
bindUpdateSse()
bindMarketplaceSse()

/** 侧栏只在编辑器路由出现（tasks/settings/about 主区无侧栏） */
const onEditorRoute = computed(() => route.name === 'editor')
const sidebarVisible = computed(
  () =>
    (connection.status === 'online' || connection.sessionEstablished) &&
    workspace.activity === 'editor' &&
    workspace.sidebarOpen,
)

/* ---- 侧栏拖拽调宽（220–520，双击复位，持久化于 settings） ---- */

const SIDEBAR_MIN = 220
const SIDEBAR_MAX = 520
const SIDEBAR_DEFAULT = 280

watch(
  () => settings.sidebarWidth,
  (w) => {
    document.documentElement.style.setProperty('--sidebar-w', `${w}px`)
  },
  { immediate: true },
)

function startResize(e: PointerEvent): void {
  const startX = e.clientX
  const startW = settings.sidebarWidth
  const el = e.currentTarget as HTMLElement
  el.setPointerCapture(e.pointerId)
  document.body.classList.add('resizing')
  const onMove = (ev: PointerEvent): void => {
    settings.sidebarWidth = Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, Math.round(startW + ev.clientX - startX)))
  }
  const onUp = (): void => {
    el.removeEventListener('pointermove', onMove)
    el.removeEventListener('pointerup', onUp)
    el.removeEventListener('pointercancel', onUp)
    document.body.classList.remove('resizing')
  }
  el.addEventListener('pointermove', onMove)
  el.addEventListener('pointerup', onUp)
  el.addEventListener('pointercancel', onUp)
}

function resetSidebarWidth(): void {
  settings.sidebarWidth = SIDEBAR_DEFAULT
}

/** 工作区快照按实例恢复：同会话经连接页换实例（不刷新）也要恢复新实例的工作区 */
let restoredForHost = ''

async function onOnline(): Promise<void> {
  upsertInstance(connection.host)
  if (restoredForHost !== connection.host) {
    restoredForHost = connection.host
    void restoreWorkspaceState(connection.host)
  }
  await refresh()
  startLogs()
  startConsole()
  startNetwork()
  startMemory()
  startTasks()
  void loadMarketplaceInstalled()
}

/** 深链引导：host 连接 + token 自动配对（§2 深链无 file 参数，直达文件由编辑器内路由实现） */
async function handleDeepLink(link: DeepLink | null): Promise<void> {
  if (link?.pairToken) connection.pendingPairToken = link.pairToken

  const host = link?.host || lastHost()
  if (host) {
    // 状态到达 online 由下方 watch 统一触发 onOnline（避免双跑）
    await connect(host)
    // 连不上（游戏未开/重启中）：进入自愈重连，服务恢复即自动上线（§6 修订）
    if (connection.status === 'unreachable') {
      startReconnectLoop()
    }
  }

  // 深链带 token：连接后自动配对（token 单次、落盘长 TTL，配对即生效；
  // 失败原因显示在连接卡）
  if (connection.status === 'unpaired' && connection.pendingPairToken && !connection.pairing) {
    void pair(connection.pendingPairToken).catch((e) => {
      connection.error = e instanceof Error ? e.message : String(e)
    })
  }
}

onMounted(async () => {
  // OAuth 回调落在本页（弹窗或整页跳转）：通知 opener / 清参数；随后 initAccount 用
  // 浏览器 cookie 会话换取 API key（session 不落盘，刷新后由 API key 恢复 whoami）
  handleOAuthPopupLanding()
  void initAccount()
  // 服务端显式撤销此设备信任：立即清凭据降级、保留工作区并顶部红横幅提示
  sse.onRevoked((ev) => {
    handleDeviceRevoked(ev.deviceId)
    notify('此设备已在游戏内被撤销信任', 'warning')
  })
  // 契约 §6（修订）：server:shutdown → 自愈重连，游戏重启后零操作恢复在线
  sse.onShutdown(() => {
    notify('游戏已停止，重启后自动重连', 'warning')
    sse.stop()
    stopLogs()
    stopConsole()
    stopNetwork()
    stopTasks()
    startReconnectLoop()
  })
  // 硬断线（游戏崩溃/强杀，无 shutdown 广播）：事件流连续失败判死 → 连接级自愈
  sse.onDead(() => {
    sse.stop()
    if (connection.status === 'online') {
      notify('与游戏的连接中断，自动重连中', 'warning')
      stopLogs()
      stopConsole()
      stopNetwork()
      stopTasks()
      startReconnectLoop()
    }
  })

  // query 深链总是伴随整页导航，boot 时消费一次即可
  await handleDeepLink(consumeDeepLink())
  booted.value = true
  // boot 结束后立即对齐一次：深链配对快于 boot 时 watch（booted=false 期间）会错过跳转
  reconcileRoute()
})

/** boot 完成后：会话失效（主动断开/解除配对/凭据失效降级）→ 连接页接管 */
const booted = ref(false)

/** 会话状态与路由对齐：未就绪→连接页；恢复在线且停留在连接页→回编辑器（?add=1 添加实例模式除外） */
function reconcileRoute(): void {
  if (connection.status !== 'online' && !connection.sessionEstablished && route.name !== 'connect') {
    void router.push({ name: 'connect' })
  }
  // 恢复在线：从连接页回到编辑器（守卫只拦导航，状态变化需主动跳）
  if (connection.status === 'online' && route.name === 'connect' && !route.query.add) {
    void router.push({ name: 'editor' })
  }
}

watch(
  () => [connection.status, connection.sessionEstablished] as const,
  () => {
    if (!booted.value) return
    reconcileRoute()
  },
)

// 导航落地后再对齐一次：boot 的 push(connect) 与配对完成翻转 online 竞态时
// （online 早于 /connect 落地，route.name 还是 editor），落地瞬间在此补跳回编辑器
watch(
  () => route.name,
  () => {
    if (!booted.value) return
    reconcileRoute()
  },
)

watch(
  () => connection.status,
  async (status, prev) => {
    if (status === 'online' && prev !== 'online') await onOnline()
    if (status !== 'online') {
      stopLogs()
      stopConsole()
      stopNetwork()
      stopMemory()
      stopTasks()
    }
  },
)
</script>

<template>
  <div class="app-shell">
    <TooltipProvider :delay-duration="400">
      <TitleBar />
      <ReconnectBanner />
      <UpdateBanner />
      <div class="app-body">
        <ActivityBar />
        <template v-if="onEditorRoute">
          <MacroSideBar v-if="sidebarVisible" />
          <div
            v-if="sidebarVisible"
            class="sidebar-resizer"
            title="拖拽调宽，双击复位"
            @pointerdown="startResize"
            @dblclick="resetSidebarWidth"
          />
        </template>
        <main class="main-area">
          <div class="main-stack">
            <div class="main-content">
              <RouterView />
            </div>
            <DevToolsPanel v-if="workspace.bottomPanelOpen" />
          </div>
        </main>
      </div>
      <StatusBar />

      <NewMacroWizard v-if="workspace.showNewMacro" />
      <DeleteConfirm v-if="workspace.deleteTarget" />

      <!-- Registry 账号（E-R-2）：全局挂载，marketplace 左栏与设置页共用 -->
      <AccountModal v-if="account.loginModal" />
      <ApiKeysModal v-if="account.apiKeysModal" @close="account.apiKeysModal = false" />
      <MyPackagesModal v-if="account.myPackagesModal" @close="account.myPackagesModal = false" />
    </TooltipProvider>
  </div>
</template>

<style scoped>
.sidebar-resizer {
  width: 5px;
  flex: none;
  cursor: col-resize;
  background: transparent;
  transition: background var(--dur) var(--ease);
  z-index: 5;
}

.sidebar-resizer:hover,
.sidebar-resizer:active {
  background: var(--accent);
  opacity: 0.55;
}

.app-shell {
  height: 100%;
  display: flex;
  flex-direction: column;
}

.app-body {
  /* flex:1 而非 grid 1fr：重连横幅 v-if 移除时 flex 列布局不留空行，
     grid 自动放置会把后续元素顶进错误的行（主体塌陷/状态栏被撑大） */
  flex: 1;
  display: flex;
  min-height: 0;
}

.main-area {
  flex: 1;
  min-width: 0;
  display: flex;
}

.main-stack {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}

.main-content {
  flex: 1;
  min-height: 0;
  position: relative;
  display: flex;
  flex-direction: column;
}

.main-content > * {
  flex: 1;
  min-height: 0;
}
</style>

<style>
/* 拖拽调宽中的全局姿态（非 scoped：作用于 body） */
body.resizing {
  cursor: col-resize !important;
  user-select: none !important;
}

body.resizing * {
  pointer-events: none;
}

body.resizing .sidebar-resizer {
  pointer-events: auto;
}
</style>
