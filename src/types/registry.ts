/**
 * Registry Protocol v1 类型（对齐 registry-design.md §7 / §9.4 契约）。
 * registry 是自家协议，形状不对按错误处理；错误统一 `{ error: { code, message } }`
 * 契约英文直出（B-R9），不做本地化。
 */

/** GET /-/v1/registry-info：能力探测（mod 加源与 UI 适配的依据） */
export interface RegistryCapabilities {
  search: boolean
  distTags: boolean
  deprecate: boolean
  privatePackages: boolean
}

export interface RegistryLimits {
  maxTarballMb?: number
  maxFiles?: number
  maxDependencies?: number
  maxReadmeKb?: number
}

export interface RegistryInfo {
  schema: number
  name: string
  version?: string
  capabilities: RegistryCapabilities
  /** bearer / anonymous */
  authModes: string[]
  limits?: RegistryLimits
}

/** registry 用户（namespace 即 username） */
export interface RegistryUser {
  username: string
  displayName?: string | null
  role?: string
}

/** POST /-/v1/login：凭证换 token（§5.2；identifier 支持邮箱或 username） */
export interface RegistryLoginResponse {
  token: string
  expiresAt: string | null
  user: RegistryUser
}

export interface RegistryErrorShape {
  error: {
    code: string
    message?: string
    detail?: unknown
  }
}

/** GET /-/whoami：Bearer token 自省 */
export interface RegistryWhoamiResponse {
  user: RegistryUser
}

/** packument 版本体（§7.2） */
export interface RegistryPackumentVersion {
  version: string
  engines?: Record<string, string>
  /** 服务端从 engines 派生的展示字段 */
  minModVersion?: string
  mcVersions?: string[]
  permissions?: string[]
  dependencies?: Record<string, string>
  services?: Record<string, string>
  changelog?: string
  releasedAt?: string
  /** 弃用时为 message 字符串，否则 null */
  deprecated?: string | null
  dist: {
    tarball: string
    sha256: string
    size: number
    fileCount?: number
  }
}

/** GET /packages/:id：npm 风格 packument */
export interface RegistryPackument {
  schema: number
  id: string
  title: string
  author: string
  description?: string
  license?: string
  homepage?: string
  supportURL?: string
  keywords?: string[]
  visibility: 'public' | 'private'
  downloads?: number
  updatedAt?: string
  'dist-tags': Record<string, string>
  versions: Record<string, RegistryPackumentVersion>
  readme?: string
}

/** GET /-/v1/me/packages 条目：自己的包（含私有），发布向导「我的包」用 */
export interface MePackageVersion {
  version: string
  releasedAt?: string
  downloads?: number
  deprecated?: string | null
  /** 距发布是否仍在 72h unpublish 窗口内 */
  canUnpublish?: boolean
  sha256?: string
  size?: number
}

export interface MePackage {
  id: string
  title?: string
  description?: string
  visibility: 'public' | 'private'
  downloads?: number
  deprecatedMessage?: string | null
  createdAt?: string
  updatedAt?: string
  'dist-tags': Record<string, string>
  versions: MePackageVersion[]
}

/** GET /-/v1/search 响应（§7.1） */
export interface RegistrySearchPackage {
  id: string
  title?: string
  author?: string
  description?: string
  keywords?: string[]
  license?: string
  version?: string
  downloads?: number
  updatedAt?: string
  visibility?: 'public' | 'private'
  deprecated?: string | null
}

export interface RegistrySearchResponse {
  objects: { package: RegistrySearchPackage }[]
  total: number
}

export type RegistrySearchSort = 'relevance' | 'downloads' | 'updated' | 'newest'

export interface RegistrySearchParams {
  q?: string
  keywords?: string
  author?: string
  sort?: RegistrySearchSort
  size?: number
  from?: number
}

/** PUT /packages/:id 201 响应 */
export interface RegistryPublishResponse {
  id: string
  version: string
  dist: {
    tarball: string
    sha256: string
    size: number
    fileCount?: number
  }
}

/** mod 发布前置检查（§9.3 publish/status） */
export interface PublishStatusProblem {
  code: string
  packageId?: string
  message: string
}

export interface PublishStatusResponse {
  ok: boolean
  problems: PublishStatusProblem[]
  /** mod 回显的清单摘要（向导第③步「版本号直接读清单」） */
  manifest?: {
    packageId: string
    version: string
    author: string
    name: string
    engines?: Record<string, string>
    dependencies?: Record<string, string>
  }
}

/* ---- better-auth 侧（/api/auth/*） ---- */

/** better-auth 会话用户（editor 只消费白名单字段，服务端可加列） */
export interface AuthUserView {
  id?: string
  email?: string
  name?: string
  username?: string
  displayName?: string | null
  emailVerified?: boolean
}

export interface AuthSessionView {
  user: AuthUserView
  session?: Record<string, unknown>
}

/** better-auth client 统一返回 `{ data, error }` */
export interface AuthResult<T> {
  data: T | null
  error: { status?: number; statusText?: string; message?: string; code?: string } | null
}

/** GET /api/auth/api-key/list 条目（better-auth 契约：服务端根本不返回全文 key，只有 start/prefix 掩码） */
export interface RegistryApiKey {
  id: string
  name: string | null
  start: string | null
  prefix: string | null
  enabled?: boolean
  createdAt?: string
  expiresAt?: string | null
}

/** POST /api/auth/api-key/create 响应（key 只显示一次） */
export interface RegistryApiKeyCreated {
  key: string
  id: string
  name: string | null
  start: string | null
  prefix: string | null
  enabled?: boolean
  createdAt?: string
}

/** POST /-/v1/username-available 响应 */
export interface UsernameAvailableResponse {
  available: boolean
  reason?: string
}
