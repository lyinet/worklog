import { describe, expect, it } from 'vitest'
import {
  batchSetDateInEntries, batchSetPinnedInEntries, duplicateEntry, editEntry, isEntryPinned,
  sortNewestFirst, toggleEntryPin, undoDateInEntries,
} from './entries'
import { dayKey } from './time'
import type { Entry } from './types'

const original: Entry = {
  id: 'a',
  text: '登录联调 #api',
  tags: ['api'],
  createdAt: 100,
  updatedAt: 120,
}

describe('duplicateEntry', () => {
  it('未置顶的源记录复制后仍未置顶，省略时间时使用当前时间', () => {
    const before = Date.now()
    const copy = duplicateEntry(original)
    const after = Date.now()
    expect(copy.createdAt).toBeGreaterThanOrEqual(before)
    expect(copy.createdAt).toBeLessThanOrEqual(after)
    expect(copy.updatedAt).toBe(copy.createdAt)
    expect(copy).not.toHaveProperty('pinned')
    expect(duplicateEntry({ ...original, pinned: false })).not.toHaveProperty('pinned')
  })

  it('同一毫秒连续复制也生成独立的 ID 和标签数组', () => {
    const first = duplicateEntry(original, 300)
    const second = duplicateEntry(original, 300)
    expect(new Set([original.id, first.id, second.id]).size).toBe(3)
    expect(first.tags).not.toBe(second.tags)
  })

  it('原样复制正文和已有标签，使用新 ID 和当前时间，不继承置顶和待删除标记', () => {
    const source = { ...original, text: '  登录联调 #api  ', tags: ['api', '旧标签'], pinned: true, deleteAfter: 400 }
    const before = { ...source, tags: [...source.tags] }
    const copy = duplicateEntry(source, 300)

    expect(copy.id).toBeTruthy()
    expect(copy.id).not.toBe(source.id)
    expect(copy).toStrictEqual({
      id: copy.id, text: before.text, tags: before.tags, createdAt: 300, updatedAt: 300,
    })
    expect(copy.tags).not.toBe(source.tags)
    expect(copy).not.toHaveProperty('pinned')
    expect(copy).not.toHaveProperty('deleteAfter')
    expect(source).toStrictEqual(before)
  })
})

describe('toggleEntryPin', () => {
  it('pins and unpins without changing the original entry or its capture time', () => {
    expect(isEntryPinned(original)).toBe(false)
    const pinned = toggleEntryPin(original, 200)
    expect(isEntryPinned(pinned)).toBe(true)
    expect(pinned).toStrictEqual({ ...original, pinned: true, updatedAt: 200 })
    expect(original).not.toHaveProperty('pinned')
    expect(original.updatedAt).toBe(120)

    const unpinned = toggleEntryPin(pinned, 300)
    expect(isEntryPinned(unpinned)).toBe(false)
    expect(unpinned).toStrictEqual({ ...original, updatedAt: 300 })
    expect(pinned.pinned).toBe(true)
    expect(pinned.updatedAt).toBe(200)
  })

  it('treats an explicit false as unpinned', () => {
    const entry = { ...original, pinned: false }
    expect(isEntryPinned(entry)).toBe(false)
    expect(toggleEntryPin(entry, 200).pinned).toBe(true)
  })

  it.each([original.updatedAt, original.createdAt - 1])(
    'keeps pin, edit and unpin versions increasing when the clock reads %i',
    (now) => {
      const pinned = toggleEntryPin(original, now)
      const edited = editEntry(pinned, '修复登录', now)
      const unpinned = toggleEntryPin(edited, now)
      expect(pinned.updatedAt).toBe(original.updatedAt + 1)
      expect(edited.updatedAt).toBe(pinned.updatedAt + 1)
      expect(edited.pinned).toBe(true)
      expect(unpinned.updatedAt).toBe(edited.updatedAt + 1)
      expect(unpinned).not.toHaveProperty('pinned')
    },
  )
})

describe('batchSetPinnedInEntries', () => {
  const pinned = { ...original, id: 'b', pinned: true }
  const unpinned = { ...original, id: 'c', pinned: false }

  it('按原顺序置顶，重复 ID 只计一次，跳过已置顶记录并保留未选记录', () => {
    const other = { ...original, id: 'd' }
    const entries = [original, pinned, unpinned, other]
    const before = structuredClone(entries)
    const result = batchSetPinnedInEntries(entries, ['c', 'a', 'a', 'b', 'b', '未知'], true, 200)

    expect(result.updatedCount).toBe(2)
    expect(result.skippedCount).toBe(1)
    expect(result.next).not.toBe(entries)
    expect(result.next).toStrictEqual([
      { ...original, pinned: true, updatedAt: 200 },
      pinned,
      { ...unpinned, pinned: true, updatedAt: 200 },
      other,
    ])
    expect(result.changed).toStrictEqual([result.next[0], result.next[2]])
    expect(result.next[1]).toBe(pinned)
    expect(result.next[1]?.updatedAt).toBe(120)
    expect(result.next[3]).toBe(other)
    expect(entries).toStrictEqual(before)
  })

  it('取消置顶删除 pinned，时钟回拨仍递增版本，未置顶记录原样跳过', () => {
    const entries = [pinned, original, unpinned]
    const before = structuredClone(entries)
    const result = batchSetPinnedInEntries(entries, ['a', 'b', 'c'], false, 90)

    expect(result.updatedCount).toBe(1)
    expect(result.skippedCount).toBe(2)
    expect(result.changed).toStrictEqual([{ ...original, id: 'b', updatedAt: 121 }])
    expect(result.next[0]).not.toHaveProperty('pinned')
    expect(result.next[1]).toBe(original)
    expect(result.next[2]).toBe(unpinned)
    expect(entries).toStrictEqual(before)
  })

  it('全部已置顶时仅统计匹配的跳过记录，不产生写入', () => {
    const result = batchSetPinnedInEntries([pinned], ['b', 'b', '未知'], true, 300)
    expect(result).toStrictEqual({ next: [pinned], changed: [], updatedCount: 0, skippedCount: 1 })
    expect(result.next[0]).toBe(pinned)
  })

  it.each([{ ids: [] }, { ids: ['未知'] }])('无匹配时不更新也不计跳过：$ids', ({ ids }) => {
    const entries = [original]
    const result = batchSetPinnedInEntries(entries, ids, true, 200)
    expect(result).toStrictEqual({ next: entries, changed: [], updatedCount: 0, skippedCount: 0 })
    expect(result.next).not.toBe(entries)
    expect(result.next[0]).toBe(original)
  })
})

describe('batchSetDateInEntries', () => {
  const late = {
    ...original, text: '  登录 #api  ', tags: ['api', '旧标签'], pinned: true, deleteAfter: 400,
    createdAt: new Date(2023, 11, 31, 23, 59, 58, 987).getTime(),
    updatedAt: new Date(2025, 0, 1).getTime(),
  }
  const early = {
    ...original, id: 'b', createdAt: new Date(2024, 0, 31, 0, 1, 2, 3).getTime(),
    updatedAt: new Date(2024, 0, 31, 9).getTime(),
  }
  const leapDay = { ...original, id: 'c', createdAt: new Date(2024, 1, 29, 12).getTime() }

  it('跨年、跨月移到闰日，保留每条本地时刻和其他字段，按新时间和旧版本递增', () => {
    const other = { ...original, id: 'd' }
    const entries = [late, early, leapDay, other]
    const before = structuredClone(entries)
    const result = batchSetDateInEntries(entries, ['a', 'a', 'b', 'c', 'c', '未知'], '2024-02-29', early.updatedAt)
    const morning = new Date(2024, 1, 29, 0, 1, 2, 3).getTime()
    expect(result.changed).toStrictEqual([
      { ...late, createdAt: new Date(2024, 1, 29, 23, 59, 58, 987).getTime(), updatedAt: late.updatedAt + 1 },
      { ...early, createdAt: morning, updatedAt: morning },
    ])
    expect(result.changed.map(entry => dayKey(entry.createdAt))).toEqual(['2024-02-29', '2024-02-29'])
    expect(result.updatedCount).toBe(2)
    expect(result.skippedCount).toBe(1)
    expect([...result.undo.keys()]).toEqual(['a', 'b'])
    expect(result.next[2]).toBe(leapDay)
    expect(result.next[3]).toBe(other)
    expect(entries).toStrictEqual(before)
  })

  it.each(['', ' 2024-02-29', '2024-2-29', '2024-02-29T12:00', '2025-02-29', '2026-13-01', '2026-04-31'])(
    '拒绝无效日期「%s」', (date) => {
      expect(() => batchSetDateInEntries([early], ['b'], date)).toThrow('请选择有效日期。')
    },
  )

  it('12 月 31 日移到次年 1 月 1 日，保留午夜前的时分秒和毫秒', () => {
    const { changed } = batchSetDateInEntries([late], ['a'], '2024-01-01')
    expect(changed[0]?.createdAt).toBe(new Date(2024, 0, 1, 23, 59, 58, 987).getTime())
  })

  it.each([
    { date: '2026-03-08', month: 2, day: 8, hour: 2 },
    { date: '2026-03-08', month: 2, day: 8, hour: 18 },
    { date: '2026-11-01', month: 10, day: 1, hour: 1 },
    { date: '2026-11-01', month: 10, day: 1, hour: 15 },
  ])('切换日 $date 的 $hour 点按本地时间构造，跳过的时刻自然顺延', ({ date, month, day, hour }) => {
    const entry = { ...early, createdAt: new Date(2026, 0, 2, hour, 35, 42, 501).getTime() }
    const { changed } = batchSetDateInEntries([entry], ['b'], date)
    expect(changed[0]?.createdAt).toBe(new Date(2026, month, day, hour, 35, 42, 501).getTime())
    expect(dayKey(changed[0]!.createdAt)).toBe(date)
  })

  it('从前一天移到切换日，纽约缺失的时刻顺延，重叠时刻取第一次，同日第二次不改写', () => {
    const inNewYork = Intl.DateTimeFormat().resolvedOptions().timeZone === 'America/New_York'
    const spring = { ...original, createdAt: new Date(2026, 2, 7, 2, 35, 42, 501).getTime() }
    const fall = { ...original, createdAt: new Date(2026, 9, 31, 1, 35, 42, 501).getTime() }
    const repeated = {
      ...original, id: 'b',
      createdAt: new Date(inNewYork ? '2026-11-01T01:35:42.501-05:00' : '2026-11-01T01:35:42.501').getTime(),
    }
    const march = batchSetDateInEntries([spring], ['a'], '2026-03-08')
    const november = batchSetDateInEntries([fall, repeated], ['a', 'b'], '2026-11-01')
    const springTime = inNewYork ? '2026-03-08T03:35:42.501-04:00' : '2026-03-08T02:35:42.501'
    const fallTime = inNewYork ? '2026-11-01T01:35:42.501-04:00' : '2026-11-01T01:35:42.501'
    expect(march.changed[0]?.createdAt).toBe(new Date(springTime).getTime())
    expect(november.changed[0]?.createdAt).toBe(new Date(fallTime).getTime())
    expect(november.skippedCount).toBe(1)
    expect(november.next[1]).toBe(repeated)
  })

  it('撤销只恢复时间，保留库中其他字段，跳过带删除标记、已编辑或缺失的记录', () => {
    const entries = [late, early, leapDay, { ...original, id: 'd' }]
    const { next, undo } = batchSetDateInEntries(entries, ['a', 'b', 'c', 'd'], '2026-12-01')
    const edited = { ...next[2]!, updatedAt: next[2]!.updatedAt + 1 }
    const current = [next[0]!, { ...next[1]!, pinned: true }, edited]
    const restored = undoDateInEntries(current, undo)
    expect(restored.writes).toStrictEqual([{ ...early, pinned: true }])
    expect(restored.next).toStrictEqual([next[0], ...restored.writes, edited])
  })
})

describe('editEntry', () => {
  it('修改记录时间保留其他字段，时钟回拨时版本仍递增', () => {
    const entry = { ...original, pinned: true, deleteAfter: 400 }
    expect(editEntry(entry, entry.text, 90, 50)).toStrictEqual({
      ...entry, createdAt: 50, updatedAt: 121,
    })
    expect(entry.createdAt).toBe(100)
  })

  it('未指定时间时保留原始毫秒值', () => {
    const entry = { ...original, createdAt: 1_780_000_012_345 }
    expect(editEntry(entry, '改正文').createdAt).toBe(entry.createdAt)
  })

  it.each([NaN, Infinity, -Infinity])('忽略非有限时间 %s，仍可编辑正文', (createdAt) => {
    expect(editEntry(original, '改正文', 300, createdAt)).toStrictEqual({
      ...original, text: '改正文', tags: [], updatedAt: 300,
    })
  })

  it('keeps the pin when editing text and recalculating tags', () => {
    const pinned = toggleEntryPin(original, 200)
    expect(editEntry(pinned, ' 修复 #BUG ', 300)).toStrictEqual({
      ...original,
      pinned: true,
      text: '修复 #BUG',
      tags: ['bug'],
      updatedAt: 300,
    })
  })
})

describe('sortNewestFirst', () => {
  it('keeps input order for equal capture times regardless of pin or edit time', () => {
    const pinned = toggleEntryPin({ ...original, id: 'b' }, 500)
    const newest = { ...original, id: 'c', createdAt: 200, updatedAt: 200 }
    const list = [original, newest, pinned]
    expect(sortNewestFirst(list)).toEqual([newest, original, pinned])
    expect(list).toEqual([original, newest, pinned])
  })
})
