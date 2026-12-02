/**
 * 安全 Markdown 渲染：marked 转 HTML 后经 DOMPurify 清洗 XSS，
 * 外链统一补 target="_blank" rel="noopener noreferrer"。
 */
import { marked } from 'marked'
import DOMPurify from 'dompurify'

marked.setOptions({
  gfm: true,
  breaks: true,
})

DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A') {
    const href = node.getAttribute('href') ?? ''
    if (/^https?:\/\//i.test(href)) {
      node.setAttribute('target', '_blank')
      node.setAttribute('rel', 'noopener noreferrer')
    } else if (!href.startsWith('#')) {
      node.removeAttribute('href')
    }
  }
})

export function renderMarkdown(source: string): string {
  if (!source || !source.trim()) return ''
  const html = marked.parse(source, { async: false }) as string
  return DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'form'],
  })
}
