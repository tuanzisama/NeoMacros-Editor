<script setup lang="ts">
/**
 * 新建宏向导（包模型）：author + name 实时校验（[a-z0-9_]+）+ package_id 预览
 * + 生命周期（缺省 world）+ 起始片段（写入入口文件：顶层定义 + onLoad 里注册）。
 * 服务端脚手架已生成 neomacro.json 与 onLoad/onUnload 入口模板；选了非空白片段时
 * 创建后按片段改写入口文件（走 If-Match 读写，失败不阻塞流程）。
 */
import { ref, computed } from 'vue'
import { createNew, validateName, validateSlug, validatePackageId, entryFileOf } from '@/stores/macros'
import { settings } from '@/stores/settings'
import { openMacro } from '@/stores/editor'
import { workspace, notify } from '@/stores/workspace'
import { readFile, writeFile } from '@/api/endpoints'
import { LIFECYCLE_LABELS } from '@/types/api'
import type { Lifecycle } from '@/types/api'
import AppSelect, { type SelectOption } from '@/components/ui/AppSelect.vue'
import AppModal from '@/components/ui/AppModal.vue'
import AppButton from '@/components/ui/AppButton.vue'
import AppInput from '@/components/ui/AppInput.vue'

/** 起始片段（包模型口径：顶层只放定义与 import，激活逻辑一律进 onLoad；卸载钩子由宿主自动清理订阅） */
const SNIPPETS: Record<string, { label: string; hint: string; code: (pkg: string) => string }> = {
  blank: {
    label: '空白',
    hint: '仅 onLoad / onUnload 骨架',
    code: (pkg) => `// ${pkg}
// 顶层只放 import 与定义；激活逻辑（键位/事件/定时）注册在 onLoad 里。

/** 包加载后调用（每次加载都会调用；宿主不等待它）。 */
export function onLoad() {
}

/** 包卸载后调用；订阅与定时器已随事件循环自动清理，这里只处理其余资源。 */
export function onUnload() {
}
`,
  },
  key: {
    label: '按键',
    hint: 'bindKey 注册键位，按键触发',
    code: (pkg) => `// ${pkg} — 按键触发示例
// neo.input.bindKey(name, keyName, handler, options?)
//   name     包内唯一（[a-z0-9_]），键位菜单显示为 <package_id>/<name>
//   keyName  默认键；玩家在 控制 设置里改键后以其为准
//   options  { on: 'keypress' | 'keydown' | 'keyup', modifiers: [...], label }

function onHello(ev) {
    neo.chat.log('[hello] you pressed ' + ev.key);
}

export function onLoad() {
    neo.input.bindKey('hello', 'key.keyboard.j', onHello, { label: 'Say hello' });
}
`,
  },
  event: {
    label: '事件',
    hint: '订阅游戏事件自动执行',
    code: (pkg) => `// ${pkg} — 事件订阅示例
// neo.events.on(name, handler)：在包自己的事件循环里执行；
// onLoad 里做的订阅在包卸载（重载/退世界/退出）时自动释放。

export function onLoad() {
    neo.events.on('world:join', () => {
        neo.chat.log('[${pkg.split('.')[1] ?? pkg}] welcome back!');
    });
}
`,
  },
  timer: {
    label: '定时任务',
    hint: '周期定时器后台运行',
    code: (pkg) => `// ${pkg} — 定时任务示例
// neo.thread.every(ms, fn)：周期回调（另有 after / everyTick / afterTick）；
// 定时器随包事件循环在卸载时结束，无需手动取消。

export function onLoad() {
    const started = Date.now();
    neo.thread.every(60_000, () => {
        const minutes = Math.floor((Date.now() - started) / 60_000);
        neo.chat.log('[${pkg.split('.')[1] ?? pkg}] running for ' + minutes + ' min');
    });
}
`,
  },
  library: {
    label: '供他人导入',
    hint: '导出工具函数，供其他包 import',
    code: (pkg) => `// ${pkg} — 库包示例
// 不做任何自动激活（可不写 onLoad）；其他包通过
//   import { format } from '${pkg}/index.js'
// 引用这里的导出。顶层代码必须保持可安全导入（无副作用）。

export function format(n) {
    return n.toFixed(1);
}
`,
  },
  service: {
    label: '提供服务',
    hint: '导出 service 对象，被其他包依赖',
    code: (pkg) => `// ${pkg} — 服务包示例
// 导出名为 service 的对象即向包模型提供服务；依赖方在清单里声明
// dependencies 并 import 本包后调用其方法。

export const service = {
    greet(name) {
        neo.chat.log('hello ' + name + ' from ${pkg}');
    },
};

export function onLoad() {
    // 服务包自身的激活逻辑（如有）也注册在这里。
}
`,
  },
}

type SnippetKey = keyof typeof SNIPPETS

let lastLifecycle: Lifecycle = 'world'
let lastSnippet: SnippetKey = 'blank'

const author = ref(settings.defaultAuthor || '')
const name = ref('')
const lifecycle = ref<Lifecycle>(lastLifecycle)
const snippet = ref<SnippetKey>(lastSnippet)
const description = ref('')
const submitting = ref(false)
const serverError = ref('')

const cleanAuthor = computed(() => author.value.trim())
const cleanName = computed(() => name.value.trim())

const authorError = computed(() => (author.value.length > 0 ? validateSlug(cleanAuthor.value, '作者') : ''))
const nameError = computed(() => (name.value.length > 0 ? validateName(cleanName.value) : ''))
const pkgError = computed(() =>
  !authorError.value && !nameError.value ? validatePackageId(cleanAuthor.value, cleanName.value) : '',
)

const packageIdPreview = computed(() =>
  `${cleanAuthor.value || 'author'}.${cleanName.value || 'name'}`,
)

const LIFECYCLE_OPTIONS: SelectOption[] = Object.entries(LIFECYCLE_LABELS).map(([value, label]) => ({
  value,
  label: `${label}（${value}）`,
}))

const SNIPPET_OPTIONS: SelectOption[] = Object.entries(SNIPPETS).map(([value, s]) => ({
  value,
  label: s.label,
}))

const snippetHint = computed(() => SNIPPETS[snippet.value]?.hint ?? '')

const canSubmit = computed(
  () =>
    cleanAuthor.value.length > 0 &&
    cleanName.value.length > 0 &&
    !validateSlug(cleanAuthor.value, '作者') &&
    !validateName(cleanName.value) &&
    !pkgError.value &&
    !submitting.value,
)

function close(): void {
  workspace.showNewMacro = false
}

/** 创建成功后按所选片段改写入口文件（脚手架已生成模板；失败仅提示，不回滚） */
async function applySnippet(pkgId: string): Promise<void> {
  if (snippet.value === 'blank') return
  const tpl = SNIPPETS[snippet.value]
  const entry = await entryFileOf({
    id: pkgId,
    packageId: pkgId,
    name: cleanName.value,
  } as Parameters<typeof entryFileOf>[0])
  const path = `${pkgId}/${entry}`
  const current = await readFile(path)
  await writeFile(path, tpl.code(pkgId), current.etag)
}

async function submit(): Promise<void> {
  if (!canSubmit.value) return
  submitting.value = true
  serverError.value = ''
  try {
    settings.defaultAuthor = cleanAuthor.value
    lastLifecycle = lifecycle.value
    lastSnippet = snippet.value
    const view = await createNew({
      author: cleanAuthor.value,
      name: cleanName.value,
      description: description.value.trim() || undefined,
      lifecycle: lifecycle.value,
    })
    close()
    notify(`已创建 ${view.packageId ?? view.id}`, 'success')
    try {
      await applySnippet(view.id)
    } catch {
      notify('起始片段写入失败（脚手架已创建，可手动编辑入口文件）', 'warning')
    }
    await openMacro(view)
  } catch (e) {
    serverError.value = e instanceof Error ? e.message : String(e)
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <AppModal title="新建宏" size="md" :dismissible="!submitting" @close="close">
    <div class="identity-grid">
      <div class="field">
        <label>作者（author）<span class="req">*</span></label>
        <AppInput
          v-model="author"
          placeholder="如 tuanzi"
          :autofocus="!author"
          :invalid="!!authorError"
          @keydown.enter="submit"
        />
        <span v-if="authorError" class="error-text">{{ authorError }}</span>
      </div>
      <div class="field">
        <label>名称（name）<span class="req">*</span></label>
        <AppInput
          v-model="name"
          placeholder="如 shop_reporter"
          :autofocus="!!author"
          :invalid="!!nameError"
          @keydown.enter="submit"
        />
        <span v-if="nameError" class="error-text">{{ nameError }}</span>
      </div>
    </div>

    <div class="pkg-preview">
      <div class="pkg-row">
        <span class="pkg-label">package_id</span>
        <code class="pkg-value">{{ packageIdPreview }}</code>
      </div>
      <div class="pkg-row">
        <span class="pkg-label">包目录</span>
        <code class="pkg-path">{{ packageIdPreview }}/</code>
      </div>
      <span v-if="pkgError" class="error-text">{{ pkgError }}</span>
      <span v-else class="hint">
        author 与 name 仅支持小写英文字母、数字和下划线（[a-z0-9_]）；目录名将固定为 package_id，创建后不可修改。裸 name 允许跨作者重复，唯一性由 package_id 保证。
      </span>
    </div>

    <div class="field">
      <label>装载时机（lifecycle）</label>
      <AppSelect v-model="lifecycle" :options="LIFECYCLE_OPTIONS" />
      <span class="hint">
        常驻 = 游戏启动即装载；进世界 = 进世界装载、退世界卸载；手动 = 仅手动启动。
      </span>
    </div>

    <div class="field">
      <label>起始片段</label>
      <AppSelect v-model="snippet" :options="SNIPPET_OPTIONS" />
      <span class="hint">{{ snippetHint }}；键位与事件均在代码里注册（onLoad），清单不再声明触发。</span>
    </div>

    <div class="field">
      <label>描述（可选）</label>
      <AppInput v-model="description" placeholder="一句话说明用途" @keydown.enter="submit" />
    </div>

    <p v-if="serverError" class="error-text">{{ serverError }}</p>

    <template #footer>
      <AppButton variant="ghost" @click="close">取消</AppButton>
      <AppButton variant="primary" :disabled="!canSubmit" @click="submit">
        {{ submitting ? '创建中…' : '创建并编辑' }}
      </AppButton>
    </template>
  </AppModal>
</template>

<style scoped>
.identity-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}

/* 网格内间距由 gap 承担，屏蔽全局 .field 的 margin-bottom */
.identity-grid .field {
  margin-bottom: 0;
}

.req {
  color: var(--danger);
  margin-left: 2px;
}

.pkg-preview {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 10px 12px;
  margin-bottom: 12px;
  border-radius: var(--radius-sm);
  background: var(--bg-app);
  border: 1px solid var(--border);
}

.pkg-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
}

.pkg-label {
  color: var(--text-3);
}

.pkg-value {
  font-family: var(--font-mono);
  font-weight: 600;
  color: var(--accent);
}

.pkg-path {
  font-family: var(--font-mono);
  color: var(--text-2);
}

.hint {
  font-size: 11px;
  color: var(--text-3);
  line-height: 1.5;
}

.error-text {
  font-size: 12px;
  color: var(--danger);
  margin-top: 4px;
  display: block;
}
</style>
