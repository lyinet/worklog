import { createElement, type ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { EMPTY_FILTERS } from '../domain/search'
import { batchDateStep, formatBatchDateFeedback, reconcileBatchSelection } from './batchDate'
import { BatchTagBar, formatBatchPinFeedback } from './BatchTagBar'

function renderBar(selectedCount: number, options: Partial<ComponentProps<typeof BatchTagBar>> = {}) {
  return renderToStaticMarkup(createElement(BatchTagBar, {
    selectedIds: Array.from({ length: selectedCount }, (_, i) => String(i)),
    hiddenCount: 0,
    deleteSelection: null,
    dateDraft: null,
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
    onDateInputChange: vi.fn(),
    onConfirmDate: vi.fn(),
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
  ])('批量操作的禁用状态（已选 $selectedCount，忙碌 $busy）', ({ selectedCount, busy, disabled }) => {
    const html = renderBar(selectedCount, { busy })
    for (const label of ['置顶', '取消置顶', '复制所选', '复制纯文本', '改日期', '删除所选']) {
      const button = html.match(new RegExp(`<button[^>]*>${label}</button>`))?.[0]
      expect(button).toBeDefined()
      expect(button?.includes(' disabled=""')).toBe(disabled)
    }
  })

  it('改日期默认收起，展开后有日期输入和取消按钮，390px 下操作行和日期行允许换行', () => {
    const collapsed = renderBar(2)
    expect(collapsed).toMatch(/<button[^>]*aria-expanded="false"[^>]*>改日期<\/button>/)
    expect(collapsed).not.toContain('目标日期')
    const html = renderBar(2, { dateDraft: { targetDate: '' } })
    expect(html).toMatch(/<div class="[^"]*flex flex-wrap[^"]*"><button[^>]*>置顶<\/button>/)
    expect(html).toMatch(/<button[^>]*aria-expanded="true"[^>]*>改日期<\/button>/)
    expect(html).toMatch(/aria-label="批量改日期" class="[^"]*flex flex-wrap/)
    expect(html).toContain('ml-auto flex max-w-full flex-wrap justify-end')
    const input = html.match(/<input[^>]*aria-label="目标日期"[^>]*>/)?.[0]
    expect(input).toContain('type="date"')
    expect(input).toContain('min-w-0 max-w-full')
    expect(html).toContain('>确认改日期</button>')
    expect(html).toContain('>取消</button>')
  })

  it('第一次只确认，第二次才提交，换选、重选相同 ID 或修改目标日期都重置确认', () => {
    const selectedIds = ['a', 'b']
    const targetDate = '2024-02-29'
    const first = batchDateStep({ targetDate }, selectedIds)
    expect(first.kind).toBe('confirm')
    if (first.kind !== 'confirm') throw new Error('应先确认')
    const dateDraft = first.draft
    const confirmed = renderBar(2, { selectedIds, dateDraft })
    expect(confirmed).toContain('>确认把 2 条改到 2024-02-29</button>')
    expect(batchDateStep(dateDraft, selectedIds)).toEqual({ kind: 'submit', targetDate, draft: null })

    for (const ids of [['a', 'c'], [...selectedIds]]) {
      expect(batchDateStep(dateDraft, ids).kind).toBe('confirm')
      expect(renderBar(2, { selectedIds: ids, dateDraft })).toContain('>确认改日期</button>')
    }
    const changed = { targetDate: '2026-12-01' }
    expect(batchDateStep(changed, selectedIds).kind).toBe('confirm')
    expect(renderBar(2, { selectedIds, dateDraft: changed })).toContain('>确认改日期</button>')
  })

  it.each(['', '2025-02-29', '2026-13-01', '2026/12/01'])('无效日期「%s」保持展开并提示', targetDate => {
    const dateDraft = { targetDate }
    const step = batchDateStep(dateDraft, ['a'])
    expect(step.kind).toBe('invalid')
    if (step.kind !== 'invalid') throw new Error('应拒绝无效日期')
    const html = renderBar(1, { dateDraft, feedback: step.message, feedbackError: true })
    expect(html).toContain('aria-label="目标日期"')
    expect(html).toContain('>请选择有效日期。</p>')
    expect(html).not.toContain('确认把')
  })

  it('成功后收起并保留选择，移出日期筛选仍计入，删除或更换筛选后再清理', () => {
    const ids = ['a', 'b']
    const entries = ids.map(id => ({ id, text: id, tags: [], createdAt: 1, updatedAt: 2 }))
    const visible = new Set(['b'])
    const filters = { ...EMPTY_FILTERS, dayKey: '2026-11-30' }
    const moved = { filters, versions: new Map([['a', 2]]) }
    const { selectedIds } = reconcileBatchSelection(ids, visible, entries, filters, moved)
    expect(selectedIds).toBe(ids)
    const step = batchDateStep({ targetDate: '2026-12-01', confirmedIds: ids }, selectedIds)
    if (step.kind !== 'submit') throw new Error('应提交已确认的日期')
    const feedback = formatBatchDateFeedback(step.targetDate, 1, 1)
    const html = renderBar(2, { dateDraft: step.draft, selectedIds, hiddenCount: 1, feedback })
    expect(html).toContain('已选 2 条')
    expect(html).toContain('有 1 条不在当前筛选内')
    expect(html).toContain('已把 1 条改到 2026-12-01，1 条已在该日')
    expect(html).not.toContain('目标日期')
    expect(html).not.toContain('确认把')
    expect(reconcileBatchSelection(ids, visible, entries.slice(1), filters, moved)).toEqual({
      selectedIds: ['b'], moved: null,
    })
    expect(reconcileBatchSelection(ids, visible, entries, EMPTY_FILTERS, moved)).toEqual({
      selectedIds: ['b'], moved: null,
    })
    expect(formatBatchDateFeedback('2026-12-01', 0, 2)).toBe('所选记录已在 2026-12-01')
    expect(formatBatchDateFeedback('2026-12-01', 2, 0)).toBe('已把 2 条改到 2026-12-01')
  })

  it('撤销后重新可见的记录保留选择，跳过的已编辑记录在筛选外就移除，不再沿用旧版本', () => {
    const filters = { ...EMPTY_FILTERS, dayKey: '2026-11-30' }
    const ids = ['a', 'b', 'c']
    const entries = ids.map(id => ({ id, text: id, tags: [], createdAt: 1, updatedAt: 2 }))
    const moved = { filters, versions: new Map(ids.map(id => [id, 2])) }
    const hidden = reconcileBatchSelection(ids, new Set(), entries, filters, moved)
    expect(hidden.selectedIds).toBe(ids)
    const restored = [
      { ...entries[0]!, updatedAt: 1 },
      { ...entries[1]!, updatedAt: 3 },
      entries[2]!,
    ]
    const next = reconcileBatchSelection(ids, new Set(['a', 'c']), restored, filters, hidden.moved)
    expect(next).toEqual({ selectedIds: ['a', 'c'], moved: null })
    const hiddenAgain = reconcileBatchSelection(next.selectedIds, new Set(['a']), restored, filters, next.moved)
    expect(hiddenAgain.selectedIds).toEqual(['a'])
  })

  it('全选当前、清空或退出多选不保留筛选外的选择，也不能沿用旧确认', () => {
    const filters = EMPTY_FILTERS
    const ids = ['a', 'b']
    const entries = ids.map(id => ({ id, text: id, tags: [], createdAt: 1, updatedAt: 2 }))
    const visible = new Set(['b'])
    const moved = { filters, versions: new Map([['a', 2]]) }
    const draft = { targetDate: '2026-12-01', confirmedIds: ids }
    const all = reconcileBatchSelection([...visible], visible, entries, filters, moved)
    expect(all).toEqual({ selectedIds: ['b'], moved: null })
    expect(batchDateStep(draft, all.selectedIds).kind).toBe('confirm')
    const empty = reconcileBatchSelection([], visible, entries, filters, moved)
    expect(empty).toEqual({ selectedIds: [], moved: null })
    const html = renderBar(0, { selectedIds: empty.selectedIds, dateDraft: draft })
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>确认改日期<\/button>/)
    expect(batchDateStep(draft, [...ids]).kind).toBe('confirm')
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
    const html = renderBar(1, { busy: true, tagInput: 'api', dateDraft: { targetDate: '2026-12-01' } })
    expect(html).toMatch(/<input[^>]*aria-label="目标日期"[^>]*disabled=""/)
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>确认改日期<\/button>/)
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>取消<\/button>/)
    expect(html.match(/<button[^>]*disabled=""[^>]*>批量添加标签<\/button>/)).toBeTruthy()
    expect(html.match(/<button[^>]*disabled=""[^>]*>批量移除标签<\/button>/)).toBeTruthy()
    expect(html.match(/<button[^>]*disabled=""[^>]*>完成<\/button>/)).toBeTruthy()
  })
})
