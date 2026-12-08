<script setup lang="ts">
/**
 * 市场脚本富详情页：
 * - 头部：返回列表、图标、标题/package_id/作者/来源、版本切换下拉、安装/更新/打开编辑器/卸载；
 * - 标签页（AppTabs）：概览 README（安全 Markdown + 元数据侧卡）、代码审查（文件树 + 只读 Monaco）、
 *   依赖（直接依赖列表：范围 + 本机状态，点击经 locate 跳市场详情）、
 *   权限与安全（逐项解释 + 游戏内信任门说明）、版本历史（逐版本更新日志与单版本安装）；
 * - 卸载被 409 in_use 拦截时列出依赖本包的其他包，勾选强制后重试。
 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import {
  describePermission,
  type MarketplacePreviewFile,
  type MarketplaceScriptDetail,
  type MarketplaceVersion,
} from '@/types/marketplace'
import { loadPreview, marketplace, runUninstall } from '@/stores/marketplace'
import { locateMarketplace, marketplaceConflictFrom } from '@/api/marketplace'
import { macros } from '@/stores/macros'
import { openMacro } from '@/stores/editor'
import { focusEditor, notify } from '@/stores/workspace'
import { settings } from '@/stores/settings'
import { resolvedTheme } from '@/theme'
import { renderMarkdown } from '@/utils/markdown'
import { getMonaco } from '@/monaco/setup'
import type * as monacoNs from 'monaco-editor'
import type { InstallIntent } from './InstallConfirmModal.vue'
import AppTabs, { type TabDef } from '@/components/ui/AppTabs.vue'
import AppButton from '@/components/ui/AppButton.vue'
import AppSelect from '@/components/ui/AppSelect.vue'
import AppModal from '@/components/ui/AppModal.vue'
import AppCheckbox from '@/components/ui/AppCheckbox.vue'
import IconFile from '~icons/codicon/file'
import IconCode from '~icons/codicon/code'
import IconPackage from '~icons/codicon/package'
import IconShield from '~icons/codicon/shield'
import IconHistory from '~icons/codicon/history'

const props = defineProps<{ detail: MarketplaceScriptDetail }>()
const emit = defineEmits<{
  back: []
  install: [intent: InstallIntent]
}>()

const router = useRouter()

type DetailTab = 'readme' | 'code' | 'deps' | 'permissions' | 'versions'
const activeTab = ref<DetailTab>('readme')
const selectedVersion = ref(props.detail.latestVersion)
const selectedPreviewPath = ref<string>('')
const confirmUninstall = ref(false)
const uninstalling = ref(false)

watch(
  () => props.detail,
  (d) => {
    selectedVersion.value = d.latestVersion
    selectedPreviewPath.value = ''
    if (activeTab.value === 'code') {
      void fetchCodePreview()
    }
  },
)

const currentVersion = computed<MarketplaceVersion | undefined>(
  () => props.detail.versions.find((v) => v.version === selectedVersion.value) ?? props.detail.versions[0],
)

/** registry 语义（§10.3）：整包/选中版本的弃用消息、dist-tags、私有徽标 */
const packageDeprecated = computed(() => props.detail.deprecated ?? null)
const currentDeprecated = computed(
  () => currentVersion.value?.deprecated ?? packageDeprecated.value,
)
const isPrivate = computed(() => props.detail.visibility === 'private')
const distTagEntries = computed(() => Object.entries(props.detail.distTags ?? {}))

const versionOptions = computed(() =>
  props.detail.versions.map((v) => ({
    value: v.version,
    label: `v${v.version}${v.version === props.detail.latestVersion ? '（最新）' : ''}`,
  })),
)

/** 直接依赖列表（Phase 4 字段；缺省时隐藏「依赖」页签） */
const dependencies = computed(() => props.detail.dependencies ?? [])

/** AppTabs 页签定义（依赖页签仅在声明了依赖时出现；徽标计数 0 隐藏） */
const detailTabs = computed<TabDef[]>(() => {
  const tabs: TabDef[] = [
    { id: 'readme', label: '概览', icon: IconFile },
    { id: 'code', label: '代码审查', icon: IconCode },
  ]
  if (dependencies.value.length > 0 || (props.detail.dependencyCount ?? 0) > 0) {
    tabs.push({
      id: 'deps',
      label: '依赖',
      icon: IconPackage,
      badge: dependencies.value.length > 0 ? dependencies.value.length : undefined,
    })
  }
  tabs.push(
    {
      id: 'permissions',
      label: '权限与安全',
      icon: IconShield,
      badge: permissionItems.value.length > 0 ? permissionItems.value.length : undefined,
    },
    { id: 'versions', label: '版本历史', icon: IconHistory, badge: props.detail.versions.length },
  )
  return tabs
})

const renderedReadme = computed(() => {
  const md = props.detail.readme?.trim()
  if (md) return renderMarkdown(md)
  return renderMarkdown(`# ${props.detail.title}\n\n${props.detail.summary || '作者暂未提供详细 README。'}`)
})

const permissionItems = computed(() =>
  (currentVersion.value?.permissions ?? []).map((p) => ({ key: p, ...describePermission(p) })),
)

const busy = computed(() => marketplace.busyIds.has(props.detail.id))

const isTargetVersionInstalled = computed(
  () => props.detail.installed && props.detail.installedVersion === selectedVersion.value,
)

const primaryActionText = computed(() => {
  if (busy.value) return '处理中…'
  if (!props.detail.installed) return `安装 v${selectedVersion.value}`
  if (props.detail.installedVersion === selectedVersion.value) return `重装 v${selectedVersion.value}`
  if (selectedVersion.value === props.detail.latestVersion && props.detail.updateAvailable) {
    return `更新至 v${selectedVersion.value}`
  }
  return `切换至 v${selectedVersion.value}`
})

function triggerInstall(version?: MarketplaceVersion): void {
  const v = version ?? currentVersion.value
  if (!v) return
  emit('install', {
    sourceId: props.detail.sourceId,
    sourceName: props.detail.sourceName,
    scriptId: props.detail.id,
    title: props.detail.title,
    version: v.version,
    sha256: v.sha256,
    permissions: v.permissions,
    isUpdate: props.detail.installed,
    compatibility: v.compatibility,
    compatibilityReason: v.compatibilityReason,
  })
}

async function openInEditor(): Promise<void> {
  const macroId = props.detail.installedMacroId
  if (!macroId) return
  const view = macros.macros.find((m) => m.id === macroId)
  focusEditor()
  if (view) await openMacro(view)
}

/* ---- 卸载（in_use → 列出被依赖 + 强制） ---- */

const inUseDependents = ref<string[]>([])
const uninstallForce = ref(false)

function openUninstallConfirm(): void {
  inUseDependents.value = []
  uninstallForce.value = false
  confirmUninstall.value = true
}

async function doUninstall(force = false): Promise<void> {
  uninstalling.value = true
  try {
    await runUninstall(props.detail.id, { force })
    confirmUninstall.value = false
    inUseDependents.value = []
    notify(`已卸载 ${props.detail.id}`, 'success')
  } catch (e) {
    const parsed = marketplaceConflictFrom(e)
    if (parsed?.reason === 'in_use') {
      inUseDependents.value = parsed.dependents
      uninstallForce.value = false
    } else {
      notify(
        e instanceof Error ? e.message : String(e),
        'error',
      )
      confirmUninstall.value = false
    }
  } finally {
    uninstalling.value = false
  }
}

/* ---- 依赖跳转：经 locate 定位市场条目后切详情路由 ---- */

const locatingId = ref('')

async function jumpToDependency(packageId: string): Promise<void> {
  locatingId.value = packageId
  try {
    const located = await locateMarketplace(packageId)
    if (located.found && located.sourceId && located.scriptId) {
      await router.push({
        name: 'marketplace-detail',
        params: { sourceId: located.sourceId, scriptId: located.scriptId },
      })
    } else {
      notify(`未在已启用的市场来源中找到 ${packageId}`, 'warning')
    }
  } catch (e) {
    notify(e instanceof Error ? e.message : String(e), 'error')
  } finally {
    locatingId.value = ''
  }
}

/* ---- 代码审查（只读 Monaco Editor） ---- */

const monacoHost = ref<HTMLElement | null>(null)
let editorInstance: monacoNs.editor.IStandaloneCodeEditor | null = null
let modelInstance: monacoNs.editor.ITextModel | null = null

const activePreviewFile = computed<MarketplacePreviewFile | null>(() => {
  const files = marketplace.preview?.files ?? []
  if (files.length === 0) return null
  return files.find((f) => f.path === selectedPreviewPath.value) ?? files[0] ?? null
})

function languageFor(path: string): string {
  if (/\.(m|c)?js$/i.test(path)) return 'javascript'
  if (/\.ya?ml$/i.test(path)) return 'yaml'
  if (/\.json$/i.test(path)) return 'json'
  if (/\.md$/i.test(path)) return 'markdown'
  return 'plaintext'
}

async function fetchCodePreview(): Promise<void> {
  await loadPreview(props.detail.sourceId, props.detail.id, selectedVersion.value)
  const files = marketplace.preview?.files ?? []
  if (files.length > 0 && !files.some((f) => f.path === selectedPreviewPath.value)) {
    const entry = files.find((f) => f.path === 'index.js') ?? files[0]
    selectedPreviewPath.value = entry?.path ?? ''
  }
  await syncMonacoContent()
}

async function syncMonacoContent(): Promise<void> {
  if (activeTab.value !== 'code') return
  const file = activePreviewFile.value
  await nextTick()
  if (!file || file.binary || !monacoHost.value) {
    disposeMonaco()
    return
  }
  const monaco = await getMonaco()
  const themeName = resolvedTheme.value === 'dark' ? 'neomacros-dark' : 'neomacros-light'
  const lang = languageFor(file.path)
  if (!editorInstance) {
    modelInstance = monaco.editor.createModel(file.content, lang)
    editorInstance = monaco.editor.create(monacoHost.value, {
      model: modelInstance,
      readOnly: true,
      theme: themeName,
      fontSize: settings.fontSize,
      minimap: { enabled: false },
      automaticLayout: true,
      scrollBeyondLastLine: false,
      wordWrap: settings.wordWrap ? 'on' : 'off',
      lineNumbers: 'on',
      renderLineHighlight: 'line',
    })
  } else {
    if (modelInstance) {
      modelInstance.setValue(file.content)
      monaco.editor.setModelLanguage(modelInstance, lang)
    }
    monaco.editor.setTheme(themeName)
  }
}

function disposeMonaco(): void {
  editorInstance?.dispose()
  editorInstance = null
  modelInstance?.dispose()
  modelInstance = null
}

watch(activeTab, (tab) => {
  if (tab === 'code') {
    const needFetch =
      !marketplace.preview ||
      marketplace.preview.sourceId !== props.detail.sourceId ||
      marketplace.preview.scriptId !== props.detail.id ||
      marketplace.preview.version !== selectedVersion.value
    if (needFetch) void fetchCodePreview()
    else void syncMonacoContent()
  } else {
    disposeMonaco()
  }
})

watch(selectedVersion, () => {
  if (activeTab.value === 'code') {
    void fetchCodePreview()
  }
})

watch(activePreviewFile, () => {
  if (activeTab.value === 'code') {
    void syncMonacoContent()
  }
})

watch(resolvedTheme, async (t) => {
  if (!editorInstance) return
  const monaco = await getMonaco()
  monaco.editor.setTheme(t === 'dark' ? 'neomacros-dark' : 'neomacros-light')
})

onBeforeUnmount(disposeMonaco)

function fmtBytes(n: number): string {
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MiB`
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KiB`
  return `${n} B`
}
</script>

<template>
  <div class="detail-root">
    <!-- 顶部面包屑 -->
    <div class="breadcrumb">
      <AppButton variant="ghost" class="back-btn" @click="emit('back')">
        <i-codicon-arrow-left />
        返回脚本列表
      </AppButton>
      <span class="crumb-sep">/</span>
      <span class="crumb-src">{{ detail.sourceName }}</span>
      <span class="crumb-sep">/</span>
      <span class="crumb-id mono">{{ detail.id }}</span>
    </div>

    <!-- 详情头部 -->
    <header class="detail-header">
      <div class="icon-lg">
        <img v-if="detail.icon" :src="detail.icon" alt="" class="icon-img" />
        <i-codicon-package v-else />
      </div>

      <div class="head-info">
        <div class="head-title-row">
          <h1>{{ detail.title }}</h1>
          <span class="chip mono">{{ detail.id }}</span>
          <span v-if="isPrivate" class="chip private" title="私有包：仅作者与授权 token 可见可装">private</span>
          <span
            v-if="packageDeprecated"
            class="chip deprecated"
            title="此包已被作者标记弃用"
          >
            已弃用
          </span>
          <span
            v-if="(detail.dependencyCount ?? 0) > 0"
            class="chip"
            title="声明了依赖其他包"
          >
            依赖 {{ detail.dependencyCount }}
          </span>
          <span class="chip" :class="{ official: detail.sourceBuiltin }">
            <i-codicon-shield v-if="detail.sourceBuiltin" />
            <i-codicon-globe v-else />
            {{ detail.sourceName }}
          </span>
        </div>
        <p class="head-summary">{{ detail.summary || '暂无简介' }}</p>
        <div class="head-links">
          <span>作者：<strong>{{ detail.author }}</strong></span>
          <span v-if="detail.license">· 协议：{{ detail.license }}</span>
          <span v-if="detail.installed">
            · 本地已装 <strong class="mono">v{{ detail.installedVersion }}</strong>
          </span>
          <a
            v-if="detail.homepage"
            :href="detail.homepage"
            target="_blank"
            rel="noopener noreferrer"
            class="ext-link"
          >
            <i-codicon-link-external /> 主页
          </a>
          <a
            v-if="detail.supportURL"
            :href="detail.supportURL"
            target="_blank"
            rel="noopener noreferrer"
            class="ext-link"
          >
            <i-codicon-link-external /> 反馈问题
          </a>
        </div>
      </div>

      <div class="head-actions">
        <div class="ver-select">
          <AppSelect v-model="selectedVersion" :options="versionOptions" />
        </div>
        <AppButton variant="primary" :disabled="busy" @click="triggerInstall()">
          <i-codicon-arrow-circle-up v-if="detail.updateAvailable" />
          <i-codicon-cloud-download v-else />
          {{ primaryActionText }}
        </AppButton>
        <AppButton v-if="detail.installed" variant="ghost" @click="openInEditor">
          <i-codicon-code />
          在编辑器中打开
        </AppButton>
        <AppButton
          v-if="detail.installed"
          variant="ghost"
          class="danger-txt"
          :disabled="busy"
          @click="openUninstallConfirm"
        >
          <i-codicon-trash />
          卸载
        </AppButton>
      </div>
    </header>

    <!-- 弃用横幅（registry 语义 §8.3） -->
    <div v-if="packageDeprecated" class="notice danger-banner">
      <i-codicon-warning />
      <span>
        <strong>此包已被作者弃用</strong>
        {{ packageDeprecated }}
      </span>
    </div>
    <div v-else-if="currentDeprecated" class="notice danger-banner">
      <i-codicon-warning />
      <span>
        <strong>v{{ selectedVersion }} 已弃用：</strong>{{ currentDeprecated }}
      </span>
    </div>

    <!-- 兼容性 / 本地修改提示条 -->
    <div
      v-if="currentVersion && (currentVersion.compatibility === 'incompatible_mc' || currentVersion.compatibility === 'incompatible_mod')"
      class="notice warn"
    >
      <i-codicon-warning />
      <span>{{ currentVersion.compatibilityReason }}</span>
    </div>
    <div v-if="detail.locallyModified" class="notice warn">
      <i-codicon-warning />
      <span>本地已修改文件：{{ detail.modifiedFiles.join(', ') }}（更新时会弹出二次确认）</span>
    </div>

    <!-- 标签页导航（AppTabs，激活下划线） -->
    <AppTabs
      :tabs="detailTabs"
      :model-value="activeTab"
      @update:model-value="(id: string) => (activeTab = id as DetailTab)"
    />

    <!-- Tab 1: 概览 -->
    <div v-if="activeTab === 'readme'" class="tab-pane readme-layout">
      <article class="md-body" v-html="renderedReadme" />
      <aside class="meta-card">
        <h3>包信息</h3>
        <dl class="meta-dl">
          <dt>版本</dt>
          <dd class="mono">v{{ currentVersion?.version }}</dd>
          <dt>归档格式</dt>
          <dd class="mono">.tar.gz ({{ currentVersion?.size ? fmtBytes(currentVersion.size) : '未知' }})</dd>
          <dt>下载量</dt>
          <dd>{{ detail.downloads }}</dd>
          <dt v-if="detail.rating !== null">评分</dt>
          <dd v-if="detail.rating !== null">{{ detail.rating.toFixed(1) }} / 5.0</dd>
          <dt>最低 Mod 版本</dt>
          <dd class="mono">{{ currentVersion?.minModVersion || '不限' }}</dd>
          <dt>支持 MC 版本</dt>
          <dd class="mono">{{ currentVersion?.mcVersions.length ? currentVersion.mcVersions.join(', ') : '不限' }}</dd>
          <dt>SHA-256</dt>
          <dd class="mono sha-dd" :title="currentVersion?.sha256">{{ currentVersion?.sha256 || '未声明' }}</dd>
        </dl>
        <div v-if="detail.tags.length > 0" class="meta-tags">
          <span v-for="t in detail.tags" :key="t" class="chip">#{{ t }}</span>
        </div>
      </aside>
    </div>

    <!-- Tab 2: 代码审查 -->
    <div v-else-if="activeTab === 'code'" class="tab-pane code-pane">
      <div class="code-toolbar">
        <span class="mono">{{ detail.id }} · v{{ selectedVersion }}</span>
        <span v-if="marketplace.preview?.verified" class="verify-badge ok">
          <i-codicon-check /> SHA-256 已校验
        </span>
        <span v-else-if="marketplace.preview" class="verify-badge warn">
          <i-codicon-warning /> 源未提供校验和
        </span>
        <span class="hint">只读预览来自内存解包，安装前不会向本地 macros 目录写入任何文件。</span>
      </div>

      <div v-if="marketplace.previewLoading" class="center-msg">正在下载并校验 .tar.gz 源码包…</div>
      <div v-else-if="marketplace.previewError" class="center-msg err">{{ marketplace.previewError }}</div>
      <div v-else-if="marketplace.preview" class="code-split">
        <ul class="file-list">
          <li
            v-for="f in marketplace.preview.files"
            :key="f.path"
            class="file-item"
            :class="{ active: activePreviewFile?.path === f.path }"
            @click="selectedPreviewPath = f.path"
          >
            <i-codicon-file v-if="f.path.endsWith('.yml') || f.path.endsWith('.json')" />
            <i-codicon-file-code v-else />
            <span class="file-name mono">{{ f.path }}</span>
            <span class="file-size">{{ fmtBytes(f.size) }}</span>
          </li>
        </ul>
        <div class="code-viewer">
          <div v-if="activePreviewFile?.binary" class="center-msg">
            二进制静态资源（{{ activePreviewFile.path }}，{{ fmtBytes(activePreviewFile.size) }}），无法以文本预览。
          </div>
          <template v-else>
            <div v-if="activePreviewFile?.truncated" class="notice warn">
              文件超过 256 KiB 预览上限，仅展示前段内容。
            </div>
            <div ref="monacoHost" class="monaco-host" />
          </template>
        </div>
      </div>
    </div>

    <!-- Tab 3: 依赖 -->
    <div v-else-if="activeTab === 'deps'" class="tab-pane deps-pane">
      <div v-if="dependencies.length === 0" class="safe-banner">
        <i-codicon-check />
        <div>
          <strong>此脚本没有声明依赖</strong>
          <p>独立包，安装后即可直接使用。</p>
        </div>
      </div>
      <template v-else>
        <p class="deps-hint">直接依赖（安装时会一并解析其传递依赖）；点击行可在已启用的市场来源中定位该包。</p>
        <button
          v-for="d in dependencies"
          :key="d.packageId"
          class="dep-row"
          :disabled="locatingId === d.packageId"
          @click="void jumpToDependency(d.packageId)"
        >
          <i-codicon-package class="dep-icon" />
          <span class="dep-id mono">{{ d.packageId }}</span>
          <span class="dep-range mono">{{ d.range }}</span>
          <span class="spacer" />
          <span v-if="d.satisfied === true" class="chip safe">已满足</span>
          <span v-else-if="d.installed === false || d.satisfied === false" class="chip warn">未满足</span>
          <span v-else-if="d.installedVersion" class="chip safe">本机 v{{ d.installedVersion }}</span>
          <span v-else class="chip">未安装</span>
          <i-codicon-refresh v-if="locatingId === d.packageId" class="dep-locating" />
          <i-codicon-arrow-left v-else class="dep-go" />
        </button>
      </template>
    </div>

    <!-- Tab 3: 权限与安全 -->
    <div v-else-if="activeTab === 'permissions'" class="tab-pane perm-pane">
      <div v-if="permissionItems.length === 0" class="safe-banner">
        <i-codicon-shield />
        <div>
          <strong>此脚本未声明高危权限</strong>
          <p>仅可使用 NeoMacros 基础安全 API（聊天、HUD、事件、只读世界/玩家状态、私有 KV 存储与定时器）。</p>
        </div>
      </div>
      <div v-else class="perm-cards">
        <div v-for="p in permissionItems" :key="p.key" class="perm-card" :class="p.risk">
          <div class="perm-card-head">
            <i-codicon-lock />
            <strong>{{ p.label }}</strong>
            <span class="risk-pill">{{ p.risk === 'high' ? '高风险' : '中风险' }}</span>
          </div>
          <p>{{ p.summary }}</p>
        </div>
      </div>

      <div class="trust-box">
        <h4>NeoMacros 双重安全机制</h4>
        <ol>
          <li>安装阶段由 Mod 后端执行 SHA-256 完整性校验、路径穿越/符号链接拦截与后缀白名单检查；</li>
          <li>运行阶段<strong>绝不静默授予权限</strong>——脚本首次调用受控能力时仍需在游戏内确认授权，且任何代码改动都会令旧授权哈希失效。</li>
        </ol>
      </div>
    </div>

    <!-- Tab 4: 版本历史 -->
    <div v-else-if="activeTab === 'versions'" class="tab-pane versions-pane">
      <div v-if="distTagEntries.length > 0" class="dist-tags">
        <span class="dist-label">dist-tags：</span>
        <span v-for="[tag, ver] in distTagEntries" :key="tag" class="chip dist-tag mono">
          {{ tag }} → v{{ ver }}
          <button v-if="detail.versions.some((v) => v.version === ver)" type="button" @click="selectedVersion = ver">查看</button>
        </span>
      </div>
      <div v-for="v in detail.versions" :key="v.version" class="ver-card" :class="{ deprecated: v.deprecated }">
        <div class="ver-head">
          <strong class="mono">v{{ v.version }}</strong>
          <span v-if="v.version === detail.latestVersion" class="chip official">最新</span>
          <span
            v-for="[tag] in distTagEntries.filter(([, ver]) => ver === v.version)"
            :key="tag"
            class="chip dist"
            :title="`dist-tag: ${tag}`"
          >
            {{ tag }}
          </span>
          <span v-if="v.deprecated" class="chip warn" :title="v.deprecated">已弃用</span>
          <span v-if="detail.installed && detail.installedVersion === v.version" class="chip safe">当前已装</span>
          <span
            v-if="v.compatibility === 'incompatible_mc' || v.compatibility === 'incompatible_mod'"
            class="chip warn"
            :title="v.compatibilityReason"
          >
            不兼容
          </span>
          <span class="ver-date">{{ v.releasedAt ? v.releasedAt.slice(0, 10) : '' }}</span>
          <span class="spacer" />
          <AppButton
            variant="ghost"
            class="sm"
            :disabled="busy || isTargetVersionInstalled && v.version === selectedVersion"
            @click="triggerInstall(v)"
          >
            <i-codicon-cloud-download />
            安装此版本
          </AppButton>
        </div>
        <p v-if="v.deprecated" class="ver-deprecated">{{ v.deprecated }}</p>
        <p class="ver-log">{{ v.changelog || '无更新日志' }}</p>
        <div class="ver-foot mono">
          <span v-if="v.size">大小 {{ fmtBytes(v.size) }}</span>
          <span v-if="v.mcVersions.length">MC {{ v.mcVersions.join(', ') }}</span>
          <span v-if="v.sha256" :title="v.sha256">SHA-256 {{ v.sha256.slice(0, 16) }}…</span>
        </div>
      </div>
    </div>

    <!-- 卸载确认（被依赖时 409 in_use → 列出 dependents，强制需勾选） -->
    <AppModal
      v-if="confirmUninstall"
      title="确认卸载脚本"
      size="sm"
      :dismissible="!uninstalling"
      @close="confirmUninstall = false"
    >
      <p>
        确定卸载 <strong class="mono">{{ detail.id }}</strong>？这将删除宏目录及其启停/键位配置，且无法恢复。
      </p>
      <div v-if="inUseDependents.length > 0" class="inuse-box">
        <div class="inuse-title">
          <i-codicon-warning />
          以下 {{ inUseDependents.length }} 个已安装脚本依赖本包，卸载后它们可能无法运行：
        </div>
        <ul>
          <li v-for="d in inUseDependents" :key="d" class="mono">{{ d }}</li>
        </ul>
        <label class="force-check">
          <AppCheckbox v-model="uninstallForce" />
          <span>仍要卸载（依赖方将失去此包）</span>
        </label>
      </div>
      <template #footer>
        <AppButton variant="ghost" @click="confirmUninstall = false">取消</AppButton>
        <AppButton
          variant="danger"
          :disabled="uninstalling || (inUseDependents.length > 0 && !uninstallForce)"
          @click="doUninstall(inUseDependents.length > 0)"
        >
          {{ uninstalling ? '卸载中…' : inUseDependents.length > 0 ? '强制卸载' : '确认卸载' }}
        </AppButton>
      </template>
    </AppModal>
  </div>
</template>

<style scoped>
.mono {
  font-family: var(--font-mono);
}

.detail-root {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  overflow-y: auto;
  padding: 14px 22px 24px;
  gap: 14px;
}

.breadcrumb {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
  color: var(--text-3);
}

.back-btn {
  height: 24px;
  padding: 0 8px;
  font-size: 12.5px;
}

.back-btn svg {
  width: 14px;
  height: 14px;
}

.crumb-id {
  color: var(--text-2);
}

/* 详情头卡：扁平矩形，2px 圆角 */
.detail-header {
  display: flex;
  align-items: flex-start;
  gap: 16px;
  padding: 16px 18px;
  border-radius: var(--radius-sm);
  background: var(--bg-elevated);
  border: 1px solid var(--border);
  flex-wrap: wrap;
}

.icon-lg {
  width: 54px;
  height: 54px;
  border-radius: var(--radius-sm);
  background: var(--control);
  color: var(--text-2);
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
  overflow: hidden;
}

/* 头部大图标：占位 glyph 保持既有视觉锚点（矢量缩放清晰） */
.icon-lg svg {
  width: 28px;
  height: 28px;
}

.icon-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.head-info {
  flex: 1;
  min-width: 240px;
}

.head-title-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.head-title-row h1 {
  margin: 0;
  font-size: 17px;
  font-weight: 600;
}

.head-summary {
  margin: 6px 0 8px;
  font-size: 13px;
  color: var(--text-2);
}

.head-links {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--text-3);
}

.ext-link {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  color: var(--accent);
  text-decoration: none;
}

.ext-link svg {
  width: 13px;
  height: 13px;
}

.ext-link:hover {
  text-decoration: underline;
}

.head-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.ver-select {
  width: 140px;
}

.danger-txt:hover:not(:disabled) {
  color: var(--danger);
}

.notice {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border-radius: var(--radius-sm);
  font-size: 12.5px;
}

.notice svg {
  width: 14px;
  height: 14px;
  flex: none;
}

.notice.warn {
  background: color-mix(in srgb, var(--warning) 14%, transparent);
  border: 1px solid color-mix(in srgb, var(--warning) 35%, transparent);
  color: var(--text-1);
}

.notice.warn svg {
  color: var(--warning);
}

.notice.danger-banner {
  background: color-mix(in srgb, var(--danger) 12%, transparent);
  border: 1px solid color-mix(in srgb, var(--danger) 35%, transparent);
  color: var(--text-1);
}

.notice.danger-banner svg {
  color: var(--danger);
}

.notice.danger-banner strong {
  margin-right: 8px;
}

.chip {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 2px 7px;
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

.chip.private {
  color: var(--warning);
  background: color-mix(in srgb, var(--warning) 14%, transparent);
  font-family: var(--font-mono);
}

.chip.deprecated {
  color: var(--danger);
  background: color-mix(in srgb, var(--danger) 14%, transparent);
}

.dist-tags {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  background: var(--bg-elevated);
  border: 1px solid var(--border);
  font-size: 11.5px;
}

.dist-label {
  color: var(--text-3);
}

.chip.dist-tag {
  gap: 4px;
}

.chip.dist-tag button {
  background: transparent;
  color: var(--accent);
  font-size: 10.5px;
  padding: 0 2px;
}

.chip.dist-tag button:hover {
  text-decoration: underline;
}

.chip.dist {
  color: var(--text-2);
}

.tab-pane {
  flex: 1;
  min-height: 0;
}

.readme-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 260px;
  gap: 18px;
  align-items: start;
}

@media (max-width: 900px) {
  .readme-layout {
    grid-template-columns: 1fr;
  }
}

/* README 容器（marked + dompurify 渲染产物）：VS Code 式文档排版 */
.md-body {
  padding: 18px 20px;
  border-radius: var(--radius-sm);
  background: var(--bg-elevated);
  border: 1px solid var(--border);
  font-size: 13.5px;
  line-height: 1.7;
  color: var(--text-1);
  overflow-wrap: break-word;
}

.md-body :deep(h1),
.md-body :deep(h2),
.md-body :deep(h3),
.md-body :deep(h4) {
  margin: 1.2em 0 0.5em;
  font-weight: 600;
  color: var(--text-1);
}

.md-body :deep(h1) {
  font-size: 20px;
  margin-top: 0.2em;
}

.md-body :deep(h2) {
  font-size: 16px;
}

.md-body :deep(h3) {
  font-size: 14px;
}

.md-body :deep(h4) {
  font-size: 13.5px;
}

.md-body :deep(h1),
.md-body :deep(h2) {
  border-bottom: 1px solid var(--divider);
  padding-bottom: 4px;
}

.md-body :deep(p) {
  margin: 0.6em 0;
}

.md-body :deep(ul),
.md-body :deep(ol) {
  margin: 0.6em 0;
  padding-left: 20px;
}

.md-body :deep(li) {
  margin: 2px 0;
}

.md-body :deep(blockquote) {
  margin: 0.6em 0;
  padding: 2px 12px;
  border-left: 3px solid var(--border-strong);
  color: var(--text-2);
}

.md-body :deep(hr) {
  border: none;
  border-top: 1px solid var(--divider);
  margin: 1em 0;
}

.md-body :deep(img) {
  max-width: 100%;
}

.md-body :deep(table) {
  border-collapse: collapse;
  margin: 0.6em 0;
  font-size: 12.5px;
}

.md-body :deep(th),
.md-body :deep(td) {
  border: 1px solid var(--border);
  padding: 4px 8px;
  text-align: left;
}

.md-body :deep(th) {
  background: var(--bg-elevated-2);
}

.md-body :deep(pre) {
  padding: 12px;
  border-radius: var(--radius-sm);
  background: var(--bg-elevated);
  border: 1px solid var(--border);
  overflow-x: auto;
  font-family: var(--font-mono);
  font-size: 12.5px;
  line-height: 1.6;
}

.md-body :deep(code) {
  font-family: var(--font-mono);
  background: var(--control);
  padding: 1px 4px;
  border-radius: var(--radius-sm);
  font-size: 0.92em;
}

.md-body :deep(pre code) {
  background: transparent;
  padding: 0;
}

.md-body :deep(a) {
  color: var(--accent);
}

.md-body :deep(a:hover) {
  text-decoration: underline;
}

.meta-card {
  padding: 14px 16px;
  border-radius: var(--radius-sm);
  background: var(--bg-elevated);
  border: 1px solid var(--border);
}

.meta-card h3 {
  margin: 0 0 10px;
  font-size: 13px;
  color: var(--text-2);
}

.meta-dl {
  margin: 0;
  display: grid;
  grid-template-columns: 92px 1fr;
  gap: 6px 8px;
  font-size: 12px;
}

.meta-dl dt {
  color: var(--text-3);
}

.meta-dl dd {
  margin: 0;
  color: var(--text-1);
  word-break: break-all;
}

.sha-dd {
  font-size: 11px;
  color: var(--text-2);
}

.meta-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid var(--divider);
}

.code-pane {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 460px;
}

.code-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  font-size: 12px;
}

.verify-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: var(--radius-sm);
  font-size: 11.5px;
}

.verify-badge svg {
  width: 12px;
  height: 12px;
}

.verify-badge.ok {
  color: var(--success);
  background: color-mix(in srgb, var(--success) 14%, transparent);
}

.verify-badge.warn {
  color: var(--warning);
  background: color-mix(in srgb, var(--warning) 14%, transparent);
}

.code-split {
  display: flex;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  overflow: hidden;
  height: 460px;
  background: var(--bg-editor);
}

.file-list {
  width: 220px;
  flex: none;
  margin: 0;
  padding: 6px;
  list-style: none;
  background: var(--bg-sidebar);
  border-right: 1px solid var(--divider);
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.file-item {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  border-radius: var(--radius-sm);
  cursor: pointer;
  font-size: 12px;
  color: var(--text-2);
}

.file-item svg {
  width: 13px;
  height: 13px;
  flex: none;
}

.file-item:hover {
  background: var(--hover);
  color: var(--text-1);
}

.file-item.active {
  background: var(--selected);
  color: var(--text-1);
}

.file-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.file-size {
  font-size: 10.5px;
  color: var(--text-3);
  flex: none;
}

.code-viewer {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.monaco-host {
  flex: 1;
  min-height: 0;
}

.center-msg {
  padding: 36px;
  text-align: center;
  color: var(--text-3);
  font-size: 13px;
}

.center-msg.err {
  color: var(--danger);
}

.perm-pane {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

/* ---- 依赖页签 ---- */

.deps-pane {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.deps-hint {
  margin: 0;
  font-size: 12px;
  color: var(--text-3);
}

.dep-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 12px;
  border-radius: var(--radius-sm);
  background: var(--bg-elevated);
  border: 1px solid var(--border);
  text-align: left;
  transition: border-color var(--dur) var(--ease), background var(--dur) var(--ease);
}

.dep-row:hover {
  border-color: var(--border-strong);
  background: var(--bg-elevated-2);
}

.dep-row svg {
  flex: none;
}

.dep-icon {
  width: 14px;
  height: 14px;
  color: var(--accent);
}

.dep-id {
  font-size: 12.5px;
  color: var(--text-1);
}

.dep-range {
  font-size: 11.5px;
  color: var(--text-3);
}

.dep-go {
  width: 13px;
  height: 13px;
  color: var(--text-3);
}

.dep-locating {
  width: 13px;
  height: 13px;
  color: var(--accent);
  animation: dep-spin 1s linear infinite;
}

@keyframes dep-spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}

.inuse-box {
  margin-top: 8px;
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--warning) 12%, transparent);
  border: 1px solid color-mix(in srgb, var(--warning) 40%, transparent);
  font-size: 12.5px;
}

.inuse-title {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--warning);
  font-weight: 600;
}

.inuse-title svg {
  width: 14px;
  height: 14px;
  flex: none;
}

.inuse-box ul {
  margin: 8px 0;
  padding-left: 20px;
  display: flex;
  flex-direction: column;
  gap: 3px;
  font-size: 12px;
  color: var(--text-1);
}

.force-check {
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
}

.safe-banner {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 14px 16px;
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--success) 10%, transparent);
  border: 1px solid color-mix(in srgb, var(--success) 30%, transparent);
  color: var(--text-1);
}

.safe-banner svg {
  width: 16px;
  height: 16px;
  color: var(--success);
  flex: none;
  margin-top: 2px;
}

.safe-banner p {
  margin: 4px 0 0;
  font-size: 12.5px;
  color: var(--text-2);
}

.perm-cards {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.perm-card {
  padding: 12px 14px;
  border-radius: var(--radius-sm);
  background: var(--bg-elevated);
  border: 1px solid color-mix(in srgb, var(--warning) 35%, transparent);
}

.perm-card.high {
  border-color: color-mix(in srgb, var(--danger) 45%, transparent);
}

.perm-card-head {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
}

.perm-card-head svg {
  width: 14px;
  height: 14px;
  color: var(--warning);
}

.perm-card.high .perm-card-head svg {
  color: var(--danger);
}

.risk-pill {
  padding: 1px 6px;
  border-radius: var(--radius-sm);
  font-size: 11px;
  background: color-mix(in srgb, var(--warning) 16%, transparent);
  color: var(--warning);
}

.perm-card.high .risk-pill {
  background: color-mix(in srgb, var(--danger) 16%, transparent);
  color: var(--danger);
}

.perm-card p {
  margin: 6px 0 0;
  font-size: 12.5px;
  color: var(--text-2);
}

.trust-box {
  padding: 14px 16px;
  border-radius: var(--radius-sm);
  background: var(--bg-elevated);
  border: 1px solid var(--border);
  font-size: 12.5px;
  color: var(--text-2);
}

.trust-box h4 {
  margin: 0 0 8px;
  font-size: 13px;
  color: var(--text-1);
}

.trust-box ol {
  margin: 0;
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.versions-pane {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.ver-card {
  padding: 12px 16px;
  border-radius: var(--radius-sm);
  background: var(--bg-elevated);
  border: 1px solid var(--border);
}

.ver-head {
  display: flex;
  align-items: center;
  gap: 8px;
}

.ver-date {
  font-size: 12px;
  color: var(--text-3);
}

.ver-log {
  margin: 8px 0;
  font-size: 13px;
  color: var(--text-2);
  white-space: pre-wrap;
}

.ver-deprecated {
  margin: 8px 0 0;
  font-size: 12px;
  color: var(--danger);
}

.ver-card.deprecated {
  border-color: color-mix(in srgb, var(--danger) 35%, transparent);
}

.ver-foot {
  display: flex;
  flex-wrap: wrap;
  gap: 14px;
  font-size: 11.5px;
  color: var(--text-3);
}

.chip.official {
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 14%, transparent);
}

.chip.safe {
  color: var(--success);
  background: color-mix(in srgb, var(--success) 14%, transparent);
}

.chip.warn {
  color: var(--warning);
  background: color-mix(in srgb, var(--warning) 16%, transparent);
}

.spacer {
  flex: 1;
}

/* AppButton 内图标：14px（按钮档） */
.app-btn svg {
  width: 14px;
  height: 14px;
}

/* AppButton 紧凑档（版本行内安装） */
.sm {
  height: 22px;
  padding: 0 8px;
  font-size: 12px;
}
</style>
