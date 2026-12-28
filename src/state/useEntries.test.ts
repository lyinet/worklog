import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { MemoryStore } from '../storage/types'
import { useEntries, type UseEntries } from './useEntries'

const records = ['a', 'b', 'c'].map(id => ({ id, text: id, tags: [], createdAt: 1, updatedAt: 2 }))

async function loadEntries(store: MemoryStore) {
  let api!: UseEntries
  function Probe() {
    api = useEntries(store)
    return null
  }
  renderToStaticMarkup(createElement(Probe))
  // 静态渲染不运行 effect，手动加载后通过同一个 writer 执行操作。
  await api.reload()
  return api
}

describe('useEntries 批量删除', () => {
  it('写墓碑失败返回 0，保留原文，下一次操作能读到库中新增的记录', async () => {
    const store = new MemoryStore()
    await store.putMany(records.slice(0, 2))
    const api = await loadEntries(store)
    // 模拟加载后其他页面新增 c，只有重读才能命中。
    await store.put(records[2]!)
    vi.spyOn(store, 'putMany').mockRejectedValueOnce(new Error('写入失败'))
    expect(await api.removeMany(['a', 'b'])).toBe(0)
    expect(await store.all()).toStrictEqual(records)
    expect(await api.removeMany(['a', 'b', 'b', 'c', '未知'])).toBe(3)
    await api.undoRemove()
    expect(await store.all()).toStrictEqual(records)
  })

  it('批量窗口后再单条删除，上一批全部提交，撤销只恢复最后一条', async () => {
    const store = new MemoryStore()
    await store.putMany(records)
    const api = await loadEntries(store)
    expect(await api.removeMany(['a', 'b'])).toBe(2)
    await api.remove('c')
    expect(await store.all()).toStrictEqual([{ ...records[2], deleteAfter: expect.any(Number) }])
    await api.undoRemove()
    expect(await store.all()).toStrictEqual([records[2]])
  })
})
