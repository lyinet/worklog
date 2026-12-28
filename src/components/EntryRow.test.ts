import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { Entry } from '../domain/types'
import { EntryRow } from './EntryRow'

const now = new Date(2026, 2, 4, 12).getTime()

function entry(text: string): Entry {
  return { id: 'entry-1', text, tags: [], createdAt: now, updatedAt: now, pinned: false }
}

function render(text: string, highlightQuery = '') {
  return renderToStaticMarkup(createElement(EntryRow, {
    entry: entry(text),
    rankedTags: [],
    onUpdate: vi.fn(),
    onTogglePin: vi.fn(),
    onDelete: vi.fn(),
    onTagClick: vi.fn(),
    highlightQuery,
  }))
}

describe('EntryRow 关键词高亮', () => {
  it('正文有关键词时渲染 mark，关键词为空时不渲染', () => {
    expect(render('完成联调', '联调')).toContain('<mark')
    expect(render('完成联调')).not.toContain('<mark')
    expect(render('完成联调', '  \t  ')).not.toContain('<mark')
  })
})
