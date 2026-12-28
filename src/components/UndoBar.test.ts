import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { hideRemovals, initialRemovalState } from '../domain/removal'
import { UndoBar } from './UndoBar'

describe('UndoBar', () => {
  it.each([
    { ids: ['a'], label: '已删除 · 可撤销' },
    { ids: ['a', 'b'], label: '已删除 2 条 · 可撤销' },
  ])('批量操作后显示「$label」', ({ ids, label }) => {
    const entries = ids.map(id => ({ id, text: id, tags: [], createdAt: 1, updatedAt: 1 }))
    const { pending } = hideRemovals(initialRemovalState(entries), ids, Date.now()).state
    const html = renderToStaticMarkup(createElement(UndoBar, { pending, onUndo: vi.fn() }))
    expect(html.replace(/<[^>]+>/g, '')).toContain(label)
    expect(html).toMatch(/<button[^>]*aria-label="撤销删除"[^>]*>.*撤销<\/button>/)
  })
})
