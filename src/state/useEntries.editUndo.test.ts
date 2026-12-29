import { createElement, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Entry } from '../domain/types'
import { MemoryStore, type EntryChanges } from '../storage/types'
import { useEntries, type UseEntries } from './useEntries'

vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof import('react')>()
  return { ...react, useState: vi.fn(react.useState) }
})

const start = new Date(2026, 4, 6, 8, 23, 45, 678).getTime()
const now = new Date(2026, 4, 7, 12).getTime()
const boat: Entry = { id: 'a', text: '纸船 #blue', tags: ['blue'], createdAt: start, updatedAt: start }
const kite: Entry = { id: 'b', text: '风筝', tags: [], createdAt: start + 1, updatedAt: start + 1 }
const draft = '试航 #green'
const conflict = '这条记录已变化，无法撤销'

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(now)
})

afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.mocked(useState).mockReset()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

// 静态渲染只读各次 setState 的结果，操作都通过首次渲染的回调进入同一写队列。
async function setup(first = boat, store = new MemoryStore()) {
  await store.putMany([first, kite])
  const values: unknown[] = []
  let index = 0
  vi.mocked(useState).mockImplementation((initial?: unknown) => {
    const slot = index++
    if (!(slot in values)) values[slot] = typeof initial === 'function' ? initial() : initial
    return [values[slot], (next: unknown) => { values[slot] = next }]
  })
  function view() {
    let result!: UseEntries
    function Probe() {
      result = useEntries(store)
      return null
    }
    index = 0
    renderToStaticMarkup(createElement(Probe))
    return result
  }
  const api = view()
  await api.reload()
  async function saved() {
    return (await store.all()).find(entry => entry.id === boat.id)!
  }
  return { api, view, store, saved }
}

describe('保存和撤销编辑', () => {
  it('跨天后重新排序，撤销恢复原文、标签、秒和毫秒，再按时间降序排列', async () => {
    const { api, view, saved } = await setup()
    expect(await api.update('a', '  ' + draft + '  ', now)).toBe(true)
    expect(view().entries.map(entry => entry.id)).toEqual(['a', 'b'])
    const edited = await saved()
    expect(edited).toMatchObject({ text: draft, tags: ['green'], createdAt: now })
    await api.undoEdit()
    const restored = await saved()
    expect(restored).toStrictEqual({ ...boat, updatedAt: edited.updatedAt + 1 })
    expect(view().entries).toStrictEqual([kite, restored])
    expect(view().pendingEdit).toBeNull()
    expect(view().error).toBeNull()
  })

  it('保存落库后才出现撤销条，计时从完成写入开始', async () => {
    const { api, view, store } = await setup()
    const put = store.put.bind(store)
    let finish!: () => void
    const gate = new Promise<void>(resolve => { finish = resolve })
    const writing = vi.spyOn(store, 'put').mockImplementationOnce(async entry => {
      await gate
      await put(entry)
    })
    const saving = api.update('a', draft)
    await Promise.resolve()
    expect(writing).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(5000)
    expect(view().pendingEdit).toBeNull()
    finish()
    expect(await saving).toBe(true)
    expect(view().pendingEdit).toEqual({ entryId: 'a', deadline: now + 5000 + 12_000 })
  })

  it.each(['未改动', '写入失败'])('%s 不开新窗口，也不替换或延长之前的窗口', async reason => {
    const { api, view, store, saved } = await setup()
    const put = vi.spyOn(store, 'put')
    async function trySave() {
      put.mockClear()
      if (reason === '未改动') {
        expect(await api.update('b', '  风筝\n', kite.createdAt)).toBe(true)
        expect(put).not.toHaveBeenCalled()
      } else {
        put.mockRejectedValueOnce(new Error('保存失败'))
        expect(await api.update('b', '放风筝')).toBe(false)
        expect(view().error).toBe('保存失败')
      }
      expect(view().entries[0]).toEqual(kite)
    }
    await trySave()
    expect(view().pendingEdit).toBeNull()
    await api.update('a', draft)
    const pending = view().pendingEdit
    vi.advanceTimersByTime(3000)
    await trySave()
    expect(view().pendingEdit).toBe(pending)
    await api.undoEdit()
    expect((await saved()).text).toBe(boat.text)
  })

  it.each(['a', 'b'])('第二次编辑 %s 替换第一次，重新计时且仅撤销最后一次', async id => {
    const { api, view, saved, store } = await setup()
    await api.update('a', draft)
    vi.advanceTimersByTime(5000)
    await api.update(id, '新版本')
    vi.advanceTimersByTime(7000)
    expect(view().pendingEdit).toEqual({ entryId: id, deadline: now + 17_000 })
    await api.undoEdit()
    const once = await store.all()
    expect((await saved()).text).toBe(draft)
    expect(once[1]?.text).toBe(kite.text)
    expect(view().pendingEdit).toBeNull()
    await api.undoEdit()
    expect(await store.all()).toStrictEqual(once)
  })

  it('旧按钮的点击排在新编辑后面时不会误撤销新编辑', async () => {
    const { api, view, saved } = await setup()
    await api.update('a', draft)
    await Promise.all([api.update('a', '改航线'), api.undoEdit()])
    expect((await saved()).text).toBe('改航线')
    expect(view().pendingEdit).not.toBeNull()
    await api.undoEdit()
    expect((await saved()).text).toBe(draft)
  })

  it('11999 毫秒时双击只读写一次', async () => {
    const { api, store, view } = await setup()
    await api.update('a', draft)
    vi.advanceTimersByTime(11_999)
    const all = vi.spyOn(store, 'all')
    const put = vi.spyOn(store, 'put')
    await Promise.all([api.undoEdit(), api.undoEdit()])
    expect(all).toHaveBeenCalledOnce()
    expect(put).toHaveBeenCalledExactlyOnceWith({ ...boat, updatedAt: now + 11_999 })
    expect(view().pendingEdit).toBeNull()
  })

  it.each(['正常到期', '后台计时器尚未触发', '排队时到期'])('12000 毫秒时不再读写，%s', async mode => {
    const { api, store, view, saved } = await setup()
    await api.update('a', draft)
    const all = vi.spyOn(store, 'all')
    const queued = mode === '排队时到期' ? api.undoEdit() : undefined
    if (mode === '正常到期') vi.advanceTimersByTime(12_000)
    else vi.setSystemTime(now + 12_000)
    await (queued ?? api.undoEdit())
    expect(all).not.toHaveBeenCalled()
    expect(view().pendingEdit).toBeNull()
    expect((await saved()).text).toBe(draft)
  })

  it.each(['读取', '写入'])('撤销%s失败不更改列表和存储，双击不自动重试，手动重试成功', async stage => {
    const { api, store, view, saved } = await setup()
    await api.update('a', draft, now)
    const edited = await saved()
    const pending = view().pendingEdit
    const cause = new Error(stage + '失败')
    if (stage === '读取') vi.spyOn(store, 'all').mockRejectedValueOnce(cause)
    else vi.spyOn(store, 'put').mockRejectedValueOnce(cause)
    await Promise.all([api.undoEdit(), api.undoEdit()])
    expect(view().error).toBe(cause.message)
    expect(view().entries).toStrictEqual([edited, kite])
    expect(await saved()).toStrictEqual(edited)
    expect(view().pendingEdit).toBe(pending)
    await api.undoEdit()
    expect(view().error).toBeNull()
    expect(view().pendingEdit).toBeNull()
    expect((await saved()).text).toBe(boat.text)
    expect(view().entries).toStrictEqual([kite, await saved()])
  })
})

describe('置顶与编辑撤销', () => {
  it.each([
    ['单条置顶', false, false],
    ['单条取消置顶', true, false],
    ['批量置顶', false, true],
    ['批量取消置顶', true, true],
  ] as const)('%s 只更新可撤销版本，恢复后保留当前置顶状态', async (_, pinned, batch) => {
    const first = pinned ? { ...boat, pinned: true } : boat
    const { api, saved, view } = await setup(first)
    await api.update('a', draft)
    const pending = view().pendingEdit
    vi.advanceTimersByTime(2000)
    if (batch) await api.batchSetPinned(['a', 'b'], !pinned)
    else await api.togglePin('a')
    const latest = await saved()
    expect(latest.pinned).toBe(pinned ? undefined : true)
    expect(view().pendingEdit).toBe(pending)
    await api.undoEdit()
    const restored = await saved()
    expect(restored).toStrictEqual({ ...latest, text: boat.text, tags: boat.tags, updatedAt: latest.updatedAt + 1 })
    expect(view().entries).toContainEqual(restored)
  })

  it('先置顶再批量取消置顶，不能因版本变化拒绝恢复', async () => {
    const { api, saved } = await setup()
    await api.update('a', draft)
    await api.togglePin('a')
    await api.batchSetPinned(['a'], false)
    await api.undoEdit()
    expect(await saved()).toStrictEqual({ ...boat, updatedAt: now + 3 })
  })

  it.each([
    ['单条读取', false, true],
    ['单条写入', false, false],
    ['批量读取', true, true],
    ['批量写入', true, false],
  ] as const)('%s失败保持原有返回约定和可撤销版本', async (_, batch, read) => {
    const { api, store, view, saved } = await setup()
    await api.update('a', draft)
    const edited = await saved()
    const pending = view().pendingEdit
    const cause = new Error('置顶失败')
    if (read) vi.spyOn(store, 'all').mockRejectedValueOnce(cause)
    else if (batch) vi.spyOn(store, 'putMany').mockRejectedValueOnce(cause)
    else vi.spyOn(store, 'put').mockRejectedValueOnce(cause)
    if (batch) await expect(api.batchSetPinned(['a'], true)).rejects.toBe(cause)
    else await expect(api.togglePin('a')).resolves.toBeUndefined()
    expect(view().error).toBe(cause.message)
    expect(view().pendingEdit).toBe(pending)
    expect(view().entries).toStrictEqual([kite, edited])
    expect(await saved()).toStrictEqual(edited)
    await api.undoEdit()
    expect((await saved()).text).toBe(boat.text)
    expect(view().error).toBeNull()
  })

  it.each(['单条', '批量'])('%s置顶从最新版本出发，不会用旧正文掩盖跨页编辑', async mode => {
    const { api, view, saved, store } = await setup()
    await api.update('a', draft)
    const remote = { ...boat, text: '另一页 #blue', updatedAt: now + 10 }
    await store.put(remote)
    if (mode === '单条') await api.togglePin('a')
    else await api.batchSetPinned(['a'], true)
    await api.undoEdit()
    expect(await saved()).toStrictEqual({ ...remote, pinned: true, updatedAt: remote.updatedAt + 1 })
    expect(view().error).toBe(conflict)
  })
})

describe('编辑撤销的冲突检测', () => {
  it.each(['重命名标签', '追加标签', '移动', '删除'])('本页%s后拒绝撤销，保留后续操作', async operation => {
    const { api, view, store } = await setup()
    await api.update('a', draft)
    if (operation === '重命名标签') await api.renameTag('green', 'red')
    if (operation === '追加标签') await api.batchUpdateTag(['a'], 'add', 'red')
    if (operation === '移动') await api.batchSetDate(['a'], '2026-05-08')
    if (operation === '删除') await api.remove('a')
    const after = await store.all()
    const { entries, pendingRemoval, pendingDateChange } = view()
    await api.undoEdit()
    expect(view().error).toBe(conflict)
    expect(view().pendingEdit).toBeNull()
    expect(view().entries).toStrictEqual(entries)
    expect(view().pendingRemoval).toBe(pendingRemoval)
    expect(view().pendingDateChange).toBe(pendingDateChange)
    expect(await store.all()).toStrictEqual(after)
  })

  it.each(['改文', '移动', '同文新版本', '置顶', '标记删除', '物理删除'])('其他页%s后刷新列表，不覆盖也不复活', async operation => {
    const { api, store, view, saved } = await setup()
    await api.update('a', draft)
    const remote = { ...await saved(), updatedAt: now + 1 }
    if (operation === '改文') remote.text = '其他页 #green'
    if (operation === '移动') remote.createdAt = now
    if (operation === '置顶') remote.pinned = true
    if (operation === '标记删除') remote.deleteAfter = now + 5000
    if (operation === '物理删除') await store.delete('a')
    else await store.put(remote)
    const before = await store.all()
    const put = vi.spyOn(store, 'put')
    await api.undoEdit()
    expect(put).not.toHaveBeenCalled()
    expect(await store.all()).toStrictEqual(before)
    expect(view().error).toBe(conflict)
    expect(view().pendingEdit).toBeNull()
    const visible = view().entries.find(entry => entry.id === 'a')
    expect(visible).toStrictEqual(operation.endsWith('删除') ? undefined : remote)
  })

  it.each(['正文不同', '内容相同'])('导入覆盖当前记录（%s）后保留导入版本', async kind => {
    const { api, saved, view } = await setup()
    await api.update('a', draft)
    const backup = { ...await saved(), updatedAt: now + 1 }
    if (kind === '正文不同') backup.text = '备份 #green'
    const result = await api.importBackup({ entries: [backup], invalid: 0 })
    expect(result.undo?.updated.map(pair => pair.after)).toEqual([backup])
    await api.undoEdit()
    expect(view().error).toBe(conflict)
    expect(await saved()).toStrictEqual(backup)
  })

  it('导入后即使撤回导入恢复到相同版本，也不能再撤销之前的编辑', async () => {
    const { api, saved, view } = await setup()
    await api.update('a', draft)
    const edited = await saved()
    const { undo } = await api.importBackup({ entries: [{ ...edited, updatedAt: now + 2 }], invalid: 0 })
    expect(await api.undoImport(undo!)).toMatchObject({ restored: 1 })
    expect(await saved()).toStrictEqual(edited)
    await api.undoEdit()
    expect(await saved()).toStrictEqual(edited)
    expect(view().error).toBe(conflict)
  })

  it('记录导入成功、附带片段写入失败时仍返回记录快照', async () => {
    const { api, saved, view } = await setup()
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => { throw new Error('空间不足') } })
    await api.update('a', draft)
    const imported = { id: 'b', text: '水彩', tags: [], createdAt: start, updatedAt: now }
    const result = await api.importBackup({
      entries: [imported], invalid: 0,
      snippets: [{ id: 's', label: '折纸', body: '叠纸船', createdAt: start, updatedAt: now }],
    })
    expect(result.snippets?.status).toBe('failed')
    expect(result.undo?.updated[0]?.after).toStrictEqual(imported)
    await api.undoEdit()
    expect(view().error).toBeNull()
    expect((await saved()).text).toBe(boat.text)
    expect(view().entries).toContainEqual(imported)
  })

  it('仅其他记录胜出，跳过目标旧备份，新增和更新都不影响撤销', async () => {
    const { api, view, store, saved } = await setup()
    await api.update('a', draft)
    const other = { ...kite, text: '折风筝', updatedAt: now }
    const added = { ...kite, id: 'c' }
    const result = await api.importBackup({ entries: [boat, other, added], invalid: 0 })
    expect(result).toMatchObject({ added: 1, updated: 1, skipped: 1 })
    await api.undoEdit()
    expect(view().error).toBeNull()
    expect((await saved()).text).toBe(boat.text)
    expect(await store.all()).toStrictEqual([await saved(), other, added])
  })

  it('共享库把版本核对和写入交给一个事务，事务内出现新版本时不写入', async () => {
    class SharedStore extends MemoryStore {
      remote?: Entry
      async applyChanges<T extends EntryChanges>(plan: (all: Entry[]) => T): Promise<T> {
        if (this.remote) await super.put(this.remote)
        const result = plan(await super.all())
        if (result.writes.length) await this.putMany(result.writes)
        return result
      }
    }
    const store = new SharedStore()
    const { api, view } = await setup(boat, store)
    const transactions = vi.spyOn(store, 'applyChanges')
    const read = vi.spyOn(store, 'all')
    const write = vi.spyOn(store, 'putMany')
    await api.update('a', draft)
    await api.undoEdit()
    expect(write).toHaveBeenCalledExactlyOnceWith([{ ...boat, updatedAt: now + 1 }])
    await api.update('a', draft)
    store.remote = { ...boat, text: '最新 #blue', updatedAt: now + 10 }
    await api.undoEdit()
    expect(transactions).toHaveBeenCalledTimes(2)
    expect(read).not.toHaveBeenCalled()
    expect(write).toHaveBeenCalledOnce()
    expect(view().error).toBe(conflict)
    expect(view().entries).toContainEqual(store.remote)
  })
})
