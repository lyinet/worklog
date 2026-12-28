import { createElement, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Entry } from '../domain/types'
import { IndexedDBStore } from '../storage/idb'
import { MemoryStore, type EntryStore } from '../storage/types'
import { useEntries, type UseEntries } from './useEntries'

vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof import('react')>()
  return { ...react, useState: vi.fn(react.useState) }
})

const db = vi.hoisted(() => ({ getAll: vi.fn(), clear: vi.fn(), transaction: vi.fn() }))
vi.mock('idb', () => ({ openDB: async () => db }))

const records = ['a', 'b', 'c'].map(id => ({ id, text: id, tags: [], createdAt: 1, updatedAt: 2 }))

function renderEntries(store: EntryStore) {
  let api!: UseEntries
  function Probe() {
    api = useEntries(store)
    return null
  }
  renderToStaticMarkup(createElement(Probe))
  return api
}

async function loadEntries(store: EntryStore) {
  const api = renderEntries(store)
  // 静态渲染不运行 effect，手动加载后通过同一个 writer 执行操作。
  await api.reload()
  return api
}

describe('useEntries 编辑结果', () => {
  it('更新成功返回 true，记录不存在返回 false，写入失败也返回 false', async () => {
    const store = new MemoryStore()
    await store.put(records[0]!)
    const api = await loadEntries(store)

    expect(await api.update('missing', '不存在')).toBe(false)
    expect(await api.update('a', '已保存')).toBe(true)
    vi.spyOn(store, 'put').mockRejectedValueOnce(new Error('写入失败'))
    expect(await api.update('a', '写不进去')).toBe(false)
    expect((await store.all()).find((entry) => entry.id === 'a')?.text).toBe('已保存')
  })

  it('togglePin 仍返回 void', async () => {
    const store = new MemoryStore()
    await store.put(records[0]!)
    const api = await loadEntries(store)

    expect(await api.togglePin('a')).toBeUndefined()
  })
})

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

describe('useEntries 清空撤销', () => {
  const original: Entry[] = [
    { id: 'b', text: '新 #项目', tags: ['项目'], pinned: true, createdAt: 3, updatedAt: 8 },
    { id: 'a', text: '同一时间', tags: [], createdAt: 3, updatedAt: 4 },
    { id: 'c', text: '旧 #甲 #乙', tags: ['甲', '乙'], createdAt: 1, updatedAt: 5 },
  ]

  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.mocked(useState).mockReset()
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  async function setup(entries = original) {
    const store = new MemoryStore()
    await store.putMany(entries)
    return observeStore(store)
  }

  async function observeStore(store: EntryStore) {
    // 静态渲染不重绘。按调用顺序保留 useState 的值，重渲染只读界面状态，
    // 所有操作仍用首次渲染的回调，保证共享同一组 ref 和 writer。
    const values: unknown[] = []
    let index = 0
    vi.mocked(useState).mockImplementation((initial?: unknown) => {
      const slot = index++
      if (!(slot in values)) values[slot] = initial
      return [values[slot], (next: unknown) => { values[slot] = next }]
    })
    const api = await loadEntries(store)
    function view() {
      index = 0
      const { entries, pendingClear, pendingRemoval, error } = renderEntries(store)
      return { entries, pendingClear, pendingRemoval, error }
    }
    return { api, store, view }
  }

  it('只清空可见记录，撤销原样恢复字段和同时间顺序，不恢复之前的待删除记录', async () => {
    const { api, store, view } = await setup([original[2]!, ...original.slice(0, 2)])
    await api.remove('c')
    await api.clearAll()
    expect(await store.all()).toEqual([])
    expect(view()).toStrictEqual({
      entries: [], pendingRemoval: null, error: null,
      pendingClear: { count: 2, deadline: Date.now() + 12_000 },
    })
    await api.undoClear()
    await api.undoRemove()
    expect(view().pendingClear).toBeNull()
    expect(view().entries).toStrictEqual(original.slice(0, 2))
    expect(await store.all()).toStrictEqual(original.slice(0, 2))
  })

  it('排队新增后再撤销，按时间合并全部记录，重复点击只写一次', async () => {
    const { api, store, view } = await setup()
    await api.clearAll()
    const putMany = vi.spyOn(store, 'putMany')
    const [added] = await Promise.all([api.add('刚新增'), api.undoClear(), api.undoClear()])
    expect(added).not.toBeNull()
    expect(putMany).toHaveBeenCalledTimes(1)
    expect(putMany).toHaveBeenCalledWith(original)
    expect(view().entries).toStrictEqual([added, ...original])
    expect(await store.all()).toStrictEqual([added, ...original])
  })

  it('清空后库中已有同 id 时保留现有版本，只写缺少的记录', async () => {
    const { api, store, view } = await setup()
    await api.clearAll()
    const existing = { ...original[2]!, text: '其他页面写入', tags: [] }
    await store.put(existing)
    const putMany = vi.spyOn(store, 'putMany')
    await api.undoClear()
    expect(putMany).toHaveBeenCalledWith(original.slice(0, 2))
    expect(view().entries).toStrictEqual([...original.slice(0, 2), existing])
  })

  it('IndexedDB 在同一事务查重并写回，既不覆盖同 id 记录也不复活墓碑', async () => {
    db.getAll.mockResolvedValueOnce(original)
    const { api, view } = await observeStore(new IndexedDBStore())
    await api.clearAll()
    expect(db.clear).toHaveBeenCalledExactlyOnceWith('entries')
    const existing = { ...original[2]!, text: '导入的版本', tags: [] }
    const tombstone = { ...original[1]!, deleteAfter: Date.now() + 5000 }
    const getAll = vi.fn(async () => [existing, tombstone])
    const put = vi.fn(async (entry: Entry) => entry.id)
    db.transaction.mockReturnValueOnce({ store: { getAll, put }, done: Promise.resolve() })

    await api.undoClear()
    expect(db.transaction).toHaveBeenCalledExactlyOnceWith('entries', 'readwrite')
    expect(getAll).toHaveBeenCalledTimes(1)
    expect(put).toHaveBeenCalledExactlyOnceWith(original[0])
    expect(view().entries).toStrictEqual([original[0], existing])
    expect(view().pendingClear).toBeNull()
  })

  it('撤销清空保留之后新增又删除的记录及其原有 5 秒撤销窗口', async () => {
    const { api, store, view } = await setup()
    await api.clearAll()
    const added = await api.add('清空之后新增')
    expect(added).not.toBeNull()
    await api.remove(added!.id)
    const pending = view().pendingRemoval
    expect(pending?.deadline).toBe(Date.now() + 5000)
    vi.advanceTimersByTime(1000)

    await api.undoClear()
    expect(view().pendingRemoval).toBe(pending)
    expect(view().entries).toStrictEqual(original)
    expect(await store.all()).toStrictEqual([{ ...added, deleteAfter: pending!.deadline }, ...original])
    await api.undoRemove()
    expect(view().pendingRemoval).toBeNull()
    expect(view().entries).toStrictEqual([added, ...original])
    expect(await store.all()).toStrictEqual([added, ...original])
  })

  it('满 12 秒释放快照并隐藏提示，时钟回拨也不能恢复', async () => {
    const { api, store, view } = await setup()
    await api.clearAll()
    vi.advanceTimersByTime(11_999)
    expect(view().pendingClear?.count).toBe(3)
    vi.advanceTimersByTime(1)
    expect(view().pendingClear).toBeNull()
    vi.setSystemTime(Date.now() - 1000)
    const putMany = vi.spyOn(store, 'putMany')
    await api.undoClear()
    expect(putMany).not.toHaveBeenCalled()
    expect(await store.all()).toEqual([])
  })

  it('到期定时器尚未执行时，排队的撤销到达队首已过期也不能写库', async () => {
    const { api, store, view } = await setup()
    await api.clearAll()
    const putMany = vi.spyOn(store, 'putMany')
    const undo = api.undoClear()
    vi.setSystemTime(Date.now() + 12_000)
    await undo
    expect(putMany).not.toHaveBeenCalled()
    expect(view().pendingClear).toBeNull()
    expect(view().entries).toEqual([])
  })

  it('再次清空后，旧窗口到期不影响新窗口，只能撤销最近一次清空', async () => {
    const { api, store, view } = await setup()
    await api.clearAll()
    vi.advanceTimersByTime(5000)
    const added = await api.add('第二次清空')
    await api.clearAll()
    vi.advanceTimersByTime(7000)
    expect(view().pendingClear).toEqual({ count: 1, deadline: Date.now() + 5000 })
    await api.undoClear()
    expect(await store.all()).toStrictEqual([added])
  })

  it('空列表不清库、不开窗口，也不覆盖上一次清空', async () => {
    const { api, store, view } = await setup([])
    const clear = vi.spyOn(store, 'clear')
    await api.clearAll()
    expect(clear).not.toHaveBeenCalled()
    expect(view().pendingClear).toBeNull()
    const added = await api.add('新增')
    await api.clearAll()
    const pending = view().pendingClear
    vi.advanceTimersByTime(1000)
    await api.clearAll()
    expect(clear).toHaveBeenCalledTimes(1)
    expect(view().pendingClear).toBe(pending)
    await api.undoClear()
    expect(await store.all()).toEqual([added])
  })

  it('清空失败回滚列表和待删除窗口，报错且不开清空撤销窗口', async () => {
    const { api, store, view } = await setup()
    await api.remove('b')
    const before = view()
    vi.spyOn(store, 'clear').mockRejectedValueOnce(new Error('清空失败'))
    await api.clearAll()
    expect(view()).toStrictEqual({ ...before, pendingClear: null, error: '清空失败' })
    await api.undoRemove()
    expect(await store.all()).toStrictEqual(original)
  })

  it('写回失败保留新增记录并报错，窗口内重试成功后清除错误和提示', async () => {
    const { api, store, view } = await setup()
    await api.clearAll()
    const added = await api.add('保留')
    vi.spyOn(store, 'putMany').mockRejectedValueOnce(new Error('写回失败'))
    await api.undoClear()
    expect(await store.all()).toStrictEqual([added])
    expect(view()).toMatchObject({ entries: [added], error: '写回失败', pendingClear: { count: 3 } })
    await api.undoClear()
    expect(view()).toStrictEqual({ entries: [added, ...original], pendingRemoval: null, pendingClear: null, error: null })
  })
})
