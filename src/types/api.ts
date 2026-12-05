/**
 * NeoMacros Web Panel API 类型
 * 对齐 openapi-golden.json（NeoMacros 0.9 包模型，contract=2 硬断裂契约）。
 */

export type Lifecycle = 'always' | 'world' | 'manual'

export const LIFECYCLE_LABELS: Record<Lifecycle, string> = {
  always: '常驻',
  world: '进世界',
  manual: '手动',
}

/** 包兼容态：ok=已是包模型；legacy_manifest=旧清单（yml）；legacy_startup=旧 startup 入口 */
export type CompatStatus = 'ok' | 'legacy_manifest' | 'legacy_startup'

export const COMPAT_LABELS: Record<CompatStatus, string> = {
  ok: '',
  legacy_manifest: '旧版清单',
  legacy_startup: '旧版入口',
}

/** 旧格式包的遗留事实（迁移计划据此生成；正常包恒为 null） */
export interface LegacyView {
  kind: 'keypress' | 'event' | 'services'
  /** keypress 触发边沿 */
  on: string | null
  key: string | null
  modifiers: string[]
  events: string[]
  autostart: boolean | null
}

/** 运行注册摘要（keybindings/events/commands/hooks 的名字列表） */
export interface TriggerSummary {
  keybindings: string[]
  events: string[]
  commands: string[]
  hooks: string[]
}

/** 一条可订阅事件（GET /api/v1/events/catalog 条目；EventDescriptor 投影） */
export interface EventCatalogEntry {
  name: string
  /** 流向：c2s=上行拦截 / s2c=下行显示拦截 / local=本地状态观测 */
  direction?: 'c2s' | 's2c' | 'local'
  cancellable: boolean
  /** 同步通道（events.onSync）可改写的载荷字段 */
  mutable?: string[]
}

export interface EventCatalog {
  events: EventCatalogEntry[]
}

/** M3 结构化错误（state.error / 文件保存回传） */
export interface LocatedError {
  script: string
  line?: number | null
  column?: number | null
  message: string
}

export interface MacroView {
  /** 宏 id = package_id（author.name），即宏目录名 */
  id: string
  /** 全局唯一包身份（author.name）；旧版 mod 缺省时由调用方回退 */
  packageId?: string
  name: string
  version: string
  author: string
  lifecycle: Lifecycle
  enabled: boolean // 自启意图
  running: boolean // 运行态
  compat: CompatStatus
  /** 旧格式事实（compat=ok 时为 null） */
  legacy: LegacyView | null
  permissions: string[]
  keywords: string[]
  /** 运行注册摘要 */
  triggers: TriggerSummary
  error: LocatedError | null
}

/** 运行键位绑定（GET /keybinds 条目 / RuntimePackage.keybindings） */
export interface KeybindingView {
  id: string
  packageId: string
  /** 包内唯一名（controls 菜单显示为 <package_id>/<name>） */
  name: string
  key: string
  on: string
  modifiers: string[]
  /** 是否已挂到原版 controls（玩家在键位设置里选过键则覆盖默认值） */
  attached: boolean
  label?: string | null
}

export interface KeybindsResponse {
  keybindings: KeybindingView[]
}

/** 一条事件订阅（RuntimePackage.events） */
export interface EventSubscriptionView {
  pattern: string
  wildcard: boolean
  sync: boolean
}

/** 一条依赖/被依赖关系（RuntimePackage.dependencies/services 共用） */
export interface DependencyView {
  packageId: string
  range: string
  url?: string | null
}

/** 一个包此刻注册了什么（GET /runtime/packages/{id}） */
export interface RuntimePackage {
  id: string
  running: boolean
  /** 导出的生命周期钩子：onLoad / onUnload / onWorldJoin / onWorldLeave / onInstall / onUpdate */
  hooks: string[]
  keybindings: KeybindingView[]
  events: EventSubscriptionView[]
  commands: string[]
  dependencies: DependencyView[]
  /** 提供的服务（被其他包依赖的导出对象） */
  services: DependencyView[]
}

/** 一个正在运行的服务（GET /runtime/services 条目） */
export interface RuntimeServiceView {
  id: string
  methods: string[]
  calls: number
}

export interface RuntimeServicesResponse {
  services: RuntimeServiceView[]
}

export interface ServerInfo {
  port: number
  uptimeMs: number
  listen: string
}

/** 迁移计划（GET /macros/{id}/migration；不落盘） */
export interface MigrationPlan {
  id: string
  /** false = 计划无法机械应用（reason 说明原因） */
  applicable: boolean
  /** applicable=false 时的原因；否则 null */
  reason: string | null
  /** 被替换的旧清单文件名；null = 清单已是 JSON */
  manifestFileName: string | null
  manifestBefore: string | null
  manifestAfter: string | null
  /** 入口文件（相对包目录）；null = 没有需要改写的入口 */
  entryFile: string | null
  entryBefore: string | null
  entryAfter: string | null
  lifecycle: Lifecycle
  /** true = 迁移完成后包保持停用状态 */
  deactivateAfter: boolean
  version: string | null
  notes: string[]
}

/** 迁移结果（POST /macros/{id}/migration） */
export interface MigrationResult {
  macro: MacroView
  /** 迁移前原件的备份目录（绝对路径） */
  backupDir: string
  notes: string[]
}

export interface StateSnapshot {
  macros: MacroView[]
  server: ServerInfo
  /**
   * 宏目录根的磁盘绝对路径（如 `C:\Users\xxx\<mc>\config\neomacros\macros`），
   * 供面板「复制绝对路径」拼接；旧版 mod 无此字段，面板回退 `config/neomacros/macros` 口径。
   */
  macrosRoot?: string
}

export interface Meta {
  api: number[]
  /** 面板契约代数：2 = NeoMacros 0.9.0 的包模型；<2 视为 mod 过旧 */
  contract: number
  modVersion: string
  gameVersion: string
  /** 构建渠道：release / dev / canary / local（旧版 mod 无此字段） */
  channel?: string
}

export interface LogEntry {
  seq: number
  /** log4j 事件时间（epoch 毫秒）；旧版 mod 无此字段，合并视图按到达顺序兜底 */
  ts?: number
  level: string
  logger: string
  line: string
}

export interface LogsResponse {
  entries: LogEntry[]
  lastSeq: number
}

// ---- 脚本控制台（/api/v1/console + SSE console 事件契约）--------------------

/** 中立富文本节点（对齐 port 模型 ChatComponent；null = 继承） */
export interface RichComponent {
  text: string
  color?: string | null
  bold?: boolean | null
  italic?: boolean | null
  underlined?: boolean | null
  strikethrough?: boolean | null
  obfuscated?: boolean | null
  children?: RichComponent[]
}

/** 对象/数组节点的属性项 */
export interface ConsoleProp {
  k: string
  v: ConsoleNode
}

/** 结构化参数树：按 t 判别（对齐引擎 ConsoleValueFormatter） */
export type ConsoleNode =
  | { t: 'str'; v: string }
  | { t: 'num'; v: number | 'NaN' | 'Infinity' | '-Infinity' }
  | { t: 'bool'; v: boolean }
  | { t: 'null' }
  | { t: 'undef' }
  | { t: 'obj'; pre: string; props: ConsoleProp[]; n: number; tr: boolean }
  | { t: 'arr'; pre: string; len: number; items: ConsoleNode[]; tr: boolean }
  | { t: 'fn'; name: string }
  | { t: 'err'; name: string; msg: string; stack: string }
  | { t: 'class'; name: string }
  | { t: 'comp'; rich: RichComponent }
  | { t: 'host'; cls: string; pre: string; props?: ConsoleProp[] }

export type ConsoleKind =
  | 'log'
  | 'trace'
  | 'dir'
  | 'table'
  | 'count'
  | 'time'
  | 'timeEnd'
  | 'group'
  | 'groupEnd'
  | 'clear'
  | 'assert'
  /** DevTools REPL：回显的输入（args[0] = str 节点） */
  | 'input'
  /** DevTools REPL：结果（args[0] = 值节点或 err 节点，error 级别 = 表达式抛错） */
  | 'result'

export type ConsoleLevel = 'log' | 'info' | 'warn' | 'error' | 'debug'

/** 一条脚本 console 输出（SSE `console` 事件 / GET /api/v1/console 条目） */
export interface ConsoleEntry {
  seq: number
  /** 发射时刻 epoch 毫秒 */
  ts: number
  /** 所属包 id（展示/过滤时经宏列表解析为 package_id） */
  macro: string
  kind: ConsoleKind
  level: ConsoleLevel
  /** 包目录内相对 POSIX 路径；null = 未能定位（虚拟模块等） */
  file: string | null
  line: number | null
  col: number | null
  /** group 嵌套层级 */
  depth: number
  args: ConsoleNode[]
  /** count/time 通道名 */
  label: string | null
  /** count 当前值 */
  count: number | null
  /** timeLog/timeEnd 计时（毫秒） */
  ms: number | null
  /** trace / assert 失败时的调用栈 */
  stack: string | null
}

export interface ConsoleResponse {
  entries: ConsoleEntry[]
  lastSeq: number
}

/** DevTools 控制台 REPL 请求（POST /api/v1/console/eval） */
export interface ConsoleEvalRequest {
  /** 'devtools'（缺省）= 独立会话；否则为已加载包的 id */
  target?: string
  expression: string
}

/** 一条 neo.net 请求记录（SSE `network` 事件 / GET /api/v1/network 条目） */
export interface NetworkEntry {
  seq: number
  /** 请求开始时刻 epoch 毫秒 */
  ts: number
  /** 大写 HTTP 方法 */
  method: string
  /** 完整 URL */
  url: string
  /** 发起请求的包 id；null = devtools REPL 或引擎外调用 */
  initiator: string | null
  /** 发起包的入口脚本路径；null 同 initiator */
  initiatorFile: string | null
  /** 脚本显式设置的请求头 */
  requestHeaders: Record<string, string> | null
  /** 请求体文本预览（超限截断） */
  requestBodyPreview: string | null
  /** true = 完整请求体（≤1MB）在 mod 侧保留，可经 body 端点拉取 */
  hasRequestBody: boolean
  requestBodyTruncated: boolean
  /** HTTP 状态码；null = 请求失败（连接/超时等） */
  status: number | null
  responseHeaders: Record<string, string> | null
  /** 响应体文本预览（文本类 Content-Type 才有；二进制为 null） */
  responseBodyPreview: string | null
  /** true = 完整响应体（≤1MB）在 mod 侧保留，可经 body 端点拉取 */
  hasResponseBody: boolean
  responseBodyTruncated: boolean
  /** true = 响应体为二进制，只有 size */
  responseBinary: boolean
  /** 响应体字节数；null = 请求失败 */
  size: number | null
  /** 总耗时毫秒；null = 请求失败 */
  durationMs: number | null
  /** 等待响应头阶段毫秒；null = 失败于收到响应头之前 */
  waitMs: number | null
  /** 内容下载阶段毫秒；null 同 waitMs */
  downloadMs: number | null
  /** 失败原因 "ClassName: message"；成功为 null */
  error: string | null
}

export interface NetworkResponse {
  entries: NetworkEntry[]
  lastSeq: number
}

export type MacroAction = 'enable' | 'disable' | 'start' | 'stop' | 'reload'

/** 一条宏任务（SSE `task:state` 事件 / GET /api/v1/tasks 条目） */
export interface TaskEntry {
  /** 唯一任务 id（本次游戏会话内自增） */
  id: number
  /** 所属包 id */
  macro: string
  status: 'running' | 'stopped'
  /** 启动方式：autostart / lifecycle / manual / reload */
  startedBy: string
  /** 激活时刻 epoch 毫秒 */
  startedAt: number
  /** 停止时刻 epoch 毫秒；0 = 运行中 */
  endedAt: number
  playerUuid: string | null
  playerName: string | null
  /** single / multi；未知为空 */
  gameType: string | null
  /** Integrated 或服务器地址；未知为空 */
  server: string | null
  mcVersion: string | null
  /**
   * 最近一次采样的脚本线程累计分配字节数（增长/泄漏信号，非实时堆占用）。
   * null = 未采样（旧 mod 或平台不支持逐线程计数器）。
   */
  memBytes: number | null
}

export interface TasksResponse {
  active: TaskEntry[]
  history: TaskEntry[]
}

/** W-memory 契约：JVM 堆快照（MemoryMXBean），字节数 */
export interface JvmMemory {
  used: number
  committed: number
  max: number
}

/** W-memory 契约：单脚本内存信号 */
export interface ScriptMemory {
  /** 所属任务 id；0 = 共享 DevTools 会话 */
  taskId: number
  /** 包 id；共享会话为 "devtools" */
  name: string
  /** 脚本事件循环线程的累计分配字节数 */
  bytes: number
  /** 本条采样时刻 epoch 毫秒（逐脚本采样，可能略滞后于外层 ts） */
  sampledAt: number
}

/** W-memory 契约：一条内存采样 */
export interface MemorySample {
  seq: number
  ts: number
  jvm: JvmMemory
  /** scripts.bytes 之和（脚本线程累计分配合计） */
  graaljsAllocated: number
  /** 按任务 id 升序；无法读取的脚本省略 */
  scripts: ScriptMemory[]
}

export interface MemoryResponse {
  samples: MemorySample[]
  lastSeq: number
}

/** 新建包脚手架（author 与 name 均为 [a-z0-9_]{1,64}，合成 package_id = author.name） */
export interface CreateMacroRequest {
  author: string
  name: string
  description?: string
  /** 装载时机：always / world / manual（缺省 world） */
  lifecycle?: Lifecycle
}

/** W2 契约：受信设备（DeviceRegistry 记录） */
export interface DeviceRecord {
  id: string
  label: string
  algo: string
  createdAt?: number
  lastSeenAt?: number
}

/** W3 契约：文件保存回传（热重载结果）。etag = 服务端给出的新 ETag（可能缺省，缺省时调用方本地计算兜底） */
export interface FileSaveResult {
  error: LocatedError | null
  etag: string | null
}

/** 宏目录根相对游戏目录的默认路径（契约 §12；core.macrosDir 可覆盖，面板按默认口径展示） */
export const MACROS_ROOT_REL = 'config/neomacros/macros'

/** W3 契约：409 冲突回传（当前内容 + etag，字段按设计文档做防御性解析） */
export interface FileConflict {
  content?: string
  etag?: string
}

export type ApiErrorCode =
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'game_thread_timeout'
  | 'eval_timeout'
  | 'invalid_request'
  | 'timeout'
  | 'internal'

/** 统一错误（对齐服务端 {error:{code,message}}） */
export class ApiError extends Error {
  readonly status: number
  readonly code: string
  /** 409 文件冲突 / 冲突响应附带的负载 */
  readonly payload?: unknown

  constructor(status: number, code: string, message: string, payload?: unknown) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.payload = payload
  }

  /** 面向用户的中文提示 */
  get label(): string {
    switch (this.code) {
      case 'unauthorized':
        return '未配对或签名验证失败'
      case 'forbidden':
        return '请求被拒绝（Host/来源/路径越界）'
      case 'not_found':
        return '资源不存在（或 mod 侧尚未实现该端点）'
      case 'conflict':
        return '内容冲突：文件已在别处被修改'
      case 'game_thread_timeout':
        return '游戏主线程无响应（5 秒超时）'
      case 'eval_timeout':
        return '表达式未在上下文循环预算内结算（30 秒超时）'
      case 'timeout':
        return '等待超时'
      case 'invalid_request':
        return '请求不合法'
      case 'internal':
        return '服务端内部错误'
      default:
        return this.message || '请求失败'
    }
  }
}

/** SSE 事件目录（§6） */
export type SseEventName =
  | 'log'
  | 'network'
  | 'macro:state'
  | 'macros:changed'
  | 'marketplace:changed'
  | 'config:changed'
  | 'file:changed'
  | 'pairing:pending'
  | 'update:available'
  | 'device:revoked'
  | 'server:shutdown'

/** 当前设备在游戏端被撤销信任（断开前由服务端定向推送） */
export interface DeviceRevokedEvent {
  deviceId?: string
  reason?: string
}

export interface MarketplaceChangedEvent {
  reason: string
}

export interface MacroStateEvent {
  id: string
  enabled: boolean
  running: boolean
  error: LocatedError | null
}

/** 磁盘结构变更信号（宏文件夹/子目录/文件增删）→ 前端去抖全量刷新 */
export interface MacrosChangedEvent {
  reason: 'disk'
}

export interface FileChangedEvent {
  path: string
  by: 'web' | 'disk'
}

export interface ConfigChangedEvent {
  key: string
  value: unknown
}

/** 有可用更新（mod 检查命中后广播；notes 可能缺省） */
export interface UpdateAvailableEvent {
  channel: string
  current: string
  latest: string
  notes?: string
  date?: string
}
