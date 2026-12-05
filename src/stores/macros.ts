/**
 * 宏清单：全量快照 + 行内生命周期动作 + SSE 增量同步。
 */

import { reactive, computed } from 'vue'
import {
  getState,
  macroAction,
  createMacro,
  deleteMacro,
  listMacroFiles,
  readFile,
} from '@/api/endpoints'
import { sse } from '@/api/sse'
import { closeTabsOfMacro } from './editor'
import { notify } from './workspace'
import { ApiError } from '@/types/api'
import type {
  CreateMacroRequest,
  MacroAction,
  MacroStateEvent,
  MacroView,
  ServerInfo,
} from '@/types/api'

interface MacrosState {
  macros: MacroView[]
  server: ServerInfo | null
  /** 宏目录根的磁盘绝对路径（state.macrosRoot，旧版 mod 缺省为空） */
  root: string
  search: string
  loading: boolean
  error: string
  /** 行内动作进行中的 id 集合 */
  busy: Set<string>
}

export const macros = reactive<MacrosState>({
  macros: [],
  server: null,
  root: '',
  search: '',
  loading: false,
  error: '',
  busy: new Set(),
})

export const counts = computed(() => {
  const total = macros.macros.length
  const enabled = macros.macros.filter((m) => m.enabled).length
  const running = macros.macros.filter((m) => m.running).length
  return { total, enabled, running }
})

export function hasError(m: MacroView): boolean {
  return m.error !== null && m.error !== undefined
}

export async function refresh(): Promise<void> {
  macros.loading = true
  macros.error = ''
  try {
    const snap = await getState()
    macros.macros = snap.macros
    macros.server = snap.server
    macros.root = snap.macrosRoot ?? ''
  } catch (e) {
    macros.error = e instanceof ApiError ? e.label : String(e)
  } finally {
    macros.loading = false
  }
}

function upsert(view: MacroView): void {
  const i = macros.macros.findIndex((m) => m.id === view.id)
  if (i >= 0) macros.macros[i] = view
  else macros.macros.push(view)
}

/** 行内生命周期动作（enable=持久意图，start/stop=运行态）；失败（如断线）就地提示 */
export async function runAction(id: string, action: MacroAction): Promise<void> {
  macros.busy.add(id)
  try {
    const view = await macroAction(id, action)
    upsert(view)
  } catch (e) {
    if (e instanceof ApiError && e.status === 409 && conflictReasonOf(e) === 'needs_migration') {
      notify('该包为旧格式，需先迁移才能启停（在侧栏「需要迁移」组中处理）', 'warning')
    } else {
      notify(e instanceof ApiError ? e.label : String(e), 'error')
    }
  } finally {
    macros.busy.delete(id)
  }
}

/** 409 冲突响应的结构化 reason（needs_migration / migration_not_applicable / …） */
export function conflictReasonOf(e: ApiError): string | null {
  if (typeof e.payload !== 'object' || e.payload === null) return null
  const reason = (e.payload as { reason?: unknown }).reason
  return typeof reason === 'string' ? reason : null
}

export async function toggleEnabled(m: MacroView): Promise<void> {
  await runAction(m.id, m.enabled ? 'disable' : 'enable')
}

export async function toggleRunning(m: MacroView): Promise<void> {
  await runAction(m.id, m.running ? 'stop' : 'start')
}

export async function reload(id: string): Promise<void> {
  await runAction(id, 'reload')
}

/** W2：新建宏（409=重名，422=非法） */
export async function createNew(req: CreateMacroRequest): Promise<MacroView> {
  const view = await createMacro(req)
  upsert(view)
  return view
}

/** W2：删除宏目录（不可恢复） */
export async function remove(id: string): Promise<void> {
  await deleteMacro(id)
  macros.macros = macros.macros.filter((m) => m.id !== id)
  invalidateFiles(id)
  expandedIds.delete(id)
}

/** 身份标识校验（author / name 通用：[a-z0-9_]{1,64}） */
export function validateSlug(value: string, label: string): string {
  if (!value) return `${label}不能为空`
  if (value.length > 64) return `${label}不能超过 64 个字符`
  if (!/^[a-z0-9_]+$/.test(value)) return `${label}仅允许小写英文字母、数字和下划线`
  return ''
}

/** 名称校验（非空、[a-z0-9_]{1,64}；裸 name 允许跨作者重复，唯一性由 package_id 保证） */
export function validateName(name: string): string {
  return validateSlug(name, '名称')
}

/** 包 ID 唯一性校验（author.name） */
export function validatePackageId(author: string, name: string): string {
  if (!author || !name) return ''
  const pkgId = `${author}.${name}`
  if (macros.macros.some((m) => (m.packageId ?? m.id) === pkgId)) {
    return `包 ID ${pkgId} 已存在`
  }
  return ''
}

/* ---- 资源管理器文件树 ---- */

/** 宏目录内容缓存（相对路径）；incomplete=仅已知文件（列目录端点未就绪） */
export interface MacroFiles {
  files: string[]
  dirs: string[]
  loading: boolean
  incomplete: boolean
}

export const filesByMacro = reactive<Record<string, MacroFiles>>({})

/** 会话内展开态（跨侧栏重挂载保留） */
export const expandedIds = reactive(new Set<string>())

export function toggleExpanded(id: string): void {
  if (expandedIds.has(id)) expandedIds.delete(id)
  else {
    expandedIds.add(id)
    void ensureFiles(id)
  }
}

export function invalidateFiles(id: string): void {
  delete filesByMacro[id]
}

/** 清单文件名（包模型为 neomacro.json；迁移前的旧包仍可能是 neomacro.yml） */
export const MANIFEST_JSON = 'neomacro.json'
export const MANIFEST_LEGACY = 'neomacro.yml'

/** 清单 main 入口解析（JSON 清单 main 字段；旧 yml 行级兜底；缺省 index.js） */
export async function entryFileOf(m: MacroView): Promise<string> {
  try {
    const manifest = await readFile(`${m.id}/${MANIFEST_JSON}`)
    const parsed: unknown = JSON.parse(manifest.text)
    const main =
      typeof parsed === 'object' && parsed !== null
        ? (parsed as Record<string, unknown>).main
        : undefined
    if (typeof main === 'string' && main.trim()) return main.trim()
    return 'index.js'
  } catch {
    /* JSON 清单读不到再试旧 yml */
  }
  try {
    const legacy = await readFile(`${m.id}/${MANIFEST_LEGACY}`)
    const match = /^\s*main:\s*["']?([\w./-]+)["']?\s*$/m.exec(legacy.text)
    if (match?.[1]) return match[1]
  } catch {
    /* 清单读不到则回落 index.js */
  }
  return 'index.js'
}

function sortFiles(items: string[]): string[] {
  const rank = (p: string) => (/neomacro\.(?:ya?ml|json)$/i.test(p) ? 0 : 1)
  return [...items].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
}

/** 展开时取文件列表：缓存直返；端点 404 → 回落「清单 + main 入口」，不造假数据 */
export async function ensureFiles(id: string): Promise<MacroFiles> {
  const cached = filesByMacro[id]
  if (cached) return cached
  const entry = reactive<MacroFiles>({ files: [], dirs: [], loading: true, incomplete: false })
  filesByMacro[id] = entry
  try {
    const listing = await listMacroFiles(id)
    entry.files = sortFiles(listing.files)
    entry.dirs = [...listing.dirs].sort((a, b) => a.localeCompare(b))
  } catch (e) {
    entry.incomplete = true
    if (e instanceof ApiError && e.status === 404) {
      const m = macros.macros.find((x) => x.id === id)
      const main = m ? await entryFileOf(m) : 'index.js'
      entry.files = sortFiles([MANIFEST_JSON, main])
    }
  } finally {
    entry.loading = false
  }
  return entry
}

/** SSE：macro:state 增量（含游戏内操作引发的变更） */
export function applyMacroStateEvent(e: MacroStateEvent): void {
  const m = macros.macros.find((x) => x.id === e.id)
  if (!m) {
    void refresh()
    return
  }
  m.enabled = e.enabled
  m.running = e.running
  m.error = e.error
}

/**
 * 磁盘结构变更（宏文件夹/子目录/文件增删）后的再同步：
 * 全量刷新 + 清理消失宏的树缓存、展开态与编辑器标签。
 */
async function syncAfterDiskChange(): Promise<void> {
  const before = macros.macros.map((m) => m.id)
  await refresh()
  const after = new Set(macros.macros.map((m) => m.id))
  for (const id of before) {
    if (!after.has(id)) {
      invalidateFiles(id)
      expandedIds.delete(id)
      closeTabsOfMacro(id)
    }
  }
}

let diskSyncTimer: ReturnType<typeof setTimeout> | null = null

/** 一次扫描常触发多条信号，去抖 300ms 合并成一次刷新 */
function scheduleDiskSync(): void {
  if (diskSyncTimer !== null) clearTimeout(diskSyncTimer)
  diskSyncTimer = setTimeout(() => {
    diskSyncTimer = null
    void syncAfterDiskChange()
  }, 300)
}

export function bindSse(): void {
  sse.onMacroState(applyMacroStateEvent)
  sse.onMacrosChanged(() => scheduleDiskSync())
  // 磁盘外部增删文件 → 失效对应宏的文件列表缓存（id 含「/」，按已知 id 前缀匹配）；
  // 树正展开显示时立即重拉，侧栏无需折叠再展开
  sse.onFileChanged((e) => {
    if (e.by !== 'disk') return
    for (const id of Object.keys(filesByMacro)) {
      if (e.path.startsWith(`${id}/`)) {
        invalidateFiles(id)
        if (expandedIds.has(id)) void ensureFiles(id)
        break
      }
    }
  })
}
