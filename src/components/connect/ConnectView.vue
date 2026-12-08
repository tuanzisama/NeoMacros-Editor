<script setup lang="ts">
import { ref, computed, watch, onUnmounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  cancelPairing,
  connection,
  connect as apiConnect,
  pair,
  pairWithoutToken,
  lastHost,
} from '@/stores/connection'
import AppButton from '@/components/ui/AppButton.vue'
import AppInput from '@/components/ui/AppInput.vue'

const route = useRoute()
const router = useRouter()

const hostInput = ref(connection.host || lastHost() || '127.0.0.1:9454')
const connecting = ref(false)
const tokenInput = ref(connection.pendingPairToken)
/** 免 token 申请已提交、正等游戏内点击确认卡片 */
const waitingConfirm = ref(false)

// 深链连接成功后同步真实地址（boot 时组件先于连接挂载，初值可能取自 lastHost）
watch(
  () => connection.host,
  (h) => {
    if (h) hostInput.value = h
  },
)

// 深链带入的 token 回填到输入框；被清空/吊销时同步清除，避免复用旧 token
watch(
  () => connection.pendingPairToken,
  (t) => {
    if (t) {
      if (!tokenInput.value.trim()) tokenInput.value = t
    } else {
      tokenInput.value = ''
    }
  },
)

const busy = computed(() => connecting.value || connection.pairing)
const tokenFilled = computed(() => tokenInput.value.trim().length > 0)
const canSubmit = computed(() => hostInput.value.trim().length > 0 && !busy.value)
const buttonLabel = computed(() => {
  if (waitingConfirm.value) return '等待游戏内确认…'
  if (connection.pairing) return '配对中…'
  if (connecting.value) return '连接中…'
  return tokenFilled.value ? '连接并配对' : '连接'
})

/**
 * 连接；已配对的设备直接回在线（无需 token）。待配对时按 token 有无分流（契约 §4/§4.1）：
 * 有 token 走深链配对，无 token 走免 token 申请（仅本机回环，游戏内出确认卡片）。
 */
async function doConnect(): Promise<void> {
  if (!canSubmit.value) return
  connecting.value = true
  connection.error = ''
  try {
    await apiConnect(hostInput.value.trim())
    if (connection.status === 'unpaired') {
      const token = tokenInput.value.trim()
      if (token) {
        await pair(token)
        tokenInput.value = ''
      } else {
        waitingConfirm.value = true
        try {
          await pairWithoutToken()
        } finally {
          waitingConfirm.value = false
        }
      }
    }
    // 添加实例模式（?add=1，在线进入不掐断当前连接）：连接/配对完成后清标记，
    // App.reconcileRoute 随即送回编辑器；status 本来就在线、无人再触发跳转
    if (connection.status === 'online' && route.query.add) {
      void router.replace({ path: '/connect' })
    }
  } catch (e) {
    connection.error = e instanceof Error ? e.message : String(e)
  } finally {
    connecting.value = false
  }
}

function cancelWaiting(): void {
  cancelPairing()
  waitingConfirm.value = false
}

onUnmounted(() => {
  if (waitingConfirm.value) {
    cancelPairing()
  }
})
</script>

<template>
  <div class="connect-view">
    <section class="card">
      <div class="card-head">
        <span class="mark">▣</span>
        <h1>NeoMacros 面板</h1>
      </div>
      <p class="sub">输入游戏内 mod 服务地址完成连接与配对。</p>

      <AppInput
        v-model="hostInput"
        class="field-input"
        placeholder="服务地址，如 127.0.0.1:30636"
        @keydown.enter="doConnect"
      />
      <AppInput
        v-model="tokenInput"
        class="field-input"
        placeholder="配对 token（可留空，本机浏览器免 token 配对）"
        @keydown.enter="doConnect"
      />
      <div class="btn-row">
        <AppButton variant="primary" class="connect-btn" :disabled="!canSubmit" @click="doConnect">
          {{ buttonLabel }}
        </AppButton>
        <AppButton v-if="waitingConfirm" variant="ghost" @click="cancelWaiting">
          取消
        </AppButton>
      </div>
      <p v-if="waitingConfirm" class="note-text">
        请在游戏内确认配对请求（主菜单/游戏中会弹出确认窗口，也可在面板「配对列表」中审批）。
      </p>
      <p v-if="connection.status === 'reconnecting'" class="note-text">
        游戏离线，自动重连中…（服务恢复后自动上线）
      </p>
      <p v-if="connection.error" class="error-text">{{ connection.error }}</p>
    </section>
  </div>
</template>

<style scoped>
/* VS Code quick-pick 式居中卡片 */
.connect-view {
  height: 100%;
  overflow: auto;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding: 18vh 24px 48px;
  background: var(--bg-app);
}

.card {
  width: min(400px, 100%);
  display: flex;
  flex-direction: column;
  gap: 10px;
  background: var(--bg-elevated);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  padding: 20px;
}

.card-head {
  display: flex;
  align-items: center;
  gap: 8px;
}

.mark {
  color: var(--accent);
  font-size: 18px;
  line-height: 1;
}

h1 {
  font-size: 14px;
  margin: 0;
  font-weight: 600;
  color: var(--text-1);
}

.sub {
  color: var(--text-2);
  font-size: 12px;
  margin: -4px 0 4px;
}

.field-input {
  width: 100%;
  font-family: var(--font-mono);
  font-size: 12px;
}

.btn-row {
  display: flex;
  gap: 8px;
  margin-top: 2px;
}

.connect-btn {
  flex: 1;
}

.error-text {
  color: var(--danger);
  font-size: 12px;
  margin: 0;
}

.note-text {
  color: var(--text-2);
  font-size: 12px;
  margin: 0;
}
</style>
