import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { Snippet, SnippetMutationResult } from '../domain/snippets'
import { CaptureBar } from './CaptureBar'
import { SnippetManagerSheet } from './SnippetManagerSheet'

const snippet: Snippet = {
  id: 'standup', label: '站会', body: '今天完成了什么？', createdAt: 1, updatedAt: 1,
}

function success(snippets: readonly Snippet[] = []): SnippetMutationResult {
  return { ok: true, snippets: [...snippets] }
}

describe('SnippetManagerSheet', () => {
  it('空列表显示简洁空状态和新增入口', () => {
    const html = renderToStaticMarkup(createElement(SnippetManagerSheet, {
      snippets: [], onClose: vi.fn(), onAdd: vi.fn(() => success()),
      onUpdate: vi.fn(() => success()), onDelete: vi.fn(() => success()),
    }))
    expect(html).toContain('<dialog')
    expect(html).toContain('常用片段')
    expect(html).toContain('还没有常用片段')
    expect(html).toContain('aria-label="新增常用片段"')
  })

  it('有片段时展示名称、内容和行内操作', () => {
    const html = renderToStaticMarkup(createElement(SnippetManagerSheet, {
      snippets: [snippet], onClose: vi.fn(), onAdd: vi.fn(() => success([snippet])),
      onUpdate: vi.fn(() => success([snippet])), onDelete: vi.fn(() => success()),
    }))
    expect(html).toContain('>站会<')
    expect(html).toContain('>今天完成了什么？<')
    expect(html).toContain('role="group" aria-label="片段：站会"')
    expect(html).toContain('aria-labelledby="snippet-manager-title"')
    expect(html).toContain('aria-label="编辑片段：站会"')
    expect(html).toContain('aria-label="删除片段：站会"')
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

  it('有片段时渲染可访问的 chip，并保留横向紧凑样式', () => {
    const html = renderToStaticMarkup(createElement(CaptureBar, {
      ...common,
      snippets: [snippet],
    }))
    expect(html).toContain('data-testid="snippet-chips"')
    expect(html).toContain('aria-label="插入片段：站会"')
    expect(html).toContain('>站会<')
    expect(html).toContain('overflow-x-auto')
    expect(html).toContain('whitespace-nowrap')
  })
})
