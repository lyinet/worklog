import { describe, expect, it } from 'vitest'
import {
  clearEditDraft,
  EDIT_DRAFT_STORAGE_KEY,
  loadEditDraft,
  saveEditDraft,
  type EditDraftStorage,
} from './editDraft'

function memoryStorage(): EditDraftStorage {
  const values = new Map<string, string>()
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  }
}

describe('编辑草稿存储', () => {
  it('读回修改过的记录时间，精确到毫秒', () => {
    const storage = memoryStorage()
    const draft = { entryId: 'entry-1', text: '原文', createdAt: 1_780_000_012_345 }
    expect(saveEditDraft(draft, storage)).toBe(true)
    expect(loadEditDraft(storage)).toStrictEqual(draft)
  })

  it('兼容旧草稿，时间字段无效时也保留正文', () => {
    const storage = memoryStorage()
    const draft = { entryId: 'entry-1', text: '修改' }
    storage.setItem(EDIT_DRAFT_STORAGE_KEY, JSON.stringify(draft))
    expect(loadEditDraft(storage)).toStrictEqual(draft)
    storage.setItem(EDIT_DRAFT_STORAGE_KEY, JSON.stringify({ ...draft, createdAt: '错误' }))
    expect(loadEditDraft(storage)).toStrictEqual(draft)
  })

  it('按原文保存和读回，保留换行与空格', () => {
    const storage = memoryStorage()
    const draft = { entryId: 'entry-1', text: '  第一行  \r\n第二行  ' }

    expect(saveEditDraft(draft, storage)).toBe(true)
    expect(JSON.parse(storage.getItem(EDIT_DRAFT_STORAGE_KEY)!)).toEqual(draft)
    expect(loadEditDraft(storage)).toEqual(draft)
  })

  it('清除会删除编辑草稿键', () => {
    const storage = memoryStorage()
    saveEditDraft({ entryId: 'entry-1', text: '修改' }, storage)

    expect(clearEditDraft(storage)).toBe(true)
    expect(storage.getItem(EDIT_DRAFT_STORAGE_KEY)).toBeNull()
    expect(loadEditDraft(storage)).toBeNull()
  })

  it('保存另一条记录会覆盖旧草稿，且不触碰输入栏草稿键', () => {
    const storage = memoryStorage()
    storage.setItem('worklog.captureDraft.v1', '输入栏内容')
    saveEditDraft({ entryId: 'entry-1', text: '旧修改' }, storage)

    expect(saveEditDraft({ entryId: 'entry-2', text: '新修改' }, storage)).toBe(true)
    expect(loadEditDraft(storage)).toEqual({ entryId: 'entry-2', text: '新修改' })
    expect(storage.getItem('worklog.captureDraft.v1')).toBe('输入栏内容')
  })

  it('没有值、损坏 JSON、对象字段缺失或类型错误都按无草稿处理', () => {
    const storage = memoryStorage()
    const invalid = [
      '{', 'null', '[]', '{}',
      JSON.stringify({ entryId: '', text: '修改' }),
      JSON.stringify({ entryId: '  ', text: '修改' }),
      JSON.stringify({ entryId: 'entry-1' }),
      JSON.stringify({ entryId: 'entry-1', text: 1 }),
    ]

    expect(loadEditDraft(storage)).toBeNull()
    for (const value of invalid) {
      storage.setItem(EDIT_DRAFT_STORAGE_KEY, value)
      expect(loadEditDraft(storage)).toBeNull()
    }
  })

  it('读取、写入和删除抛错时都不抛出', () => {
    const fail = () => { throw new Error('存储不可用') }
    const storage = { getItem: fail, setItem: fail, removeItem: fail }
    const draft = { entryId: 'entry-1', text: '修改' }

    expect(() => loadEditDraft(storage)).not.toThrow()
    expect(loadEditDraft(storage)).toBeNull()
    expect(() => saveEditDraft(draft, storage)).not.toThrow()
    expect(saveEditDraft(draft, storage)).toBe(false)
    expect(() => clearEditDraft(storage)).not.toThrow()
    expect(clearEditDraft(storage)).toBe(false)
  })

  it('访问 localStorage 本身抛错时安全回退', () => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() { throw new Error('禁止访问本地存储') },
    })
    try {
      const draft = { entryId: 'entry-1', text: '修改' }
      expect(loadEditDraft()).toBeNull()
      expect(saveEditDraft(draft)).toBe(false)
      expect(clearEditDraft()).toBe(false)
    } finally {
      if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor)
      else Reflect.deleteProperty(globalThis, 'localStorage')
    }
  })
})
