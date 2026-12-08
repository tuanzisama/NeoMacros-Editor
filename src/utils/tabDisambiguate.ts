/**
 * VS Code 式按需最短路径消歧：
 * - 仅当多个打开标签的 title（文件名）相同时，才为该组标签计算最短可区分父路径后缀；
 * - 唯一文件名不在返回 Map 中（标签栏保持紧凑）；
 * - 从直接父目录逐层向左扩展，直至组内每个标签的后缀唯一；
 * - 若选定段达 3 段及以上且首尾折叠（`first/…/last`）在全组内仍唯一，则折叠中间段。
 */

export interface TabLabelInput {
  path: string
  title: string
  definition?: boolean
}

export function disambiguateTabs(tabs: readonly TabLabelInput[]): Map<string, string> {
  const result = new Map<string, string>()
  const groups = new Map<string, TabLabelInput[]>()

  for (const tab of tabs) {
    let list = groups.get(tab.title)
    if (!list) {
      list = []
      groups.set(tab.title, list)
    }
    list.push(tab)
  }

  for (const group of groups.values()) {
    if (group.length <= 1) continue

    const entries = group.map((tab) => ({
      tab,
      segs: dirSegmentsOf(tab),
      resolved: null as string[] | null,
    }))

    const maxDepth = Math.max(1, ...entries.map((e) => e.segs.length))

    for (let depth = 1; depth <= maxDepth; depth++) {
      const labels = entries.map((e) => (e.resolved ?? tailSegments(e.segs, depth)).join('/'))
      const counts = new Map<string, number>()
      for (const l of labels) counts.set(l, (counts.get(l) ?? 0) + 1)

      let unresolved = 0
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i]
        if (entry.resolved) continue
        if (counts.get(labels[i]) === 1) {
          entry.resolved = tailSegments(entry.segs, depth)
        } else {
          unresolved++
        }
      }
      if (unresolved === 0) break
    }

    const rawSlices = entries.map((e) => e.resolved ?? e.segs)
    const rawLabels = rawSlices.map((s) => s.join('/'))

    // 3 段及以上时尝试首尾折叠，仅当折叠结果全组唯一且不与未折叠项碰撞时采用
    const proposed = rawSlices.map((s) =>
      s.length >= 3 ? `${s[0]}/…/${s[s.length - 1]}` : s.join('/'),
    )
    const proposedCounts = new Map<string, number>()
    for (const p of proposed) proposedCounts.set(p, (proposedCounts.get(p) ?? 0) + 1)

    for (let i = 0; i < entries.length; i++) {
      const label = proposedCounts.get(proposed[i]) === 1 ? proposed[i] : rawLabels[i]
      if (label) result.set(entries[i].tab.path, label)
    }
  }

  return result
}

function dirSegmentsOf(tab: TabLabelInput): string[] {
  if (tab.definition) return ['类型定义']
  const parts = tab.path.split('/').filter(Boolean)
  return parts.slice(0, -1)
}

function tailSegments(segs: string[], depth: number): string[] {
  if (segs.length <= depth) return segs
  return segs.slice(segs.length - depth)
}
