<script setup lang="ts">
/** 添加实例弹窗（叠在管理实例弹窗之上）：连接 + 免 token/配对 token 双路，成功即切换当前连接并关闭。 */
import { computed, ref, onUnmounted } from 'vue'
import { cancelPairing, connection, connect as apiConnect, pair, pairWithoutToken } from '@/stores/connection'
import AppModal from '@/components/ui/AppModal.vue'
import AppInput from '@/components/ui/AppInput.vue'
import AppButton from '@/components/ui/AppButton.vue'

const emit = defineEmits<{ close: [] }>()

const hostInput = ref('')
const tokenInput = ref('')
const connecting = ref(false)
const waitingConfirm = ref(false)

const busy = computed(() => connecting.value || connection.pairing)
const canSubmit = computed(() => hostInput.value.trim().length > 0 && !busy.value)
const buttonLabel = computed(() => {
  if (waitingConfirm.value) return '等待游戏内确认…'
  if (connection.pairing) return '配对中…'
  if (connecting.value) return '连接中…'
  return '连接'
})

/** 连接语义与连接页一致（契约 §4/§4.1）：已配对直接上线；无 token 走本机免 token 配对 */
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
    // 上线（新实例或切到已配对实例）：onOnline 已完成注册与工作区恢复，关闭即成
    if (connection.status === 'online') emit('close')
  } catch (e) {
    connection.error = e instanceof Error ? e.message : String(e)
  } finally {
    connecting.value = false
  }
}

onUnmounted(() => {
  if (waitingConfirm.value) cancelPairing()
})
</script>

<template>
  <AppModal title="添加实例" :width="420" @close="emit('close')">
    <div class="field">
      <label>实例地址</label>
      <AppInput v-model="hostInput" class="mono" placeholder="127.0.0.1:9454" @keydown.enter="doConnect" />
    </div>
    <div class="field">
      <label>配对 token（可留空，本机浏览器免 token 配对）</label>
      <AppInput v-model="tokenInput" class="mono" placeholder="留空走本机免 token 配对" @keydown.enter="doConnect" />
    </div>
    <p v-if="connection.error" class="error-text">{{ connection.error }}</p>

    <template #footer>
      <AppButton variant="ghost" @click="emit('close')">取消</AppButton>
      <AppButton variant="primary" :disabled="!canSubmit" @click="doConnect">{{ buttonLabel }}</AppButton>
    </template>
  </AppModal>
</template>

<style scoped>
.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-bottom: 12px;
}

.field label {
  font-size: 12px;
  color: var(--text-2);
}

.mono {
  font-family: var(--font-mono);
}

.error-text {
  margin: 8px 0 0;
  font-size: 12px;
  color: var(--danger);
}
</style>
