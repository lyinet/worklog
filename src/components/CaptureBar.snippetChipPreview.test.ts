import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  addSnippet,
  deleteSnippet,
  moveSnippet,
  restoreSnippet,
  snippetCopyDraft,
  updateSnippet,
  type Snippet,
} from '../domain/snippets'
import { CaptureBar } from './CaptureBar'

const makeSnippet = (id: string, label: string, body: string): Snippet => ({
  id, label, body, createdAt: 1, updatedAt: 1,
})

function renderSnippets(snippets: readonly Snippet[], onAdd = vi.fn(async () => null)) {
  return renderToStaticMarkup(createElement(CaptureBar, {
    rankedTags: [], inputRef: { current: null }, onAdd, snippets,
  }))
}

describe('CaptureBar 片段预览', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('把短正文放入 chip 的 aria-label 和 title', () => {
    const html = renderSnippets([makeSnippet('short', '站会', '今天完成了什么？')])

    expect(html).toContain('aria-label="插入片段：站会（今天完成了什么？）"')
    expect(html).toContain('title="今天完成了什么？"')
    expect(html).not.toContain('title="站会"')
  })

  it('把多行正文合并为空格后放入预览', () => {
    const html = renderSnippets([makeSnippet('multi', '计划', '明天做什么？\n需要准备什么？')])

    expect(html).toContain('aria-label="插入片段：计划（明天做什么？ 需要准备什么？）"')
    expect(html).toContain('title="明天做什么？ 需要准备什么？"')
  })

  it('截断长正文并保留名称作为可见文字', () => {
    const html = renderSnippets([makeSnippet('long', '复盘', '长'.repeat(100))])
    const preview = `${'长'.repeat(39)}…`

    expect(html).toContain(`aria-label="插入片段：复盘（${preview}）"`)
    expect(html).toContain(`title="${preview}"`)
    expect(html).toContain('>复盘<')
  })

  it('按静态 HTML 规则转义预览中的特殊字符', () => {
    const html = renderSnippets([makeSnippet('symbols', '符号', '<>&"\'')])

    expect(html).toContain('aria-label="插入片段：符号（&lt;&gt;&amp;&quot;&#x27;）"')
    expect(html).toContain('title="&lt;&gt;&amp;&quot;&#x27;"')
  })

  it('用不同正文区分名称相同的片段', () => {
    const html = renderSnippets([
      makeSnippet('same-one', '相同名称', '第一段正文'),
      makeSnippet('same-two', '相同名称', '第二段正文'),
    ])

    expect(html.match(/aria-label="插入片段：相同名称（[^）]+）"/g)).toEqual([
      'aria-label="插入片段：相同名称（第一段正文）"',
      'aria-label="插入片段：相同名称（第二段正文）"',
    ])
  })

  it('名称含括号时仍清楚区分名称和预览', () => {
    const html = renderSnippets([makeSnippet('brackets', '名称（示例）', '正文预览')])

    expect(html).toContain('aria-label="插入片段：名称（示例）（正文预览）"')
    expect(html).toContain('title="正文预览"')
    expect(html).toContain('>名称（示例）<')
  })

  it('空白正文回退到名称，并保留按钮类型', () => {
    const html = renderSnippets([makeSnippet('empty', '空白片段', ' \n\t　')])

    expect(html).toContain('type="button"')
    expect(html).toContain('aria-label="插入片段：空白片段"')
    expect(html).toContain('title="空白片段"')
    expect(html).toContain('>空白片段<')
  })

  it('保持传入的 chip 顺序', () => {
    const html = renderSnippets([
      makeSnippet('first', '第一项', '第一项正文'),
      makeSnippet('second', '第二项', '第二项正文'),
      makeSnippet('third', '第三项', '第三项正文'),
    ])

    expect(html.match(/aria-label="插入片段：[^（]+（[^）]+）"/g)).toEqual([
      'aria-label="插入片段：第一项（第一项正文）"',
      'aria-label="插入片段：第二项（第二项正文）"',
      'aria-label="插入片段：第三项（第三项正文）"',
    ])
  })

  it('静态渲染不调用 onAdd 或写入 localStorage', () => {
    const onAdd = vi.fn(async () => null)
    const getItem = vi.fn(() => null)
    const setItem = vi.fn()
    const removeItem = vi.fn()
    vi.stubGlobal('localStorage', { getItem, setItem, removeItem })

    renderSnippets([makeSnippet('short', '站会', '今天完成了什么？')], onAdd)

    expect(onAdd).not.toHaveBeenCalled()
    expect(setItem).not.toHaveBeenCalled()
    expect(removeItem).not.toHaveBeenCalled()
  })

  it('列表编辑、复制、删除撤销、移动和外部更新后跟随名称正文与顺序', () => {
    const first = makeSnippet('first', '首项', '首项正文')
    const second = makeSnippet('second', '次项', '次项正文')
    let snippets = [first, second]

    const edited = updateSnippet(snippets, 'first', { label: '改名首项', body: '更新后的正文' }, { now: 10 })
    expect(edited.ok).toBe(true)
    snippets = edited.snippets
    if (!edited.snippet) throw new Error('编辑结果缺少片段')

    const copyDraft = snippetCopyDraft(edited.snippet)
    const copied = addSnippet(
      snippets,
      { ...copyDraft, body: '复制后的正文' },
      { now: 11, makeId: () => 'copy' },
    )
    expect(copied.ok).toBe(true)
    snippets = copied.snippets
    expect(renderSnippets(snippets)).toContain('aria-label="插入片段：改名首项（副本）（复制后的正文）"')

    const deleted = deleteSnippet(snippets, 'second')
    expect(deleted.ok).toBe(true)
    snippets = deleted.snippets
    expect(deleted.deleted).toBeDefined()
    expect(renderSnippets(snippets)).not.toContain('aria-label="插入片段：次项（次项正文）"')

    const restored = restoreSnippet(snippets, deleted.deleted!)
    expect(restored.ok).toBe(true)
    snippets = restored.snippets
    expect(renderSnippets(snippets)).toContain('aria-label="插入片段：次项（次项正文）"')

    snippets = moveSnippet(snippets, 'copy', 'up')
    const externallyUpdated = updateSnippet(
      snippets,
      'copy',
      { label: '外部副本', body: '外部更新正文' },
      { now: 12 },
    )
    expect(externallyUpdated.ok).toBe(true)
    snippets = externallyUpdated.snippets
    const html = renderSnippets(snippets)

    expect(html.match(/aria-label="插入片段：[^\"]+"/g)).toEqual([
      'aria-label="插入片段：改名首项（更新后的正文）"',
      'aria-label="插入片段：外部副本（外部更新正文）"',
      'aria-label="插入片段：次项（次项正文）"',
    ])
    expect(html.indexOf('title="更新后的正文"')).toBeLessThan(html.indexOf('title="外部更新正文"'))
    expect(html.indexOf('title="外部更新正文"')).toBeLessThan(html.indexOf('title="次项正文"'))
  })
})
