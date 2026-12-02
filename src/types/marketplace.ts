/**
 * NeoMacros Marketplace API 类型定义（对齐 Mod 端 MarketplaceDtos & MarketplaceApiV1）。
 */
import type { MacroCategory, MacroView } from './api'

export type MarketplaceCompatStatus =
  | 'compatible'
  | 'incompatible_mod'
  | 'incompatible_mc'
  | 'unknown'

export type MarketplaceSort = 'popular' | 'updated' | 'name' | 'rating'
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
  skipProbe?: boolean
}

export interface UpdateSourceRequest {
  name?: string
  url?: string
  enabled?: boolean
  priority?: number
  headers?: Record<string, string>
  removeHeaders?: string[]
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
  category: MacroCategory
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

export interface MarketplaceScriptDetail {
  sourceId: string
  sourceName: string
  sourceBuiltin: boolean
  id: string
  title: string
  summary: string
  author: string
  category: MacroCategory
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
  category: MacroCategory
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
}

export interface MarketplaceInstalledResponse {
  items: MarketplaceInstalledItem[]
  updatableCount: number
}

export interface MarketplaceInstallRequest {
  sourceId: string
  scriptId: string
  version?: string
  enabled?: boolean
  force?: boolean
  overwrite?: boolean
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
}

export interface MarketplaceConflictPayload {
  reason: 'package_conflict' | 'local_modified'
  message: string
  existingMacroId: string | null
  modifiedFiles: string[]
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
