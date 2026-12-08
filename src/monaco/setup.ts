/**
 * Monaco 单例装配：NLS 语言装载 → editor.main 贡献求值 → monaco 绑定。
 *
 * 求值顺序关键点：ESM 顶层 await 只阻塞祖先链、不阻塞兄弟模块（规范行为，
 * Chromium 实测如此），而 monaco 的界面文案在各模块求值期就被捕获，因此
 * editor.main 必须作为 NLS 文案装载的「后代」在此动态引入——任何静态
 * import monaco 都会在文案就位前求值而回退英文。消费方运行时一律经
 * getMonaco() 取值，类型引用用 type-only 导入。
 */

import neomacrosDts from './neomacros.d.ts?raw'
import supplementDts from './neomacros-supplement.d.ts?raw'
import { settings } from '@/stores/settings'
import { resolveMonacoLocale, type MonacoLocale } from './locale'
import type * as monaco from 'monaco-editor'

export type Monaco = typeof import('monaco-editor')

/** 语言文案表（副作用模块：装载 globalThis._VSCODE_NLS_MESSAGES/_LANGUAGE）；en 为内联默认，无需装载 */
const LOADERS: Record<Exclude<MonacoLocale, 'en'>, () => Promise<unknown>> = {
  'zh-cn': () => import('monaco-editor/nls/lang/zh-cn.js'),
  'zh-tw': () => import('monaco-editor/nls/lang/zh-tw.js'),
  ja: () => import('monaco-editor/nls/lang/ja.js'),
  ko: () => import('monaco-editor/nls/lang/ko.js'),
  de: () => import('monaco-editor/nls/lang/de.js'),
  es: () => import('monaco-editor/nls/lang/es.js'),
  fr: () => import('monaco-editor/nls/lang/fr.js'),
  it: () => import('monaco-editor/nls/lang/it.js'),
  pl: () => import('monaco-editor/nls/lang/pl.js'),
  'pt-br': () => import('monaco-editor/nls/lang/pt-br.js'),
  ru: () => import('monaco-editor/nls/lang/ru.js'),
  tr: () => import('monaco-editor/nls/lang/tr.js'),
  cs: () => import('monaco-editor/nls/lang/cs.js'),
}

// worker 接入（label 路由）；worker 上下文无界面文案，不受 NLS 时序影响
;(self as unknown as { MonacoEnvironment?: monaco.Environment }).MonacoEnvironment = {
  getWorker(_workerId: string, label: string) {
    if (label === 'typescript' || label === 'javascript') {
      return new Worker(new URL('./workers/ts.worker.ts', import.meta.url), { type: 'module' })
    }
    if (label === 'json') {
      return new Worker(new URL('./workers/json.worker.ts', import.meta.url), { type: 'module' })
    }
    return new Worker(new URL('./workers/editor.worker.ts', import.meta.url), { type: 'module' })
  },
}

let ready: Promise<Monaco> | null = null

/** 唯一运行时入口：首次调用完成 NLS 装载与 monaco 全量求值，此后复用同一实例 */
export function getMonaco(): Promise<Monaco> {
  ready ??= (async () => {
    const locale = resolveMonacoLocale(settings.language)
    if (locale !== 'en') await LOADERS[locale]()
    const monaco = await import('monaco-editor')
    // 0.57 主入口只含 editor.api 核心；显式引入全部编辑器功能贡献
    // （gotoSymbol 的 Ctrl+Click/F12 转到定义、查找、快速跳转等均在此）
    await import('monaco-editor/editor/editor.main.js')
    return monaco
  })()
  return ready
}

let bootstrapped = false

/** JS 诊断配置（checkJs 开关只切语义验证，语法错误恒开） */
export function applyDiagnostics(monaco: Monaco): void {
  const js = monaco.typescript.javascriptDefaults
  js.setDiagnosticsOptions({
    noSemanticValidation: !settings.checkJs,
    noSyntaxValidation: false,
    // 未解析模块导入等噪音不在宏脚本关注面内
    diagnosticCodesToIgnore: [2304, 2307, 7006, 7005, 7010, 7016],
  })
}

/** d.ts 只读模型（跳转落点）。存在即复用，内容随会话静态 */
export function ensureLibModel(monaco: Monaco, uri: string, content: string): void {
  const u = monaco.Uri.parse(uri)
  if (!monaco.editor.getModel(u)) {
    monaco.editor.createModel(content, 'javascript', u)
  }
}

export function setupMonaco(monaco: Monaco): void {
  if (bootstrapped) return
  bootstrapped = true

  // neomacro.json 清单的 JSON Schema（包模型 D-11）：身份字段必填 + 包模型新字段，
  // 打开任意 macros/<package_id>/neomacro.json 即获得补全与校验。
  // 0.57 的 jsonDefaults 在根导出 monaco.json 上（languages.json 命名空间已废弃）。
  monaco.json.jsonDefaults.setDiagnosticsOptions({
    validate: true,
    allowComments: false,
    enableSchemaRequest: false,
    schemas: [
      {
        uri: 'https://neomacros.tuanzi.ink/schemas/neomacro-manifest.json',
        fileMatch: ['**/neomacro.json'],
        schema: {
          type: 'object',
          additionalProperties: true,
          required: ['name', 'version', 'author'],
          properties: {
            package_id: {
              type: 'string',
              pattern: '^[a-z0-9_]+\\.[a-z0-9_]+$',
              description: '全局唯一包身份（author.name）；必须与包目录名一致',
            },
            name: {
              type: 'string',
              pattern: '^[a-z0-9_]{1,64}$',
              description: '包名（[a-z0-9_]，1-64 字符）',
            },
            version: { type: 'string', description: '语义化版本，如 1.2.0' },
            author: {
              type: 'string',
              pattern: '^[a-z0-9_]{1,64}$',
              description: '作者标识（[a-z0-9_]，1-64 字符）',
            },
            description: { type: 'string', description: '一句话说明用途' },
            license: { type: 'string', description: 'SPDX 许可证标识，如 MIT' },
            homepage: { type: 'string', description: '主页 URL' },
            supportURL: { type: 'string', description: '问题反馈 URL' },
            main: { type: 'string', description: '入口文件（缺省 index.js）' },
            lifecycle: {
              type: 'string',
              enum: ['always', 'world', 'manual'],
              description: '装载时机：always=游戏启动，world=进世界（缺省），manual=手动',
            },
            permissions: {
              type: 'array',
              items: { type: 'string' },
              uniqueItems: true,
              description: '受控能力声明（fs / net / command / packet / java）；缺省仅基础安全 API',
            },
            keywords: {
              type: 'array',
              items: { type: 'string' },
              uniqueItems: true,
              description: '检索关键词（市场与面板过滤）',
            },
            dependencies: {
              type: 'object',
              additionalProperties: { type: 'string' },
              description: '依赖的其他包：package_id → 版本范围（npm 语义，如 ^1.2.0）',
            },
            engines: {
              type: 'object',
              additionalProperties: { type: 'string' },
              description: '引擎约束：如 { "neomacros": ">=0.9.0" }',
            },
          },
        },
      },
    ],
  })

  const js = monaco.typescript.javascriptDefaults
  js.setCompilerOptions({
    allowJs: true,
    allowNonTsExtensions: true,
    checkJs: true, // 由 noSemanticValidation 控制语义层；编译选项恒允许 JS
    target: monaco.typescript.ScriptTarget.ES2020,
    module: monaco.typescript.ModuleKind.ESNext,
    moduleResolution: monaco.typescript.ModuleResolutionKind.NodeJs,
    lib: ['es2022'],
    strict: false,
    noEmit: true,
    skipLibCheck: true,
  })
  // d.ts 以只读模型形式挂载（而非 addExtraLib）：模型同样会同步进 TS worker
  // 参与补全/诊断，同时让 Ctrl+Click / F12「转到定义」有真实落点（可跳进 d.ts 浏览）。
  // 注意不要再对同一路径 addExtraLib，否则同名文件双重注册。
  ensureLibModel(monaco, 'file:///neomacros.d.ts', neomacrosDts)
  ensureLibModel(monaco, 'file:///neomacros-supplement.d.ts', supplementDts)
  applyDiagnostics(monaco)

  // 转到定义的落点（契约外必做项）：standalone 的 openCodeEditor 默认无跨模型 handler
  // （当前模型 ≠ 目标模型即返回 null，跳转静默失败），这里接管 lib 模型打开：
  // 切到目标模型并定位声明处；MonacoPane 的 onDidChangeModel 会据此登记只读定义标签
  monaco.editor.registerEditorOpener({
    openCodeEditor(source, resource, selection): boolean {
      const uri = resource.toString()
      if (!uri.startsWith('file:///neomacros')) return false
      const model = monaco.editor.getModel(resource)
      if (!model) return false
      source.setModel(model)
      if (selection) {
        const pos =
          'endLineNumber' in selection
            ? { lineNumber: selection.startLineNumber, column: selection.startColumn }
            : { lineNumber: selection.lineNumber, column: selection.column }
        if ('endLineNumber' in selection) source.setSelection(selection)
        source.revealPositionInCenter(pos, monaco.editor.ScrollType.Immediate)
      } else {
        source.revealLine(1, monaco.editor.ScrollType.Immediate)
      }
      return true
    },
  })

  /* 语法配色照搬 VS Code 经典 Dark+/Light+；编辑器 UI 色（光标/选区/widget 等）
     用中性灰 + 绿色主调，与 src/styles/tokens.css 手工同步 */
  monaco.editor.defineTheme('neomacros-light', {
    base: 'vs',
    inherit: true,
    rules: [
      { token: 'comment', foreground: '008000', fontStyle: 'italic' },
      { token: 'keyword', foreground: '0000FF' },
      { token: 'keyword.json', foreground: '0000FF' },
      { token: 'string', foreground: 'A31515' },
      { token: 'string.key.json', foreground: '0451A5' },
      { token: 'string.value.json', foreground: 'A31515' },
      { token: 'number', foreground: '098658' },
      { token: 'type', foreground: '267F99' },
      { token: 'type.identifier', foreground: '267F99' },
      { token: 'identifier', foreground: '001080' },
      { token: 'function', foreground: '795E26' },
      { token: 'variable', foreground: '001080' },
      { token: 'delimiter', foreground: '000000' },
      { token: 'tag', foreground: '800000' },
      { token: 'attribute.name', foreground: 'FF0000' },
    ],
    colors: {
      'editor.background': '#ffffff',
      'editor.foreground': '#000000',
      'editor.lineHighlightBackground': '#f5f5f5',
      'editorLineNumber.foreground': '#a0a0a0',
      'editorLineNumber.activeForeground': '#3b3b3b',
      'editorCursor.foreground': '#444444',
      'editor.selectionBackground': '#1f232826',
      'editor.inactiveSelectionBackground': '#1f232814',
      'editorIndentGuide.background1': '#e5e5e5',
      'editorIndentGuide.activeBackground1': '#c4c4c4',
      'editorWidget.background': '#ffffff',
      'editorWidget.border': '#d4d4d4',
      'editorSuggestWidget.background': '#ffffff',
      // Monaco 浅色默认选中前景为白色（配套实心底），此处选中底为半透明，前景须保持深色
      'editorSuggestWidget.foreground': '#3b3b3b',
      'editorSuggestWidget.selectedForeground': '#3b3b3b',
      'editorSuggestWidget.selectedBackground': '#1f23281f',
      'editorHoverWidget.background': '#ffffff',
      'editorGutter.background': '#ffffff',
      'editorError.foreground': '#cf222e',
      'editorWarning.foreground': '#9a6700',
      'scrollbarSlider.background': '#0000001a',
      'scrollbarSlider.hoverBackground': '#00000026',
      'scrollbarSlider.activeBackground': '#0000003d',
      'minimap.background': '#f8f8f8',
    },
  })

  monaco.editor.defineTheme('neomacros-dark', {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: 'comment', foreground: '6A9955', fontStyle: 'italic' },
      { token: 'keyword', foreground: '569CD6' },
      { token: 'keyword.json', foreground: '569CD6' },
      { token: 'string', foreground: 'CE9178' },
      { token: 'string.key.json', foreground: '9CDCFE' },
      { token: 'string.value.json', foreground: 'CE9178' },
      { token: 'number', foreground: 'B5CEA8' },
      { token: 'type', foreground: '4EC9B0' },
      { token: 'type.identifier', foreground: '4EC9B0' },
      { token: 'identifier', foreground: '9CDCFE' },
      { token: 'function', foreground: 'DCDCAA' },
      { token: 'variable', foreground: '9CDCFE' },
      { token: 'delimiter', foreground: 'D4D4D4' },
      { token: 'tag', foreground: '569CD6' },
      { token: 'attribute.name', foreground: '9CDCFE' },
    ],
    colors: {
      'editor.background': '#1f1f1f',
      'editor.foreground': '#D4D4D4',
      'editor.lineHighlightBackground': '#262626',
      'editorLineNumber.foreground': '#6e7681',
      'editorLineNumber.activeForeground': '#cccccc',
      'editorCursor.foreground': '#d4d4d4',
      'editor.selectionBackground': '#d4d4d440',
      'editor.inactiveSelectionBackground': '#d4d4d420',
      'editorIndentGuide.background1': '#2e2e2e',
      'editorIndentGuide.activeBackground1': '#505050',
      'editorWidget.background': '#202020',
      'editorWidget.border': '#454545',
      'editorSuggestWidget.background': '#202020',
      'editorSuggestWidget.selectedBackground': '#d4d4d433',
      'editorHoverWidget.background': '#202020',
      'editorGutter.background': '#1f1f1f',
      'editorError.foreground': '#f85149',
      'editorWarning.foreground': '#d29922',
      'scrollbarSlider.background': '#FFFFFF20',
      'scrollbarSlider.hoverBackground': '#FFFFFF32',
      'scrollbarSlider.activeBackground': '#FFFFFF48',
      'minimap.background': '#181818',
    },
  })
}

/** 由解析后的主题名得到 Monaco 主题 id（defineTheme 已在 setupMonaco 中注册） */
export function monacoThemeName(resolved: 'dark' | 'light'): string {
  return resolved === 'light' ? 'neomacros-light' : 'neomacros-dark'
}
