import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Snippet } from '../domain/snippets'
import { CaptureBar } from './CaptureBar'
import { SnippetPreviewLine } from './SnippetPreviewLine'

const outline: Snippet = { id: 'a', label: '提纲', body: '整理要点', createdAt: 1, updatedAt: 1 }

function renderCapture(snippets: readonly Snippet[], onAdd = vi.fn(async () => null)) {
  return renderToStaticMarkup(createElement(CaptureBar, {
    rankedTags: [], inputRef: { current: null }, onAdd, snippets,
  }))
}

describe('CaptureBar 片段预览行', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('没有片段时不渲染按钮行和预览行', () => {
    const html = renderCapture([])
    expect(html).not.toContain('data-testid="snippet-chips"')
    expect(html).not.toContain('data-testid="snippet-preview"')
  })

  it('初始有片段按钮，未聚焦也未插入时没有预览行', () => {
    const html = renderCapture([outline])
    const chips = html.indexOf('data-testid="snippet-chips"')
    expect(chips).toBeGreaterThanOrEqual(0)
    expect(html.indexOf('<input')).toBeGreaterThan(chips)
    expect(html).not.toContain('data-testid="snippet-preview"')
  })

  it('静态渲染不提交内容，也不写入或清除本地存储', () => {
    const storage = { getItem: vi.fn(() => null), setItem: vi.fn(), removeItem: vi.fn() }
    vi.stubGlobal('localStorage', storage)
    const onAdd = vi.fn(async () => null)

    renderCapture([outline], onAdd)
    renderToStaticMarkup(createElement(SnippetPreviewLine, { text: '提纲（整理要点）' }))

    expect(onAdd).not.toHaveBeenCalled()
    expect(storage.setItem).not.toHaveBeenCalled()
    expect(storage.removeItem).not.toHaveBeenCalled()
  })

  it('保留片段按钮类型、无障碍名称和标题', () => {
    const html = renderCapture([{ ...outline, body: '  整理\n  要点  ' }])
    const chip = html.match(/<button\b[^>]*aria-label="插入片段：[^"]*"[^>]*>/u)?.[0]
    expect(chip).toContain('type="button"')
    expect(chip).toContain('aria-label="插入片段：提纲（整理 要点）"')
    expect(chip).toContain('title="整理 要点"')
  })

  it('正文为空白时按钮名称和标题回退到片段名称', () => {
    const html = renderCapture([{ ...outline, body: ' \n\t ' }])
    expect(html).toContain('aria-label="插入片段：提纲"')
    expect(html).toContain('title="提纲"')
  })

  it('预览为 null 时不输出任何标记', () => {
    expect(renderToStaticMarkup(createElement(SnippetPreviewLine, { text: null }))).toBe('')
  })

  it('只输出可换行的纯文本段落，转义特殊字符且没有事件属性', () => {
    const text = `提纲（<段落> & "示例" '注'）`
    const html = renderToStaticMarkup(createElement(SnippetPreviewLine, { text }))
    expect(html).toMatch(/^<p\b[^>]*>[^<]*<\/p>$/u)
    expect(html).toContain('data-testid="snippet-preview"')
    const classes = html.match(/class="([^"]*)"/u)?.[1]?.split(' ')
    expect(classes).toContain('min-w-0')
    expect(classes).toContain('[overflow-wrap:anywhere]')
    expect(html).not.toMatch(/\s(?:role|aria-live|tabindex|on[a-z]+)=/iu)
    expect(html).toContain('>提纲（&lt;段落&gt; &amp; &quot;示例&quot; &#x27;注&#x27;）</p>')
  })
})
