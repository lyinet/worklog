import { describe, expect, it } from 'vitest'
import {
  batchSetPinnedInEntries, duplicateEntry, editEntry, isEntryPinned, sortNewestFirst, toggleEntryPin,
} from './entries'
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
