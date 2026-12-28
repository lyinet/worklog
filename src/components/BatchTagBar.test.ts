import { createElement, type ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { BatchTagBar, formatBatchPinFeedback } from './BatchTagBar'

function renderBar(selectedCount: number, options: Partial<ComponentProps<typeof BatchTagBar>> = {}) {
  return renderToStaticMarkup(createElement(BatchTagBar, {
    selectedIds: Array.from({ length: selectedCount }, (_, i) => String(i)),
    deleteSelection: null,
    visibleCount: 3,
    tags: [{ tag: 'api', count: 4 }],
    tagInput: '',
    onTagInputChange: vi.fn(),
    onTagSelect: vi.fn(),
    onSelectAll: vi.fn(),
    onClear: vi.fn(),
    onAdd: vi.fn(),
    onRemove: vi.fn(),
    onPin: vi.fn(),
    onUnpin: vi.fn(),
    onCopySelected: vi.fn(),
    onCopySelectedPlainText: vi.fn(),
    onRequestDelete: vi.fn(),
    onDeleteSelected: vi.fn(),
    onDone: vi.fn(),
    ...options,
  }))
}

describe('formatBatchPinFeedback', () => {
  it.each([
    [true, 2, 0, '已置顶 2 条记录'],
    [false, 2, 0, '已取消置顶 2 条记录'],
    [true, 2, 1, '已置顶 2 条记录，跳过 1 条'],
    [false, 1, 2, '已取消置顶 1 条记录，跳过 2 条'],
    [true, 0, 3, '所选记录已全部置顶，跳过 3 条'],
    [false, 0, 3, '所选记录均未置顶，跳过 3 条'],
    [true, 0, 0, '没有可操作的记录'],
    [false, 0, 0, '没有可操作的记录'],
  ])('目标置顶状态 %s，更新 %i 条，跳过 %i 条', (pinned, updated, skipped, expected) => {
    expect(formatBatchPinFeedback(pinned, updated, skipped)).toBe(expected)
  })
})

describe('BatchTagBar', () => {
  it('只对首次点击时的选择显示确认文案，换选相同条数也要重新确认', () => {
    const selectedIds = ['a', 'b']
    const confirmed = renderBar(2, { selectedIds, deleteSelection: selectedIds })
    expect(confirmed).toMatch(/<button[^>]*aria-label="确认删除 2 条"[^>]*>确认删除 2 条<\/button>/)
    const changed = renderBar(2, { selectedIds: ['a', 'c'], deleteSelection: selectedIds })
    expect(changed).toContain('>删除所选</button>')
    expect(changed).not.toContain('确认删除')
  })

  it('显示选择计数、批量操作按钮和已有标签 chips', () => {
    const html = renderBar(2)
    expect(html).toContain('已选 2 条')
    expect(html).toContain('全选当前')
    expect(html).toContain('清空')
    expect(html).toContain('批量添加标签')
    expect(html).toContain('批量移除标签')
    expect(html).toContain('完成')
    expect(html).toContain('#api')
    expect(html).toContain('aria-label="批量标签"')
    expect(html).toContain('aria-label="删除所选记录"')
  })

  it('「复制所选」后紧接着「复制纯文本」', () => {
    expect(renderBar(2)).toMatch(/>复制所选<\/button>\s*<button[^>]*>复制纯文本<\/button>/)
  })

  it.each([
    { selectedCount: 2, busy: false, disabled: false },
    { selectedCount: 0, busy: false, disabled: true },
    { selectedCount: 2, busy: true, disabled: true },
    { selectedCount: 0, busy: true, disabled: true },
  ])('置顶、取消置顶、两种复制和删除所选的禁用状态（已选 $selectedCount，忙碌 $busy）', ({ selectedCount, busy, disabled }) => {
    const html = renderBar(selectedCount, { busy })
    for (const label of ['置顶', '取消置顶', '复制所选', '复制纯文本', '删除所选']) {
      const button = html.match(new RegExp(`<button[^>]*>${label}</button>`))?.[0]
      expect(button).toBeDefined()
      expect(button?.includes(' disabled=""')).toBe(disabled)
    }
  })

  it.each([
    { feedback: '已复制 2 条记录', feedbackError: false, color: 'text-[#7ee2a8]' },
    { feedback: '已复制 2 条记录的纯文本', feedbackError: false, color: 'text-[#7ee2a8]' },
    { feedback: '复制失败，请重试。', feedbackError: true, color: 'text-[#e8b4b4]' },
  ])('状态区以对应颜色显示「$feedback」', ({ feedback, feedbackError, color }) => {
    const html = renderBar(2, { feedback, feedbackError })
    const status = html.match(/<p[^>]*role="status"[^>]*>[^<]*<\/p>/)?.[0]
    expect(status).toContain('aria-live="polite"')
    expect(status).toContain(color)
    expect(status).toContain(`>${feedback}</p>`)
  })

  it('写入中禁用批量操作按钮和完成按钮', () => {
    const html = renderBar(1, { busy: true, tagInput: 'api' })
    expect(html.match(/<button[^>]*disabled=""[^>]*>批量添加标签<\/button>/)).toBeTruthy()
    expect(html.match(/<button[^>]*disabled=""[^>]*>批量移除标签<\/button>/)).toBeTruthy()
    expect(html.match(/<button[^>]*disabled=""[^>]*>完成<\/button>/)).toBeTruthy()
  })
})
