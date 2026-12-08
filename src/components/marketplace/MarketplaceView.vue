<script setup lang="ts">
/**
 * 独立脚本市场工作区（/marketplace 与 /marketplace/:sourceId/:scriptId）：
 * 左栏 220px 视图/来源/分类/标签导航，右区搜索卡片流与富详情页切换。
 */
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type {
  MarketplaceCatalogItem,
  MarketplaceSort,
  MarketplaceViewMode,
} from '@/types/marketplace'
import { marketplaceConflictFrom } from '@/api/marketplace'
import {
  failedSources,
  loadCatalog,
  loadDetail,
  marketplace,
  refreshAllSources,
  runInstall,
} from '@/stores/marketplace'
import { notify } from '@/stores/workspace'
import { requireSignIn } from '@/stores/account'
import { connection } from '@/stores/connection'
import AppButton from '@/components/ui/AppButton.vue'
import AppInput from '@/components/ui/AppInput.vue'
import AppSelect from '@/components/ui/AppSelect.vue'
import ScriptCard from './ScriptCard.vue'
import ScriptDetailView from './ScriptDetailView.vue'
import InstallConfirmModal, { type InstallIntent } from './InstallConfirmModal.vue'
import SourcesModal from './SourcesModal.vue'
import DirectInstallModal from './DirectInstallModal.vue'
import PublishWizard from './PublishWizard.vue'
import AccountSection from '@/components/account/AccountSection.vue'

const route = useRoute()
const router = useRouter()

const isDetailRoute = computed(() => route.name === 'marketplace-detail')
const installIntent = ref<InstallIntent | null>(null)
const updatingAll = ref(false)
const showPublish = ref(false)

const sortModel = computed<string>({
  get: () => marketplace.filters.sort,
  set: (v) => {
    marketplace.filters.sort = v as MarketplaceSort
    marketplace.filters.page = 1
    void loadCatalog()
  },
})

const SORT_OPTIONS = [
  { value: 'relevance', label: '按相关性' },
  { value: 'downloads', label: '下载最多' },
  { value: 'updated', label: '最近更新' },
  { value: 'newest', label: '最新发布' },
]

/** 发布入口：未登录先弹登录，登录成功自动续跑向导 */
function openPublish(): void {
  requireSignIn(() => {
    showPublish.value = true
  })
}

const totalPages = computed(() =>
  Math.max(1, Math.ceil(marketplace.total / marketplace.filters.pageSize)),
)

const enabledSources = computed(() => marketplace.sources.filter((s) => s.enabled))

const searchInput = ref(marketplace.filters.q)
let searchTimer: ReturnType<typeof setTimeout> | null = null

function onSearchChange(val: string): void {
  searchInput.value = val
  if (searchTimer !== null) clearTimeout(searchTimer)
  searchTimer = setTimeout(() => {
    marketplace.filters.q = val
    marketplace.filters.page = 1
    void loadCatalog()
  }, 250)
}

function clearSearch(): void {
  searchInput.value = ''
  marketplace.filters.q = ''
  marketplace.filters.page = 1
  void loadCatalog()
}

function selectView(view: MarketplaceViewMode): void {
  marketplace.filters.view = view
  marketplace.filters.page = 1
  if (isDetailRoute.value) void router.push({ name: 'marketplace' })
  void loadCatalog()
}

function selectSource(sourceId: string): void {
  marketplace.filters.source = marketplace.filters.source === sourceId ? '' : sourceId
  marketplace.filters.page = 1
  if (isDetailRoute.value) void router.push({ name: 'marketplace' })
  void loadCatalog()
}

function selectTag(tag: string): void {
  marketplace.filters.tag = marketplace.filters.tag === tag ? '' : tag
  marketplace.filters.page = 1
  if (isDetailRoute.value) void router.push({ name: 'marketplace' })
  void loadCatalog()
}

function goPage(next: number): void {
  if (next < 1 || next > totalPages.value) return
  marketplace.filters.page = next
  void loadCatalog()
}

function openDetail(item: MarketplaceCatalogItem): void {
  void router.push({
    name: 'marketplace-detail',
    params: { sourceId: item.sourceId, scriptId: item.id },
  })
}

function backToList(): void {
  void router.push({ name: 'marketplace' })
}

function openInstallForItem(item: MarketplaceCatalogItem): void {
  installIntent.value = {
    sourceId: item.sourceId,
    sourceName: item.sourceName,
    scriptId: item.id,
    title: item.title,
    version: item.latestVersion,
    sha256: '',
    permissions: item.permissions,
    isUpdate: item.installed,
    compatibility: item.compatibility,
    compatibilityReason: item.compatibilityReason,
  }
}

async function onRefresh(): Promise<void> {
  try {
    await refreshAllSources()
    notify('市场索引已刷新', 'success')
  } catch (e) {
    notify(e instanceof Error ? e.message : String(e), 'error')
  }
}

async function updateAll(): Promise<void> {
  if (updatingAll.value) return
  const targets = marketplace.catalog.filter((i) => i.installed && i.updateAvailable)
  if (targets.length === 0) return
  updatingAll.value = true
  let ok = 0
  let skipped = 0
  try {
    for (const item of targets) {
      try {
        await runInstall({
          sourceId: item.sourceId,
          scriptId: item.id,
          version: item.latestVersion,
        })
        ok++
      } catch (e) {
        if (marketplaceConflictFrom(e)) {
          skipped++
        } else {
          notify(`更新 ${item.id} 失败：${e instanceof Error ? e.message : String(e)}`, 'error')
        }
      }
    }
    if (ok > 0) notify(`已更新 ${ok} 个脚本${skipped > 0 ? `（${skipped} 个因本地修改需手动确认）` : ''}`, 'success')
    else if (skipped > 0) notify(`${skipped} 个脚本存在本地修改，请逐一点击更新确认`, 'warning')
  } finally {
    updatingAll.value = false
  }
}

function syncRoute(): void {
  if (route.name === 'marketplace-detail') {
    const sourceId = String(route.params.sourceId ?? '')
    const scriptId = String(route.params.scriptId ?? '')
    if (sourceId && scriptId) {
      void loadDetail(sourceId, scriptId)
    }
  } else {
    marketplace.detail = null
    void loadCatalog()
  }
}

watch(
  () => [route.name, route.params.sourceId, route.params.scriptId] as const,
  syncRoute,
)

// boot 竞态兜底：直链进入本视图时 connect 尚在探测，首个请求会以「未配置服务地址」失败；
// 连接到达 online 后重跑一次路由同步（catalog/detail 皆覆盖）。
watch(
  () => connection.status,
  (status, prev) => {
    if (status === 'online' && prev !== 'online') syncRoute()
  },
)

onMounted(() => {
  syncRoute()
  if (route.name === 'marketplace-detail' && marketplace.sources.length === 0) {
    void loadCatalog()
  }
})
</script>

<template>
  <div class="market-shell">
    <!-- 左导航栏（220px） -->
    <aside class="nav-rail">
      <div class="nav-scroll">
        <div class="nav-group">
          <div class="group-title">视图</div>
          <button
            class="nav-item"
            :class="{ active: !isDetailRoute && marketplace.filters.view === 'discover' }"
            @click="selectView('discover')"
          >
            <i-codicon-extensions />
            <span class="grow">发现脚本</span>
          </button>
          <button
            class="nav-item"
            :class="{ active: !isDetailRoute && marketplace.filters.view === 'installed' }"
            @click="selectView('installed')"
          >
            <i-codicon-package />
            <span class="grow">已安装</span>
            <span v-if="marketplace.installed.length > 0" class="pill">{{ marketplace.installed.length }}</span>
          </button>
          <button
            class="nav-item"
            :class="{ active: !isDetailRoute && marketplace.filters.view === 'updates' }"
            @click="selectView('updates')"
          >
            <i-codicon-arrow-circle-up />
            <span class="grow">可更新</span>
            <span v-if="marketplace.updatableCount > 0" class="pill accent">
              {{ marketplace.updatableCount }}
            </span>
          </button>
        </div>

        <div class="nav-group">
          <div class="group-title">
            <span>市场来源</span>
            <button class="tiny-link" title="管理来源" @click="marketplace.showSourcesModal = true">管理</button>
          </div>
          <button
            class="nav-item"
            :class="{ active: !marketplace.filters.source }"
            @click="selectSource('')"
          >
            <i-codicon-globe />
            <span class="grow">全部来源</span>
          </button>
          <button
            v-for="src in enabledSources"
            :key="src.id"
            class="nav-item"
            :class="{ active: marketplace.filters.source === src.id }"
            :title="src.error ? `${src.url}\n错误：${src.error}` : src.url"
            @click="selectSource(src.id)"
          >
            <span class="src-dot" :class="{ ok: src.ok, err: !src.ok }" />
            <span class="grow truncate">{{ src.name }}</span>
            <span v-if="src.ok && src.scriptCount > 0" class="pill">{{ src.scriptCount }}</span>
          </button>
        </div>

        <div v-if="marketplace.availableTags.length > 0" class="nav-group">
          <div class="group-title">标签</div>
          <div class="tags-wrap">
            <button
              v-for="t in marketplace.availableTags.slice(0, 18)"
              :key="t"
              class="tag-btn"
              :class="{ active: marketplace.filters.tag === t }"
              @click="selectTag(t)"
            >
              #{{ t }}
            </button>
          </div>
        </div>
      </div>

      <div class="nav-footer">
        <AppButton variant="primary" class="full" @click="openPublish">
          <i-codicon-arrow-circle-up />
          发布包
        </AppButton>
        <AppButton variant="ghost" class="full" @click="marketplace.showSourcesModal = true">
          <i-codicon-globe />
          管理市场来源
        </AppButton>
        <AppButton variant="ghost" class="full" @click="marketplace.showDirectInstallModal = true">
          <i-codicon-link />
          从 URL 安装
        </AppButton>
        <div class="nav-footer-sep" />
        <AccountSection />
      </div>
    </aside>

    <!-- 右侧内容区 -->
    <section class="market-main">
      <!-- 旧版 Mod 降级提示 -->
      <div v-if="!marketplace.supported" class="empty-state">
        <i-codicon-extensions class="empty-icon" />
        <h2>当前连接的 Mod 版本暂不支持脚本市场</h2>
        <p>请将游戏内的 NeoMacros 升级到包含 Marketplace API 的版本后再试。</p>
      </div>

      <!-- 详情视图 -->
      <template v-else-if="isDetailRoute">
        <div v-if="marketplace.detailLoading" class="empty-state">加载脚本详情中…</div>
        <div v-else-if="marketplace.detailError" class="empty-state err">
          <p>{{ marketplace.detailError }}</p>
          <AppButton variant="ghost" @click="backToList">返回脚本列表</AppButton>
        </div>
        <ScriptDetailView
          v-else-if="marketplace.detail"
          :detail="marketplace.detail"
          @back="backToList"
          @install="installIntent = $event"
        />
      </template>

      <!-- 目录网格视图 -->
      <template v-else>
        <header class="toolbar">
          <div class="search-box">
            <i-codicon-search class="s-icon" />
            <AppInput
              :model-value="searchInput"
              class="s-input"
              placeholder="搜索脚本名称、package_id、作者或标签…"
              @update:model-value="onSearchChange"
            />
            <button v-if="searchInput" class="s-clear" title="清空" @click="clearSearch">
              <i-codicon-close />
            </button>
          </div>

          <div class="sort-wrap">
            <AppSelect v-model="sortModel" :options="SORT_OPTIONS" />
          </div>

          <AppButton
            v-if="marketplace.filters.view === 'updates' && marketplace.updatableCount > 0"
            variant="primary"
            :disabled="updatingAll"
            @click="updateAll"
          >
            <i-codicon-arrow-circle-up />
            {{ updatingAll ? '更新中…' : '全部更新' }}
          </AppButton>

          <AppButton
            variant="ghost"
            :disabled="marketplace.refreshing"
            title="强制刷新全部已启用来源"
            @click="onRefresh"
          >
            <i-codicon-refresh />
            {{ marketplace.refreshing ? '刷新中…' : '刷新索引' }}
          </AppButton>
        </header>

        <!-- 部分源故障非阻塞提示 -->
        <div v-if="failedSources.length > 0" class="warn-strip">
          <i-codicon-warning />
          <span class="grow">
            部分来源拉取失败：{{ failedSources.map((s) => `${s.name}（${s.error}）`).join('；') }}
          </span>
          <AppButton variant="ghost" class="sm" @click="onRefresh">重试</AppButton>
        </div>

        <div class="catalog-scroll">
          <div v-if="marketplace.loading && marketplace.catalog.length === 0" class="empty-state">
            正在拉取市场索引…
          </div>
          <div v-else-if="marketplace.error" class="empty-state err">
            <p>{{ marketplace.error }}</p>
            <AppButton variant="ghost" @click="onRefresh">重试</AppButton>
          </div>
          <div v-else-if="marketplace.catalog.length === 0" class="empty-state">
            <i-codicon-package class="empty-icon" />
            <p>
              {{
                marketplace.filters.view === 'updates'
                  ? '所有已安装的市场脚本均已是最新版本。'
                  : marketplace.filters.view === 'installed'
                    ? '尚未通过脚本市场安装任何脚本。'
                    : '未找到匹配的脚本，试试更换关键词或添加更多市场来源。'
              }}
            </p>
          </div>
          <template v-else>
            <div class="result-meta">
              <span>共 {{ marketplace.total }} 个脚本</span>
              <span v-if="marketplace.filters.tag" class="active-filter">
                标签：#{{ marketplace.filters.tag }}
                <button @click="selectTag(marketplace.filters.tag)">×</button>
              </span>
            </div>
            <div class="card-grid">
              <ScriptCard
                v-for="item in marketplace.catalog"
                :key="`${item.sourceId}:${item.id}`"
                :item="item"
                @open="openDetail"
                @install="openInstallForItem"
              />
            </div>

            <div v-if="totalPages > 1" class="pager">
              <AppButton
                variant="ghost"
                class="sm"
                :disabled="marketplace.filters.page <= 1"
                @click="goPage(marketplace.filters.page - 1)"
              >
                上一页
              </AppButton>
              <span class="pager-info">{{ marketplace.filters.page }} / {{ totalPages }}</span>
              <AppButton
                variant="ghost"
                class="sm"
                :disabled="marketplace.filters.page >= totalPages"
                @click="goPage(marketplace.filters.page + 1)"
              >
                下一页
              </AppButton>
            </div>
          </template>
        </div>
      </template>
    </section>

    <!-- 弹窗 -->
    <InstallConfirmModal
      v-if="installIntent"
      :intent="installIntent"
      @close="installIntent = null"
    />
    <SourcesModal
      v-if="marketplace.showSourcesModal"
      @close="marketplace.showSourcesModal = false"
    />
    <DirectInstallModal
      v-if="marketplace.showDirectInstallModal"
      @close="marketplace.showDirectInstallModal = false"
    />
    <PublishWizard v-if="showPublish" @close="showPublish = false" />
  </div>
</template>

<style scoped>
.market-shell {
  display: flex;
  height: 100%;
  min-height: 0;
  background: var(--bg-app);
}

.nav-rail {
  width: 220px;
  flex: none;
  background: var(--bg-sidebar);
  border-right: 1px solid var(--divider);
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.nav-scroll {
  flex: 1;
  overflow-y: auto;
  padding: 12px 10px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.nav-group {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.group-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 8px 4px;
  font-size: 11px;
  font-weight: 600;
  color: var(--text-3);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.tiny-link {
  background: transparent;
  color: var(--accent);
  font-size: 11px;
  padding: 0 2px;
}

.tiny-link:hover {
  text-decoration: underline;
}

/* 导航行：24px 高，VS Code 侧栏密度 */
.nav-item {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 24px;
  padding: 0 8px;
  border-radius: var(--radius-sm);
  font-size: 13px;
  color: var(--text-2);
  background: transparent;
  text-align: left;
  transition: background var(--dur) var(--ease), color var(--dur) var(--ease);
}

.nav-item svg {
  width: 14px;
  height: 14px;
  flex: none;
}

.nav-item:hover {
  background: var(--hover);
  color: var(--text-1);
}

/* 选中行：--selected 底 + text-1 文字（VS Code 式，不染主调） */
.nav-item.active {
  background: var(--selected);
  color: var(--text-1);
}

.grow {
  flex: 1;
}

.truncate {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pill {
  padding: 1px 6px;
  border-radius: 8px;
  font-size: 10.5px;
  line-height: 1.4;
  background: var(--control);
  color: var(--text-2);
}

.pill.accent {
  background: var(--accent);
  color: var(--on-accent);
}

.src-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex: none;
  background: var(--text-3);
}

.src-dot.ok {
  background: var(--success);
}

.src-dot.err {
  background: var(--danger);
}

.tags-wrap {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  padding: 2px 4px;
}

.tag-btn {
  padding: 2px 7px;
  border-radius: var(--radius-sm);
  font-size: 11px;
  background: var(--control);
  color: var(--text-2);
}

.tag-btn:hover {
  background: var(--control-hover);
  color: var(--text-1);
}

.tag-btn.active {
  background: var(--accent);
  color: var(--on-accent);
}

.nav-footer {
  padding: 10px;
  border-top: 1px solid var(--divider);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.nav-footer-sep {
  height: 1px;
  background: var(--divider);
  margin: 2px 0;
}

.full {
  width: 100%;
  justify-content: flex-start;
}

.market-main {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.toolbar {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 20px;
  border-bottom: 1px solid var(--divider);
  background: var(--bg-app);
  flex-wrap: wrap;
}

.search-box {
  flex: 1;
  min-width: 220px;
  position: relative;
  display: flex;
  align-items: center;
}

.s-icon {
  position: absolute;
  left: 10px;
  width: 14px;
  height: 14px;
  color: var(--text-3);
  pointer-events: none;
}

.s-input {
  width: 100%;
  height: 26px;
  padding-left: 30px;
  padding-right: 26px;
}

.s-clear {
  position: absolute;
  right: 6px;
  width: 20px;
  height: 20px;
  border-radius: var(--radius-sm);
  display: flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  color: var(--text-3);
}

.s-clear svg {
  width: 12px;
  height: 12px;
}

.s-clear:hover {
  background: var(--hover);
  color: var(--text-1);
}

.sort-wrap {
  width: 128px;
}

.warn-strip {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 20px;
  font-size: 12px;
  background: color-mix(in srgb, var(--warning) 14%, transparent);
  border-bottom: 1px solid color-mix(in srgb, var(--warning) 35%, transparent);
  color: var(--text-1);
}

.warn-strip > svg {
  width: 14px;
  height: 14px;
  color: var(--warning);
  flex: none;
}

.catalog-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 16px 20px 28px;
}

.result-meta {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 12px;
  color: var(--text-3);
  margin-bottom: 12px;
}

.active-filter {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1px 7px;
  border-radius: var(--radius-sm);
  background: var(--active);
  color: var(--accent);
}

.active-filter button {
  background: transparent;
  color: inherit;
  padding: 0 2px;
}

.card-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(360px, 1fr));
  gap: 12px;
}

.pager {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
  margin-top: 18px;
}

.pager-info {
  font-size: 12px;
  color: var(--text-3);
}

.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 64px 24px;
  color: var(--text-3);
  text-align: center;
  font-size: 13px;
}

.empty-state h2 {
  margin: 0;
  font-size: 16px;
  color: var(--text-1);
}

.empty-state p {
  margin: 0;
  max-width: 460px;
  line-height: 1.6;
}

.empty-state.err {
  color: var(--danger);
}

.empty-icon {
  width: 36px;
  height: 36px;
  opacity: 0.45;
}

/* AppButton 内图标：14px（按钮档） */
.app-btn svg {
  width: 14px;
  height: 14px;
}

/* AppButton 紧凑档（分页/重试） */
.sm {
  height: 22px;
  padding: 0 8px;
  font-size: 12px;
}
</style>
