/**
 * 工作区 UI 状态：activity/mainSpecial 由路由派生（router/index.ts afterEach 同步），
 * 侧栏/底部面板开合、DevTools 页签、状态栏反馈消息。导航函数（selectActivity 等）
 * 保持原签名，内部走 router.push。
 */

import { reactive } from 'vue'
import { router } from '@/router'
import type { MacroView } from '@/types/api'

/** 活动 = 统一脚本编辑器 + 市场/任务/内存/设置/关于；DevTools 入口在状态栏，不经活动栏 */
export type Activity = 'editor' | 'marketplace' | 'tasks' | 'memory' | 'settings' | 'about'
export type MainSpecial = null | 'marketplace' | 'tasks' | 'memory' | 'settings' | 'about'

export interface Feedback {
  text: string
  kind: 'info' | 'success' | 'warning' | 'error'
  seq: number
}

interface WorkspaceState {
  activity: Activity
  sidebarOpen: boolean
  bottomPanelOpen: boolean
  /** DevTools 活动标签页 id（registry.ts 的 DevToolsTabDef.id） */
  devtoolsTab: string
  mainSpecial: MainSpecial
  feedback: Feedback | null
  /** 模态：新建向导 / 删除确认 */
  showNewMacro: boolean
  deleteTarget: MacroView | null
}

export const workspace = reactive<WorkspaceState>({
  activity: 'editor',
  sidebarOpen: true,
  bottomPanelOpen: false,
  devtoolsTab: 'console',
  mainSpecial: null,
  feedback: null,
  showNewMacro: false,
  deleteTarget: null,
})

export function openNewMacroWizard(): void {
  workspace.showNewMacro = true
}

export function askDelete(macro: MacroView): void {
  workspace.deleteTarget = macro
}

let feedbackSeq = 0
let feedbackTimer: ReturnType<typeof setTimeout> | null = null

export function notify(text: string, kind: Feedback['kind'] = 'info'): void {
  workspace.feedback = { text, kind, seq: ++feedbackSeq }
  if (feedbackTimer !== null) clearTimeout(feedbackTimer)
  feedbackTimer = setTimeout(() => {
    workspace.feedback = null
  }, 4000)
}

export function selectActivity(activity: Activity): void {
  if (activity === 'editor') {
    // VS Code 行为：重复点击已激活入口 → 切换侧栏开合
    workspace.sidebarOpen = workspace.activity === 'editor' ? !workspace.sidebarOpen : true
    void router.push({ name: 'editor' })
  } else {
    // settings / about / tasks：主区特殊视图
    workspace.sidebarOpen = true
    void router.push({ name: activity })
  }
}

/** 状态栏 DevTools 按钮：切换底部 DevTools 面板 */
export function toggleDevTools(): void {
  workspace.bottomPanelOpen = !workspace.bottomPanelOpen
}

/** 从 settings/about 返回编辑器 */
export function backToExplorer(): void {
  selectActivity('editor')
}

/** 打开文件标签时回到编辑器主区 */
export function focusEditor(): void {
  void router.push({ name: 'editor' })
}
