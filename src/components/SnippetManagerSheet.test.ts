import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Snippet } from '../domain/snippets'
import { CaptureBar } from './CaptureBar'
import { SnippetManagerSheet } from './SnippetManagerSheet'

const snippet: Snippet = {
  id: 'standup', label: '站会', body: '今天完成了什么？', createdAt: 1, updatedAt: 1,
}
const plan: Snippet = { id: 'plan', label: '计划', body: '明天做什么？', createdAt: 2, updatedAt: 2 }
const review: Snippet = { id: 'review', label: '复盘', body: '遇到哪些问题？', createdAt: 3, updatedAt: 3 }

// 静态渲染时只预填以空字符串初始化的查找状态。
let initialQuery = ''
vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof import('react')>()
  return {
    ...react,
    useState: (initial: unknown) => react.useState(initial === '' && initialQuery ? initialQuery : initial),
  }
})

function renderManager(snippets: readonly Snippet[], query = '') {
  initialQuery = query
  return renderToStaticMarkup(createElement(SnippetManagerSheet, {
    snippets, onClose: vi.fn(), onAdd: vi.fn(), onUpdate: vi.fn(),
    onDelete: vi.fn(), onRestore: vi.fn(), onMove: vi.fn(),
  }))
}

function rowLabels(html: string) {
  return Array.from(html.matchAll(/<li [^>]*aria-label="片段：([^"]+)"/g), (match) => match[1])
}

function moveButtons(html: string) {
  const buttons = html.match(/<button [^>]+>(?:上移|下移)<\/button>/g) ?? []
  return buttons.map((button) => ({
    label: button.match(/aria-label="([^"]+)"/)?.[1],
    disabled: button.includes(' disabled='),
  }))
}

describe('SnippetManagerSheet', () => {
  afterEach(() => { initialQuery = '' })

  it('空列表显示简洁空状态和新增入口', () => {
    const html = renderManager([])
    expect(html).toContain('<dialog')
    expect(html).toContain('常用片段')
    expect(html).toContain('还没有常用片段')
    expect(html).not.toContain('没有匹配的片段')
    expect(html).not.toContain('aria-label="查找片段"')
    expect(html).toContain('aria-label="新增常用片段"')
    expect(moveButtons(html)).toEqual([])
  })

  it('有片段时展示名称、内容和行内操作', () => {
    const html = renderManager([snippet])
    expect(html).toContain('aria-label="查找片段"')
    expect(html).toContain('placeholder="查找片段"')
    expect(html).toContain('>站会<')
    expect(html).toContain('>今天完成了什么？<')
    expect(html).toContain('role="group" aria-label="片段：站会（今天完成了什么？）"')
    expect(html).toContain('aria-labelledby="snippet-manager-title"')
    expect(html).toContain('aria-label="编辑片段：站会（今天完成了什么？）"')
    expect(html).toContain('aria-label="删除片段：站会（今天完成了什么？）"')
  })

  it('单项的上移和下移都禁用', () => {
    expect(moveButtons(renderManager([snippet]))).toEqual([
      { label: '上移片段：站会（今天完成了什么？）', disabled: true },
      { label: '下移片段：站会（今天完成了什么？）', disabled: true },
    ])
  })

  it('按手动顺序展示每项的移动按钮，只禁用首项上移和末项下移', () => {
    expect(moveButtons(renderManager([review, snippet, plan]))).toEqual([
      { label: '上移片段：复盘（遇到哪些问题？）', disabled: true },
      { label: '下移片段：复盘（遇到哪些问题？）', disabled: false },
      { label: '上移片段：站会（今天完成了什么？）', disabled: false },
      { label: '下移片段：站会（今天完成了什么？）', disabled: false },
      { label: '上移片段：计划（明天做什么？）', disabled: false },
      { label: '下移片段：计划（明天做什么？）', disabled: true },
    ])
  })

  it('按名称查找只显示命中项，并提供清除按钮', () => {
    const html = renderManager([review, snippet, plan], ' 站 ')
    expect(rowLabels(html)).toEqual(['站会（今天完成了什么？）'])
    expect(html).toContain('匹配 1 / 3 个片段')
    expect(html).toMatch(/<button [^>]*aria-label="清除查找"[^>]*>清除<\/button>/)
  })

  it('按正文查找时隐藏不匹配的中间项，禁用所有移动按钮', () => {
    const html = renderManager([snippet, review, plan], ' 什么 ')
    expect(rowLabels(html)).toEqual(['站会（今天完成了什么？）', '计划（明天做什么？）'])
    expect(html).toContain('匹配 2 / 3 个片段')
    expect(html).toContain('查找时不能调整顺序')
    expect(html).not.toContain('片段：复盘')
    expect(moveButtons(html)).toEqual([
      { label: '上移片段：站会（今天完成了什么？）', disabled: true },
      { label: '下移片段：站会（今天完成了什么？）', disabled: true },
      { label: '上移片段：计划（明天做什么？）', disabled: true },
      { label: '下移片段：计划（明天做什么？）', disabled: true },
    ])
  })

  it('过滤后仍可新增、编辑和删除片段', () => {
    const html = renderManager([review, snippet, plan], '站会')
    const buttons = html.match(/<button [^>]+>[^<]+<\/button>/g) ?? []
    for (const action of ['添加片段', '编辑', '删除']) {
      const button = buttons.find((item) => item.endsWith(`>${action}</button>`))
      expect(button).toBeDefined()
      expect(button).not.toContain(' disabled=')
    }
  })

  it('有效查询命中全部片段时仍禁止移动', () => {
    const html = renderManager([review, snippet, plan], '？')
    expect(html).toContain('匹配 3 / 3 个片段')
    const moves = moveButtons(html)
    expect(moves).toHaveLength(6)
    expect(moves.every((button) => button.disabled)).toBe(true)
  })

  it('零匹配时保留查找框和快捷清除按钮，区别于没有片段', () => {
    const html = renderManager([snippet, plan], '周报')
    expect(html).toContain('匹配 0 / 2 个片段')
    expect(html).toContain('没有匹配的片段')
    expect(html).not.toContain('还没有常用片段')
    expect(html).toMatch(/<input[^>]*aria-label="查找片段"[^>]*value="周报"/)
    expect(html).toContain('>清除</button>')
    expect(html).toContain('>清除查找</button>')
    expect(html).not.toContain('<li ')
  })

  it('关闭后重新挂载从空查询开始，恢复完整手动顺序和首尾移动规则', () => {
    const snippets = [review, snippet, plan]
    const original = renderManager(snippets)
    expect(rowLabels(renderManager(snippets, '复盘'))).toEqual(['复盘（遇到哪些问题？）'])

    const reopened = renderManager(snippets)
    expect(reopened).toMatch(/<input[^>]*aria-label="查找片段"[^>]*value=""/)
    expect(reopened).toContain('共 3 个')
    expect(reopened).not.toContain('清除')
    expect(reopened).not.toContain('匹配')
    expect(rowLabels(reopened)).toEqual(['复盘（遇到哪些问题？）', '站会（今天完成了什么？）', '计划（明天做什么？）'])
    expect(moveButtons(reopened)).toEqual(moveButtons(original))
  })

  it('纯空白输入可以清除，仍显示总数并按原规则移动', () => {
    const snippets = [review, snippet, plan]
    const html = renderManager(snippets, '   ')
    expect(html).toContain('共 3 个')
    expect(html).toContain('aria-label="清除查找"')
    expect(html).not.toContain('查找时不能调整顺序')
    expect(moveButtons(html)).toEqual(moveButtons(renderManager(snippets)))
  })
})

describe('CaptureBar 常用片段', () => {
  const common = {
    rankedTags: [],
    inputRef: { current: null },
    onAdd: vi.fn(async () => null),
  }

  it('没有片段时不渲染片段行', () => {
    const html = renderToStaticMarkup(createElement(CaptureBar, common))
    expect(html).not.toContain('data-testid="snippet-chips"')
    expect(html).not.toContain('aria-label="常用片段"')
  })

  it('快捷条沿用传入的片段顺序', () => {
    const html = renderToStaticMarkup(createElement(CaptureBar, {
      ...common, snippets: [review, snippet, plan],
    }))
    expect(html.match(/aria-label="插入片段：[^"]+"/g)).toEqual([
      'aria-label="插入片段：复盘（遇到哪些问题？）"',
      'aria-label="插入片段：站会（今天完成了什么？）"',
      'aria-label="插入片段：计划（明天做什么？）"',
    ])
  })

  it('有片段时渲染可访问的 chip，并保留横向紧凑样式', () => {
    const html = renderToStaticMarkup(createElement(CaptureBar, {
      ...common,
      snippets: [snippet],
    }))
    expect(html).toContain('data-testid="snippet-chips"')
    expect(html).toContain('aria-label="插入片段：站会（今天完成了什么？）"')
    expect(html).toContain('>站会<')
    expect(html).toContain('overflow-x-auto')
    expect(html).toContain('whitespace-nowrap')
  })
})
