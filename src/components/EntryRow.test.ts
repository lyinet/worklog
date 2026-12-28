import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { Entry } from '../domain/types'
import { EntryRow } from './EntryRow'
import { EntryRowActions } from './EntryRowActions'

const now = new Date(2026, 2, 4, 12).getTime()

function entry(text: string): Entry {
  return { id: 'entry-1', text, tags: [], createdAt: now, updatedAt: now, pinned: false }
}

function render(text: string, highlightQuery = '', selectionMode = false) {
  return renderToStaticMarkup(createElement(EntryRow, {
    entry: entry(text),
    rankedTags: [],
    onUpdate: vi.fn(),
    onTogglePin: vi.fn(),
    onDuplicate: vi.fn(),
    onDelete: vi.fn(),
    onTagClick: vi.fn(),
    highlightQuery,
    selectionMode,
    onToggleSelect: vi.fn(),
  }))
}

describe('EntryRow 展示模式', () => {
  function actions(busy = false) {
    return renderToStaticMarkup(createElement(EntryRowActions, {
      pinned: true, busy, onTogglePin: vi.fn(), onEdit: vi.fn(), onCopy: vi.fn(),
      onDuplicate: vi.fn(), onDelete: vi.fn(),
    }))
  }

  it('收起时隐藏，展开后分别提供复制文字和复制为新记录', () => {
    expect(render('完成联调')).not.toContain('复制为新记录')
    const html = actions()
    expect(html).toContain('>复制</button>')
    expect(html).toMatch(/<button[^>]*aria-label="复制为新记录"[^>]*>复制为新记录<\/button>/)
  })

  it('写入中禁用复制为新记录', () => {
    expect(actions(true)).toMatch(/<button[^>]*disabled[^>]*>复制为新记录<\/button>/)
  })
})

describe('EntryRow 关键词高亮', () => {
  it('正文有关键词时渲染 mark，关键词为空时不渲染', () => {
    expect(render('完成联调', '联调')).toContain('<mark')
    expect(render('完成联调')).not.toContain('<mark')
    expect(render('完成联调', '  \t  ')).not.toContain('<mark')
  })
})

describe('EntryRow 多选模式', () => {
  it('显示原生复选框并隐藏行内操作', () => {
    const html = render('完成联调 #api', '', true)
    expect(html).toContain('type="checkbox"')
    expect(html).toContain('选择记录')
    expect(html).not.toContain('复制为新记录')
    expect(html).not.toContain('操作')
  })
})
