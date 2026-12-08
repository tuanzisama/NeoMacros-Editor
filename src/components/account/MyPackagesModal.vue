<script setup lang="ts">
/**
 * 「我的包」（E-R-3）：GET /-/v1/me/packages 列表 + 治理操作。
 * - deprecate：POST /-/package/:id/deprecate（整包或指定版本，message 可空 = 取消弃用）
 * - unpublish：DELETE /packages/:id/versions/:v（72h 窗口内可点；409 depended_on 列 dependents）
 * - dist-tags：latest 由发布自动维护，此处只管理其余 tag
 * registry 错误契约英文直出。
 */
import { computed, onMounted, reactive, ref } from 'vue'
import { mePackages, deprecatePackage, unpublishVersion, getDistTags, putDistTags, dependedOnFrom } from '@/api/registry'
import { account } from '@/stores/account'
import { notify } from '@/stores/workspace'
import type { MePackage } from '@/types/registry'
import AppModal from '@/components/ui/AppModal.vue'
import AppButton from '@/components/ui/AppButton.vue'
import AppInput from '@/components/ui/AppInput.vue'
import AppCheckbox from '@/components/ui/AppCheckbox.vue'

const emit = defineEmits<{ close: [] }>()

const packages = ref<MePackage[]>([])
const loading = ref(false)
const error = ref('')

const busyId = ref('')

/** deprecate 弹层状态 */
const depTarget = reactive<{ pkg: MePackage | null; message: string; allVersions: boolean }>({
  pkg: null,
  message: '',
  allVersions: true,
})

function openDeprecate(p: MePackage): void {
  depTarget.pkg = p
  depTarget.message = p.deprecatedMessage ?? ''
  depTarget.allVersions = true
}

/** unpublish 409 depended_on 的 dependents 展示 */
const dependents = ref<{ packageId: string; version: string; list: string[] } | null>(null)

/** dist-tags 编辑状态（pkg.id → tags 草稿） */
const tagDrafts = reactive<Record<string, { newTag: string; newVersion: string }>>({})

const owner = computed(() => account.user?.username ?? '')

async function load(): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    packages.value = await mePackages()
    // dist-tags 就用 me/packages 内嵌的（权威字段）；需要时按包精确刷新
    for (const p of packages.value) {
      if (!tagDrafts[p.id]) tagDrafts[p.id] = { newTag: '', newVersion: '' }
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    loading.value = false
  }
}

function nonLatestTags(p: MePackage): [string, string][] {
  return Object.entries(p['dist-tags'] ?? {}).filter(([tag]) => tag !== 'latest')
}

async function onDeprecate(): Promise<void> {
  const pkg = depTarget.pkg
  if (!pkg || busyId.value) return
  busyId.value = pkg.id
  try {
    await deprecatePackage(pkg.id, {
      versions: depTarget.allVersions ? 'all' : [...(pkg['dist-tags']?.latest ? [pkg['dist-tags'].latest] : [])],
      message: depTarget.message.trim() || null,
    })
    notify(`已更新 ${pkg.id} 的弃用状态`, 'success')
    depTarget.pkg = null
    await load()
  } catch (e) {
    notify(e instanceof Error ? e.message : String(e), 'error')
  } finally {
    busyId.value = ''
  }
}

async function onUnpublish(pkg: MePackage, version: string): Promise<void> {
  if (busyId.value) return
  busyId.value = pkg.id
  dependents.value = null
  try {
    await unpublishVersion(pkg.id, version)
    notify(`已撤回 ${pkg.id} v${version}`, 'success')
    await load()
  } catch (e) {
    const list = dependedOnFrom(e)
    if (list.length > 0) {
      dependents.value = { packageId: pkg.id, version, list }
    } else {
      notify(e instanceof Error ? e.message : String(e), 'error')
    }
  } finally {
    busyId.value = ''
  }
}

async function refreshTags(pkg: MePackage): Promise<void> {
  try {
    const tags = await getDistTags(pkg.id)
    pkg['dist-tags'] = tags
  } catch {
    /* 保持内嵌值 */
  }
}

async function addTag(pkg: MePackage): Promise<void> {
  const draft = tagDrafts[pkg.id]
  const tag = draft.newTag.trim()
  const version = draft.newVersion.trim()
  if (!tag || !version || tag === 'latest') {
    notify('tag 不能为空且不能是 latest', 'warning')
    return
  }
  busyId.value = pkg.id
  try {
    const tags = await getDistTags(pkg.id)
    delete tags.latest
    tags[tag] = version
    await putDistTags(pkg.id, tags)
    draft.newTag = ''
    draft.newVersion = ''
    notify(`已设置 dist-tag ${tag} → v${version}`, 'success')
    await refreshTags(pkg)
  } catch (e) {
    notify(e instanceof Error ? e.message : String(e), 'error')
  } finally {
    busyId.value = ''
  }
}

async function removeTag(pkg: MePackage, tag: string): Promise<void> {
  busyId.value = pkg.id
  try {
    const tags = await getDistTags(pkg.id)
    delete tags.latest
    delete tags[tag]
    await putDistTags(pkg.id, tags)
    notify(`已移除 dist-tag ${tag}`, 'success')
    await refreshTags(pkg)
  } catch (e) {
    notify(e instanceof Error ? e.message : String(e), 'error')
  } finally {
    busyId.value = ''
  }
}

onMounted(load)
</script>

<template>
  <AppModal title="我的包" :width="660" @close="emit('close')">
    <p class="page-hint">
      <template v-if="owner">发布者 <strong>@{{ owner }}</strong> 名下的全部包（含私有）。</template>
      弃用会显示在市场详情页横幅；撤回仅限发布后 72 小时内，且不能正被其他包依赖。
    </p>

    <div v-if="loading" class="dim center">读取中…</div>
    <div v-else-if="error" class="error-text">{{ error }}</div>
    <div v-else-if="packages.length === 0" class="dim center">还没有发布任何包。</div>

    <template v-else>
      <div v-for="p in packages" :key="p.id" class="pkg-card">
      <div class="pkg-head">
        <i-codicon-package class="pkg-icon" />
        <strong class="mono pkg-id">{{ p.id }}</strong>
        <span v-if="p.visibility === 'private'" class="chip warn">private</span>
        <span v-if="p.deprecatedMessage" class="chip warn">已弃用</span>
        <span class="pkg-dl">{{ p.downloads ?? 0 }} 下载</span>
        <span class="spacer" />
        <AppButton variant="ghost" class="sm" :disabled="busyId === p.id" @click="openDeprecate(p)">
          <i-codicon-warning />
          弃用
        </AppButton>
      </div>

      <!-- 版本表 -->
      <table class="ver-table">
        <thead>
          <tr>
            <th>版本</th>
            <th>发布时间</th>
            <th>状态</th>
            <th class="num">大小</th>
            <th class="num">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="v in p.versions" :key="v.version">
            <td class="mono">
              v{{ v.version }}
              <span v-if="p['dist-tags']?.latest === v.version" class="chip official">latest</span>
            </td>
            <td class="dim">{{ v.releasedAt?.slice(0, 10) ?? '—' }}</td>
            <td>
              <span v-if="v.deprecated" class="chip warn" :title="v.deprecated">弃用</span>
              <span v-else-if="v.canUnpublish" class="chip safe">可撤回</span>
              <span v-else class="chip">不可撤回</span>
            </td>
            <td class="num mono dim">{{ v.size != null ? `${(v.size / 1024).toFixed(1)} KiB` : '—' }}</td>
            <td class="num">
              <AppButton
                variant="ghost"
                class="sm danger-txt"
                :disabled="busyId === p.id || v.canUnpublish === false"
                :title="v.canUnpublish === false ? '仅发布后 72 小时内可撤回' : '撤回此版本'"
                @click="onUnpublish(p, v.version)"
              >
                撤回
              </AppButton>
            </td>
          </tr>
        </tbody>
      </table>

      <!-- dist-tags 管理（latest 之外） -->
      <div class="tags-box">
        <div class="tags-title">dist-tags（latest = v{{ p['dist-tags']?.latest ?? '—' }}，自动维护）</div>
        <div class="tag-rows">
          <span v-for="[tag, ver] in nonLatestTags(p)" :key="tag" class="tag-chip mono">
            {{ tag }} → v{{ ver }}
            <button title="移除" :disabled="busyId === p.id" @click="removeTag(p, tag)">×</button>
          </span>
          <span v-if="nonLatestTags(p).length === 0" class="dim">暂无其他 tag</span>
        </div>
        <div class="tag-add">
          <AppInput v-model="tagDrafts[p.id].newTag" class="mono grow" placeholder="tag（如 next）" />
          <AppInput v-model="tagDrafts[p.id].newVersion" class="mono grow" placeholder="版本（如 1.1.0）" />
          <AppButton variant="ghost" class="sm" :disabled="busyId === p.id" @click="addTag(p)">
            <i-codicon-add />
            设置
          </AppButton>
        </div>
      </div>
      </div>
    </template>

    <!-- deprecate 弹层 -->
    <AppModal v-if="depTarget.pkg" :title="`弃用设置：${depTarget.pkg.id}`" :width="440" @close="depTarget.pkg = null">
      <label class="check-row">
        <AppCheckbox v-model="depTarget.allVersions" />
        <span>整包弃用（全部版本）</span>
      </label>
      <label class="field">
        <span>弃用消息（留空 = 取消弃用）</span>
        <AppInput v-model="depTarget.message" placeholder="此包已停止维护，请迁移到 …" />
      </label>
      <template #footer>
        <AppButton variant="ghost" @click="depTarget.pkg = null">取消</AppButton>
        <AppButton variant="primary" :disabled="busyId === depTarget.pkg.id" @click="onDeprecate">
          {{ busyId === depTarget.pkg.id ? '提交中…' : '提交' }}
        </AppButton>
      </template>
    </AppModal>

    <!-- unpublish 409 depended_on -->
    <AppModal v-if="dependents" title="无法撤回：该版本正被依赖" :width="460" @close="dependents = null">
      <p>
        <span class="mono">{{ dependents.packageId }}</span> v{{ dependents.version }} 被
        {{ dependents.list.length }} 个包的依赖范围命中（409 depended_on）：
      </p>
      <ul class="dep-list">
        <li v-for="d in dependents.list" :key="d" class="mono">{{ d }}</li>
      </ul>
      <template #footer>
        <AppButton variant="ghost" @click="dependents = null">知道了</AppButton>
      </template>
    </AppModal>

    <template #footer>
      <AppButton variant="ghost" @click="emit('close')">关闭</AppButton>
    </template>
  </AppModal>
</template>

<style scoped>
.mono {
  font-family: var(--font-mono);
}

.page-hint {
  margin: 0 0 14px;
  font-size: 11.5px;
  color: var(--text-3);
  line-height: 1.7;
}

.center {
  text-align: center;
  padding: 24px 0;
}

.dim {
  font-size: 12px;
  color: var(--text-3);
}

.error-text {
  font-size: 12px;
  color: var(--danger);
  word-break: break-word;
}

.pkg-card {
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--bg-app);
  padding: 10px 12px;
  margin-bottom: 12px;
}

.pkg-head {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
}

.pkg-icon {
  width: 14px;
  height: 14px;
  color: var(--text-2);
  flex: none;
}

.pkg-id {
  color: var(--text-1);
}

.pkg-dl {
  font-size: 11px;
  color: var(--text-3);
}

.spacer {
  flex: 1;
}

.chip {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border-radius: var(--radius-sm);
  font-size: 10.5px;
  background: var(--control);
  color: var(--text-2);
}

.chip.official {
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 14%, transparent);
}

.chip.warn {
  color: var(--warning);
  background: color-mix(in srgb, var(--warning) 14%, transparent);
}

.chip.safe {
  color: var(--success);
  background: color-mix(in srgb, var(--success) 14%, transparent);
}

.ver-table {
  width: 100%;
  border-collapse: collapse;
  margin: 8px 0;
  font-size: 11.5px;
}

.ver-table th {
  text-align: left;
  font-size: 10.5px;
  color: var(--text-3);
  font-weight: 600;
  padding: 4px 6px;
  border-bottom: 1px solid var(--divider);
}

.ver-table th.num,
.ver-table td.num {
  text-align: right;
}

.ver-table td {
  padding: 5px 6px;
  border-bottom: 1px solid var(--divider);
}

.tags-box {
  border-top: 1px dashed var(--divider);
  padding-top: 8px;
}

.tags-title {
  font-size: 11px;
  color: var(--text-3);
  margin-bottom: 6px;
}

.tag-rows {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 6px;
}

.tag-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border-radius: var(--radius-sm);
  background: var(--control);
  font-size: 11px;
  color: var(--text-2);
}

.tag-chip button {
  background: transparent;
  color: var(--text-3);
  padding: 0 2px;
}

.tag-chip button:hover {
  color: var(--danger);
}

.tag-add {
  display: flex;
  gap: 6px;
}

.tag-add .grow {
  flex: 1;
  min-width: 0;
  font-size: 11.5px;
}

.check-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
  margin-bottom: 10px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  color: var(--text-2);
}

.dep-list {
  margin: 8px 0 0;
  padding-left: 18px;
  font-size: 12px;
  line-height: 1.9;
}

.danger-txt:hover:not(:disabled) {
  color: var(--danger);
}

/* AppButton 内图标：14px（按钮档） */
.app-btn svg {
  width: 14px;
  height: 14px;
}

/* AppButton 紧凑档（行内小按钮） */
.sm {
  height: 22px;
  padding: 0 8px;
  font-size: 11px;
}
</style>
