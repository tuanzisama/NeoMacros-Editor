/**
 * 按实例的工作区快照（localStorage `neomacros-ws-<host>`）：
 * 上次页面路由 / 打开的代码标签（非 definition，内容切回时服务端重拉）/ 树展开态 /
 * 树选中 / 侧栏与底部面板开合 / DevTools 活动页。
 * 保存 = 模块级 watch 防抖 + beforeunload/隐藏页 flush；恢复 = 上线后每会话一次（App.vue 门闩）。
 * 未保存缓冲不跨快照保留（切回重拉，脏改动丢弃——产品拍板）。
 */

import { watch } from 'vue'
import { editor, openFile, pinTab } from './editor'
import { expandedIds } from './macros'
import { treeSelection } from './filetree'
import { workspace } from './workspace'
import { connection } from './connection'
import { router } from '@/router'

interface TabRef {
  path: string
  macroId: string
  pinned?: boolean
}

interface WorkspaceSnapshot {
  /** 上次页面 fullPath（如 /editor、/marketplace/<sourceId>/<scriptId>） */
  route: string
  tabs: TabRef[]
  activePath: string | null
  expandedIds: string[]
  treeSelection: string | null
  sidebarOpen: boolean
  bottomPanelOpen: boolean
  devtoolsTab: string
  savedAt: number
}

const keyOf = (host: string) => `neomacros-ws-${host}`

/**
 * 当前 stores 中工作区所属的实例。与 connection.host 分离：
 * switchTo 会先改写 connection.host 再整页刷新，期间的防抖/flush 若按 connection.host
 * 落盘会把新实例的键写进旧实例的工作区（串槽）。restore 时绑定，flush 一律按它写。
 */
let stateHost = ''

function capture(): WorkspaceSnapshot {
  const current = router.currentRoute.value
  return {
    // 连接页是过渡页不属工作区（含 ?add=1 添加实例过渡），不作为恢复目标
    route: current.name === 'connect' ? '' : current.fullPath,
    tabs: editor.tabs
      .filter((t) => !t.definition)
      .map((t) =>
        t.pinned ? { path: t.path, macroId: t.macroId, pinned: true } : { path: t.path, macroId: t.macroId },
      ),
    activePath: editor.activePath,
    expandedIds: [...expandedIds],
    treeSelection: treeSelection.value,
    sidebarOpen: workspace.sidebarOpen,
    bottomPanelOpen: workspace.bottomPanelOpen,
    devtoolsTab: workspace.devtoolsTab,
    savedAt: Date.now(),
  }
}

/** 立即落盘（host 为空 = 尚未连接，跳过）；同时绑定 stateHost */
export function saveWorkspaceState(host: string): void {
  if (!host) return
  stateHost = host
  try {
    localStorage.setItem(keyOf(host), JSON.stringify(capture()))
  } catch {
    /* 忽略持久化失败（配额等） */
  }
}

/**
 * 切换实例/关页前的强制 flush：按 stateHost 写，不受 connection.host 已切换影响。
 * switchTo/removeCurrent 在自行 flush 后应调用 suppressFlushUntilReload()——
 * location.href 赋值会同步触发 beforeunload，彼时 connection.host 已指向新实例，
 * 若再按其 flush 会把新实例键写进旧实例快照（串槽）。
 */
export function flushWorkspaceState(): void {
  saveWorkspaceState(stateHost || connection.host)
}

let flushSuppressed = false

/** 抑制 beforeunload/隐藏页的自动 flush，直到下次整页加载（切换/移除流程专用） */
export function suppressFlushUntilReload(): void {
  flushSuppressed = true
}

function scheduleSave(): void {
  // 快照体积极小（仅路径与布尔），300ms 防抖足够；连接页为过渡页不快照
  window.setTimeout(() => {
    if (router.currentRoute.value.name !== 'connect') saveWorkspaceState(stateHost)
  }, 300)
}

function loadWorkspaceState(host: string): WorkspaceSnapshot | null {
  try {
    const raw = localStorage.getItem(keyOf(host))
    if (!raw) return null
    const snap = JSON.parse(raw) as WorkspaceSnapshot
    if (!snap || !Array.isArray(snap.tabs)) return null
    return snap
  } catch {
    return null
  }
}

/** 移除实例时清理其快照；若 stores 中的工作区正属于它则解绑（防 beforeunload 写回） */
export function clearWorkspaceState(host: string): void {
  if (stateHost === host) stateHost = ''
  try {
    localStorage.removeItem(keyOf(host))
  } catch {
    /* 忽略 */
  }
}

/**
 * 上线后恢复该实例工作区（每次页面会话仅一次，由 App.vue 门闩保证）。
 * 顺序：UI 开合态 → 树态 → 路由（先落页）→ 标签后台重拉。
 */
export async function restoreWorkspaceState(host: string): Promise<void> {
  // 先绑定归属（即使无快照——新实例的工作区从此刻起归它）
  stateHost = host
  const snap = loadWorkspaceState(host)
  if (!snap) return

  workspace.sidebarOpen = snap.sidebarOpen
  workspace.bottomPanelOpen = snap.bottomPanelOpen
  workspace.devtoolsTab = snap.devtoolsTab

  expandedIds.clear()
  for (const id of snap.expandedIds ?? []) expandedIds.add(id)
  treeSelection.value = snap.treeSelection ?? null

  const route = snap.route
  if (route && route.startsWith('/') && route !== router.currentRoute.value.fullPath) {
    try {
      await router.push(route)
    } catch {
      /* 无效路由由 catch-all 重定向兜底 */
    }
  }

  for (const t of snap.tabs ?? []) {
    try {
      await openFile(t.path, t.macroId)
      if (t.pinned) pinTab(t.path)
    } catch {
      /* 单个标签打开失败不阻断其余恢复 */
    }
  }
  const active = snap.activePath
  if (active && editor.tabs.some((t) => t.path === active)) editor.activePath = active
  else if (editor.tabs.length > 0 && !editor.activePath) editor.activePath = editor.tabs[editor.tabs.length - 1].path
}

/** 注册持久化监听（App.vue setup 调用一次）：防抖 watch + 路由钩子 + 关页 flush */
export function initWorkspaceState(): void {
  watch(
    () => [editor.tabs.map((t) => `${t.path}:${t.pinned ? 1 : 0}`).join('|'), editor.activePath],
    scheduleSave,
  )
  watch(expandedIds, scheduleSave)
  watch(treeSelection, scheduleSave)
  watch(
    () => [workspace.sidebarOpen, workspace.bottomPanelOpen, workspace.devtoolsTab],
    scheduleSave,
  )
  router.afterEach(() => scheduleSave())

  const flush = (): void => {
    if (flushSuppressed) return
    saveWorkspaceState(stateHost || connection.host)
  }
  window.addEventListener('beforeunload', flush)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush()
  })
}
