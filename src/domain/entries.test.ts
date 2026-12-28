import { describe, expect, it } from 'vitest'
import { editEntry, isEntryPinned, sortNewestFirst, toggleEntryPin } from './entries'
import type { Entry } from './types'

const original: Entry = {
  id: 'a',
  text: '登录联调 #api',
  tags: ['api'],
  createdAt: 100,
  updatedAt: 120,
}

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
