<script setup lang="ts">
/** 市场脚本卡片：图标、标题+版本、package_id、来源徽章、依赖角标、兼容性警示、权限标签与安装/更新动作。 */
import { computed } from 'vue'
import type { MarketplaceCatalogItem } from '@/types/marketplace'
import { marketplace } from '@/stores/marketplace'
import AppButton from '@/components/ui/AppButton.vue'

const props = defineProps<{ item: MarketplaceCatalogItem }>()
const emit = defineEmits<{
  open: [item: MarketplaceCatalogItem]
  install: [item: MarketplaceCatalogItem]
}>()

const busy = computed(() => marketplace.busyIds.has(props.item.id))

/** 本包被多少个已安装包依赖（installed 列表回带；旧版 mod 缺省 undefined） */
const usedByCount = computed(() => {
  if (!props.item.installed) return 0
  return marketplace.installed.find((i) => i.packageId === props.item.id)?.usedByCount ?? 0
})

const actionLabel = computed(() => {
  if (busy.value) return '处理中…'
  if (props.item.installed && props.item.updateAvailable) {
    return `更新 v${props.item.latestVersion}`
  }
  if (props.item.installed) return '已安装'
  return '安装'
})

function fmtDownloads(n: number): string {
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`
  return String(n)
}
</script>

<template>
  <article class="script-card" @click="emit('open', item)">
    <div class="card-head">
      <div class="icon-box">
        <img v-if="item.icon" :src="item.icon" alt="" class="icon-img" loading="lazy" />
        <i-codicon-package v-else />
      </div>

      <div class="title-col">
        <div class="title-row">
          <h3 class="title" :title="item.title">{{ item.title }}</h3>
          <span class="ver mono">v{{ item.latestVersion }}</span>
        </div>
        <div class="meta-row">
          <span class="pkg mono" :title="item.id">{{ item.id }}</span>
          <span class="sep">·</span>
          <span class="author">{{ item.author }}</span>
        </div>
      </div>

      <div class="action-col" @click.stop>
        <AppButton
          v-if="!item.installed || item.updateAvailable"
          variant="primary"
          :disabled="busy"
          @click="emit('install', item)"
        >
          <i-codicon-arrow-circle-up v-if="item.updateAvailable" />
          <i-codicon-cloud-download v-else />
          {{ actionLabel }}
        </AppButton>
        <span v-else class="installed-pill">
          <i-codicon-check />
          已安装
        </span>
      </div>
    </div>

    <p class="summary">{{ item.summary || '暂无简介' }}</p>

    <div class="badges-row">
      <span v-if="item.deprecated" class="chip deprec-chip" :title="item.deprecated">已弃用</span>
      <span v-if="item.visibility === 'private'" class="chip priv-chip" title="私有包">private</span>
      <span v-if="(item.dependencyCount ?? 0) > 0" class="chip dep-chip" title="声明了依赖其他包">
        <i-codicon-package />
        依赖 {{ item.dependencyCount }}
      </span>
      <span v-if="usedByCount > 0" class="chip dep-chip" :title="`被 ${usedByCount} 个已安装脚本依赖`">
        被 {{ usedByCount }} 个脚本使用
      </span>
      <span class="chip src-chip" :class="{ official: item.sourceBuiltin }" :title="item.sourceName">
        <i-codicon-shield v-if="item.sourceBuiltin" />
        <i-codicon-globe v-else />
        {{ item.sourceName }}
      </span>
      <span
        v-if="item.compatibility === 'incompatible_mc' || item.compatibility === 'incompatible_mod'"
        class="chip warn-chip"
        :title="item.compatibilityReason"
      >
        <i-codicon-warning />
        版本不兼容
      </span>
      <span v-if="item.locallyModified" class="chip warn-chip" title="本地文件已被修改">
        本地已修改
      </span>

      <template v-if="item.permissions.length > 0">
        <span
          v-for="perm in item.permissions"
          :key="perm"
          class="chip perm-chip"
          :class="{ high: perm === 'java' || perm === 'fs' }"
          :title="`需要权限: ${perm}`"
        >
          <i-codicon-lock />
          {{ perm }}
        </span>
      </template>
      <span v-else class="chip safe-chip">无高危权限</span>

      <span class="spacer" />

      <span v-if="item.downloads > 0" class="stat" title="下载量">
        <i-codicon-cloud-download />
        {{ fmtDownloads(item.downloads) }}
      </span>
      <span v-if="item.rating !== null" class="stat" title="评分">
        <i-codicon-star-full />
        {{ item.rating.toFixed(1) }}
      </span>
    </div>
  </article>
</template>

<style scoped>
.mono {
  font-family: var(--font-mono);
}

/* VS Code 市场卡片：扁平矩形，无阴影，2px 圆角，靠 1px 边框区分层级 */
.script-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px 16px;
  border-radius: var(--radius-sm);
  background: transparent;
  border: 1px solid var(--border);
  cursor: pointer;
  transition:
    border-color var(--dur) var(--ease),
    background var(--dur) var(--ease);
}

.script-card:hover {
  border-color: var(--border-strong);
  background: var(--hover);
}

.card-head {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}

.icon-box {
  width: 38px;
  height: 38px;
  flex: none;
  border-radius: var(--radius-sm);
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--control);
  color: var(--text-2);
  overflow: hidden;
}

.icon-box svg {
  width: 16px;
  height: 16px;
}

.icon-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.title-col {
  flex: 1;
  min-width: 0;
}

.title-row {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
}

.title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--text-1);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ver {
  font-size: 11px;
  color: var(--text-3);
  flex: none;
}

.meta-row {
  display: flex;
  align-items: center;
  gap: 5px;
  margin-top: 2px;
  font-size: 12px;
  color: var(--text-3);
  min-width: 0;
}

.pkg {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sep {
  opacity: 0.5;
}

.author {
  flex: none;
  color: var(--text-2);
}

.action-col {
  flex: none;
}

/* 主按钮内图标：14px（按钮档） */
.action-col .app-btn svg {
  width: 14px;
  height: 14px;
}

/* 已安装态徽标：语义 --success */
.installed-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 9px;
  border-radius: var(--radius-sm);
  font-size: 12px;
  color: var(--success);
  background: color-mix(in srgb, var(--success) 14%, transparent);
}

.installed-pill svg {
  width: 12px;
  height: 12px;
}

.summary {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--text-2);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  min-height: 36px;
}

.badges-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
}

.chip {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 2px 6px;
  font-size: 11px;
  border-radius: var(--radius-sm);
  background: var(--control);
  color: var(--text-2);
}

.chip svg {
  width: 12px;
  height: 12px;
  flex: none;
}

.dep-chip {
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 12%, transparent);
}

.src-chip.official {
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 14%, transparent);
}

.warn-chip {
  color: var(--warning);
  background: color-mix(in srgb, var(--warning) 16%, transparent);
}

.deprec-chip {
  color: var(--danger);
  background: color-mix(in srgb, var(--danger) 14%, transparent);
}

.priv-chip {
  color: var(--warning);
  background: color-mix(in srgb, var(--warning) 14%, transparent);
  font-family: var(--font-mono);
}

.perm-chip {
  color: var(--warning);
  background: color-mix(in srgb, var(--warning) 14%, transparent);
  font-family: var(--font-mono);
}

.perm-chip.high {
  color: var(--danger);
  background: color-mix(in srgb, var(--danger) 14%, transparent);
}

.safe-chip {
  color: var(--success);
  background: color-mix(in srgb, var(--success) 12%, transparent);
}

.spacer {
  flex: 1;
}

.stat {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: 11px;
  color: var(--text-3);
}

.stat svg {
  width: 12px;
  height: 12px;
}
</style>
