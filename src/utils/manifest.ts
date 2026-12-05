/**
 * neomacro.json 清单读写（包模型）：JSON.parse 读入 → 表单改写已知字段 →
 * JSON.stringify(doc, null, 2) 写回。JSON 无注释、无行级合并诉求，整文档序列化即可，
 * 未知键（mod 侧扩展字段）原样保留。
 */

/** 面板表单认识的清单形状（其余未知键原样保留） */
export interface ManifestDoc {
  /** 全局唯一包身份 author.name；与目录名强绑定，面板不改写 */
  package_id?: string
  name?: string
  version?: string
  author?: string
  description?: string
  license?: string
  homepage?: string
  supportURL?: string
  /** 入口文件（缺省 index.js） */
  main?: string
  /** 装载时机：always / world / manual（缺省 world） */
  lifecycle?: 'always' | 'world' | 'manual'
  permissions?: string[]
  keywords?: string[]
  /** 依赖：package_id → 版本范围（npm 语义） */
  dependencies?: Record<string, string>
  /** 引擎约束：如 { neomacros: ">=0.9.0" } */
  engines?: Record<string, string>
  [key: string]: unknown
}

export type ParseResult =
  | { ok: true; doc: ManifestDoc }
  | { ok: false; error: string }

/** 解析清单文本；语法错误给出可读提示（含行号） */
export function parseManifest(text: string): ParseResult {
  try {
    const parsed: unknown = JSON.parse(text)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return { ok: false, error: '清单根必须是 JSON 对象' }
    }
    return { ok: true, doc: parsed as ManifestDoc }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    return { ok: false, error: `清单不是合法 JSON：${msg}` }
  }
}

/** 写回：两空格缩进 + 末尾换行（与 mod 侧落盘口径一致） */
export function stringifyManifest(doc: ManifestDoc): string {
  return `${JSON.stringify(doc, null, 2)}\n`
}

/** 取字符串字段（仅接受 string，其他类型按未设置处理） */
export function stringField(doc: ManifestDoc, key: string): string {
  const v = doc[key]
  return typeof v === 'string' ? v : ''
}

/** 覆盖或删除字符串字段（空串 = 删除键） */
export function setStringField(doc: ManifestDoc, key: string, value: string): void {
  const trimmed = value.trim()
  if (trimmed === '') delete doc[key]
  else doc[key] = trimmed
}

/** 取字符串数组字段（容忍单个字符串写成裸值） */
export function listField(doc: ManifestDoc, key: string): string[] {
  const v = doc[key]
  if (Array.isArray(v)) return v.filter((x): x is string => typeof x === 'string')
  if (typeof v === 'string' && v.trim()) return [v.trim()]
  return []
}

/** 覆盖或删除字符串数组字段（空数组 = 删除键） */
export function setListField(doc: ManifestDoc, key: string, values: string[]): void {
  const cleaned = values.map((v) => v.trim()).filter(Boolean)
  if (cleaned.length === 0) delete doc[key]
  else doc[key] = cleaned
}

/** 取「字符串 → 字符串」映射字段（dependencies / engines） */
export function mapField(doc: ManifestDoc, key: string): Record<string, string> {
  const v = doc[key]
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return {}
  const out: Record<string, string> = {}
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    if (typeof val === 'string') out[k] = val
  }
  return out
}

/** 覆盖或删除映射字段（空对象 = 删除键） */
export function setMapField(doc: ManifestDoc, key: string, map: Record<string, string>): void {
  const cleaned: Record<string, string> = {}
  for (const [k, v] of Object.entries(map)) {
    if (k.trim() && v.trim()) cleaned[k.trim()] = v.trim()
  }
  if (Object.keys(cleaned).length === 0) delete doc[key]
  else doc[key] = cleaned
}
