import { describe, expect, it } from 'vitest'
import { duplicateEntry, editEntry, isEntryPinned, sortNewestFirst, toggleEntryPin } from './entries'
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

describe('editEntry', () => {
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
