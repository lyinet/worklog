import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { hideRemovals, initialRemovalState } from '../domain/removal'
import { UndoBar } from './UndoBar'

describe('UndoBar', () => {
  it('批量改日期后显示实际移动数、目标日期和独立的撤销按钮', () => {
    const pending = { count: 3, targetDate: '2026-12-01', deadline: Date.now() + 12_000 }
    const html = renderToStaticMarkup(createElement(UndoBar, { pending, onUndo: vi.fn() }))
    expect(html.replace(/<[^>]+>/g, '')).toContain('已把 3 条改到 2026-12-01 · 可撤销')
    expect(html).toContain('aria-label="撤销改日期"')
    expect(html).not.toContain('清空')
  })

  it('清空后显示记录数、12 秒期限和撤销清空按钮', () => {
    const pending = { count: 1, deadline: Date.now() + 12_000 }
    const html = renderToStaticMarkup(createElement(UndoBar, { pending, onUndo: vi.fn() }))
    expect(html.replace(/<[^>]+>/g, '')).toContain('已清空 1 条 · 12 秒内可撤销')
    expect(html).toMatch(/<button[^>]*aria-label="撤销清空"[^>]*>.*撤销<\/button>/)
  })

  it.each([
    { count: 0, label: '已清空 2 条每日备注' },
    { count: 3, label: '已清空 3 条记录和 2 条每日备注' },
  ])('清空后单独显示备注数「$label」', ({ count, label }) => {
    const pending = { count, noteCount: 2, deadline: Date.now() + 12_000 }
    const html = renderToStaticMarkup(createElement(UndoBar, { pending, onUndo: vi.fn() }))
    expect(html.replace(/<[^>]+>/g, '')).toContain(label + ' · 12 秒内可撤销')
    expect(html).toContain('aria-label="撤销清空"')
  })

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
