import { describe, expect, it } from 'vitest'
import { createEntry } from '../domain/entries'
import { MemoryStore } from './types'

describe('MemoryStore.putMany', () => {
  it('空批次不清空已有记录', async () => {
    const store = new MemoryStore()
    const existing = createEntry({ text: '#保留' })
    await store.put(existing)
    await store.putMany([])
    expect(await store.all()).toEqual([existing])
  })

  it('同步写完整批次，同 id 后写覆盖，未涉及的记录和待删除标记不变', async () => {
    const store = new MemoryStore()
    const old = createEntry({ text: '#old' }, 10)
    const hidden = { ...createEntry({ text: '#old' }, 11), deleteAfter: 5000 }
    await store.putMany([old, hidden])
    const next = { ...old, text: '#new', tags: ['new'], updatedAt: 20 }
    const pinned = { ...next, pinned: true, updatedAt: 21 }
    const added = createEntry({ text: '新增' }, 30)
    const writing = store.putMany([next, added, pinned])
    const snapshot = store.all()
    await writing
    expect(await snapshot).toEqual([pinned, hidden, added])
  })

  it('批次读取中途抛错时不保留已处理的前半批', async () => {
    const store = new MemoryStore()
    const original = createEntry({ text: '#old' })
    await store.put(original)
    const invalid = {
      ...original,
      get id(): string { throw new Error('无法读取 id') },
    }
    await expect(store.putMany([{ ...original, pinned: true }, invalid])).rejects.toThrow('无法读取 id')
    expect(await store.all()).toEqual([original])
  })
})
