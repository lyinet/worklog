import { describe, expect, it } from 'vitest'
import { type Snippet } from '../domain/snippets'
import { loadSnippets, saveSnippets, SNIPPETS_STORAGE_KEY, type SnippetStorage } from './snippets'

class MemoryStorage implements SnippetStorage {
  private readonly values = new Map<string, string>()

  getItem(key: string): string | null {
    return this.values.get(key) ?? null
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value)
  }
}

const values: Snippet[] = [{
  id: 'standup', label: '站会', body: '今天完成了', createdAt: 1, updatedAt: 2,
}]

describe('snippet local storage helper', () => {
  it('用内存 Storage 往返，并使用版本化 key', () => {
    const storage = new MemoryStorage()
    expect(saveSnippets(values, storage)).toBe(true)
    expect(storage.getItem(SNIPPETS_STORAGE_KEY)).toContain('standup')
    expect(loadSnippets(storage)).toEqual(values)
  })

  it('读取或写入抛错时安全回退', () => {
    const throwing: SnippetStorage = {
      getItem: () => { throw new Error('读取失败') },
      setItem: () => { throw new Error('写入失败') },
    }
    expect(loadSnippets(throwing)).toEqual([])
    expect(saveSnippets(values, throwing)).toBe(false)
  })

  it('没有 localStorage 时读取为空，写入返回 false', () => {
    expect(loadSnippets(undefined)).toEqual([])
    expect(saveSnippets(values, undefined)).toBe(false)
  })
})
