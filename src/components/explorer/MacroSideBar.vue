<script setup lang="ts">
/**
 * 资源管理器（包模型）：宏 = package_id 文件夹的文件树。
 * 「脚本」页签：按运行态分组（运行中/已停止），compat != ok 的旧格式包进
 * 「需要迁移」横幅组（点击/按钮进迁移对话框）；搜索匹配 名称/package_id/关键词；
 * 行图标统一为包图标（不再按类型），行标签 = 启停 + 生命周期 + 关键词。
 * 树支持子目录递归展开；文件支持右键复制/剪切/重命名/删除与拖拽复制（限同一宏内）；
 * 任意包均可启动/停止。W5 端点未实现时对应项置灰。
 * 「运行态」页签：RuntimePanel（运行注册 + 服务列表）。
 */
import { computed, nextTick, ref, watch } from 'vue'
import type { Component } from 'vue'
import {
  macros,
  hasError,
  expandedIds,
  toggleExpanded,
  filesByMacro,
  toggleEnabled,
  toggleRunning,
  reload,
} from '@/stores/macros'
import {
  buildTree,
  clipboard,
  configTarget,
  copyInto,
  createDir,
  createFile,
  deleteNode,
  dirKey,
  opAvailable,
  pasteInto,
  renameNode,
  revealFileRequest,
  treeSelection,
} from '@/stores/filetree'
import type { TreeNode } from '@/stores/filetree'
import { openFile, openMacro, editor } from '@/stores/editor'
import { openNewMacroWizard, askDelete, focusEditor, notify } from '@/stores/workspace'
import { COMPAT_LABELS, LIFECYCLE_LABELS, MACROS_ROOT_REL } from '@/types/api'
import { ApiError } from '@/types/api'
import type { MacroView } from '@/types/api'
import { revealPath } from '@/api/endpoints'
import { copyText } from '@/utils/clipboard'
// 图标：右键菜单数据 / 文件类型判断用脚本导入的组件引用；树内静态图标走模板自动导入（i-codicon-*）
import IconSettings from '~icons/codicon/settings-gear'
import IconCheck from '~icons/codicon/check'
import IconPlay from '~icons/codicon/play'
import IconStop from '~icons/codicon/debug-stop'
import IconRefresh from '~icons/codicon/refresh'
import IconUpgrade from '~icons/codicon/arrow-circle-up'
import IconCopy from '~icons/codicon/copy'
import IconCut from '~icons/lucide/scissors'
import IconPaste from '~icons/codicon/clippy'
import IconPencil from '~icons/codicon/edit'
import IconTrash from '~icons/codicon/trash'
import IconFolder from '~icons/codicon/folder'
import IconFile from '~icons/codicon/file'
import IconFileCode from '~icons/codicon/file-code'
import IconFilePlus from '~icons/codicon/new-file'
import IconFolderPlus from '~icons/codicon/new-folder'
import AppTabs from '@/components/ui/AppTabs.vue'
import type { TabDef } from '@/components/ui/AppTabs.vue'
import AppContextMenu from '@/components/ui/AppContextMenu.vue'
import type { MenuItem } from '@/components/ui/AppContextMenu.vue'
import AppModal from '@/components/ui/AppModal.vue'
import AppButton from '@/components/ui/AppButton.vue'
import MacroConfigDialog from './MacroConfigDialog.vue'
import MigrationDialog from './MigrationDialog.vue'
import RuntimePanel from './RuntimePanel.vue'

/** 侧栏页签：脚本树 / 运行态 */
type SidebarTab = 'scripts' | 'runtime'
const tab = ref<SidebarTab>('scripts')

const SIDEBAR_TABS: TabDef[] = [
  { id: 'scripts', label: '脚本' },
  { id: 'runtime', label: '运行态' },
]

function onTabSelect(id: string): void {
  tab.value = id as SidebarTab
}

const treeEl = ref<HTMLElement | null>(null)

watch(
  revealFileRequest,
  async (req) => {
    if (!req) return
    tab.value = 'scripts'
    await nextTick()
    await nextTick()
    const rows = treeEl.value?.querySelectorAll<HTMLElement>('.file-row[data-file-path]')
    if (rows) {
      for (const el of rows) {
        if (el.dataset.filePath === req.path) {
          el.scrollIntoView({ block: 'nearest' })
          break
        }
      }
    }
    if (revealFileRequest.value?.token === req.token) revealFileRequest.value = null
  },
  { immediate: true },
)

/* ---- 需要迁移的包（D-13 入口） ---- */

const migrationTarget = ref<MacroView | null>(null)

/* ---- 搜索（名称 / package_id / 关键词 / ID） ---- */

function matches(m: MacroView, q: string): boolean {
  if (!q) return true
  return (
    m.name.toLowerCase().includes(q) ||
    (m.packageId ?? '').toLowerCase().includes(q) ||
    m.id.toLowerCase().includes(q) ||
    m.keywords.some((k) => k.toLowerCase().includes(q))
  )
}

/** compat 归一（旧版 mod 缺字段时按 ok 处理，交给连接门拦） */
function isLegacy(m: MacroView): boolean {
  return m.compat != null && m.compat !== 'ok'
}

const migrating = computed(() =>
  macros.macros
    .filter((m) => isLegacy(m) && matches(m, macros.search.trim().toLowerCase()))
    .sort((a, b) => (a.packageId ?? a.id).localeCompare(b.packageId ?? b.id)),
)

const managed = computed(() => macros.macros.filter((m) => !isLegacy(m)))

const runningGroup = computed(() =>
  managed.value
    .filter((m) => m.running && matches(m, macros.search.trim().toLowerCase()))
    .sort((a, b) => (a.packageId ?? a.id).localeCompare(b.packageId ?? b.id)),
)

const stoppedGroup = computed(() =>
  managed.value
    .filter((m) => !m.running && matches(m, macros.search.trim().toLowerCase()))
    .sort((a, b) => (a.packageId ?? a.id).localeCompare(b.packageId ?? b.id)),
)

const isEmpty = computed(() => macros.macros.length === 0)

/* ---- 复制路径 / 在本地打开 ---- */

/** 节点的宏根全路径（宏目录=macroId；子节点=macroId/rel） */
function fullRel(t: MenuTarget): string {
  return t.kind === 'macro' ? t.macro.id : `${t.macro.id}/${t.rel}`
}

async function doCopyPath(t: MenuTarget, abs: boolean): Promise<void> {
  const rel = fullRel(t)
  // 绝对路径 = 磁盘宏根（state.macrosRoot）拼接相对路径；旧版 mod 未返回时回退默认口径
  const root = abs ? macros.root || `${MACROS_ROOT_REL}` : ''
  const ok = await copyText(abs ? `${root}/${rel}` : rel)
  notify(ok ? '已复制' : '复制失败', ok ? 'success' : 'error')
}

async function doReveal(t: MenuTarget): Promise<void> {
  try {
    await revealPath(fullRel(t))
  } catch (e) {
    notify(e instanceof ApiError ? e.label : String(e), 'error')
  }
}

function onSearchInput(e: Event): void {
  macros.search = (e.target as HTMLInputElement).value
}

/* ---- 扁平化行（组标题 + 宏行 + 递归目录/文件行 + 内联编辑行） ---- */

type Row =
  | { kind: 'group'; label: string; count: number }
  | { kind: 'macro'; macro: MacroView }
  | { kind: 'loading' }
  | { kind: 'dir'; macro: MacroView; node: TreeNode; depth: number }
  | { kind: 'file'; macro: MacroView; node: TreeNode; depth: number }
  | { kind: 'edit'; depth: number }

type EditState =
  | { kind: 'new-file'; macroId: string; parentDir: string }
  | { kind: 'new-dir'; macroId: string; parentDir: string }
  | { kind: 'rename'; macroId: string; rel: string; isDir: boolean }

const editState = ref<EditState | null>(null)
const editValue = ref('')
const editInput = ref<HTMLInputElement | null>(null)

/** v-for 内的模板 ref 会收集为数组，用函数 ref 拿单个输入框 */
function setEditRef(el: unknown): void {
  editInput.value = el instanceof HTMLInputElement ? el : null
}

watch(editState, () => {
  if (!editState.value) return
  void nextTick(() => {
    editInput.value?.focus()
    const dot = editValue.value.lastIndexOf('.')
    // 重命名时选中主名（不含扩展名），新建时全选占位提示
    if (editState.value?.kind === 'rename' && dot > 0) editInput.value?.setSelectionRange(0, dot)
    else editInput.value?.select()
  })
})

function rowKey(row: Row): string {
  if (row.kind === 'group') return `G:${row.label}`
  if (row.kind === 'macro') return `M:${row.macro.id}`
  if (row.kind === 'loading') return 'loading'
  if (row.kind === 'edit') return 'edit'
  if (row.kind === 'dir') return `D:${dirKey(row.macro.id, row.node.rel)}`
  return `F:${row.macro.id}/${row.node.rel}`
}

/** 运行中/已停止两组的展开树行（迁移横幅组不展开树） */
function macroRows(list: MacroView[]): Row[] {
  const out: Row[] = []
  const es = editState.value
  for (const m of list) {
    const macroIdx = out.length
    out.push({ kind: 'macro', macro: m })
    if (!expandedIds.has(m.id)) continue
    const listing = filesByMacro[m.id]
    if (!listing || listing.loading) {
      out.push({ kind: 'loading' })
      continue
    }
    const walk = (nodes: TreeNode[], depth: number): void => {
      for (const n of nodes) {
        // 重命名行：输入框原位替换节点行（子节点仍显示）
        if (es?.kind === 'rename' && es.macroId === m.id && es.rel === n.rel) {
          out.push({ kind: 'edit', depth })
          continue
        }
        if (n.type === 'dir') {
          out.push({ kind: 'dir', macro: m, node: n, depth })
          const newHere =
            es &&
            (es.kind === 'new-file' || es.kind === 'new-dir') &&
            es.macroId === m.id &&
            es.parentDir === n.rel
          if (newHere) out.push({ kind: 'edit', depth: depth + 1 })
          if (expandedIds.has(dirKey(m.id, n.rel))) walk(n.children ?? [], depth + 1)
        } else {
          out.push({ kind: 'file', macro: m, node: n, depth })
        }
      }
    }
    walk(buildTree(listing), 0)
    // 根级新建：输入行紧贴宏行之后（置顶子区）
    if (
      es &&
      (es.kind === 'new-file' || es.kind === 'new-dir') &&
      es.macroId === m.id &&
      es.parentDir === ''
    ) {
      out.splice(macroIdx + 1, 0, { kind: 'edit', depth: 0 })
    }
  }
  return out
}

const rows = computed<Row[]>(() => [
  ...(runningGroup.value.length > 0
    ? [{ kind: 'group', label: '运行中', count: runningGroup.value.length } as Row, ...macroRows(runningGroup.value)]
    : []),
  ...(stoppedGroup.value.length > 0
    ? [{ kind: 'group', label: '已停止', count: stoppedGroup.value.length } as Row, ...macroRows(stoppedGroup.value)]
    : []),
])

const showEmptyTree = computed(
  () => migrating.value.length === 0 && rows.value.length === 0 && !isEmpty.value,
)

function toggleDir(macroId: string, rel: string): void {
  clearTreeSelection()
  const k = dirKey(macroId, rel)
  if (expandedIds.has(k)) expandedIds.delete(k)
  else expandedIds.add(k)
}

/** 缩进：每层 16px；nameAligned 时再让出扭转钮位（文件行与上层文件夹图标对齐） */
function indentOf(depth: number, nameAligned = false): string {
  return `${10 + depth * 16 + (nameAligned ? 21 : 0)}px`
}

/** 行内样式：缩进 + VS Code 式缩进参考线（1px --divider 竖线，对齐各层扭转钮中心） */
function rowIndentStyle(depth: number, nameAligned = false): Record<string, string> {
  const style: Record<string, string> = { paddingLeft: indentOf(depth, nameAligned) }
  const guides: string[] = []
  for (let i = 0; i < depth; i++) {
    guides.push(
      `linear-gradient(var(--divider), var(--divider)) ${18 + i * 16}px 0 / 1px 100% no-repeat`,
    )
  }
  if (guides.length > 0) style.backgroundImage = guides.join(', ')
  return style
}

/** yaml/json 等清单类文件用文件图标，其余脚本用代码文件图标 */
function fileIcon(name: string): Component {
  return /\.(yaml|yml|json)$/i.test(name) ? IconFile : IconFileCode
}

function filePath(m: MacroView, rel: string): string {
  return `${m.id}/${rel}`
}

function isActiveFile(m: MacroView, rel: string): boolean {
  return editor.activePath === filePath(m, rel)
}

/** 任何树点击都解除「任务跳转」高亮（避免高亮僵死） */
function clearTreeSelection(): void {
  if (treeSelection.value !== null) treeSelection.value = null
}

async function open(m: MacroView, rel: string): Promise<void> {
  clearTreeSelection()
  focusEditor()
  await openFile(filePath(m, rel), m.id)
}

async function openEntry(m: MacroView): Promise<void> {
  clearTreeSelection()
  focusEditor()
  await openMacro(m)
}

async function openErrorFile(m: MacroView): Promise<void> {
  if (!m.error) return
  const path = m.error.script.replace(/\\/g, '/')
  clearTreeSelection()
  focusEditor()
  await openFile(path, m.id)
}

function rowTitle(m: MacroView): string {
  const parts = [
    `package_id: ${m.packageId || m.id}`,
    `包目录: ${m.id}`,
    `v${m.version} · ${m.author}`,
    `生命周期：${LIFECYCLE_LABELS[m.lifecycle]}`,
    `权限：${m.permissions.length ? m.permissions.join(', ') : '无'}`,
  ]
  if (m.keywords.length > 0) parts.push(`关键词：${m.keywords.join(', ')}`)
  if (m.compat !== 'ok') parts.push(`兼容态：${COMPAT_LABELS[m.compat] ?? m.compat}（需迁移）`)
  if (m.error) parts.push(`错误：${m.error.message}`)
  return parts.join('\n')
}

/* ---- 内联编辑 ---- */

function startEdit(
  macroId: string,
  parentDir: string,
  kind: 'new-file' | 'new-dir',
): void {
  expandedIds.add(macroId)
  if (parentDir) {
    expandedIds.add(dirKey(macroId, parentDir))
  }
  editValue.value = ''
  editState.value = { kind, macroId, parentDir }
}

function startRename(macroId: string, rel: string, isDir: boolean): void {
  editValue.value = rel.slice(rel.lastIndexOf('/') + 1)
  editState.value = { kind: 'rename', macroId, rel, isDir }
}

function cancelEdit(): void {
  editState.value = null
}

async function commitEdit(): Promise<void> {
  const es = editState.value
  if (!es) return
  const name = editValue.value.trim()
  editState.value = null
  if (!name) return
  await run(async () => {
    if (es.kind === 'new-file') await createFile(es.macroId, es.parentDir, name)
    else if (es.kind === 'new-dir') await createDir(es.macroId, es.parentDir, name)
    else await renameNode(es.macroId, es.rel, name, es.isDir)
  })
}

/* ---- 统一错误提示 ---- */

async function run(fn: () => Promise<void>): Promise<void> {
  try {
    await fn()
  } catch (e) {
    notify(e instanceof Error ? e.message : String(e), 'error')
  }
}

/* ---- 右键菜单 ---- */

type MenuTarget =
  | { kind: 'macro'; macro: MacroView }
  | { kind: 'dir'; macro: MacroView; rel: string }
  | { kind: 'file'; macro: MacroView; rel: string }

/** 右键目标：AppContextMenu 为每行常驻触发器，行上的 contextmenu 事件在菜单打开前写入 */
const menuTarget = ref<MenuTarget | null>(null)

const pasteDisabled = computed(() => {
  const t = menuTarget.value
  if (!t || !clipboard.value) return true
  if (clipboard.value.macroId !== t.macro.id) return true // 限同一宏内
  return false
})

const menuItems = computed<MenuItem[]>(() => {
  const t = menuTarget.value
  if (!t) return []
  const canMove = opAvailable('move')
  const canDelete = opAvailable('delete')
  if (t.kind === 'macro') {
    const m = t.macro
    const list: MenuItem[] = [
      { id: 'config', label: '配置', icon: IconSettings },
      { id: 'toggle-enabled', label: m.enabled ? '停用' : '启用', icon: IconCheck },
      {
        id: 'toggle-run',
        label: m.running ? '停止' : '启动',
        icon: m.running ? IconStop : IconPlay,
      },
      { id: 'reload', label: '重载', icon: IconRefresh },
    ]
    if (isLegacy(m)) {
      list.push({ id: 'migrate', label: '迁移到包模型…', icon: IconUpgrade })
    }
    list.push(
      { id: 'copy-path', label: '复制路径', icon: IconCopy },
      { id: 'copy-abs-path', label: '复制绝对路径', icon: IconCopy },
      { id: 'reveal', label: '在本地打开', icon: IconFolder },
    )
    list.push(
      { id: 'new-file', label: '新建文件', icon: IconFilePlus, separatorBefore: true },
      { id: 'new-dir', label: '新建文件夹', icon: IconFolderPlus },
      { id: 'paste', label: '粘贴', icon: IconPaste, disabled: pasteDisabled.value },
    )
    list.push({ id: 'delete', label: '删除', icon: IconTrash, danger: true, separatorBefore: true })
    return list
  }
  if (t.kind === 'dir') {
    return [
      { id: 'copy-path', label: '复制路径', icon: IconCopy },
      { id: 'copy-abs-path', label: '复制绝对路径', icon: IconCopy },
      { id: 'reveal', label: '在本地打开', icon: IconFolder },
      { id: 'new-file', label: '新建文件', icon: IconFilePlus, separatorBefore: true },
      { id: 'new-dir', label: '新建文件夹', icon: IconFolderPlus },
      { id: 'paste', label: '粘贴', icon: IconPaste, disabled: pasteDisabled.value },
      {
        id: 'rename',
        label: '重命名',
        icon: IconPencil,
        disabled: !canMove,
        disabledReason: !canMove ? 'mod 侧端点未实现' : undefined,
        separatorBefore: true,
      },
      {
        id: 'delete',
        label: '删除',
        icon: IconTrash,
        danger: true,
        disabled: !canDelete,
        disabledReason: !canDelete ? 'mod 侧端点未实现' : undefined,
      },
    ]
  }
  const manifest = isManifestFile(t.rel)
  return [
    { id: 'open', label: '打开', icon: IconFile },
    { id: 'copy-path', label: '复制路径', icon: IconCopy },
    { id: 'copy-abs-path', label: '复制绝对路径', icon: IconCopy },
    { id: 'reveal', label: '在本地打开', icon: IconFolder },
    { id: 'copy', label: '复制', icon: IconCopy, separatorBefore: true },
    {
      id: 'cut',
      label: '剪切',
      icon: IconCut,
      disabled: manifest,
      disabledReason: manifest ? '清单文件不可剪切' : undefined,
    },
    {
      id: 'rename',
      label: '重命名',
      icon: IconPencil,
      disabled: manifest || !canMove,
      disabledReason: manifest ? '清单文件不可重命名' : !canMove ? 'mod 侧端点未实现' : undefined,
      separatorBefore: true,
    },
    {
      id: 'delete',
      label: '删除',
      icon: IconTrash,
      danger: true,
      disabled: manifest || !canDelete,
      disabledReason: manifest ? '清单文件不可删除' : !canDelete ? 'mod 侧端点未实现' : undefined,
    },
  ]
})

/** 清单文件（neomacro.json / 迁移前旧 yml） */
function isManifestFile(rel: string): boolean {
  return /(?:^|\/)neomacro\.(?:ya?ml|json)$/i.test(rel)
}

/** 文件/目录行的删除走行内确认框（宏删除仍走全局 DeleteConfirm） */
function onRowMenuSelect(id: string): void {
  const t = menuTarget.value
  if (id === 'delete' && t && t.kind !== 'macro') requestTreeDelete(t)
  else void onMenuSelect(id)
}

const confirmTarget = ref<{ macro: MacroView; rel: string; isDir: boolean } | null>(null)

async function onMenuSelect(id: string): Promise<void> {
  const t = menuTarget.value
  if (!t) return
  const m = t.macro
  await run(async () => {
    switch (id) {
      case 'config':
        configTarget.value = m
        break
      case 'toggle-enabled': {
        const disabling = m.enabled // await 后 m 已被 SSE/upsert 更新，先捕获
        await toggleEnabled(m)
        notify(disabling ? `已停用 ${m.name}` : `已启用 ${m.name}`, 'success')
        break
      }
      case 'toggle-run': {
        const stopping = m.running
        await toggleRunning(m)
        notify(stopping ? `已停止 ${m.name}` : `已启动 ${m.name}`, 'success')
        break
      }
      case 'migrate':
        migrationTarget.value = m
        break
      case 'reload':
        await reload(m.id)
        notify(`已重载 ${m.name}`, 'success')
        break
      case 'copy-path':
      case 'copy-abs-path':
        await doCopyPath(t, id === 'copy-abs-path')
        break
      case 'reveal':
        await doReveal(t)
        break
      case 'delete':
        askDelete(m)
        break
      case 'new-file':
        startEdit(m.id, t.kind === 'dir' ? t.rel : '', 'new-file')
        break
      case 'new-dir':
        startEdit(m.id, t.kind === 'dir' ? t.rel : '', 'new-dir')
        break
      case 'paste':
        await pasteInto(m.id, t.kind === 'dir' ? t.rel : '')
        notify('已粘贴', 'success')
        break
      case 'open':
        if (t.kind === 'file') await open(m, t.rel)
        break
      case 'copy':
        if (t.kind === 'file') {
          clipboard.value = { mode: 'copy', rel: t.rel, macroId: m.id, isDir: false }
          notify('已复制', 'info')
        } else if (t.kind === 'dir') {
          clipboard.value = { mode: 'copy', rel: t.rel, macroId: m.id, isDir: true }
          notify('已复制目录', 'info')
        }
        break
      case 'cut':
        if (t.kind === 'file') {
          clipboard.value = { mode: 'cut', rel: t.rel, macroId: m.id, isDir: false }
          notify('已剪切', 'info')
        } else if (t.kind === 'dir') {
          clipboard.value = { mode: 'cut', rel: t.rel, macroId: m.id, isDir: true }
          notify('已剪切目录', 'info')
        }
        break
      case 'rename':
        if (t.kind !== 'macro') startRename(m.id, t.rel, t.kind === 'dir')
        break
    }
  })
}

function requestTreeDelete(t: MenuTarget): void {
  if (t.kind === 'macro') {
    askDelete(t.macro)
    return
  }
  confirmTarget.value = { macro: t.macro, rel: t.rel, isDir: t.kind === 'dir' }
}

async function confirmTreeDelete(): Promise<void> {
  const t = confirmTarget.value
  if (!t) return
  confirmTarget.value = null
  await run(async () => {
    await deleteNode(t.macro.id, t.rel, t.isDir)
    notify(`已删除 ${t.rel}`, 'success')
  })
}

/* ---- 拖拽复制（限同一宏内） ---- */

interface DragPayload {
  macroId: string
  rel: string
  isDir: boolean
}

let dragPayload: DragPayload | null = null
const dragOverKey = ref<string | null>(null)

function onDragStart(e: DragEvent, m: MacroView, rel: string, isDir: boolean): void {
  dragPayload = { macroId: m.id, rel, isDir }
  e.dataTransfer?.setData('text/plain', rel)
  if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy'
}

function onDragEnd(): void {
  dragPayload = null
  dragOverKey.value = null
}

function dropTargetDir(row: Row): string | null {
  if (!dragPayload) return null
  if (row.kind === 'macro') {
    return dragPayload.macroId === row.macro.id ? '' : null
  }
  if (row.kind !== 'dir') return null
  if (dragPayload.macroId !== row.macro.id) return null
  if (dragPayload.isDir) {
    if (row.node.rel === dragPayload.rel || row.node.rel.startsWith(`${dragPayload.rel}/`)) {
      return null // 不能拖进自身/自身子目录
    }
  }
  if (row.node.rel === dragPayload.rel) return null
  return row.node.rel
}

function onDragOver(e: DragEvent, row: Row): void {
  const dir = dropTargetDir(row)
  if (dir === null) return
  e.preventDefault()
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
  dragOverKey.value = rowKey(row)
}

function onDragLeave(row: Row): void {
  if (dragOverKey.value === rowKey(row)) dragOverKey.value = null
}

async function onDrop(e: DragEvent, row: Row): Promise<void> {
  const dir = dropTargetDir(row)
  dragOverKey.value = null
  if (dir === null || !dragPayload) return
  e.preventDefault()
  const { macroId, rel, isDir } = dragPayload
  dragPayload = null
  await run(async () => {
    await copyInto(macroId, rel, dir, isDir)
    notify(`已复制到 ${dir || '宏根目录'}`, 'success')
  })
}
</script>

<template>
  <aside class="sidebar">
    <div class="sidebar-header">
      <AppTabs
        class="sidebar-tabs"
        :tabs="SIDEBAR_TABS"
        :model-value="tab"
        @update:model-value="onTabSelect"
      />
      <button v-if="tab === 'scripts'" class="btn btn-primary new-btn" title="新建宏" @click="openNewMacroWizard()">
        <i-codicon-add />
        新建宏
      </button>
    </div>

    <template v-if="tab === 'scripts'">
      <div class="search-wrap">
        <i-codicon-search class="search-icon" />
        <input
          class="search-input"
          placeholder="过滤：名称 / 关键词 / ID"
          :value="macros.search"
          spellcheck="false"
          @input="onSearchInput"
        />
        <button
          v-if="macros.search"
          class="clear-search"
          title="清空"
          @click="macros.search = ''"
        >
          <i-codicon-close />
        </button>
      </div>

      <div ref="treeEl" class="tree">
        <template v-if="!isEmpty">
          <!-- 需要迁移：横幅组 -->
          <template v-if="migrating.length > 0">
            <div class="group-label migrate-label">
              <i-codicon-warning />
              需要迁移（{{ migrating.length }}）
            </div>
            <button
              v-for="m in migrating"
              :key="`mig:${m.id}`"
              class="migrate-banner"
              :title="rowTitle(m)"
              @click="migrationTarget = m"
            >
              <i-codicon-package class="banner-icon" />
              <span class="name">{{ m.packageId || m.name }}</span>
              <span class="banner-tag">{{ COMPAT_LABELS[m.compat] ?? '旧格式' }}</span>
              <span class="banner-go">迁移</span>
            </button>
          </template>

          <!-- 运行中 / 已停止 -->
          <template v-for="row in rows" :key="rowKey(row)">
            <div v-if="row.kind === 'group'" class="group-label">
              {{ row.label }}（{{ row.count }}）
            </div>

            <!-- 宏根文件夹（两行：目录名 / 标签行） -->
            <AppContextMenu
              v-else-if="row.kind === 'macro'"
              :items="menuItems"
              @select="onRowMenuSelect"
            >
              <template #trigger>
                <div
                  class="folder-row macro-root"
                  :class="{
                    dimmed: !row.macro.enabled,
                    error: hasError(row.macro),
                    'drop-target': dragOverKey === rowKey(row),
                  }"
                  :title="rowTitle(row.macro)"
                  @click="clearTreeSelection(); toggleExpanded(row.macro.id)"
                  @dblclick="openEntry(row.macro)"
                  @contextmenu="menuTarget = { kind: 'macro', macro: row.macro }"
                  @dragover="onDragOver($event, row)"
                  @dragleave="onDragLeave(row)"
                  @drop="onDrop($event, row)"
                >
                  <div class="row-line">
                    <i-codicon-chevron-right
                      class="chevron"
                      :class="{ open: expandedIds.has(row.macro.id) }"
                    />
                    <i-codicon-package class="folder-icon" title="包" />
                    <span class="name">{{ row.macro.packageId || row.macro.name }}</span>

                    <span class="row-actions" @click.stop>
                      <button class="action-btn" title="新建文件" @click="startEdit(row.macro.id, '', 'new-file')">
                        <i-codicon-new-file />
                      </button>
                      <button class="action-btn" title="新建文件夹" @click="startEdit(row.macro.id, '', 'new-dir')">
                        <i-codicon-new-folder />
                      </button>
                    </span>

                    <span class="badges" @click.stop>
                      <span
                        v-if="hasError(row.macro)"
                        class="err-badge"
                        title="加载/运行出错，点击查看"
                        @click="openErrorFile(row.macro)"
                      >
                        <i-codicon-warning />
                      </span>
                    </span>
                  </div>
                  <div class="row-line tags-line" @click.stop>
                    <span class="chip" :class="{ off: !row.macro.enabled }">
                      {{ row.macro.enabled ? '已启用' : '已禁用' }}
                    </span>
                    <span class="chip lc-chip" :title="`装载时机：${LIFECYCLE_LABELS[row.macro.lifecycle]}`">
                      {{ LIFECYCLE_LABELS[row.macro.lifecycle] }}
                    </span>
                    <span
                      v-for="k in row.macro.keywords.slice(0, 2)"
                      :key="k"
                      class="chip kw-chip"
                      :title="row.macro.keywords.join(', ')"
                    >
                      #{{ k }}
                    </span>
                  </div>
                </div>
              </template>
            </AppContextMenu>

            <!-- 宏根读取中 -->
            <div v-else-if="row.kind === 'loading'" class="file-hint">
              读取中…
            </div>

            <!-- 内联编辑行 -->
            <div
              v-else-if="row.kind === 'edit'"
              class="edit-row"
              :style="rowIndentStyle(row.depth, true)"
            >
              <input
                :ref="setEditRef"
                v-model="editValue"
                class="edit-input"
                :placeholder="editState?.kind === 'new-dir' ? '文件夹名' : '文件名（如 util.js）'"
                spellcheck="false"
                @keydown.enter.prevent="commitEdit"
                @keydown.esc.prevent="cancelEdit"
                @blur="commitEdit"
                @click.stop
              />
            </div>

            <!-- 目录行 -->
            <AppContextMenu
              v-else-if="row.kind === 'dir'"
              :items="menuItems"
              @select="onRowMenuSelect"
            >
              <template #trigger>
                <div
                  class="folder-row"
                  :class="{ 'drop-target': dragOverKey === rowKey(row) }"
                  :style="rowIndentStyle(row.depth)"
                  :title="row.node.rel"
                  draggable="true"
                  @click="toggleDir(row.macro.id, row.node.rel)"
                  @contextmenu="menuTarget = { kind: 'dir', macro: row.macro, rel: row.node.rel }"
                  @dragstart="onDragStart($event, row.macro, row.node.rel, true)"
                  @dragend="onDragEnd"
                  @dragover="onDragOver($event, row)"
                  @dragleave="onDragLeave(row)"
                  @drop="onDrop($event, row)"
                >
                  <i-codicon-chevron-right
                    class="chevron"
                    :class="{ open: expandedIds.has(dirKey(row.macro.id, row.node.rel)) }"
                  />
                  <i-codicon-folder class="folder-icon" />
                  <span class="name">{{ row.node.name }}</span>
                  <span class="row-actions" @click.stop>
                    <button
                      class="action-btn"
                      title="新建文件"
                      @click="startEdit(row.macro.id, row.node.rel, 'new-file')"
                    >
                      <i-codicon-new-file />
                    </button>
                    <button
                      class="action-btn"
                      title="新建文件夹"
                      @click="startEdit(row.macro.id, row.node.rel, 'new-dir')"
                    >
                      <i-codicon-new-folder />
                    </button>
                  </span>
                </div>
              </template>
            </AppContextMenu>

            <!-- 文件行 -->
            <AppContextMenu v-else :items="menuItems" @select="onRowMenuSelect">
              <template #trigger>
                <div
                  class="file-row"
                  :class="{
                    selected:
                      isActiveFile(row.macro, row.node.rel) ||
                      treeSelection === filePath(row.macro, row.node.rel),
                  }"
                  :data-file-path="filePath(row.macro, row.node.rel)"
                  :style="rowIndentStyle(row.depth, true)"
                  :title="filePath(row.macro, row.node.rel)"
                  draggable="true"
                  @click="open(row.macro, row.node.rel)"
                  @dragstart="onDragStart($event, row.macro, row.node.rel, false)"
                  @dragend="onDragEnd"
                  @contextmenu="menuTarget = { kind: 'file', macro: row.macro, rel: row.node.rel }"
                >
                  <component :is="fileIcon(row.node.name)" class="file-icon" />
                  <span class="file-name">{{ row.node.name }}</span>
                </div>
              </template>
            </AppContextMenu>
          </template>

          <div v-if="showEmptyTree" class="empty-tree">
            <p>{{ macros.search ? '无匹配宏' : '暂无宏' }}</p>
            <button v-if="!macros.search" class="btn btn-primary" @click="openNewMacroWizard()">
              <i-codicon-add />
              新建宏
            </button>
          </div>
        </template>

        <div v-else class="empty-tree">
          <p>还没有宏。</p>
          <button class="btn btn-primary" @click="openNewMacroWizard()">
            <i-codicon-add />
            新建第一个宏
          </button>
        </div>
      </div>
    </template>

    <RuntimePanel v-else />

    <MacroConfigDialog v-if="configTarget" :macro="configTarget" @close="configTarget = null" />

    <MigrationDialog
      v-if="migrationTarget"
      :macro="migrationTarget"
      @close="migrationTarget = null"
    />

    <AppModal v-if="confirmTarget" title="删除" size="sm" @close="confirmTarget = null">
      <p>
        确定删除
        <b class="mono">{{ confirmTarget.isDir ? '目录' : '文件' }} {{ confirmTarget.rel }}</b> 吗？
      </p>
      <p class="danger-line">
        {{ confirmTarget.isDir ? '将递归删除目录内全部内容，' : '' }}<b>不可恢复</b>。
      </p>
      <template #footer>
        <AppButton variant="ghost" @click="confirmTarget = null">取消</AppButton>
        <AppButton variant="danger" @click="confirmTreeDelete">删除</AppButton>
      </template>
    </AppModal>
  </aside>
</template>

<style scoped>
.sidebar {
  width: var(--sidebar-w, 280px);
  flex: none;
  height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--bg-sidebar);
  border-right: 1px solid var(--border);
  min-height: 0;
  min-width: 0;
}

/* ---- 顶栏：页签条（35px，激活态主调下划线）+ 新建按钮 ---- */

.sidebar-header {
  display: flex;
  align-items: stretch;
  justify-content: space-between;
  gap: 8px;
  height: var(--tabsbar-h);
  flex: none;
  padding-right: 8px;
  background: var(--bg-sidebar);
  border-bottom: 1px solid var(--border);
}

/* 页签条占满剩余宽度；底边线由顶栏统一提供，去掉组件自带线 */
.sidebar-tabs {
  flex: 1;
  min-width: 0;
}

.sidebar-tabs :deep(.app-tabs) {
  border-bottom: none;
}

.new-btn {
  align-self: center;
  padding: 0 10px;
  font-size: 12px;
}

.new-btn svg {
  width: 14px;
  height: 14px;
}

/* ---- 搜索框（26px 紧凑：--bg-elevated / 1px --border-strong / 聚焦 --focus） ---- */

.search-wrap {
  position: relative;
  margin: 8px 10px;
  display: flex;
  align-items: center;
  flex: none;
}

.search-icon {
  position: absolute;
  left: 8px;
  width: 14px;
  height: 14px;
  color: var(--text-3);
  pointer-events: none;
}

.search-input {
  width: 100%;
  height: 26px;
  padding: 0 26px;
  font-size: 12px;
}

.clear-search {
  position: absolute;
  right: 4px;
  width: 18px;
  height: 18px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--text-3);
  border-radius: var(--radius-sm);
}

.clear-search:hover {
  color: var(--text-1);
  background: var(--hover);
}

.clear-search svg {
  width: 12px;
  height: 12px;
}

/* ---- 树 ---- */

.tree {
  flex: 1;
  overflow-y: auto;
  min-height: 0;
  padding-bottom: 12px;
}

/* ---- 分组标题（11px 加字距大写、muted） ---- */

.group-label {
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 10px 12px 3px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.6px;
  color: var(--text-2);
  text-transform: uppercase;
  user-select: none;
}

.group-label svg {
  width: 12px;
  height: 12px;
}

.group-label.migrate-label {
  color: var(--warning);
}

/* ---- 需要迁移横幅 ---- */

.migrate-banner {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 2px 10px;
  padding: 5px 8px;
  border-radius: var(--radius-sm);
  border: 1px solid color-mix(in srgb, var(--warning) 40%, transparent);
  background: color-mix(in srgb, var(--warning) 12%, transparent);
  text-align: left;
  cursor: pointer;
  transition: background var(--dur) var(--ease);
}

.migrate-banner:hover {
  background: color-mix(in srgb, var(--warning) 20%, transparent);
}

.banner-icon {
  flex: none;
  width: 14px;
  height: 14px;
  color: var(--warning);
}

.migrate-banner .name {
  flex: 1;
  min-width: 0;
  font-size: 12.5px;
  color: var(--text-1);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.banner-tag {
  flex: none;
  font-size: 10px;
  padding: 1px 6px;
  border-radius: var(--radius-sm);
  color: var(--warning);
  background: color-mix(in srgb, var(--warning) 18%, transparent);
}

.banner-go {
  flex: none;
  font-size: 11px;
  font-weight: 600;
  color: var(--accent);
}

/* ---- 树行（22px、通栏、方角：悬浮 = --hover，选中文件 = --selected 绿染） ---- */

.folder-row,
.file-row {
  display: flex;
  align-items: center;
  gap: 5px;
  height: 22px;
  padding-right: 8px;
  cursor: pointer;
  user-select: none;
  transition: background var(--dur) var(--ease), opacity var(--dur) var(--ease);
}

.folder-row:hover,
.file-row:hover {
  background: var(--hover);
}

.folder-row.error {
  box-shadow: inset 2px 0 0 var(--danger);
}

.folder-row.dimmed {
  opacity: 0.55;
}

/* 宏根行：两行结构（目录名 / 标签行） */
.folder-row.macro-root {
  height: auto;
  flex-direction: column;
  align-items: stretch;
  gap: 1px;
  padding-top: 2px;
  padding-bottom: 2px;
}

.folder-row.macro-root .row-line {
  display: flex;
  align-items: center;
  gap: 5px;
  height: 20px;
  min-width: 0;
  padding-left: 8px;
}

/* 标签行与文件名对齐（8 + 扭转钮16 + 间隙5 + 包图标16 + 间隙5） */
.folder-row.macro-root .tags-line {
  padding-left: 50px;
  gap: 4px;
}

.chip {
  display: inline-flex;
  align-items: center;
  font-size: 10px;
  line-height: 1;
  padding: 2px 6px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--success) 14%, transparent);
  color: var(--success);
  white-space: nowrap;
}

.chip.off {
  background: var(--control);
  color: var(--text-3);
}

.chip.lc-chip {
  background: var(--control);
  color: var(--text-2);
}

.chip.kw-chip {
  background: color-mix(in srgb, var(--accent) 10%, transparent);
  color: var(--text-3);
}

/* 拖拽落点：只改底色，保留行内的缩进参考线（background-image） */
.drop-target {
  background-color: var(--active) !important;
  outline: 1px dashed var(--accent);
  outline-offset: -1px;
}

.chevron {
  flex: none;
  width: 16px;
  height: 16px;
  color: var(--text-3);
  transition: transform var(--dur) var(--ease);
}

.chevron.open {
  transform: rotate(90deg);
}

.folder-icon {
  flex: none;
  width: 16px;
  height: 16px;
  color: var(--accent);
}

.name {
  flex: 1;
  min-width: 0;
  font-size: 13px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* ---- 行内按钮（新建文件/文件夹，悬浮显示） ---- */

.row-actions {
  flex: none;
  display: none;
  align-items: center;
  gap: 2px;
}

.folder-row:hover .row-actions,
.folder-row:focus-within .row-actions {
  display: inline-flex;
}

.action-btn {
  width: 18px;
  height: 18px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--radius-sm);
  color: var(--text-2);
  transition:
    color var(--dur) var(--ease),
    background var(--dur) var(--ease);
}

.action-btn:hover {
  color: var(--text-1);
  background: var(--control-hover);
}

.action-btn svg {
  width: 14px;
  height: 14px;
}

.badges {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.err-badge {
  color: var(--danger);
  display: inline-flex;
  cursor: pointer;
}

.err-badge svg {
  width: 13px;
  height: 13px;
}

/* ---- 文件行 ---- */

.file-row.selected {
  background: var(--selected);
}

.file-icon {
  flex: none;
  width: 16px;
  height: 16px;
  color: var(--text-2);
}

.file-name {
  flex: 1;
  min-width: 0;
  font-size: 13px;
  color: var(--text-1);
  font-family: var(--font-mono);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* ---- 内联编辑 ---- */

.edit-row {
  display: flex;
  align-items: center;
  height: 22px;
  padding-right: 8px;
}

.edit-input {
  flex: 1;
  min-width: 0;
  height: 20px;
  font-size: 12.5px;
  font-family: var(--font-mono);
  padding: 0 6px;
}

.file-hint {
  height: 22px;
  display: flex;
  align-items: center;
  padding: 0 8px 0 31px;
  font-size: 11px;
  color: var(--text-3);
  user-select: none;
}

/* ---- 确认框 / 空态 ---- */

.mono {
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--text-1);
}

.danger-line {
  color: var(--danger);
  background: color-mix(in srgb, var(--danger) 8%, transparent);
  border: 1px solid color-mix(in srgb, var(--danger) 25%, transparent);
  border-radius: var(--radius-sm);
  padding: 8px 10px;
}

.empty-tree {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 48px 16px;
  color: var(--text-3);
  text-align: center;
}

.empty-tree p {
  margin: 0;
}

.empty-tree .btn svg {
  width: 14px;
  height: 14px;
}
</style>
