/**
 * Registry 账号状态中心（E-R-2）：登录态、登录/注册弹窗、API keys、我的包入口。
 *
 * - 数据面凭据 = Bearer API key（IndexedDB registry-tokens，见 api/registry.ts）；
 * - better-auth session（cookie）只在注册/登录/OAuth 流程内存在，**不落盘**；
 * - 刷新恢复：有 token → /-/whoami 恢复用户；无 token → getSession 兜底（OAuth 回调落地后换 key）；
 * - registry base 切换后按新 base 重新恢复（token 按 base 隔离）。
 */

import { computed, reactive } from 'vue'
import { notify } from '@/stores/workspace'
import {
  apiKeysCreate,
  apiKeysDelete,
  apiKeysList,
  registryAuth,
  registryConfig,
  registryWhoami,
  setRegistryBaseUrl,
  setRegistryUnauthorizedHandler,
} from '@/api/registry'
import { deleteRegistryToken, loadRegistryToken, saveRegistryToken } from '@/api/registryTokens'
import type { RegistryUser } from '@/types/registry'

/** username 即命名空间：语法与 mod SLUG_PATTERN 一致（§4.1） */
export const USERNAME_RE = /^[a-z0-9_]{1,64}$/

interface AccountState {
  user: RegistryUser | null
  /** whoami / OAuth 恢复进行中 */
  restoring: boolean
  /** 登录弹窗（含注册模式切换） */
  loginModal: boolean
  loginMode: 'login' | 'register'
  apiKeysModal: boolean
  myPackagesModal: boolean
}

export const account = reactive<AccountState>({
  user: null,
  restoring: false,
  loginModal: false,
  loginMode: 'login',
  apiKeysModal: false,
  myPackagesModal: false,
})

export const isSignedIn = computed(() => account.user !== null)

/** 未登录时挂起的动作（登录成功后自动续跑，如「发布」入口） */
let pendingAfterLogin: (() => void) | null = null

export function openLogin(mode: 'login' | 'register' = 'login', after?: () => void): void {
  pendingAfterLogin = after ?? null
  account.loginMode = mode
  account.loginModal = true
}

export function closeLogin(): void {
  account.loginModal = false
  pendingAfterLogin = null
}

/** 需要登录的动作闸门：已登录直接跑；未登录先弹登录，成功后续跑 */
export function requireSignIn(after?: () => void): boolean {
  if (account.user) {
    after?.()
    return true
  }
  openLogin('login', after)
  return false
}

function finishLogin(user: RegistryUser): void {
  account.user = user
  account.loginModal = false
  notify(`已登录 registry：${user.username}`, 'success')
  const run = pendingAfterLogin
  pendingAfterLogin = null
  run?.()
}

/** 用 better-auth cookie 会话签发 editor 专用 API key 并落入 registry-tokens */
async function issueApiKeyAndFinish(fallbackUser?: RegistryUser): Promise<void> {
  // session 存续期间无法读回旧 key 全文（better-auth list 只回掩码）——
  // 每次登录签发新 key，并尽力吊销旧的「editor」命名 key，避免堆积
  const created = await apiKeysCreate('editor')
  await saveToken(created.key, fallbackUser?.username ?? '')
  void sweepStaleKeys(created.id)
  const user = await whoamiSafe()
  finishLogin(user ?? fallbackUser ?? { username: created.start ?? 'user' })
}

/** 尽力吊销同名旧 key（失败静默——只影响 key 数量，不影响功能） */
async function sweepStaleKeys(keepId: string): Promise<void> {
  try {
    const keys = await apiKeysList()
    for (const k of keys) {
      if (k.id !== keepId && k.name === 'editor') {
        void apiKeysDelete(k.id).catch(() => {})
      }
    }
  } catch {
    /* ignore */
  }
}

async function saveToken(token: string, username: string): Promise<void> {
  await saveRegistryToken({
    registryBaseUrl: registryConfig.baseUrl,
    token,
    username,
    createdAt: Date.now(),
  })
}

async function whoamiSafe(): Promise<RegistryUser | null> {
  try {
    return await registryWhoami()
  } catch {
    return null
  }
}

/** 邮箱密码登录（/api/auth/sign-in/email） */
export async function signInWithEmail(email: string, password: string): Promise<void> {
  const res = await registryAuth().signIn.email({ email, password })
  if (res.error) {
    throw new Error(res.error.message || res.error.statusText || '登录失败')
  }
  await issueApiKeyAndFinish(
    res.data?.user?.username ? { username: res.data.user.username, displayName: res.data.user.displayName } : undefined,
  )
}

/** 邮箱密码注册（username 即命名空间，注册后不可改） */
export async function registerWithEmail(
  email: string,
  password: string,
  username: string,
  displayName?: string,
): Promise<void> {
  const res = await registryAuth().signUp.email({
    email,
    password,
    name: displayName || username,
    username,
    ...(displayName ? { displayName } : {}),
  })
  if (res.error) {
    throw new Error(res.error.message || res.error.statusText || '注册失败')
  }
  await issueApiKeyAndFinish(
    res.data?.user?.username ? { username: res.data.user.username, displayName: res.data.user.displayName } : undefined,
  )
}

/* ---- GitHub OAuth：弹窗优先，被拦回退整页（§10.1） ---- */

const OAUTH_DONE_PARAM = 'registry-oauth'

let popupRef: Window | null = null
let messageBound = false

function editorOrigin(): string {
  return window.location.origin
}

export async function startGithubSignIn(): Promise<void> {
  const callbackURL = `${editorOrigin()}/?${OAUTH_DONE_PARAM}=done`
  const res = await registryAuth().signIn.social({
    provider: 'github',
    callbackURL,
  })
  if (res.error) {
    throw new Error(res.error.message || res.error.statusText || 'GitHub 登录发起失败')
  }
  const url = res.data?.url
  if (!url) throw new Error('registry 未返回 OAuth 跳转地址')
  // 弹窗优先（居中 520×640）；被浏览器拦截（window.open 返回 null）→ 整页跳转回退
  popupRef = window.open(url, 'neomacros-registry-oauth', 'width=520,height=640')
  if (!popupRef) {
    window.location.href = url
    return
  }
  bindOAuthListener()
  watchPopup()
}

function bindOAuthListener(): void {
  if (messageBound) return
  messageBound = true
  window.addEventListener('message', (ev) => {
    if (ev.origin !== editorOrigin()) return
    const data = ev.data as { type?: string } | null
    if (data?.type === 'registry-oauth-done') {
      void restoreFromBrowserSession()
    }
  })
}

/** 弹窗被用户手动关闭（回调尚未送达）→ 兜底轮询一次 session */
function watchPopup(): void {
  const timer = setInterval(() => {
    if (!popupRef || popupRef.closed) {
      clearInterval(timer)
      popupRef = null
      if (!account.user) void restoreFromBrowserSession()
    }
  }, 500)
}

/** 弹窗内（OAuth 回调落地页）检测：通知 opener 并自关 */
export function handleOAuthPopupLanding(): void {
  const params = new URLSearchParams(window.location.search)
  if (params.get(OAUTH_DONE_PARAM) !== 'done') return
  history.replaceState(null, '', window.location.pathname)
  if (window.opener && !window.opener.closed) {
    window.opener.postMessage({ type: 'registry-oauth-done' }, window.location.origin)
    window.close()
  }
  // opener 不存在（直接整页跳转场景）：留在本页，boot 的 restoreFromBrowserSession 兜底
}

/** 用浏览器 cookie 会话换取 API key（OAuth 回调 / 手动关闭弹窗兜底） */
export async function restoreFromBrowserSession(): Promise<boolean> {
  const res = await registryAuth().getSession()
  if (res.error || !res.data?.user?.username) return false
  const username = res.data.user.username
  await issueApiKeyAndFinish({ username, displayName: res.data.user.displayName ?? null })
  return true
}

/* ---- 退出 / 恢复 ---- */

/** 退出登录：清 API key（本地）+ 服务端 session；token 删除后数据面立即失效 */
export async function signOut(): Promise<void> {
  try {
    await registryAuth().signOut()
  } catch {
    /* session 已失效也继续清本地 */
  }
  await deleteRegistryToken(registryConfig.baseUrl)
  account.user = null
  notify('已退出 registry 登录', 'info')
}

/**
 * 启动恢复（App boot 调一次）：token → whoami；无 token → 浏览器会话兜底换 key。
 * 任何失败都静默落回未登录（不打扰未使用 registry 的用户）。
 */
export async function initAccount(): Promise<void> {
  if (account.restoring || account.user) return
  account.restoring = true
  try {
    const stored = await loadRegistryToken(registryConfig.baseUrl)
    if (stored) {
      const user = await whoamiSafe()
      if (user) {
        account.user = user
        return
      }
      // token 失效：registryRequest 已清库；尝试浏览器会话兜底
    }
    await restoreFromBrowserSession()
  } finally {
    account.restoring = false
  }
}

/** registry base 变更后重新恢复（token 按 base 隔离） */
export async function switchRegistryBase(url: string): Promise<void> {
  setRegistryBaseUrl(url)
  account.user = null
  await initAccount()
}

// registry 401（token 被撤销/过期）→ 清登录态并弹登录弹窗（E-R-1 旁路：不经 connection store）
setRegistryUnauthorizedHandler(() => {
  account.user = null
  openLogin('login')
})
