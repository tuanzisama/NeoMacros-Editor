/**
 * Marketplace 端点封装（全部走 NM1 签名客户端）。
 */
import { client } from './client'
import { ApiError } from '@/types/api'
import type {
  AddSourceRequest,
  MarketplaceCatalogResponse,
  MarketplaceConflictPayload,
  MarketplaceInstallRequest,
  MarketplaceInstallResponse,
  MarketplaceInstallUrlRequest,
  MarketplaceInstalledResponse,
  MarketplaceLocateResult,
  MarketplacePreviewResponse,
  MarketplaceScriptDetail,
  MarketplaceSort,
  MarketplaceSource,
  MarketplaceSourcesResponse,
  MarketplaceViewMode,
  PublishPackResult,
  PublishStatusResponse,
  ResolvePlan,
  ResolveRequest,
  UpdateSourceRequest,
} from '@/types/marketplace'

export async function listMarketplaceSources(): Promise<MarketplaceSourcesResponse> {
  const res = await client.request('GET', '/api/v1/marketplace/sources')
  return res.json() as MarketplaceSourcesResponse
}

export async function addMarketplaceSource(req: AddSourceRequest): Promise<MarketplaceSource> {
  const res = await client.request('POST', '/api/v1/marketplace/sources', {
    body: JSON.stringify(req),
  })
  return res.json() as MarketplaceSource
}

export async function updateMarketplaceSource(
  id: string,
  req: UpdateSourceRequest,
): Promise<MarketplaceSource> {
  const res = await client.request('PUT', `/api/v1/marketplace/sources/${encodeURIComponent(id)}`, {
    body: JSON.stringify(req),
  })
  return res.json() as MarketplaceSource
}

export async function deleteMarketplaceSource(id: string): Promise<void> {
  await client.request('DELETE', `/api/v1/marketplace/sources/${encodeURIComponent(id)}`)
}

export async function refreshMarketplaceSources(
  sourceId?: string,
): Promise<MarketplaceSourcesResponse> {
  const res = await client.request('POST', '/api/v1/marketplace/sources/refresh', {
    body: JSON.stringify(sourceId ? { sourceId } : {}),
  })
  return res.json() as MarketplaceSourcesResponse
}

export interface CatalogQuery {
  q?: string
  source?: string
  category?: string
  tag?: string
  sort?: MarketplaceSort
  view?: MarketplaceViewMode
  page?: number
  pageSize?: number
}

export async function queryMarketplaceCatalog(
  query: CatalogQuery,
): Promise<MarketplaceCatalogResponse> {
  const res = await client.request('GET', '/api/v1/marketplace/catalog', {
    query: {
      q: query.q || undefined,
      source: query.source || undefined,
      category: query.category || undefined,
      tag: query.tag || undefined,
      sort: query.sort || undefined,
      view: query.view || undefined,
      page: query.page,
      pageSize: query.pageSize,
    },
  })
  return res.json() as MarketplaceCatalogResponse
}

export async function getMarketplaceScriptDetail(
  sourceId: string,
  scriptId: string,
): Promise<MarketplaceScriptDetail> {
  const res = await client.request(
    'GET',
    `/api/v1/marketplace/scripts/${encodeURIComponent(sourceId)}/${encodeURIComponent(scriptId)}`,
  )
  return res.json() as MarketplaceScriptDetail
}

export async function previewMarketplaceScriptFiles(
  sourceId: string,
  scriptId: string,
  version?: string,
): Promise<MarketplacePreviewResponse> {
  const res = await client.request(
    'GET',
    `/api/v1/marketplace/scripts/${encodeURIComponent(sourceId)}/${encodeURIComponent(scriptId)}/files`,
    { query: { version: version || undefined } },
  )
  return res.json() as MarketplacePreviewResponse
}

export async function listMarketplaceInstalled(): Promise<MarketplaceInstalledResponse> {
  const res = await client.request('GET', '/api/v1/marketplace/installed')
  return res.json() as MarketplaceInstalledResponse
}

export async function installMarketplaceScript(
  req: MarketplaceInstallRequest,
): Promise<MarketplaceInstallResponse> {
  const res = await client.request('POST', '/api/v1/marketplace/install', {
    body: JSON.stringify(req),
  })
  return res.json() as MarketplaceInstallResponse
}

export async function installMarketplaceFromUrl(
  req: MarketplaceInstallUrlRequest,
): Promise<MarketplaceInstallResponse> {
  const res = await client.request('POST', '/api/v1/marketplace/install-url', {
    body: JSON.stringify(req),
  })
  return res.json() as MarketplaceInstallResponse
}

export async function uninstallMarketplaceScript(
  packageId: string,
  opts?: { force?: boolean },
): Promise<void> {
  await client.request(
    'POST',
    `/api/v1/marketplace/uninstall/${encodeURIComponent(packageId)}`,
    { body: JSON.stringify({ confirm: true, force: opts?.force === true }) },
  )
}

/**
 * 依赖解析：安装/更新前取计划（复用/安装/替换步骤、权限并集、新来源与问题）。
 * ok 计划带 planId（短期有效）；安装请求须回带 planId + acceptSources。
 */
export async function resolveMarketplace(req: ResolveRequest): Promise<ResolvePlan> {
  const res = await client.request('POST', '/api/v1/marketplace/resolve', {
    body: JSON.stringify(req),
  })
  return res.json() as ResolvePlan
}

/** 按包 id 在全部启用来源中定位市场条目（详情页依赖跳转用）。 */
export async function locateMarketplace(packageId: string): Promise<MarketplaceLocateResult> {
  const res = await client.request('GET', '/api/v1/marketplace/locate', {
    query: { id: packageId },
  })
  return res.json() as MarketplaceLocateResult
}

/** 从 409 ApiError 中提取结构化市场冲突载荷（package_conflict / local_modified / in_use） */
export function marketplaceConflictFrom(err: unknown): MarketplaceConflictPayload | null {
  if (!(err instanceof ApiError) || err.status !== 409) return null
  if (typeof err.payload !== 'object' || err.payload === null) return null
  const p = err.payload as {
    reason?: unknown
    existingMacroId?: unknown
    modifiedFiles?: unknown
    dependents?: unknown
  }
  if (p.reason !== 'package_conflict' && p.reason !== 'local_modified' && p.reason !== 'in_use') {
    return null
  }
  return {
    reason: p.reason,
    message: err.message,
    existingMacroId: typeof p.existingMacroId === 'string' ? p.existingMacroId : null,
    modifiedFiles: Array.isArray(p.modifiedFiles)
      ? p.modifiedFiles.filter((f): f is string => typeof f === 'string')
      : [],
    dependents: Array.isArray(p.dependents)
      ? p.dependents.filter((d): d is string => typeof d === 'string')
      : [],
  }
}

/* ---- 发布（§9.3：打包在 mod，上传直连 registry） ---- */

/** 发布前置检查：清单合法、engines、依赖在 registry 上是否存在 */
export async function publishStatus(packageId: string): Promise<PublishStatusResponse> {
  const res = await client.request(
    'POST',
    `/api/v1/marketplace/publish/status/${encodeURIComponent(packageId)}`,
    { body: JSON.stringify({}) },
  )
  return res.json() as PublishStatusResponse
}

/**
 * 头值归一化：X-Neo-Manifest 按 mod 契约是 JSON 字符串编码（HTTP 头禁换行，mod 把
 * neomacro.json 文本 JSON.stringify 后放进头）→ 起始为 `"` 时 JSON.parse 解包；
 * 兼容旧式 percent-encoding（dev-stub 早期口径）；其余四个头（Package-Id/Version/Sha256/Size）是普通文本。
 */
function neoHeader(headers: Headers, name: string): string | null {
  const v = headers.get(name)
  if (v === null) return null
  const trimmed = v.trim()
  if (trimmed.startsWith('"')) {
    try {
      return JSON.parse(trimmed) as string
    } catch {
      return trimmed
    }
  }
  if (/%[0-9A-Fa-f]{2}/.test(trimmed)) {
    try {
      return decodeURIComponent(trimmed)
    } catch {
      return trimmed
    }
  }
  return trimmed
}

/**
 * 打包：mod 以安装同款规则打 .tar.gz，响应 octet-stream + X-Neo-Package-Id /
 * X-Neo-Version / X-Neo-Sha256 / X-Neo-Size / X-Neo-Manifest。
 * editor 拿到字节后用自己的 API key 直传 registry（NM1 签名照常，本请求仍走 PanelClient）。
 */
export async function publishPack(packageId: string): Promise<PublishPackResult> {
  const res = await client.request('POST', '/api/v1/marketplace/publish/pack', {
    body: JSON.stringify({ id: packageId }),
    headers: { Accept: 'application/octet-stream' },
  })
  return {
    bytes: res.bytes,
    packageId: neoHeader(res.headers, 'X-Neo-Package-Id') ?? packageId,
    version: neoHeader(res.headers, 'X-Neo-Version') ?? '',
    sha256: neoHeader(res.headers, 'X-Neo-Sha256') ?? '',
    size: Number(neoHeader(res.headers, 'X-Neo-Size') ?? res.bytes.byteLength),
    manifest: neoHeader(res.headers, 'X-Neo-Manifest'),
  }
}
