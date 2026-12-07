/**
 * Registry 通道（设计 §5.4 / E-R-1）：**独立 fetch 封装，绝不经过 PanelClient / onUnauthorized**——
 * registry 的任何 401 只清对应 base 的 token 并触发登录弹窗，绝不进入设备凭据自愈（重配对）分支。
 *
 * - Bearer API key from IndexedDB `registry-tokens`（与设备凭据分库，见 registryTokens.ts）；
 * - registry base URL 可配：localStorage `neomacros-panel-registry-v1`，
 *   默认 `VITE_REGISTRY_URL ?? https://registry.neomacros.tuanzi.ink`；
 * - 账号流程（sign-up/sign-in/social/get-session）走 better-auth client（cookie session，不落盘）；
 * - API key 管理（/api/auth/api-key/*）走同一通道的 cookie 会话请求；
 * - 数据面（发布、我的包、search…）走 Bearer API key。
 * 错误契约英文直出（B-R9），本层只做结构归一化不做翻译。
 */

import { reactive } from 'vue'
import { createAuthClient } from 'better-auth/client'
import { ApiError } from '@/types/api'
import type {
  AuthResult,
  AuthSessionView,
  AuthUserView,
  MePackage,
  RegistryApiKey,
  RegistryApiKeyCreated,
  RegistryInfo,
  RegistryLoginResponse,
  RegistryPackument,
  RegistryPublishResponse,
  RegistrySearchParams,
  RegistrySearchResponse,
  RegistryUser,
  UsernameAvailableResponse,
} from '@/types/registry'
import { deleteRegistryToken, loadRegistryToken, saveRegistryToken } from './registryTokens'

const LS_KEY = 'neomacros-panel-registry-v1'
const DEFAULT_BASE =
  (import.meta.env.VITE_REGISTRY_URL as string | undefined) ?? 'https://registry.neomacros.tuanzi.ink'

/** 规范化：trim + 去尾斜杠；非法值回落默认 */
function normalizeBase(raw: string): string {
  const v = raw.trim().replace(/\/+$/, '')
  return /^https?:\/\//i.test(v) ? v : DEFAULT_BASE
}

function readBase(): string {
  try {
    return normalizeBase(localStorage.getItem(LS_KEY) ?? '')
  } catch {
    return DEFAULT_BASE
  }
}

/** UI 响应式镜像（SettingsView 修改后全 UI 生效；token 按旧 base 存取不迁移） */
export const registryConfig = reactive({ baseUrl: readBase() })

export function getRegistryBaseUrl(): string {
  return registryConfig.baseUrl
}

export function setRegistryBaseUrl(url: string): void {
  registryConfig.baseUrl = normalizeBase(url)
  try {
    localStorage.setItem(LS_KEY, registryConfig.baseUrl)
  } catch {
    /* 隐私模式等 */
  }
  // base 变化 → 重建 better-auth client（baseURL 定死在 client 里）
  authClientInstance = null
}

/* ---- 401 旁路钩子：account store 注册，触发登录弹窗 ---- */

let unauthorizedHandler: (() => void) | null = null

export function setRegistryUnauthorizedHandler(fn: (() => void) | null): void {
  unauthorizedHandler = fn
}

/* ---- 基础请求 ---- */

export interface RegistryRequestOptions {
  /** 显式指定 registry base（默认当前配置）；探测未保存的候选地址时用 */
  base?: string
  query?: Record<string, string | number | boolean | undefined>
  /** JSON 字符串体（与 form/bytes 互斥） */
  body?: string
  /** 二进制体（octet-stream） */
  bytes?: ArrayBuffer | Blob
  multipart?: FormData
  headers?: Record<string, string>
  /** 携带 Bearer（默认：有 token 就带；显式 false = 纯匿名） */
  auth?: boolean
  /** cookie 会话（/api/auth/*）；默认 omit */
  cookie?: boolean
  /** 401 已由调用方自行处理时不触发清 token 弹窗（如 whoami 探测） */
  silent401?: boolean
}

export interface RegistryResponse {
  status: number
  headers: Headers
  text: string
  bytes: ArrayBuffer
  json: () => unknown
}

function buildQuery(query: RegistryRequestOptions['query']): string {
  if (!query) return ''
  const params = new URLSearchParams()
  for (const [k, v] of Object.entries(query)) {
    if (v !== undefined) params.set(k, String(v))
  }
  const s = params.toString()
  return s ? `?${s}` : ''
}

/** registry 错误 → ApiError（code/message 契约英文直出） */
async function toApiError(res: Response, text: string): Promise<ApiError> {
  let code = 'registry_error'
  let message = res.statusText || 'registry request failed'
  let payload: unknown
  try {
    const parsed = JSON.parse(text) as { error?: { code?: string; message?: string } } & Record<string, unknown>
    if (parsed?.error) {
      code = parsed.error.code ?? code
      message = parsed.error.message ?? message
      payload = parsed
    }
  } catch {
    /* 非 JSON 错误体保持默认 */
  }
  return new ApiError(res.status, code, message, payload ?? text)
}

/**
 * registry 请求主入口。401 处理（§5.4）：清该 base 的 token → 触发登录弹窗；
 * **绝不触碰 PanelClient.onUnauthorized / connection store 的任何状态**。
 */
export async function registryRequest(
  method: string,
  path: string,
  options: RegistryRequestOptions = {},
): Promise<RegistryResponse> {
  const base = options.base ?? registryConfig.baseUrl
  const headers: Record<string, string> = { ...options.headers }
  let body: BodyInit | undefined
  if (options.multipart) {
    body = options.multipart
  } else if (options.bytes !== undefined) {
    headers['Content-Type'] = 'application/octet-stream'
    body = options.bytes
  } else if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    body = options.body
  }

  if (options.auth !== false) {
    const stored = await loadRegistryToken(base)
    if (stored) headers['Authorization'] = `Bearer ${stored.token}`
  }

  let res: Response
  try {
    res = await fetch(base + path + buildQuery(options.query), {
      method,
      headers,
      body,
      credentials: options.cookie ? 'include' : 'omit',
    })
  } catch {
    throw new ApiError(0, 'registry_unreachable', '无法连接 registry（检查网络或 registry 地址设置）')
  }

  const bytes = await res.arrayBuffer()
  const text = new TextDecoder().decode(bytes)
  if (!res.ok) {
    if (res.status === 401 && options.auth !== false) {
      // 401 旁路红线：只清 registry token + 弹登录，设备凭据分支不可达（本函数从不调用 PanelClient）
      await deleteRegistryToken(base)
      if (!options.silent401) unauthorizedHandler?.()
    }
    throw await toApiError(res, text)
  }
  return { status: res.status, headers: res.headers, text, bytes, json: () => JSON.parse(text) }
}

/* ---- better-auth client（cookie session；session 不落盘，刷新后用 API key 恢复） ---- */

/** 本仓只依赖 better-auth 基础能力；disableDefaultFetchPlugins 关掉 signIn.social 的自动整页跳转（弹窗优先，被拦再回退整页） */
interface RegistryAuthClient {
  signUp: {
    email: (input: {
      email: string
      password: string
      name: string
      username?: string
      displayName?: string
      callbackURL?: string
    }) => Promise<AuthResult<{ user: AuthUserView; token?: string | null }>>
  }
  signIn: {
    email: (input: { email: string; password: string; rememberMe?: boolean }) => Promise<AuthResult<{ user: AuthUserView }>>
    social: (input: {
      provider: 'github'
      callbackURL?: string
      errorCallbackURL?: string
    }) => Promise<AuthResult<{ url?: string; redirect?: boolean }>>
  }
  getSession: () => Promise<AuthResult<AuthSessionView | null>>
  signOut: () => Promise<AuthResult<unknown>>
}

let authClientInstance: RegistryAuthClient | null = null
let authClientBase = ''

export function registryAuth(): RegistryAuthClient {
  if (authClientInstance && authClientBase === registryConfig.baseUrl) return authClientInstance
  const client = createAuthClient({
    baseURL: registryConfig.baseUrl,
    disableDefaultFetchPlugins: true,
  })
  authClientBase = registryConfig.baseUrl
  authClientInstance = client as unknown as RegistryAuthClient
  return authClientInstance
}

/* ---- 账号：better-auth /api/auth/* + /-/v1/* ---- */

/** GET /-/v1/registry-info（匿名探测；可探测未保存的候选地址；不弹 401） */
export async function fetchRegistryInfo(baseUrl: string = registryConfig.baseUrl): Promise<RegistryInfo> {
  const res = await registryRequest('GET', '/-/v1/registry-info', {
    base: baseUrl,
    auth: false,
    silent401: true,
  })
  return res.json() as RegistryInfo
}

/** GET /-/v1/username-available（注册表单实时校验） */
export async function usernameAvailable(username: string): Promise<UsernameAvailableResponse> {
  const res = await registryRequest('GET', '/-/v1/username-available', {
    auth: false,
    silent401: true,
    query: { username },
  })
  return res.json() as UsernameAvailableResponse
}

/** POST /-/v1/login（§5.2 凭证换 token；成功即落 registry-tokens） */
export async function registryLogin(identifier: string, password: string): Promise<RegistryUser> {
  const res = await registryRequest('POST', '/-/v1/login', {
    auth: false,
    silent401: true,
    body: JSON.stringify({ identifier, password }),
  })
  const data = res.json() as RegistryLoginResponse
  await saveRegistryToken({
    registryBaseUrl: registryConfig.baseUrl,
    token: data.token,
    username: data.user.username,
    createdAt: Date.now(),
  })
  return data.user
}

/** GET /-/whoami（token 自省；401 静默——恢复流程调用方自行决定 UI） */
export async function registryWhoami(): Promise<RegistryUser> {
  const res = await registryRequest('GET', '/-/whoami', { silent401: true })
  return (res.json() as { user: RegistryUser }).user
}

/* ---- API key 管理（session cookie；路径与 better-auth /api/auth/api-key/* 一致） ---- */

export async function apiKeysCreate(name: string): Promise<RegistryApiKeyCreated> {
  const res = await registryRequest('POST', '/api/auth/api-key/create', {
    cookie: true,
    auth: false,
    silent401: true,
    body: JSON.stringify({ name }),
  })
  return res.json() as RegistryApiKeyCreated
}

export async function apiKeysList(): Promise<RegistryApiKey[]> {
  const res = await registryRequest('GET', '/api/auth/api-key/list', {
    cookie: true,
    auth: false,
    silent401: true,
  })
  const data = res.json() as { keys?: RegistryApiKey[] } | RegistryApiKey[]
  return Array.isArray(data) ? data : (data.keys ?? [])
}

export async function apiKeysDelete(keyId: string): Promise<void> {
  await registryRequest('POST', '/api/auth/api-key/delete', {
    cookie: true,
    auth: false,
    silent401: true,
    body: JSON.stringify({ keyId }),
  })
}

/* ---- 数据面 ---- */

export async function registrySearch(params: RegistrySearchParams): Promise<RegistrySearchResponse> {
  const res = await registryRequest('GET', '/-/v1/search', {
    auth: false,
    silent401: true,
    query: {
      q: params.q || undefined,
      keywords: params.keywords || undefined,
      author: params.author || undefined,
      sort: params.sort || undefined,
      size: params.size,
      from: params.from,
    },
  })
  return res.json() as RegistrySearchResponse
}

export async function fetchPackument(packageId: string): Promise<RegistryPackument> {
  const res = await registryRequest('GET', `/packages/${encodeURIComponent(packageId)}`, {
    auth: false,
    silent401: true,
  })
  return res.json() as RegistryPackument
}

/** GET /-/v1/me/packages（Bearer；401 旁路弹登录） */
export async function mePackages(): Promise<MePackage[]> {
  const res = await registryRequest('GET', '/-/v1/me/packages')
  const data = res.json() as { packages?: MePackage[] } | MePackage[]
  return Array.isArray(data) ? data : (data.packages ?? [])
}

/** POST /-/package/:id/deprecate {versions: 'all' | string[], message}；message null = 取消弃用 */
export async function deprecatePackage(
  packageId: string,
  body: { versions: 'all' | string[]; message: string | null },
): Promise<void> {
  await registryRequest('POST', `/-/package/${encodeURIComponent(packageId)}/deprecate`, {
    body: JSON.stringify(body),
  })
}

/** DELETE /packages/:id/versions/:v（72h 窗口；409 depended_on 带 dependents） */
export async function unpublishVersion(packageId: string, version: string): Promise<void> {
  await registryRequest(
    'DELETE',
    `/packages/${encodeURIComponent(packageId)}/versions/${encodeURIComponent(version)}`,
    { body: JSON.stringify({ reason: 'editor unpublish' }) },
  )
}

export async function getDistTags(packageId: string): Promise<Record<string, string>> {
  const res = await registryRequest('GET', `/-/package/${encodeURIComponent(packageId)}/dist-tags`, {
    auth: false,
    silent401: true,
  })
  return res.json() as Record<string, string>
}

/** PUT /-/package/:id/dist-tags（仅 latest 之外的 tag；latest 由发布自动维护） */
export async function putDistTags(packageId: string, tags: Record<string, string>): Promise<void> {
  await registryRequest('PUT', `/-/package/${encodeURIComponent(packageId)}/dist-tags`, {
    body: JSON.stringify(tags),
  })
}

export interface PublishParts {
  /** neomacro.json 文本（与 tarball 内清单逐字节一致） */
  manifest: string
  tarball: Blob
  changelog?: string
  visibility?: 'public' | 'private'
}

/** PUT /packages/:id（§7.3 multipart；Bearer；版本不可变 409 version_conflict） */
export async function publishPackage(packageId: string, parts: PublishParts): Promise<RegistryPublishResponse> {
  const form = new FormData()
  form.append('manifest', parts.manifest)
  form.append('tarball', parts.tarball, 'package.tar.gz')
  if (parts.changelog !== undefined && parts.changelog !== '') form.append('changelog', parts.changelog)
  if (parts.visibility) form.append('visibility', parts.visibility)
  const res = await registryRequest('PUT', `/packages/${encodeURIComponent(packageId)}`, {
    multipart: form,
  })
  return res.json() as RegistryPublishResponse
}

/** 409 version_conflict 识别（发布向导明确文案） */
export function isVersionConflict(err: unknown): boolean {
  return err instanceof ApiError && err.status === 409 && err.code === 'version_conflict'
}

/** 409 depended_on 载荷提取（unpublish 被依赖） */
export function dependedOnFrom(err: unknown): string[] {
  if (!(err instanceof ApiError) || err.status !== 409 || err.code !== 'depended_on') return []
  if (typeof err.payload !== 'object' || err.payload === null) return []
  const p = err.payload as { dependents?: unknown; error?: { detail?: { dependents?: unknown } } }
  const raw = Array.isArray(p.dependents)
    ? p.dependents
    : Array.isArray(p.error?.detail?.dependents)
      ? p.error?.detail?.dependents
      : []
  return raw.filter((d): d is string => typeof d === 'string')
}
