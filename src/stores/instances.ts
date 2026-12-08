/**
 * 实例注册表（localStorage 持久化）：连接过的 NeoMacros 实例列表。
 * 仅记录 host 与时间戳；配对凭据在 IndexedDB（按 host 键），移除实例不动凭据——
 * 重新添加同 host 免重配对。上线路径统一经 App.vue onOnline 调 upsertInstance 注册。
 */

import { computed, reactive, watch } from 'vue'
import { connection, rememberHost, clearLastHost, disconnect, lastHost } from './connection'
import { clearWorkspaceState, flushWorkspaceState, suppressFlushUntilReload } from './workspaceState'

export interface InstanceEntry {
  host: string
  addedAt: number
  lastUsedAt: number
}

const KEY = 'neomacros-panel-instances-v1'

function load(): InstanceEntry[] {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as InstanceEntry[]
    return Array.isArray(parsed)
      ? parsed.filter((e) => e && typeof e.host === 'string' && e.host.length > 0)
      : []
  } catch {
    return []
  }
}

export const instances = reactive<InstanceEntry[]>(load())

watch(
  instances,
  () => {
    try {
      localStorage.setItem(KEY, JSON.stringify(instances))
    } catch {
      /* 忽略持久化失败 */
    }
  },
  { deep: true },
)

/** 按最近使用降序（切换器展示顺序） */
export const sortedInstances = computed(() => [...instances].sort((a, b) => b.lastUsedAt - a.lastUsedAt))

export function upsertInstance(host: string): void {
  if (!host) return
  const now = Date.now()
  const hit = instances.find((e) => e.host === host)
  if (hit) hit.lastUsedAt = now
  else instances.push({ host, addedAt: now, lastUsedAt: now })
}

/** 仅从列表移除；调用方负责清工作区快照与当前连接（若是当前实例） */
export function removeInstance(host: string): void {
  const i = instances.findIndex((e) => e.host === host)
  if (i >= 0) instances.splice(i, 1)
}

/** 当前实例 host（连接中优先，未连接取记忆 host） */
export function currentInstanceHost(): string {
  return connection.host || lastHost()
}

/** 切换实例：落盘当前工作区 → 改写 lastHost → 整页刷新（boot 连接新实例并恢复其工作区） */
export function switchInstance(host: string): void {
  if (host === currentInstanceHost()) return
  flushWorkspaceState()
  suppressFlushUntilReload() // location.href 同步触发 beforeunload，彼时 connection.host 已切换，禁止再按其 flush
  rememberHost(host)
  location.href = `${location.origin}/`
}

/**
 * 移除实例（列表 + 工作区快照），不动 IndexedDB 凭据——重加同 host 免重配对。
 * 移除当前实例时同时断开、清 lastHost 并回连接页。
 */
export function removeInstanceEntry(host: string): void {
  removeInstance(host)
  clearWorkspaceState(host)
  if (host === currentInstanceHost()) {
    suppressFlushUntilReload()
    disconnect()
    clearLastHost()
    location.href = `${location.origin}/`
  }
}
