import { describe, expect, it } from 'vitest'
import { getPinnedEntries, pinnedStripView, pinnedSummary } from './pinnedStrip'
import type { Entry } from './types'

function entry(id: string, createdAt: number): Entry {
  return { id, text: id, tags: [], createdAt, updatedAt: createdAt, pinned: true }
}

describe('getPinnedEntries', () => {
  it('没有记录或没有严格为 true 的置顶标记时返回空列表', () => {
    const old = entry('旧记录', 1)
    delete old.pinned
    expect(getPinnedEntries([])).toEqual([])
    expect(getPinnedEntries([old, { ...entry('未置顶', 2), pinned: false }])).toEqual([])
    expect(getPinnedEntries([{ ...old, pinned: 1 } as unknown as Entry])).toEqual([])
  })

  it('只按创建时间倒序选取置顶记录，不修改原数组', () => {
    const early = { ...entry('早', 1), updatedAt: 9 }
    const late = entry('晚', 2)
    const ordinary = { ...entry('普通', 3), pinned: false }
    const entries = Object.freeze([early, ordinary, late])
    expect(getPinnedEntries(entries)).toEqual([late, early])
    expect(entries).toEqual([early, ordinary, late])
  })

  it('创建时间相同按 id 稳定排列，与输入顺序无关', () => {
    const a = entry('a', 1)
    const b = entry('b', 1)
    expect(getPinnedEntries([b, a])).toEqual([a, b])
    expect(getPinnedEntries([a, b])).toEqual([a, b])
  })
})

describe('pinnedStripView', () => {
  const pinned = [5, 4, 3, 2, 1].map((n) => entry(String(n), n))

  it.each([0, 1, 3])('%i 条时全部显示，无需展开', (count) => {
    const entries = pinned.slice(0, count)
    expect(pinnedStripView(entries)).toEqual({ visible: entries, hiddenCount: 0, canExpand: false })
  })

  it('超过三条时默认显示前三条，展开后可收起', () => {
    const collapsed = { visible: pinned.slice(0, 3), hiddenCount: 2, canExpand: true }
    expect(pinnedStripView(pinned)).toEqual(collapsed)
    expect(pinnedStripView(pinned, true)).toEqual({ visible: pinned, hiddenCount: 0, canExpand: true })
    expect(pinnedStripView(pinned, false)).toEqual(collapsed)
  })
})

describe('pinnedSummary', () => {
  it('跳过空行，只取第一行非空文本', () => {
    expect(pinnedSummary('  \n\t\r\n  完成联调  \r\n等待上线')).toBe('完成联调')
    expect(pinnedSummary('第一行\r第二行')).toBe('第一行')
    expect(pinnedSummary('  \n\t')).toBe('空记录')
  })
})
