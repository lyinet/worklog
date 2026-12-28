import { describe, expect, it } from 'vitest'
import {
  CAPTURE_DRAFT_STORAGE_KEY,
  clearCaptureDraft,
  loadCaptureDraft,
  saveCaptureDraft,
  type CaptureDraftStorage,
} from './captureDraft'

function memoryStorage(): CaptureDraftStorage {
  const values = new Map<string, string>()
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  }
}

describe('输入栏草稿存储', () => {
  it('按原文往返，保留首尾空白、换行和连续空格', () => {
    const storage = memoryStorage()
    const text = '  写完  初稿\n核对 #工作  '
    expect(loadCaptureDraft(storage)).toBe('')
    expect(saveCaptureDraft(text, storage)).toBe(true)
    expect(storage.getItem('worklog.captureDraft.v1')).toBe(text)
    expect(loadCaptureDraft(storage)).toBe(text)
  })

  it('写入空白和显式清除都会删除键', () => {
    const storage = memoryStorage()
    saveCaptureDraft('待提交', storage)
    expect(saveCaptureDraft(' \n\t ', storage)).toBe(true)
    expect(storage.getItem(CAPTURE_DRAFT_STORAGE_KEY)).toBeNull()
    saveCaptureDraft('再记一笔', storage)
    expect(clearCaptureDraft(storage)).toBe(true)
    expect(storage.getItem(CAPTURE_DRAFT_STORAGE_KEY)).toBeNull()
  })

  it('空白或非字符串值按无草稿处理', () => {
    const storage = memoryStorage()
    storage.setItem(CAPTURE_DRAFT_STORAGE_KEY, ' \t ')
    expect(loadCaptureDraft(storage)).toBe('')
    expect(loadCaptureDraft({ ...storage, getItem: () => 42 as unknown as string })).toBe('')
  })

  it('读取、写入和删除抛错时安全回退', () => {
    const fail = () => { throw new Error('存储不可用') }
    const storage = { getItem: fail, setItem: fail, removeItem: fail }
    expect(loadCaptureDraft(storage)).toBe('')
    expect(saveCaptureDraft('待提交', storage)).toBe(false)
    expect(saveCaptureDraft('', storage)).toBe(false)
    expect(clearCaptureDraft(storage)).toBe(false)
  })

  it('访问 localStorage 本身抛错时安全回退', () => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() { throw new Error('禁止访问本地存储') },
    })
    try {
      expect(loadCaptureDraft()).toBe('')
      expect(saveCaptureDraft('待提交')).toBe(false)
      expect(clearCaptureDraft()).toBe(false)
    } finally {
      if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor)
      else Reflect.deleteProperty(globalThis, 'localStorage')
    }
  })
})
