<script setup lang="ts">
/**
 * 旧格式包迁移对话框（D-13）：
 * GET migration 拿计划 → Monaco DiffEditor 对比清单/入口改写（两个页签）
 * + notes 与副作用提示（deactivateAfter 停用、首次加载重新询问权限、
 * 市场包变本地修改、原版 Controls 旧条目消失）→ POST 应用 →
 * 返回 MacroView.compat === 'ok' 即确认完成（SSE macro:state 随后同步到列表）。
 * 409 migration_not_needed = 已是包格式；plan.applicable=false 或
 * 409 migration_not_applicable = 展示 reason + 迁移指南链接。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { applyMigration, getMigrationPlan } from '@/api/endpoints'
import { refresh, conflictReasonOf } from '@/stores/macros'
import { notify } from '@/stores/workspace'
import { ApiError } from '@/types/api'
import type { MacroView, MigrationPlan, MigrationResult } from '@/types/api'
import { getMonaco, type Monaco } from '@/monaco/setup'
import { resolvedTheme } from '@/theme'
import { settings } from '@/stores/settings'
import AppModal from '@/components/ui/AppModal.vue'
import AppButton from '@/components/ui/AppButton.vue'

/** 迁移指南（Docs 站的包模型迁移页） */
const MIGRATION_GUIDE_URL = 'https://neomacros.tuanzi.ink/guide/migration'

const props = defineProps<{ macro: MacroView }>()
const emit = defineEmits<{ close: []; migrated: [] }>()

const loading = ref(true)
const loadError = ref('')
const plan = ref<MigrationPlan | null>(null)
const notNeeded = ref(false)
const applying = ref(false)
const applied = ref<MigrationResult | null>(null)
const applyError = ref('')
const notApplicableReason = ref('')

type DiffTab = 'manifest' | 'entry'
const activeTab = ref<DiffTab>('manifest')

const hasManifestDiff = computed(
  () => plan.value?.manifestBefore != null || plan.value?.manifestAfter != null,
)
const hasEntryDiff = computed(
  () => plan.value?.entryBefore != null || plan.value?.entryAfter != null,
)

onMounted(async () => {
  activeTab.value = 'manifest'
  try {
    plan.value = await getMigrationPlan(props.macro.id)
    if (!plan.value.applicable) {
      notApplicableReason.value = plan.value.reason ?? '该包无法自动迁移'
    }
  } catch (e) {
    if (e instanceof ApiError && e.status === 409) {
      // migration_not_needed：包已是当前格式
      notNeeded.value = true
    } else {
      loadError.value = e instanceof ApiError ? e.label : e instanceof Error ? e.message : String(e)
    }
  } finally {
    loading.value = false
  }
})

/* ---- Diff 编辑器（单实例，页签切换时换模型） ---- */

const diffHost = ref<HTMLElement | null>(null)
let diffEditor: import('monaco-editor').editor.IStandaloneDiffEditor | null = null
let originalModel: import('monaco-editor').editor.ITextModel | null = null
let modifiedModel: import('monaco-editor').editor.ITextModel | null = null

async function renderDiff(): Promise<void> {
  if (!hasManifestDiff.value && !hasEntryDiff.value) return
  await nextTick()
  if (!diffHost.value) return
  const monaco = await getMonaco()
  const themeName = resolvedTheme.value === 'dark' ? 'neomacros-dark' : 'neomacros-light'
  if (!diffEditor) {
    diffEditor = monaco.editor.createDiffEditor(diffHost.value, {
      readOnly: true,
      renderSideBySide: true,
      theme: themeName,
      fontSize: settings.fontSize,
      minimap: { enabled: false },
      automaticLayout: true,
      scrollBeyondLastLine: false,
    })
  } else {
    monaco.editor.setTheme(themeName)
  }
  const spec = tabSpec()
  originalModel?.dispose()
  modifiedModel?.dispose()
  originalModel = monaco.editor.createModel(spec.original, spec.originalLang)
  modifiedModel = monaco.editor.createModel(spec.modified, spec.modifiedLang)
  diffEditor.setModel({ original: originalModel, modified: modifiedModel })
}

function tabSpec(): { original: string; modified: string; originalLang: string; modifiedLang: string } {
  if (activeTab.value === 'manifest') {
    return {
      original: plan.value?.manifestBefore ?? '',
      modified: plan.value?.manifestAfter ?? '',
      // 旧清单是 yml，新清单是 JSON——两侧语言分别设置
      originalLang: 'yaml',
      modifiedLang: 'json',
    }
  }
  return {
    original: plan.value?.entryBefore ?? '',
    modified: plan.value?.entryAfter ?? '',
    originalLang: 'javascript',
    modifiedLang: 'javascript',
  }
}

watch(activeTab, () => {
  void renderDiff()
})

watch(resolvedTheme, async (t) => {
  if (!diffEditor) return
  const monaco: Monaco = await getMonaco()
  monaco.editor.setTheme(t === 'dark' ? 'neomacros-dark' : 'neomacros-light')
})

onMounted(() => {
  void renderDiff()
})

onBeforeUnmount(() => {
  diffEditor?.dispose()
  diffEditor = null
  originalModel?.dispose()
  originalModel = null
  modifiedModel?.dispose()
  modifiedModel = null
})

/* ---- 应用迁移 ---- */

async function run(): Promise<void> {
  if (!plan.value || applying.value) return
  applying.value = true
  applyError.value = ''
  try {
    const result = await applyMigration(props.macro.id)
    await refresh()
    if (result.macro.compat === 'ok') {
      applied.value = result
      notify(`已迁移 ${props.macro.id}（原文件已备份）`, 'success')
      emit('migrated')
    } else {
      applyError.value = '迁移已执行，但兼容态尚未变为 ok，请稍候刷新列表确认'
    }
  } catch (e) {
    if (e instanceof ApiError && e.status === 409) {
      const reason = conflictReasonOf(e)
      if (reason === 'migration_not_needed') {
        notNeeded.value = true
      } else if (reason === 'migration_not_applicable') {
        notApplicableReason.value = e.message || '该包无法自动迁移'
      } else {
        applyError.value = e.message
      }
    } else {
      applyError.value = e instanceof ApiError ? e.label : e instanceof Error ? e.message : String(e)
    }
  } finally {
    applying.value = false
  }
}

function close(): void {
  emit('close')
}
</script>

<template>
  <AppModal
    title="迁移到包模型"
    size="xl"
    :description="macro.packageId || macro.id"
    :dismissible="!applying"
    @close="close"
  >
    <!-- 已是包格式 -->
    <div v-if="notNeeded" class="ok-box">
      <i-codicon-check />
      <span>该包已是当前的包格式，无需迁移。</span>
    </div>

    <!-- 迁移完成 -->
    <div v-else-if="applied" class="done-wrap">
      <div class="ok-box">
        <i-codicon-check />
        <span>
          迁移完成：{{ applied.macro.packageId ?? applied.macro.id }} 现为包模型
          <span v-if="!applied.macro.enabled">（当前处于停用状态，启用后首次加载会重新询问权限）</span>。
        </span>
      </div>
      <div class="notes">
        <h4>迁移说明</h4>
        <ul>
          <li v-for="(n, i) in applied.notes" :key="i">{{ n }}</li>
          <li>原件备份目录：<code class="mono">{{ applied.backupDir }}</code></li>
        </ul>
      </div>
    </div>

    <!-- 计划不可应用 -->
    <div v-else-if="notApplicableReason" class="alert danger">
      <i-codicon-warning />
      <div>
        <strong>无法自动迁移</strong>
        <p>{{ notApplicableReason }}</p>
        <p>
          请参照<a :href="MIGRATION_GUIDE_URL" target="_blank" rel="noopener noreferrer" class="guide-link">迁移指南</a>手动改写为包模型（neomacro.json 清单 + onLoad 里注册键位/事件）。
        </p>
      </div>
    </div>

    <!-- 读取失败 -->
    <div v-else-if="loading" class="hint">读取迁移计划中…</div>
    <div v-else-if="loadError" class="error-text">{{ loadError }}</div>

    <!-- 计划预览 -->
    <div v-else-if="plan" class="plan-wrap">
      <div class="plan-head">
        <code class="mono pkg">{{ plan.id }}</code>
        <span class="chip">清单：{{ plan.manifestFileName || '已是 JSON' }}</span>
        <span class="chip">入口：{{ plan.entryFile || '无改动' }}</span>
        <span class="chip">生命周期：{{ plan.lifecycle }}</span>
        <span v-if="plan.version" class="chip">版本 → {{ plan.version }}</span>
      </div>

      <div v-if="plan.notes.length > 0" class="notes">
        <h4>计划说明</h4>
        <ul>
          <li v-for="(n, i) in plan.notes" :key="i">{{ n }}</li>
        </ul>
      </div>

      <div class="side-effects">
        <h4>副作用提示</h4>
        <ul>
          <li v-if="plan.deactivateAfter">迁移完成后该包将处于<strong>停用</strong>状态，需手动启用。</li>
          <li>启用后首次加载会在游戏内<strong>重新询问权限</strong>（信任按内容哈希绑定）。</li>
          <li>经市场安装的包迁移后将标记为<strong>本地修改</strong>，后续市场更新需二次确认。</li>
          <li>原版「控制」设置里的旧键位条目不再出现；键位改为包内注册名（<code class="mono">package_id/名</code>），需重新选择按键。</li>
        </ul>
      </div>

      <!-- Diff 页签 -->
      <div v-if="hasManifestDiff || hasEntryDiff" class="diff-wrap">
        <div class="diff-tabs">
          <button
            v-if="hasManifestDiff"
            class="diff-tab"
            :class="{ active: activeTab === 'manifest' }"
            @click="activeTab = 'manifest'"
          >
            清单（{{ plan.manifestFileName || 'neomacro.json' }}）
          </button>
          <button
            v-if="hasEntryDiff"
            class="diff-tab"
            :class="{ active: activeTab === 'entry' }"
            @click="activeTab = 'entry'"
          >
            入口（{{ plan.entryFile || 'index.js' }}）
          </button>
        </div>
        <div ref="diffHost" class="diff-host" />
      </div>

      <p v-if="applyError" class="error-text">{{ applyError }}</p>
    </div>

    <template #footer>
      <AppButton variant="ghost" @click="close">
        {{ plan && !notNeeded && !applied ? '取消' : '关闭' }}
      </AppButton>
      <AppButton v-if="plan && !notNeeded && !applied" variant="primary" :disabled="applying" @click="run">
        <i-codicon-arrow-circle-up class="btn-icon" />
        {{ applying ? '迁移中…' : '执行迁移' }}
      </AppButton>
    </template>
  </AppModal>
</template>

<style scoped>
.hint {
  font-size: 12px;
  color: var(--text-3);
}

.error-text {
  font-size: 12px;
  color: var(--danger);
  margin-top: 8px;
}

.ok-box {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  font-size: 12.5px;
  color: var(--success);
  background: color-mix(in srgb, var(--success) 10%, transparent);
  border: 1px solid color-mix(in srgb, var(--success) 30%, transparent);
  margin-bottom: 12px;
}

.ok-box svg {
  width: 16px;
  height: 16px;
  flex: none;
}

.done-wrap,
.plan-wrap {
  min-width: 0;
}

.alert {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  margin-bottom: 12px;
  font-size: 12.5px;
  line-height: 1.6;
}

.alert.danger {
  background: color-mix(in srgb, var(--danger) 12%, transparent);
  border: 1px solid color-mix(in srgb, var(--danger) 35%, transparent);
}

.alert.danger > svg {
  width: 15px;
  height: 15px;
  color: var(--danger);
  flex: none;
  margin-top: 2px;
}

.alert p {
  margin: 4px 0 0;
  color: var(--text-2);
}

.guide-link {
  color: var(--accent);
}

.plan-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-bottom: 12px;
}

.plan-head .pkg {
  font-size: 12.5px;
  color: var(--accent);
  font-weight: 600;
}

.chip {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  background: var(--control);
  color: var(--text-2);
  font-family: var(--font-mono);
}

.notes,
.side-effects {
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  background: var(--bg-app);
  border: 1px solid var(--border);
  margin-bottom: 12px;
}

.notes h4,
.side-effects h4 {
  margin: 0 0 6px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-2);
}

.notes ul,
.side-effects ul {
  margin: 0;
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  color: var(--text-2);
  line-height: 1.6;
}

.side-effects {
  border-color: color-mix(in srgb, var(--warning) 35%, transparent);
}

.mono {
  font-family: var(--font-mono);
}

.diff-wrap {
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  overflow: hidden;
}

/* Diff 页签：VS Code 式方角短条 + 主调下划线 */
.diff-tabs {
  display: flex;
  gap: 2px;
  padding: 0 6px;
  background: var(--bg-app);
  border-bottom: 1px solid var(--divider);
}

.diff-tab {
  position: relative;
  height: 28px;
  display: inline-flex;
  align-items: center;
  padding: 0 10px;
  font-size: 12px;
  color: var(--text-2);
  background: transparent;
}

.diff-tab:hover {
  color: var(--text-1);
}

.diff-tab.active {
  color: var(--text-1);
  background: var(--bg-elevated);
  font-weight: 600;
}

.diff-tab.active::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: -1px;
  height: 1px;
  background: var(--accent);
}

.diff-host {
  height: 320px;
  background: var(--bg-editor);
}

.btn-icon {
  width: 14px;
  height: 14px;
}
</style>
