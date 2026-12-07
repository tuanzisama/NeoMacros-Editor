<script setup lang="ts">
/**
 * 登录 / 注册弹窗（E-R-2）：邮箱密码 + GitHub OAuth（弹窗优先，被拦回退整页）。
 * 注册 username 实时校验：slug 语法 [a-z0-9_]{1,64} + 可用性查 /-/v1/username-available。
 * registry 错误（契约英文）原样展示。
 */
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import {
  registerWithEmail,
  signInWithEmail,
  startGithubSignIn,
  USERNAME_RE,
  closeLogin,
  account,
} from '@/stores/account'
import { usernameAvailable } from '@/api/registry'
import { getRegistryBaseUrl } from '@/api/registry'
import AppModal from '@/components/ui/AppModal.vue'
import AppIcon from '@/components/ui/AppIcon.vue'

const email = ref('')
const password = ref('')
const username = ref('')
const displayName = ref('')
const busy = ref(false)
const error = ref('')

const mode = computed(() => account.loginMode)

function switchMode(m: 'login' | 'register'): void {
  account.loginMode = m
  error.value = ''
}

/* ---- username 实时校验（语法即时；可用性 350ms 去抖查询） ---- */

const usernameSyntaxError = computed(() => {
  if (mode.value !== 'register') return ''
  const v = username.value
  if (!v) return ''
  if (!USERNAME_RE.test(v)) return '仅允许小写字母、数字与下划线（1–64 位）'
  return ''
})

const usernameState = ref<'idle' | 'checking' | 'ok' | 'taken'>('idle')
const usernameReason = ref('')
let checkTimer: ReturnType<typeof setTimeout> | null = null

watch(username, (v) => {
  if (checkTimer !== null) clearTimeout(checkTimer)
  usernameReason.value = ''
  if (mode.value !== 'register' || !USERNAME_RE.test(v)) {
    usernameState.value = 'idle'
    return
  }
  usernameState.value = 'checking'
  checkTimer = setTimeout(async () => {
    try {
      const res = await usernameAvailable(v)
      usernameState.value = res.available ? 'ok' : 'taken'
      usernameReason.value = res.reason ?? (res.available ? '' : '该用户名已被占用')
    } catch {
      usernameState.value = 'idle'
    }
  }, 350)
})

const canSubmit = computed(() => {
  if (busy.value) return false
  if (!email.value.includes('@') || password.value.length < 1) return false
  if (mode.value === 'register') {
    if (!USERNAME_RE.test(username.value)) return false
    if (usernameState.value === 'checking' || usernameState.value === 'taken') return false
  }
  return true
})

async function submit(): Promise<void> {
  if (!canSubmit.value) return
  busy.value = true
  error.value = ''
  try {
    if (mode.value === 'login') {
      await signInWithEmail(email.value.trim(), password.value)
    } else {
      await registerWithEmail(email.value.trim(), password.value, username.value, displayName.value.trim() || undefined)
    }
    closeLogin()
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    busy.value = false
  }
}

async function github(): Promise<void> {
  busy.value = true
  error.value = ''
  try {
    await startGithubSignIn()
    // 弹窗流：等待回调消息 / 弹窗关闭兜底；整页流：浏览器即将跳走
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    busy.value = false
  }
}

const stopWatch = watch(
  () => account.loginModal,
  (open) => {
    if (open) {
      error.value = ''
      usernameState.value = 'idle'
      usernameReason.value = ''
    }
  },
)
onBeforeUnmount(() => {
  stopWatch()
  if (checkTimer !== null) clearTimeout(checkTimer)
})
</script>

<template>
  <AppModal :title="mode === 'login' ? '登录 registry' : '注册 registry 账号'" :width="430" @close="closeLogin">
    <p class="reg-hint mono">{{ getRegistryBaseUrl() }}</p>

    <div class="mode-tabs">
      <button class="mode-tab" :class="{ active: mode === 'login' }" @click="switchMode('login')">登录</button>
      <button class="mode-tab" :class="{ active: mode === 'register' }" @click="switchMode('register')">注册</button>
    </div>

    <form class="auth-form" @submit.prevent="submit">
      <label class="field">
        <span>邮箱</span>
        <input v-model="email" type="email" autocomplete="email" spellcheck="false" placeholder="you@example.com" />
      </label>
      <label class="field">
        <span>密码</span>
        <input v-model="password" type="password" autocomplete="current-password" placeholder="••••••••" />
      </label>

      <template v-if="mode === 'register'">
        <label class="field">
          <span>用户名（命名空间，注册后不可改）</span>
          <input
            v-model="username"
            class="mono"
            spellcheck="false"
            autocomplete="username"
            placeholder="tuanzi"
          />
          <span v-if="usernameSyntaxError" class="field-err">{{ usernameSyntaxError }}</span>
          <span v-else-if="usernameState === 'checking'" class="field-hint">检查可用性…</span>
          <span v-else-if="usernameState === 'ok'" class="field-ok">可用 · 你的包将发布为 &lt;username&gt;.name</span>
          <span v-else-if="usernameState === 'taken'" class="field-err">{{ usernameReason }}</span>
        </label>
        <label class="field">
          <span>显示名（可选）</span>
          <input v-model="displayName" spellcheck="false" placeholder="与用户名相同则留空" />
        </label>
      </template>

      <p v-if="error" class="error-text">{{ error }}</p>

      <button class="btn btn-primary full" type="submit" :disabled="!canSubmit">
        <AppIcon name="key" :size="13" />
        {{ busy ? '处理中…' : mode === 'login' ? '登录' : '注册' }}
      </button>
    </form>

    <div class="divider"><span>或</span></div>

    <button class="btn btn-ghost full" :disabled="busy" @click="github">
      <AppIcon name="globe" :size="13" />
      使用 GitHub 登录
    </button>
    <p class="oauth-hint">GitHub 首次登录将自动创建账号（用户名取自 GitHub handle），发布前可在账号设置中修改一次。</p>

    <template #footer>
      <button class="btn btn-ghost" @click="closeLogin">取消</button>
    </template>
  </AppModal>
</template>

<style scoped>
.reg-hint {
  margin: 0 0 10px;
  font-size: 10.5px;
  color: var(--text-3);
  overflow: hidden;
  text-overflow: ellipsis;
}

.mode-tabs {
  display: flex;
  gap: 2px;
  padding: 2px;
  border-radius: var(--radius-md);
  background: var(--control);
  margin-bottom: 12px;
}

.mode-tab {
  flex: 1;
  padding: 5px 0;
  border-radius: var(--radius-sm);
  font-size: 12px;
  color: var(--text-2);
  background: transparent;
}

.mode-tab.active {
  background: var(--bg-elevated);
  color: var(--text-1);
  font-weight: 600;
}

.auth-form {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  color: var(--text-2);
}

.field-err {
  font-size: 11px;
  color: var(--danger);
}

.field-ok {
  font-size: 11px;
  color: var(--success);
}

.field-hint {
  font-size: 11px;
  color: var(--text-3);
}

.error-text {
  margin: 0;
  font-size: 12px;
  color: var(--danger);
  word-break: break-word;
}

.btn.full {
  width: 100%;
  justify-content: center;
}

.divider {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 14px 0 10px;
  color: var(--text-3);
  font-size: 11px;
}

.divider::before,
.divider::after {
  content: '';
  flex: 1;
  height: 1px;
  background: var(--divider);
}

.oauth-hint {
  margin: 8px 0 0;
  font-size: 11px;
  color: var(--text-3);
  line-height: 1.6;
}
</style>
