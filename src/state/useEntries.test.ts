import { createElement, useEffect, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Entry } from '../domain/types'
import { DAY_NOTES_STORAGE_KEY, loadDayNotes, saveDayNotes } from '../storage/dayNotes'
import { IndexedDBStore } from '../storage/idb'
import { MemoryStore, type EntryStore } from '../storage/types'
import { CLEAR_UNDO_WINDOW_MS, useEntries, type UseEntries } from './useEntries'

vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof import('react')>()
  return { ...react, useState: vi.fn(react.useState), useEffect: vi.fn(react.useEffect) }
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

describe('useEntries.readSavedEntry', () => {
  it('等候本页已排队的编辑，随后也能读到其他页面保存的版本', async () => {
    const store = new MemoryStore()
    await store.put(records[0]!)
    const api = await loadEntries(store)
    const editing = api.update('a', '本页更新')
    const reading = api.readSavedEntry('a')
    expect(await editing).toBe(true)
    expect((await reading)?.text).toBe('本页更新')
    const latest = { ...records[0]!, text: '另一页更新', updatedAt: 9, pinned: true }
    await store.put(latest)
    expect(await api.readSavedEntry('a')).toStrictEqual(latest)
    expect(await store.all()).toStrictEqual([latest])
  })

  it('读取失败不回退到内存，带删除标记或已彻底删除时都不提供正文', async () => {
    const store = new MemoryStore()
    await store.put(records[0]!)
    const api = await loadEntries(store)
    vi.spyOn(store, 'all').mockRejectedValueOnce(new Error('读取失败'))
    await expect(api.readSavedEntry('a')).rejects.toThrow('读取失败')
    await store.put({ ...records[0]!, deleteAfter: 0 })
    expect(await api.readSavedEntry('a')).toBeNull()
    await store.delete('a')
    expect(await api.readSavedEntry('a')).toBeNull()
  })
})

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

describe('useEntries 批量改日期和清空撤销', () => {
  const original: Entry[] = [
    { id: 'b', text: '新 #项目', tags: ['项目'], pinned: true, createdAt: 3, updatedAt: 8 },
    { id: 'a', text: '同一时间', tags: [], createdAt: 3, updatedAt: 4 },
    { id: 'c', text: '旧 #甲 #乙', tags: ['甲', '乙'], createdAt: 1, updatedAt: 5 },
  ]

  beforeEach(() => {
    vi.useFakeTimers()
    db.transaction.mockClear()
  })

  afterEach(() => {
    vi.mocked(useState).mockReset()
    vi.mocked(useEffect).mockClear()
    vi.unstubAllGlobals()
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
      if (!(slot in values)) values[slot] = typeof initial === 'function' ? initial() : initial
      return [values[slot], (next: unknown) => { values[slot] = next }]
    })
    const api = await loadEntries(store)
    function view() {
      index = 0
      const { entries, pendingClear, pendingDateChange, pendingRemoval, error } = renderEntries(store)
      return { entries, pendingClear, pendingDateChange, pendingRemoval, error }
    }
    function noteView() {
      index = 0
      const { dayNotes, dayNotesUnsaved } = renderEntries(store)
      return { dayNotes, dayNotesUnsaved }
    }
    return { api, store, view, noteView }
  }

  describe('每日备注会话和清空撤销', () => {
    const first = { day: '2026-12-27', text: '出差', updatedAt: 10 }
    const second = { day: '2026-12-28', text: '发版', updatedAt: 20 }

    function stubNotes() {
      let raw: string | null = null
      const storage = {
        getItem: vi.fn((key: string) => key === DAY_NOTES_STORAGE_KEY ? raw : null),
        setItem: vi.fn((key: string, value: string) => {
          if (key === DAY_NOTES_STORAGE_KEY) raw = value
        }),
      }
      vi.stubGlobal('localStorage', storage)
      saveDayNotes([first, second])
      return storage
    }

    it('普通编辑读存储失败时仍用会话值尝试保存', async () => {
      const storage = stubNotes()
      const { api, noteView } = await setup()
      storage.setItem.mockClear()
      storage.getItem.mockImplementationOnce(() => { throw new Error('暂时读不到') })
      expect(api.saveDayNote(second.day, '修订')).toBeNull()
      expect(storage.setItem).toHaveBeenCalledTimes(1)
      const expected = [first, { ...second, text: '修订', updatedAt: Date.now() }]
      expect(loadDayNotes()).toEqual(expected)
      expect(noteView()).toEqual({ dayNotes: expected, dayNotesUnsaved: false })
    })

    it('绕过表单直接调用复制也拒绝无效输入，不覆盖来源或清空目标', async () => {
      const storage = stubNotes()
      const { api, noteView } = await setup()
      storage.setItem.mockClear()
      expect(api.copyDayNote(first.day, first.day, '改写', first)).toBe('目标日期不能与来源日期相同。')
      expect(api.copyDayNote(first.day, '2026-02-30', '计划', null)).toBe('请选择有效日期。')
      expect(api.copyDayNote(first.day, second.day, '\n　', second)).toBe('请输入备注。')
      expect(api.copyDayNote(first.day, second.day, '🚀'.repeat(201), second)).toBe('备注最多 200 个字。')
      expect(storage.setItem).not.toHaveBeenCalled()
      expect(noteView()).toEqual({ dayNotes: [first, second], dayNotesUnsaved: false })
    })

    it('复制确认绑定日期和版本，原文相同也不能沿用其他日期或旧版本的确认', async () => {
      const storage = stubNotes()
      const { api } = await setup()
      storage.setItem.mockClear()
      for (const expected of [{ ...second, day: first.day }, { ...second, updatedAt: 19 }]) {
        expect(api.copyDayNote(first.day, second.day, first.text, expected)).toEqual({ existing: second })
      }
      expect(storage.setItem).not.toHaveBeenCalled()
      expect(api.copyDayNote(first.day, second.day, first.text, second)).toBeNull()
      expect(loadDayNotes()).toEqual([first, { ...second, text: first.text, updatedAt: Date.now() }])
    })

    it('编辑写入失败后，复制的来源和冲突确认均优先使用会话，成功后才恢复读取存储', async () => {
      const storage = stubNotes()
      const { api, noteView } = await setup()
      storage.setItem.mockImplementationOnce(() => { throw new Error('空间不足') })
      api.saveDayNote(second.day, '会话版本')
      const edited = { ...second, text: '会话版本', updatedAt: Date.now() }
      storage.getItem.mockClear()
      expect(api.readDayNoteCopySource(second.day)).toBe(edited.text)
      expect(api.copyDayNote(first.day, second.day, first.text, second)).toEqual({ existing: edited })
      expect(api.copyDayNote(second.day, '2026-12-29', edited.text, null)).toBeNull()
      expect(storage.getItem).not.toHaveBeenCalled()
      expect(noteView().dayNotesUnsaved).toBe(false)
      expect(api.readDayNoteCopySource(second.day)).toBe(edited.text)
      expect(storage.getItem).toHaveBeenCalledTimes(1)
      expect(loadDayNotes()).toEqual([first, edited, { ...edited, day: '2026-12-29' }])
    })

    it('超长不写；写入失败保留会话修改，继续编辑时不会读取旧值覆盖', async () => {
      const storage = stubNotes()
      const { api, noteView, view } = await setup()
      storage.setItem.mockClear()
      expect(api.saveDayNote(second.day, '🚀'.repeat(201))).toBe('备注最多 200 个字。')
      expect(storage.setItem).not.toHaveBeenCalled()
      storage.setItem.mockImplementationOnce(() => { throw new Error('空间不足') })
      expect(api.saveDayNote(second.day, '  会话\n修改  ')).toBeNull()
      const edited = { ...second, text: '会话\n修改', updatedAt: Date.now() }
      expect(noteView()).toEqual({ dayNotes: [first, edited], dayNotesUnsaved: true })
      expect(loadDayNotes()).toEqual([first, second])
      expect(api.saveDayNote(first.day, '\n ')).toBeNull()
      expect(noteView()).toEqual({ dayNotes: [edited], dayNotesUnsaved: false })
      expect(loadDayNotes()).toEqual([edited])
      expect(view().entries).toEqual(original)
    })

    it('确认导入和撤回同步更新会话；撤回不覆盖之后未写入成功的备注', async () => {
      const storage = stubNotes()
      const { api, noteView } = await setup()
      const incoming = { ...second, text: '备份', updatedAt: 21 }
      const parsed = { entries: [], invalid: 0, dayNotes: [incoming] }
      const result = await api.importBackup(parsed)
      expect(noteView().dayNotes).toEqual([first, incoming])
      await api.undoImport(result.undo!)
      expect(noteView().dayNotes).toEqual([first, second])
      const again = await api.importBackup(parsed)
      storage.setItem.mockImplementationOnce(() => { throw new Error('不可用') })
      api.saveDayNote(second.day, '会话新内容')
      expect(await api.undoImport(again.undo!)).toMatchObject({ dayNotes: 'skipped' })
      expect(noteView().dayNotes[1]?.text).toBe('会话新内容')
      expect(noteView().dayNotesUnsaved).toBe(true)
    })

    it('清空与撤销同时处理记录和全部备注，清空后新写的日期优先，不比较更新时间', async () => {
      stubNotes()
      const { api, view, noteView } = await setup()
      expect(await api.clearAll()).toBe(true)
      expect(view().pendingClear).toMatchObject({ count: original.length, noteCount: 2 })
      expect(noteView().dayNotes).toEqual([])
      expect(loadDayNotes()).toEqual([])
      const edited = { ...second, text: '清空后重写', updatedAt: 1 }
      const added = { ...first, day: '2026-12-29' }
      saveDayNotes([edited, added])
      await api.undoClear()
      expect(view().entries).toStrictEqual(original)
      expect(noteView().dayNotes).toEqual([edited, added, first])
      expect(loadDayNotes()).toEqual([edited, added, first])
    })

    it('没有记录仍可清空及撤销备注，窗口过期后不再恢复', async () => {
      stubNotes()
      const { api, view, noteView } = await setup([])
      expect(await api.clearAll()).toBe(true)
      expect(view().pendingClear).toMatchObject({ count: 0, noteCount: 2 })
      expect(loadDayNotes()).toEqual([])
      await api.undoClear()
      expect(noteView().dayNotes).toEqual([first, second])
      expect(loadDayNotes()).toEqual([first, second])
      await api.clearAll()
      vi.advanceTimersByTime(CLEAR_UNDO_WINDOW_MS)
      await api.undoClear()
      expect(noteView().dayNotes).toEqual([])
      expect(loadDayNotes()).toEqual([])
    })

    it('清库失败不动备注；撤销记录写回失败时等重试成功才恢复备注', async () => {
      stubNotes()
      const { api, store, noteView } = await setup()
      vi.spyOn(store, 'clear').mockRejectedValueOnce(new Error('清空失败'))
      expect(await api.clearAll()).toBe(false)
      expect(loadDayNotes()).toEqual([first, second])
      await api.clearAll()
      vi.spyOn(store, 'putMany').mockRejectedValueOnce(new Error('写回失败'))
      await api.undoClear()
      expect(noteView().dayNotes).toEqual([])
      await api.undoClear()
      expect(noteView().dayNotes).toEqual([first, second])
      expect(loadDayNotes()).toEqual([first, second])
    })
  })

  describe('批量改日期', () => {
    const target = '2026-12-01'
    const fixtures = [
      { ...original[0]!, createdAt: new Date(2026, 11, 1, 12).getTime() },
      { ...original[1]!, createdAt: new Date(2026, 10, 30, 8, 2, 33, 456).getTime() },
      { ...original[2]!, createdAt: new Date(2025, 11, 31, 18, 4, 55, 678).getTime() },
    ].map(entry => ({ ...entry, updatedAt: entry.createdAt + 100 }))

    it('仅一次写入实际移动的记录，重读后按新时间排序，重复撤销只原样写回一次', async () => {
      const { api, store, view } = await setup(fixtures)
      const putMany = vi.spyOn(store, 'putMany')
      const result = await api.batchSetDate(['a', 'b', 'c', 'a'], target)
      const [same, morning, evening] = await store.all()
      expect(result).toEqual({
        updatedCount: 2, skippedCount: 1,
        movedVersions: new Map([['a', morning!.updatedAt], ['c', evening!.updatedAt]]),
      })
      expect(same).toStrictEqual(fixtures[0])
      expect(morning?.createdAt).toBe(new Date(2026, 11, 1, 8, 2, 33, 456).getTime())
      expect(evening?.createdAt).toBe(new Date(2026, 11, 1, 18, 4, 55, 678).getTime())
      expect(putMany).toHaveBeenCalledExactlyOnceWith([morning, evening])
      expect(view().entries).toStrictEqual([evening, same, morning])
      expect(view().pendingDateChange).toStrictEqual({
        count: 2, targetDate: target, deadline: Date.now() + CLEAR_UNDO_WINDOW_MS,
      })
      await api.reload()
      expect(view().entries).toStrictEqual([evening, same, morning])
      putMany.mockClear()
      await Promise.all([api.undoDateChange(), api.undoDateChange()])
      expect(putMany).toHaveBeenCalledExactlyOnceWith(fixtures.slice(1))
      expect(await store.all()).toStrictEqual(fixtures)
      expect(view().entries).toStrictEqual(fixtures)
      expect(view().pendingDateChange).toBeNull()
    })

    it('无效日期和全部同日不写库、不开窗口，不改变时间和版本', async () => {
      const { api, store, view } = await setup(fixtures)
      const before = view()
      const putMany = vi.spyOn(store, 'putMany')
      for (const date of ['', '2025-02-29', '2026-13-01', '2026-1-1']) {
        await expect(api.batchSetDate(['a'], date)).rejects.toThrow('请选择有效日期。')
      }
      expect(await api.batchSetDate(['b', 'b'], target)).toEqual({
        updatedCount: 0, skippedCount: 1, movedVersions: new Map(),
      })
      expect(putMany).not.toHaveBeenCalled()
      expect(view()).toStrictEqual(before)
      expect(await store.all()).toStrictEqual(fixtures)
    })

    it('改日期写入失败时不发布新列表，后续重试读到原版本，撤销失败也可重试', async () => {
      const { api, store, view } = await setup(fixtures)
      const before = view()
      const putMany = vi.spyOn(store, 'putMany').mockRejectedValueOnce(new Error('改日期失败'))
      await expect(api.batchSetDate(['a', 'c'], target)).rejects.toThrow('改日期失败')
      expect(view()).toStrictEqual({ ...before, error: '改日期失败' })
      expect(await store.all()).toStrictEqual(fixtures)
      expect((await api.batchSetDate(['a', 'c'], target)).updatedCount).toBe(2)
      const moved = view()
      expect(moved.error).toBeNull()
      putMany.mockRejectedValueOnce(new Error('撤销失败'))
      await api.undoDateChange()
      expect(view()).toStrictEqual({ ...moved, error: '撤销失败' })
      await api.undoDateChange()
      expect(view()).toStrictEqual(before)
      expect(await store.all()).toStrictEqual(fixtures)
    })

    it('串行执行改日期、编辑和删除，撤销跳过编辑和墓碑，保留删除撤销窗口', async () => {
      const { api, store, view } = await setup(fixtures)
      await Promise.all([
        api.batchSetDate(['a', 'b', 'c'], '2024-02-29'),
        api.update('a', '后续编辑'),
        api.remove('c'),
      ])
      const pending = view().pendingRemoval
      expect(pending?.entry.id).toBe('c')
      const [, edited, deleted] = await store.all()
      expect(edited?.text).toBe('后续编辑')
      expect(edited?.createdAt).toBe(new Date(2024, 1, 29, 8, 2, 33, 456).getTime())
      expect(deleted?.deleteAfter).toBe(pending?.deadline)
      const putMany = vi.spyOn(store, 'putMany')
      await api.undoDateChange()
      expect(putMany).toHaveBeenCalledExactlyOnceWith([fixtures[0]])
      expect(await store.all()).toStrictEqual([fixtures[0], edited, deleted])
      expect(view().entries).toStrictEqual([fixtures[0], edited])
      expect(view().pendingRemoval).toBe(pending)
      await api.undoRemove()
      expect(view().entries).toStrictEqual([fixtures[0], pending!.entry, edited])
    })

    it('MemoryStore 撤销重读时所有记录均已修改、标记删除或物理删除，不写空批次', async () => {
      const { api, store, view } = await setup(fixtures)
      await api.batchSetDate(['a', 'b', 'c'], '2024-02-29')
      const [b, a] = await store.all()
      const edited = { ...b!, text: '后来改过', updatedAt: b!.updatedAt + 1 }
      const tombstone = { ...a!, deleteAfter: Date.now() + 5000 }
      await store.putMany([edited, tombstone])
      await store.delete('c')
      const putMany = vi.spyOn(store, 'putMany')
      await api.undoDateChange()
      expect(putMany).not.toHaveBeenCalled()
      expect(await store.all()).toStrictEqual([edited, tombstone])
      expect(view().entries).toStrictEqual([edited])
      expect(view().pendingDateChange).toBeNull()
    })

    it('IndexedDB 撤销在同一事务重读并核对版本，不覆盖其他页面的修改或复活已删记录', async () => {
      db.getAll.mockResolvedValueOnce(fixtures)
      const { api, view } = await observeStore(new IndexedDBStore())
      const putBatch = vi.fn(async (entry: Entry) => entry.id)
      db.transaction.mockReturnValueOnce({ store: { put: putBatch }, done: Promise.resolve() })
      await api.batchSetDate(['a', 'b', 'c'], '2024-02-29')
      expect(putBatch).toHaveBeenCalledTimes(3)
      const [moved, , morning] = view().entries
      const edited = { ...morning!, text: '其他页面修改', updatedAt: morning!.updatedAt + 1 }
      const getAll = vi.fn(async () => [moved!, edited])
      const put = vi.fn(async (entry: Entry) => entry.id)
      db.transaction.mockReturnValueOnce({ store: { getAll, put }, done: Promise.resolve() })
      await api.undoDateChange()
      expect(db.transaction).toHaveBeenCalledTimes(2)
      expect(db.transaction).toHaveBeenLastCalledWith('entries', 'readwrite')
      expect(getAll).toHaveBeenCalledTimes(1)
      expect(put).toHaveBeenCalledExactlyOnceWith(fixtures[2])
      expect(view().entries).toStrictEqual([fixtures[2], edited])
    })

    it.each([true, false])('到期后不再撤销，定时器已触发 %s', async (fired) => {
      const { api, store, view } = await setup(fixtures)
      await api.batchSetDate(['a'], target)
      const moved = await store.all()
      const putMany = vi.spyOn(store, 'putMany')
      if (fired) {
        vi.advanceTimersByTime(CLEAR_UNDO_WINDOW_MS)
        expect(view().pendingDateChange).toBeNull()
        vi.setSystemTime(Date.now() - 1000)
        await api.undoDateChange()
      } else {
        const queued = api.undoDateChange()
        vi.setSystemTime(Date.now() + CLEAR_UNDO_WINDOW_MS)
        await queued
      }
      expect(putMany).not.toHaveBeenCalled()
      expect(await store.all()).toStrictEqual(moved)
      expect(view().pendingDateChange).toBeNull()
    })

    it('后一批写入失败不替换前一批的撤销窗口', async () => {
      const { api, store, view } = await setup(fixtures)
      await api.batchSetDate(['a'], target)
      const previous = view().pendingDateChange
      vi.spyOn(store, 'putMany').mockRejectedValueOnce(new Error('写入失败'))
      await expect(api.batchSetDate(['c'], target)).rejects.toThrow('写入失败')
      expect(view().pendingDateChange).toBe(previous)
      await api.undoDateChange()
      expect(await store.all()).toStrictEqual(fixtures)
      expect(view().error).toBeNull()
    })

    it('只替换成功移动的窗口，旧的点击或定时器不能撤销新一批', async () => {
      const { api, store, view } = await setup(fixtures)
      await api.batchSetDate(['a'], target)
      const first = await store.all()
      const previous = view().pendingDateChange
      vi.advanceTimersByTime(5000)
      await api.batchSetDate(['a'], target)
      expect(view().pendingDateChange).toBe(previous)
      await Promise.all([api.batchSetDate(['a'], '2027-01-01'), api.undoDateChange()])
      vi.advanceTimersByTime(CLEAR_UNDO_WINDOW_MS - 5000)
      expect(view().pendingDateChange?.targetDate).toBe('2027-01-01')
      await api.undoDateChange()
      expect(await store.all()).toStrictEqual(first)
    })

    it('改日期和清空的窗口独立，先撤销清空后仍可恢复日期', async () => {
      const { api, store, view } = await setup(fixtures)
      await api.batchSetDate(['a'], target)
      const pending = view().pendingDateChange
      await api.clearAll()
      expect(view().pendingClear?.count).toBe(3)
      expect(view().pendingDateChange).toBe(pending)
      await api.undoClear()
      expect(view().pendingDateChange).toBe(pending)
      await api.undoDateChange()
      expect(await store.all()).toStrictEqual(fixtures)
    })
  })

  it('卸载同时释放清空和改日期的定时器与快照，已经排队的撤销也不写库', async () => {
    const effects = vi.mocked(useEffect).mockClear()
    const { api, store } = await setup()
    // 静态渲染不执行 effect，只模拟空依赖的挂载和卸载。
    const cleanups = effects.mock.calls
      .filter(([, deps]) => deps?.length === 0)
      .map(([effect]) => effect())
    const timers = vi.getTimerCount()
    await api.batchSetDate(['a'], '2026-12-01')
    await api.clearAll()
    expect(vi.getTimerCount()).toBe(timers + 2)
    const all = vi.spyOn(store, 'all')
    const queued = Promise.all([api.undoClear(), api.undoDateChange()])
    for (const cleanup of cleanups) if (cleanup) cleanup()
    expect(vi.getTimerCount()).toBe(timers)
    await queued
    expect(all).not.toHaveBeenCalled()
    expect(await store.all()).toEqual([])
  })

  it('只清空可见记录，撤销原样恢复字段和同时间顺序，不恢复之前的待删除记录', async () => {
    const { api, store, view } = await setup([original[2]!, ...original.slice(0, 2)])
    await api.remove('c')
    await api.clearAll()
    expect(await store.all()).toEqual([])
    expect(view()).toStrictEqual({
      entries: [], pendingRemoval: null, pendingDateChange: null, error: null,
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
    expect(view()).toStrictEqual({
      entries: [added, ...original], pendingRemoval: null, pendingClear: null, pendingDateChange: null, error: null,
    })
  })
})
