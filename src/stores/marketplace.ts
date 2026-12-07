/**
 * Marketplace 响应式状态中心：来源列表、聚合目录、详情与代码预览、已装更新角标、SSE 联动。
 */
import { computed, reactive } from 'vue'
import { ApiError } from '@/types/api'
import type {
  AddSourceRequest,
  MarketplaceCatalogItem,
  MarketplaceInstallRequest,
  MarketplaceInstallResponse,
  MarketplaceInstallUrlRequest,
  MarketplaceInstalledItem,
  MarketplacePreviewResponse,
  MarketplaceScriptDetail,
  MarketplaceSort,
  MarketplaceSource,
  MarketplaceSourceStatus,
  MarketplaceViewMode,
  UpdateSourceRequest,
} from '@/types/marketplace'
import {
  addMarketplaceSource,
  deleteMarketplaceSource,
  getMarketplaceScriptDetail,
  installMarketplaceFromUrl,
  installMarketplaceScript,
  listMarketplaceInstalled,
  listMarketplaceSources,
  previewMarketplaceScriptFiles,
  queryMarketplaceCatalog,
  refreshMarketplaceSources,
  uninstallMarketplaceScript,
  updateMarketplaceSource,
} from '@/api/marketplace'
import { sse } from '@/api/sse'
import { refresh as refreshMacros } from '@/stores/macros'

export interface MarketplaceFilters {
  q: string
  source: string
  category: string
  tag: string
  sort: MarketplaceSort
  view: MarketplaceViewMode
  page: number
  pageSize: number
}

interface MarketplaceState {
  /** false = 连接到了不含市场端点的旧版 Mod（404 降级） */
  supported: boolean
  loading: boolean
  refreshing: boolean
  error: string
  sources: MarketplaceSource[]
  sourceStatuses: MarketplaceSourceStatus[]
  catalog: MarketplaceCatalogItem[]
  total: number
  availableTags: string[]
  installed: MarketplaceInstalledItem[]
  updatableCount: number
  filters: MarketplaceFilters
  detail: MarketplaceScriptDetail | null
  detailLoading: boolean
  detailError: string
  preview: MarketplacePreviewResponse | null
  previewLoading: boolean
  previewError: string
  /** 正在执行安装/更新/卸载的 script packageId 集合 */
  busyIds: Set<string>
  showSourcesModal: boolean
  showDirectInstallModal: boolean
}

export const marketplace = reactive<MarketplaceState>({
  supported: true,
  loading: false,
  refreshing: false,
  error: '',
  sources: [],
  sourceStatuses: [],
  catalog: [],
  total: 0,
  availableTags: [],
  installed: [],
  updatableCount: 0,
  filters: {
    q: '',
    source: '',
    category: '',
    tag: '',
    sort: 'relevance',
    view: 'discover',
    page: 1,
    pageSize: 24,
  },
  detail: null,
  detailLoading: false,
  detailError: '',
  preview: null,
  previewLoading: false,
  previewError: '',
  busyIds: new Set(),
  showSourcesModal: false,
  showDirectInstallModal: false,
})

export const failedSources = computed(() =>
  marketplace.sourceStatuses.filter((s) => !s.ok && s.error),
)

export async function loadInstalled(): Promise<void> {
  try {
    const res = await listMarketplaceInstalled()
    marketplace.supported = true
    marketplace.installed = res.items
    marketplace.updatableCount = res.updatableCount
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) {
      marketplace.supported = false
      marketplace.installed = []
      marketplace.updatableCount = 0
      return
    }
    // 后台更新角标拉取失败不弹窗打扰
  }
}

export async function loadSources(): Promise<void> {
  try {
    const res = await listMarketplaceSources()
    marketplace.supported = true
    marketplace.sources = res.sources
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) {
      marketplace.supported = false
      return
    }
    throw e
  }
}

export async function loadCatalog(): Promise<void> {
  marketplace.loading = true
  marketplace.error = ''
  try {
    const f = marketplace.filters
    const [catRes] = await Promise.all([
      queryMarketplaceCatalog({
        q: f.q,
        source: f.source,
        category: f.category,
        tag: f.tag,
        sort: f.sort,
        view: f.view,
        page: f.page,
        pageSize: f.pageSize,
      }),
      loadSources().catch(() => {
        /* 来源列表随 catalog 状态一并呈现 */
      }),
    ])
    marketplace.supported = true
    marketplace.catalog = catRes.items
    marketplace.total = catRes.total
    marketplace.availableTags = catRes.availableTags
    marketplace.sourceStatuses = catRes.sources
    void loadInstalled()
  } catch (e) {
    if (e instanceof ApiError && e.status === 404 && !marketplace.filters.source) {
      marketplace.supported = false
      marketplace.catalog = []
      return
    }
    marketplace.error = e instanceof ApiError ? e.message || e.label : String(e)
  } finally {
    marketplace.loading = false
  }
}

export async function refreshAllSources(sourceId?: string): Promise<void> {
  marketplace.refreshing = true
  try {
    const res = await refreshMarketplaceSources(sourceId)
    marketplace.sources = res.sources
    await loadCatalog()
    if (marketplace.detail) {
      await loadDetail(marketplace.detail.sourceId, marketplace.detail.id)
    }
  } finally {
    marketplace.refreshing = false
  }
}

export async function createSource(req: AddSourceRequest): Promise<MarketplaceSource> {
  const created = await addMarketplaceSource(req)
  await loadSources()
  await loadCatalog()
  return created
}

export async function editSource(id: string, req: UpdateSourceRequest): Promise<MarketplaceSource> {
  const updated = await updateMarketplaceSource(id, req)
  await loadSources()
  await loadCatalog()
  return updated
}

export async function removeSource(id: string): Promise<void> {
  await deleteMarketplaceSource(id)
  if (marketplace.filters.source === id) marketplace.filters.source = ''
  await loadSources()
  await loadCatalog()
}

export async function loadDetail(sourceId: string, scriptId: string): Promise<void> {
  marketplace.detailLoading = true
  marketplace.detailError = ''
  marketplace.preview = null
  marketplace.previewError = ''
  try {
    marketplace.detail = await getMarketplaceScriptDetail(sourceId, scriptId)
  } catch (e) {
    marketplace.detail = null
    marketplace.detailError = e instanceof ApiError ? e.message || e.label : String(e)
  } finally {
    marketplace.detailLoading = false
  }
}

export async function loadPreview(
  sourceId: string,
  scriptId: string,
  version?: string,
): Promise<void> {
  marketplace.previewLoading = true
  marketplace.previewError = ''
  try {
    marketplace.preview = await previewMarketplaceScriptFiles(sourceId, scriptId, version)
  } catch (e) {
    marketplace.preview = null
    marketplace.previewError = e instanceof ApiError ? e.message || e.label : String(e)
  } finally {
    marketplace.previewLoading = false
  }
}

export async function runInstall(
  req: MarketplaceInstallRequest,
): Promise<MarketplaceInstallResponse> {
  const busyKey = req.scriptId ?? req.packageId ?? ''
  marketplace.busyIds.add(busyKey)
  try {
    const result = await installMarketplaceScript(req)
    await Promise.all([refreshMacros(), loadInstalled()])
    void loadCatalog()
    if (marketplace.detail && marketplace.detail.id === busyKey) {
      void loadDetail(marketplace.detail.sourceId, marketplace.detail.id)
    }
    return result
  } finally {
    marketplace.busyIds.delete(busyKey)
  }
}

export async function runInstallUrl(
  req: MarketplaceInstallUrlRequest,
): Promise<MarketplaceInstallResponse> {
  const result = await installMarketplaceFromUrl(req)
  await Promise.all([refreshMacros(), loadInstalled()])
  void loadCatalog()
  return result
}

export async function runUninstall(packageId: string, opts?: { force?: boolean }): Promise<void> {
  marketplace.busyIds.add(packageId)
  try {
    await uninstallMarketplaceScript(packageId, opts)
    await Promise.all([refreshMacros(), loadInstalled()])
    void loadCatalog()
    if (marketplace.detail && marketplace.detail.id === packageId) {
      void loadDetail(marketplace.detail.sourceId, marketplace.detail.id)
    }
  } finally {
    marketplace.busyIds.delete(packageId)
  }
}

let sseBound = false
let syncTimer: ReturnType<typeof setTimeout> | null = null

export function bindMarketplaceSse(): void {
  if (sseBound) return
  sseBound = true
  sse.onMarketplaceChanged(() => {
    if (syncTimer !== null) clearTimeout(syncTimer)
    syncTimer = setTimeout(() => {
      syncTimer = null
      void loadInstalled()
    }, 300)
  })
}
