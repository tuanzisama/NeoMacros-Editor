/**
 * NeoMacros Marketplace API 类型定义
 * （对齐 mod 端 MarketplaceDtos / MarketplaceApiV1；依赖解析部分以 Phase 4 实现为准，
 *  字段全部做防御性可选，旧版 mod 缺字段时 UI 自动降级）。
 */
import type { MacroView } from './api'
import type { RegistryInfo } from './registry'

/** mod 发布前置检查（§9.3 publish/status；类型定义见 types/registry.ts） */
export type { PublishStatusResponse } from './registry'

export type MarketplaceCompatStatus =
  | 'compatible'
  | 'incompatible_mod'
  | 'incompatible_mc'
  | 'unknown'

/** CatalogQuery sort：与 registry /-/v1/search 对齐（§10.3） */
export type MarketplaceSort = 'relevance' | 'downloads' | 'updated' | 'newest'
export type MarketplaceViewMode = 'discover' | 'installed' | 'updates'

export interface MarketplaceSource {
  id: string
  name: string
  url: string
  enabled: boolean
  builtin: boolean
  priority: number
  /** 仅返回自定义请求头键名（密钥值永不回显） */
  headerNames: string[]
  addedAt: number
  ok: boolean
  error: string | null
  scriptCount: number
  lastFetchedAt: number
  supportsRemoteSearch: boolean
  /** registry 源的能力探测缓存（§9.4：registryInfo；token 永不回显） */
  registryInfo?: RegistryInfo | null
}

export interface MarketplaceSourcesResponse {
  sources: MarketplaceSource[]
}

export interface AddSourceRequest {
  url: string
  name?: string
  enabled?: boolean
  priority?: number
  headers?: Record<string, string>
  /** registry 源可选凭据（§5.3：mod 换 token，identifier/password 不落盘） */
  credentials?: RegistrySourceCredentials
  skipProbe?: boolean
}

export interface RegistrySourceCredentials {
  identifier: string
  password: string
}

export interface UpdateSourceRequest {
  name?: string
  url?: string
  enabled?: boolean
  priority?: number
  headers?: Record<string, string>
  removeHeaders?: string[]
  /** registry 凭据补登/重验证（换 token；identifier/password 不落盘） */
  credentials?: RegistrySourceCredentials
}

export interface MarketplaceVersion {
  version: string
  releasedAt: string
  changelog: string
  minModVersion: string
  mcVersions: string[]
  permissions: string[]
  downloadUrl: string
  sha256: string
  size: number
  compatibility: MarketplaceCompatStatus
  compatibilityReason: string
  /** 版本级弃用消息（registry 语义；§9.4 投影 packument） */
  deprecated?: string | null
}

export interface MarketplaceCatalogItem {
  sourceId: string
  sourceName: string
  sourceBuiltin: boolean
  /** 规范 package_id（author.name） */
  id: string
  title: string
  summary: string
  author: string
  /** 源索引的分类元数据（旧字段，仅做兼容保留，面板不再按类型渲染） */
  category?: string
  tags: string[]
  license: string
  homepage: string
  supportURL: string
  icon: string
  downloads: number
  rating: number | null
  updatedAt: string
  latestVersion: string
  permissions: string[]
  compatibility: MarketplaceCompatStatus
  compatibilityReason: string
  installed: boolean
  installedVersion: string | null
  installedMacroId: string | null
  installedSourceId: string | null
  updateAvailable: boolean
  locallyModified: boolean
  /** 直接依赖数（Phase 4 增补；旧版 mod 缺省） */
  dependencyCount?: number
  /** registry 语义（§9.4 catalog 增补；旧版 mod 缺省）：整包弃用消息 / 可见性 */
  deprecated?: string | null
  visibility?: 'public' | 'private'
}

export interface MarketplaceSourceStatus {
  id: string
  name: string
  ok: boolean
  error: string | null
  scriptCount: number
  lastFetchedAt: number
}

export interface MarketplaceCatalogResponse {
  items: MarketplaceCatalogItem[]
  total: number
  page: number
  pageSize: number
  availableTags: string[]
  sources: MarketplaceSourceStatus[]
}

/** 详情页的直接依赖条目（Phase 4 增补；缺省时详情页隐藏「依赖」页签） */
export interface MarketplaceDetailDependency {
  packageId: string
  /** 版本范围（npm 语义） */
  range: string
  /** 本机是否已装且满足范围 */
  satisfied?: boolean
  installedVersion?: string | null
  installed?: boolean
  sourceId?: string | null
  sourceName?: string | null
  locallyModified?: boolean
}

export interface MarketplaceScriptDetail {
  sourceId: string
  sourceName: string
  sourceBuiltin: boolean
  id: string
  title: string
  summary: string
  author: string
  /** 源索引的分类元数据（旧字段，仅做兼容保留，面板不再按类型渲染） */
  category?: string
  tags: string[]
  license: string
  homepage: string
  supportURL: string
  icon: string
  readme: string
  downloads: number
  rating: number | null
  updatedAt: string
  latestVersion: string
  versions: MarketplaceVersion[]
  installed: boolean
  installedVersion: string | null
  installedMacroId: string | null
  installedSourceId: string | null
  updateAvailable: boolean
  locallyModified: boolean
  modifiedFiles: string[]
  /** 直接依赖列表（Phase 4 增补；旧版 mod 缺省） */
  dependencies?: MarketplaceDetailDependency[]
  /** 直接依赖数（Phase 4 增补；旧版 mod 缺省） */
  dependencyCount?: number
  /** registry 语义（§9.4 详情增补；旧版 mod 缺省）：dist-tags / 弃用 / 可见性 / registry 地址 */
  distTags?: Record<string, string>
  deprecated?: string | null
  visibility?: 'public' | 'private'
  registryUrl?: string | null
}

export interface MarketplacePreviewFile {
  path: string
  content: string
  size: number
  binary: boolean
  truncated: boolean
}

export interface MarketplacePreviewResponse {
  sourceId: string
  scriptId: string
  version: string
  sha256: string
  verified: boolean
  files: MarketplacePreviewFile[]
}

export interface MarketplaceInstalledItem {
  packageId: string
  name: string
  macroId: string
  sourceId: string
  sourceName: string
  installedVersion: string
  latestVersion: string | null
  updateAvailable: boolean
  locallyModified: boolean
  modifiedFiles: string[]
  installedAt: number
  updatedAt: number
  directUrl: string | null
  /** 依赖本包的其他已安装包（Phase 4 增补；旧版 mod 缺省） */
  dependents?: string[]
  /** dependents.length（Phase 4 增补；旧版 mod 缺省） */
  usedByCount?: number
}

export interface MarketplaceInstalledResponse {
  items: MarketplaceInstalledItem[]
  updatableCount: number
}

export interface MarketplaceInstallRequest {
  sourceId?: string
  scriptId?: string
  /** 按包 id 直装（配合 resolve({packageId})） */
  packageId?: string
  version?: string
  enabled?: boolean
  force?: boolean
  overwrite?: boolean
  /** resolve 计划 id（依赖解析通过后必须携带） */
  planId?: string
  /** 是否一并安装计划中的依赖步骤 */
  installDependencies?: boolean
  /** 用户同意引入的新来源 id 列表 */
  acceptSources?: string[]
}

export interface MarketplaceInstallUrlRequest {
  url: string
  sha256?: string
  enabled?: boolean
  overwrite?: boolean
}

export interface MarketplaceInstallResponse {
  macro: MacroView
  record: MarketplaceInstalledItem
  requiresTrust: boolean
  /** 本次随根包一并安装的依赖（Phase 4 增补；旧版 mod 缺省） */
  dependencies?: MarketplaceInstalledItem[]
}

/** resolve 的一个有序步骤：复用已装（satisfied）/ 新装（install）/ 换版本（replace） */
export interface ResolveStep {
  packageId: string
  title: string
  /** 累计版本范围 */
  range: string
  requiredBy: string[]
  action: 'satisfied' | 'install' | 'replace'
  version: string
  installedVersion: string | null
  sourceId: string
  sourceName: string
  size: number
  sha256: string
  locallyModified: boolean
  permissions: string[]
  /** 该包自身声明的依赖（packageId → range） */
  dependencies: Record<string, string>
}

/** resolve 计划（POST /marketplace/resolve）：ok 计划带 planId 且短期可安装；否则给 problems */
export interface ResolvePlan {
  planId: string | null
  expiresAt: number | null
  ok: boolean
  root: { id: string; version: string; sourceId: string; sourceName: string } | null
  steps: ResolveStep[]
  /** 计划将引入的新市场来源（需用户勾选同意） */
  newSources: { id: string; name: string; url?: string }[]
  /** 全部步骤权限的并集 */
  permissionUnion: string[]
  warnings: { code: string; packageId?: string; message: string }[]
  problems: { code: string; packageId?: string; message: string }[]
}

export interface ResolveRequest {
  sourceId?: string
  scriptId?: string
  version?: string
  packageId?: string
}

export interface MarketplaceConflictPayload {
  reason: 'package_conflict' | 'local_modified' | 'in_use'
  message: string
  existingMacroId: string | null
  modifiedFiles: string[]
  /** reason=in_use 时：依赖本包的其他包 id 列表 */
  dependents: string[]
}

/** GET /marketplace/locate?id= ：按包 id 在全部源中定位市场条目（未命中 found=false） */
export interface MarketplaceLocateResult {
  found: boolean
  packageId?: string
  sourceId?: string | null
  sourceName?: string | null
  scriptId?: string | null
  title?: string | null
  installed?: boolean
}

/** POST /marketplace/publish/pack 响应（§9.3：octet-stream + X-Neo-* 头投影） */
export interface PublishPackResult {
  bytes: ArrayBuffer
  packageId: string
  version: string
  sha256: string
  size: number
  /** X-Neo-Manifest 文本（neomacro.json）；缺失时调用方回落文件 API 读取 */
  manifest: string | null
}

export interface PermissionDescriptor {
  label: string
  risk: 'high' | 'medium'
  summary: string
}

export const PERMISSION_META: Record<string, PermissionDescriptor> = {
  java: {
    label: 'Java 互操作 (java)',
    risk: 'high',
    summary: '可调用 JVM 类与反射接口，拥有极高权限，请务必仔细审查全部源码后再授权。',
  },
  fs: {
    label: '本地文件系统 (fs)',
    risk: 'high',
    summary: '可在授权范围内读写本地磁盘文件，请确认脚本仅操作预期路径。',
  },
  net: {
    label: '网络访问 (net)',
    risk: 'medium',
    summary: '可发起 HTTP/WebSocket 网络请求，与外部服务交换数据。',
  },
  command: {
    label: '客户端命令 (command)',
    risk: 'medium',
    summary: '可注册或执行游戏客户端命令。',
  },
  packet: {
    label: '网络数据包 (packet)',
    risk: 'medium',
    summary: '可监听、拦截或构造底层游戏数据包。',
  },
}

export function describePermission(perm: string): PermissionDescriptor {
  const key = perm.toLowerCase()
  return (
    PERMISSION_META[key] ?? {
      label: perm,
      risk: 'medium',
      summary: `脚本声明了能力 "${perm}"，首次运行将在游戏内弹出授权确认。`,
    }
  )
}
