<script setup lang="ts">
/**
 * 运行态面板（资源侧栏「运行态」页签，D-12）：
 * - 包运行注册：GET /runtime/packages/{id}（导出钩子、键位绑定、事件订阅、
 *   客户端命令、依赖与被依赖关系）；包选择默认跟随第一个运行中的包；
 * - 全局服务列表：GET /runtime/services（方法集与调用计数）。
 * 旧版 mod 无这些端点（404）→ 面板提示不支持，不阻塞脚本页签。
 */
import { computed, onMounted, ref, watch } from 'vue'
import {
  getKeybinds,
  getRuntimePackage,
  getRuntimeServices,
} from '@/api/endpoints'
import type { KeybindingView, RuntimePackage, RuntimeServiceView } from '@/types/api'
import { macros } from '@/stores/macros'
import { LIFECYCLE_LABELS } from '@/types/api'
import AppTooltip from '@/components/ui/AppTooltip.vue'
import AppSelect, { type SelectOption } from '@/components/ui/AppSelect.vue'

const pkgId = ref('')
const pkg = ref<RuntimePackage | null>(null)
const pkgLoading = ref(false)
const pkgError = ref('')

const services = ref<RuntimeServiceView[]>([])
const servicesError = ref('')
const globalKeybinds = ref<KeybindingView[]>([])

const options = computed<SelectOption[]>(() =>
  macros.macros.map((m) => ({
    value: m.id,
    label: `${m.packageId ?? m.id}（${LIFECYCLE_LABELS[m.lifecycle]}${m.running ? ' · 运行中' : ''}）`,
  })),
)

const macrosRoot = computed(() => macros.macros)

async function loadPkg(id: string): Promise<void> {
  if (!id) {
    pkg.value = null
    return
  }
  pkgLoading.value = true
  pkgError.value = ''
  try {
    pkg.value = await getRuntimePackage(id)
  } catch (e) {
    pkg.value = null
    pkgError.value = e instanceof Error ? e.message : String(e)
  } finally {
    pkgLoading.value = false
  }
}

async function loadGlobals(): Promise<void> {
  servicesError.value = ''
  try {
    const [svc, kb] = await Promise.allSettled([getRuntimeServices(), getKeybinds()])
    if (svc.status === 'fulfilled') services.value = svc.value.services
    else if (svc.reason instanceof Error && !/404/.test(svc.reason.message)) servicesError.value = svc.reason.message
    if (kb.status === 'fulfilled') globalKeybinds.value = kb.value.keybindings
  } catch {
    /* 全局块失败不打断包视图 */
  }
}

async function refreshAll(): Promise<void> {
  await Promise.all([loadPkg(pkgId.value), loadGlobals()])
}

onMounted(async () => {
  // 默认选中第一个运行中的包，否则第一个包
  pkgId.value = macrosRoot.value.find((m) => m.running)?.id ?? macrosRoot.value[0]?.id ?? ''
  await refreshAll()
})

watch(pkgId, (id) => {
  void loadPkg(id)
})

function fmtCalls(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n)
}

function keybindText(b: KeybindingView): string {
  const mods = b.modifiers.length > 0 ? `${b.modifiers.join('+')}+` : ''
  return `${mods}${b.key}`
}
</script>

<template>
  <div class="runtime-panel">
    <div class="pane-toolbar">
      <AppSelect v-model="pkgId" :options="options" class="pkg-select" />
      <AppTooltip content="刷新" side="bottom">
        <button class="tool" @click="void refreshAll()">
          <i-codicon-refresh />
        </button>
      </AppTooltip>
    </div>

    <div class="pane-scroll">
      <!-- 包运行注册 -->
      <div v-if="pkgLoading" class="hint">读取运行注册中…</div>
      <div v-else-if="pkgError" class="hint err">{{ pkgError }}</div>
      <div v-else-if="!pkg" class="hint">暂无包可查看。</div>
      <template v-else>
        <section class="rt-card">
          <h4>
            <i-codicon-package />
            {{ pkg.id }}
            <span class="chip" :class="{ on: pkg.running }">{{ pkg.running ? '运行中' : '已停止' }}</span>
          </h4>

          <div class="kv">
            <span class="k">生命周期钩子</span>
            <div class="v chips">
              <span v-for="h in pkg.hooks" :key="h" class="chip mono on">{{ h }}</span>
              <span v-if="pkg.hooks.length === 0" class="none">—</span>
            </div>
          </div>

          <div class="kv">
            <span class="k">键位绑定（{{ pkg.keybindings.length }}）</span>
            <ul v-if="pkg.keybindings.length > 0" class="v rows">
              <li v-for="b in pkg.keybindings" :key="b.id" class="mono">
                <span class="kb-name">{{ b.name }}</span>
                <span class="kb-key">{{ keybindText(b) }}</span>
                <span class="dim">{{ b.on }}</span>
                <span v-if="b.attached" class="chip ok-chip">controls</span>
                <span v-else class="chip">默认键</span>
              </li>
            </ul>
            <span v-else class="v none">—</span>
          </div>

          <div class="kv">
            <span class="k">事件订阅（{{ pkg.events.length }}）</span>
            <ul v-if="pkg.events.length > 0" class="v rows">
              <li v-for="e in pkg.events" :key="e.pattern" class="mono">
                {{ e.pattern }}
                <span v-if="e.wildcard" class="chip">通配</span>
                <span v-if="e.sync" class="chip">同步</span>
              </li>
            </ul>
            <span v-else class="v none">—</span>
          </div>

          <div class="kv">
            <span class="k">客户端命令（{{ pkg.commands.length }}）</span>
            <div class="v chips">
              <span v-for="c in pkg.commands" :key="c" class="chip mono">/{{ c }}</span>
              <span v-if="pkg.commands.length === 0" class="none">—</span>
            </div>
          </div>

          <div class="kv">
            <span class="k">依赖（{{ pkg.dependencies.length }}）</span>
            <div class="v chips">
              <span
                v-for="d in pkg.dependencies"
                :key="`${d.packageId}@${d.range}`"
                class="chip mono"
                :title="`${d.packageId} ${d.range}${d.url ? ` (${d.url})` : ''}`"
              >
                {{ d.packageId }} {{ d.range }}
              </span>
              <span v-if="pkg.dependencies.length === 0" class="none">—</span>
            </div>
          </div>

          <div class="kv">
            <span class="k">提供服务（{{ pkg.services.length }}）</span>
            <div class="v chips">
              <span
                v-for="d in pkg.services"
                :key="`svc-${d.packageId}@${d.range}`"
                class="chip mono"
              >
                {{ d.packageId }} {{ d.range }}
              </span>
              <span v-if="pkg.services.length === 0" class="none">—</span>
            </div>
          </div>
        </section>
      </template>

      <!-- 全局键位注册表 -->
      <section v-if="globalKeybinds.length > 0" class="rt-card">
        <h4><i-codicon-key /> 键位注册表（{{ globalKeybinds.length }}）</h4>
        <ul class="rows">
          <li v-for="b in globalKeybinds" :key="b.id" class="mono">
            <span class="dim">{{ b.packageId }}/</span>{{ b.name }}
            <span class="kb-key">{{ keybindText(b) }}</span>
          </li>
        </ul>
      </section>

      <!-- 运行中的服务 -->
      <section class="rt-card">
        <h4><i-codicon-server /> 运行中的服务（{{ services.length }}）</h4>
        <div v-if="servicesError" class="hint err">{{ servicesError }}</div>
        <p v-else-if="services.length === 0" class="hint">当前没有包提供服务。</p>
        <ul v-else class="rows">
          <li v-for="s in services" :key="s.id">
            <span class="mono svc-id">{{ s.id }}</span>
            <span class="dim">
              {{ s.methods.length > 0 ? s.methods.join(', ') : '无方法' }}
            </span>
            <span class="chip mono">{{ fmtCalls(s.calls) }} 次调用</span>
          </li>
        </ul>
      </section>
    </div>
  </div>
</template>

<style scoped>
.runtime-panel {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
}

.pane-toolbar {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 10px;
}

.pkg-select {
  flex: 1;
  min-width: 0;
}

/* 工具按钮：26px 方角控件 */
.pane-toolbar .tool {
  background: transparent;
  border: none;
  color: var(--text-3);
  width: 26px;
  height: 26px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--radius-sm);
  cursor: pointer;
  flex: none;
}

.pane-toolbar .tool svg {
  width: 16px;
  height: 16px;
}

.pane-toolbar .tool:hover {
  color: var(--text-1);
  background: var(--hover);
}

.pane-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 0 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

/* 信息卡：层级靠 1px 边框区分，方角无阴影 */
.rt-card {
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  background: var(--bg-app);
  border: 1px solid var(--border);
}

.rt-card h4 {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0 0 8px;
  font-size: 12px;
  color: var(--text-1);
  flex-wrap: wrap;
}

.rt-card h4 svg {
  width: 13px;
  height: 13px;
  flex: none;
}

.kv {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-bottom: 8px;
}

.kv:last-child {
  margin-bottom: 0;
}

.k {
  font-size: 11px;
  color: var(--text-3);
}

.v {
  margin: 0;
}

.rows {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
  font-size: 11.5px;
  color: var(--text-2);
}

.rows li {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.chip {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 10.5px;
  background: var(--control);
  color: var(--text-2);
}

.chip.on {
  color: var(--success);
  background: color-mix(in srgb, var(--success) 14%, transparent);
}

.chip.ok-chip {
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 12%, transparent);
}

.mono {
  font-family: var(--font-mono);
}

.dim {
  color: var(--text-3);
}

.kb-key {
  color: var(--text-1);
  font-family: var(--font-mono);
  background: var(--control);
  border-radius: var(--radius-sm);
  padding: 0 5px;
  font-size: 10.5px;
}

.svc-id {
  color: var(--text-1);
}

.none {
  color: var(--text-3);
  font-size: 11.5px;
}

.hint {
  font-size: 11.5px;
  color: var(--text-3);
}

.hint.err {
  color: var(--danger);
}
</style>
