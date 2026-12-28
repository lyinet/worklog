import { describe, expect, it, vi } from 'vitest'
import { editEntry, toggleEntryPin } from '../domain/entries'
import { toJSON } from '../domain/export'
import type { FilterPreset } from '../domain/filterPresets'
import { moveSnippet } from '../domain/snippets'
import type { Entry } from '../domain/types'
import { DAY_NOTES_STORAGE_KEY, loadDayNotes, saveDayNotes } from '../storage/dayNotes'
import { FILTER_PRESETS_STORAGE_KEY, loadFilterPresets, saveFilterPresets } from '../storage/filterPresets'
import { loadSnippets, saveSnippets, SNIPPETS_STORAGE_KEY } from '../storage/snippets'
import { MemoryStore } from '../storage/types'
import { applyBackup, applyParsedBackup, IMPORT_UNDO_WINDOW_MS, previewBackup, undoBackup } from './importBackup'
import { scheduleImportExpiry, scheduleUndoResultExpiry } from './useImportUndo'

const at = Date.now() - 120_000

function makeEntry(id: string, text: string, updatedAt = at): Entry {
  return { id, text, tags: [], createdAt: updatedAt - 60_000, updatedAt }
}

function backup(entries: unknown[]): string {
  return JSON.stringify({ version: 1, entries })
}

async function run(store: MemoryStore, text: string, pendingId: string | null = null) {
  return applyBackup(store, text, pendingId)
}

describe('previewBackup / applyParsedBackup', () => {
  it('预览、导入和撤回都保护批量窗口中的所有 id，即使库中没有墓碑', async () => {
    const store = new MemoryStore()
    const ids = ['a', 'b']
    const records = ids.map(id => makeEntry(id, '待删除'))
    const text = backup(records)
    const { parsed, diff } = await previewBackup(store, text, ids)
    expect(diff).toMatchObject({ added: 0, blocked: 2 })
    expect(await applyParsedBackup(store, parsed, ids)).toEqual({ added: 0, updated: 0, skipped: 2 })
    expect(await store.all()).toEqual([])

    const { undo } = await applyParsedBackup(store, parsed, null)
    expect(await undoBackup(store, undo, ids)).toEqual({
      removed: 0, restored: 0, skippedModified: 2, keptEntryIds: ids,
    })
    expect(await store.all()).toStrictEqual(records)
  })

  it('预览只读，包含墓碑，取消时无需回滚', async () => {
    const store = new MemoryStore()
    const old = makeEntry('a', '本机')
    const deleted = { ...makeEntry('b', '墓碑'), deleteAfter: at }
    await store.putMany([old, deleted])
    const before = await store.all()
    const put = vi.spyOn(store, 'put')
    const incoming = [makeEntry('a', '新版', at + 1), makeEntry('b', '新版', at + 1), makeEntry('c', '新')]
    const { diff, parsed } = await previewBackup(store, backup([...incoming, null]), null)
    expect(parsed).toEqual({ entries: incoming, invalid: 1 })
    expect(diff).toMatchObject({ added: 1, updated: 1, blocked: 1, invalid: 1, skipped: 2 })
    expect(put).not.toHaveBeenCalled()
    expect(await store.all()).toEqual(before)
  })

  it.each([
    ['{oops', /JSON 解析失败/],
    ['{"version":2,"entries":[]}', /version 必须是 1/],
    ['{"version":1,"entries":{}}', /entries 应该是数组/],
  ] as const)('预览无效备份 %s 时沿用解析错误，不访问库', async (text, message) => {
    const store = new MemoryStore()
    await store.put(makeEntry('a', '已有记录'))
    const before = structuredClone(await store.all())
    const all = vi.spyOn(store, 'all')
    await expect(previewBackup(store, text, null)).rejects.toThrow(message)
    expect(all).not.toHaveBeenCalled()
    expect(await store.all()).toEqual(before)
  })

  it.each([
    { name: '空备份', empty: true, unchanged: 0, localOnly: 2 },
    { name: '全部相同', empty: false, unchanged: 2, localOnly: 0 },
  ])('$name 时确认不写库', async ({ empty, unchanged, localOnly }) => {
    const store = new MemoryStore()
    const visible = [makeEntry('a', '第一条'), { ...makeEntry('b', '第二条'), pinned: true }]
    await store.putMany([...visible, { ...makeEntry('c', '已删除'), deleteAfter: at }])
    const before = structuredClone(await store.all())
    const put = vi.spyOn(store, 'put')
    const { parsed, diff } = await previewBackup(store, backup(empty ? [] : visible), null)
    expect(diff).toMatchObject({ added: 0, updated: 0, unchanged, localOnly, skipped: unchanged })
    expect(await applyParsedBackup(store, parsed, null)).toEqual({ added: 0, updated: 0, skipped: unchanged })
    expect(put).not.toHaveBeenCalled()
    expect(await store.all()).toEqual(before)
  })

  it('较旧墓碑备份和待撤销 id 重复出现时，每个受保护 id 只计一次，其余行计入重复', async () => {
    const store = new MemoryStore()
    const tombstone = { ...makeEntry('a', '已删除'), deleteAfter: at + 5000 }
    const pending = makeEntry('b', '撤销中')
    const same = makeEntry('c', '不变')
    await store.putMany([tombstone, pending, same])
    const text = backup([
      makeEntry('a', '旧', at - 2), makeEntry('a', '仍然较旧', at - 1),
      makeEntry('b', '新', at + 1), makeEntry('b', '更新', at + 2),
      same, null,
    ])
    const { parsed, diff } = await previewBackup(store, text, 'b')
    expect(diff).toMatchObject({
      added: 0, updated: 0, unchanged: 1, localOnly: 0, blocked: 2, duplicates: 2, invalid: 1,
    })
    const result = await applyParsedBackup(store, parsed, 'b')
    expect(result).toEqual({ added: 0, updated: 0, skipped: 6 })
    expect(diff).toMatchObject(result)
    expect(diff.unchanged + diff.blocked + diff.invalid + diff.duplicates).toBe(result.skipped)
    expect(await store.all()).toEqual([tombstone, pending, same])
  })

  it('确认只写最终胜者，预览、已解析导入与原文本导入计数一致', async () => {
    const store = new MemoryStore()
    const other = new MemoryStore()
    const existing = [makeEntry('a', '本机'), makeEntry('b', '未变'), makeEntry('c', '保留')]
    await store.putMany(existing)
    await other.putMany(existing)
    const updated = makeEntry('a', '新版', at + 1)
    const added = makeEntry('d', '新增', at + 1)
    const text = backup([...existing.slice(0, 2), updated, makeEntry('d', '旧'), added, makeEntry('e', '撤销中'), null])
    const { parsed, diff } = await previewBackup(store, text, 'e')
    const put = vi.spyOn(store, 'put')
    const { undo, ...result } = await applyParsedBackup(store, parsed, 'e')
    expect(result).toEqual({ added: 1, updated: 1, skipped: 5 })
    expect(undo?.added).toEqual([added])
    expect(undo?.updated).toEqual([{ before: existing[0], after: updated }])
    expect(diff).toMatchObject(result)
    expect(put).toHaveBeenCalledTimes(2)
    expect(put).toHaveBeenCalledWith(updated)
    expect(put).toHaveBeenCalledWith(added)
    expect(await applyBackup(other, text, 'e')).toMatchObject(result)
    expect(await store.all()).toEqual(await other.all())
  })

  it('确认以此刻的编辑、删除和撤销窗口为准', async () => {
    const store = new MemoryStore()
    const text = backup(['a', 'b', 'c', 'd'].map((id) => makeEntry(id, '备份')))
    const { parsed, diff } = await previewBackup(store, text, null)
    expect(diff.added).toBe(4)
    const edited = makeEntry('a', '刚修改', at + 1)
    const deleted = { ...makeEntry('b', '刚删除', at - 1), deleteAfter: at + 5000 }
    await store.putMany([edited, deleted, makeEntry('d', '旧版', at - 1)])
    expect(await applyParsedBackup(store, parsed, 'c')).toMatchObject({ added: 0, updated: 1, skipped: 3 })
    expect(await store.all()).toEqual([edited, deleted, makeEntry('d', '备份')])
  })
})

describe('undoBackup', () => {
  it('移除新增，恢复预览后才出现的本机完整原记录，保留无关记录', async () => {
    const store = new MemoryStore()
    const newer = makeEntry('a', '覆盖', at + 1)
    const added = makeEntry('b', '新增')
    const { parsed } = await previewBackup(store, backup([newer, added]), null)
    const original = { ...makeEntry('a', '旧 #项目'), tags: ['项目'], pinned: true }
    await store.put(original)
    const { undo } = await applyParsedBackup(store, parsed, null)
    const unrelated = makeEntry('c', '之后新写的')
    await store.put(unrelated)
    expect(await undoBackup(store, undo)).toEqual({ removed: 1, restored: 1, skippedModified: 0, keptEntryIds: [] })
    expect(await store.all()).toStrictEqual([original, unrelated])
  })

  it('保留后续编辑、置顶、取消置顶、待删除和真正删除，同时撤回未改动的记录', async () => {
    const store = new MemoryStore()
    const incoming = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => makeEntry(id, '导入'))
    await store.putMany(['a', 'c', 'e'].map((id) => makeEntry(id, '本机', at - 1)))
    const pinned = { ...makeEntry('c', '导入'), pinned: true }
    const { undo } = await run(store, backup(incoming.map((entry) => entry.id === 'c' ? pinned : entry)))
    const kept = [
      editEntry(makeEntry('a', '导入'), '刚编辑'),
      toggleEntryPin(makeEntry('b', '导入')),
      toggleEntryPin(pinned),
      { ...makeEntry('d', '导入'), deleteAfter: at + 5000 },
    ]
    await store.putMany(kept)
    await store.delete('e')
    const result = await undoBackup(store, undo, 'd')
    expect(result).toEqual({
      removed: 1, restored: 0, skippedModified: 5, keptEntryIds: ['b', 'd', 'a', 'c', 'e'],
    })
    expect(result?.keptEntryIds.length).toBe(result?.skippedModified)
    expect(await store.all()).toHaveLength(4)
    expect(await store.all()).toEqual(expect.arrayContaining(kept))
  })

  it('备份有重复 id 时，导入后编辑过的新增和覆盖记录各保留一次', async () => {
    const store = new MemoryStore()
    await store.put(makeEntry('a', '本机', at - 1))
    const incoming = ['a', 'b', 'a', 'b'].map((id) => makeEntry(id, '导入'))
    const { undo } = await run(store, backup(incoming))
    expect(undo?.added.map((entry) => entry.id)).toEqual(['b'])
    expect(undo?.updated.map(({ after }) => after.id)).toEqual(['a'])
    const edited = (await store.all()).map((entry) => editEntry(entry, '已编辑'))
    await store.putMany(edited)
    expect(await undoBackup(store, undo)).toEqual({
      removed: 0, restored: 0, skippedModified: 2, keptEntryIds: ['b', 'a'],
    })
    expect(await store.all()).toEqual(edited)
  })

  it('并发和重复撤回只读写一次，不能把令牌用于别的库', async () => {
    const store = new MemoryStore()
    const { undo } = await run(store, backup([makeEntry('a', '新增')]))
    const all = vi.spyOn(store, 'all')
    const remove = vi.spyOn(store, 'delete')
    expect(await undoBackup(new MemoryStore(), undo)).toBeNull()
    const first = undoBackup(store, undo)
    expect(await undoBackup(store, undo)).toBeNull()
    expect(await first).toEqual({ removed: 1, restored: 0, skippedModified: 0, keptEntryIds: [] })
    expect(await undoBackup(store, undo)).toBeNull()
    expect(remove).toHaveBeenCalledExactlyOnceWith('a')
    expect(all).toHaveBeenCalledTimes(1)
  })

  it('再次写入后旧令牌作废，无变化不产生新令牌', async () => {
    const store = new MemoryStore()
    const first = await run(store, backup([makeEntry('a', '第一批')]))
    const text = backup([makeEntry('b', '第二批')])
    const second = await run(store, text)
    expect(await undoBackup(store, first.undo)).toBeNull()
    expect((await run(store, text)).undo).toBeUndefined()
    expect(await undoBackup(store, second.undo)).toMatchObject({ removed: 1 })
    expect(await store.all()).toEqual([makeEntry('a', '第一批')])
  })

  it('即使界面定时器延迟，12 秒到期也不再读写库', async () => {
    vi.useFakeTimers()
    try {
      const store = new MemoryStore()
      const { undo } = await run(store, backup([makeEntry('a', '新增')]))
      expect(undo?.deadline).toBe(Date.now() + IMPORT_UNDO_WINDOW_MS)
      const all = vi.spyOn(store, 'all')
      vi.advanceTimersByTime(12_000)
      expect(await undoBackup(store, undo)).toBeNull()
      expect(all).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('按剩余时间到期，清理旧定时器，时钟回拨也不能再次使用已到期的令牌', async () => {
    vi.useFakeTimers()
    try {
      const store = new MemoryStore()
      const { undo } = await run(store, backup([makeEntry('a', '新增')]))
      if (!undo) throw new Error('缺少撤回令牌')
      const start = Date.now()
      const expired = vi.fn()
      const cancel = scheduleImportExpiry(undo, expired)
      vi.advanceTimersByTime(1000)
      cancel()
      expect(vi.getTimerCount()).toBe(0)
      scheduleImportExpiry(undo, expired)
      vi.advanceTimersByTime(IMPORT_UNDO_WINDOW_MS - 1001)
      expect(expired).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1)
      expect(expired).toHaveBeenCalledTimes(1)
      vi.setSystemTime(start)
      const all = vi.spyOn(store, 'all')
      expect(await undoBackup(store, undo)).toBeNull()
      expect(all).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('仅普通撤回结果在 6 秒后消失，有保留记录时不启动倒计时', () => {
    vi.useFakeTimers()
    try {
      const dismiss = vi.fn()
      scheduleUndoResultExpiry(['a'], dismiss)
      expect(vi.getTimerCount()).toBe(0)
      scheduleUndoResultExpiry([], dismiss)
      vi.advanceTimersByTime(5999)
      expect(dismiss).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1)
      expect(dismiss).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('不能改写快照，复制令牌并替换撤回目标也不会消耗原令牌', async () => {
    const store = new MemoryStore()
    const local = makeEntry('local', '本机记录')
    await store.put(local)
    const { undo } = await run(store, backup([makeEntry('a', '导入')]))
    if (!undo) throw new Error('缺少撤回令牌')
    expect(() => undo.added.push(local)).toThrow(TypeError)
    expect(() => undo.added[0]?.tags.push('改写')).toThrow(TypeError)
    expect(await undoBackup(store, { ...undo, added: [local] })).toBeNull()
    expect(await undoBackup(store, undo)).toMatchObject({ removed: 1 })
    expect(await store.all()).toEqual([local])
  })
})

describe('每日备注备份', () => {
  const local = { day: '2026-12-28', text: '本机', updatedAt: 2 }
  const newer = { ...local, text: '发版', updatedAt: 3 }
  const added = { ...local, day: '2026-12-29', text: '出差' }

  function noteStorage() {
    let raw = JSON.stringify([local])
    return {
      getItem: vi.fn(() => raw),
      setItem: vi.fn((_key: string, value: string) => { raw = value }),
    }
  }

  it('预览只读，确认重读本机，备注单独生成冻结的撤回快照', async () => {
    const store = new MemoryStore()
    const storage = noteStorage()
    const json = JSON.stringify({ version: 1, entries: [], dayNotes: [local, newer, added, null] })
    const { parsed, diff } = await previewBackup(store, json, null, undefined, undefined, storage)
    expect(diff.dayNotes).toEqual({ added: 1, updated: 1, unchanged: 0, duplicates: 1, invalid: 1 })
    expect(storage.setItem).not.toHaveBeenCalled()
    const edited = { ...local, text: '确认前编辑', updatedAt: 4 }
    saveDayNotes([edited], storage)
    const result = await applyParsedBackup(store, parsed, null, undefined, undefined, storage)
    expect(result.dayNotes).toEqual({ status: 'saved', added: 1, updated: 0, unchanged: 1, duplicates: 1, invalid: 1 })
    expect(loadDayNotes(storage)).toEqual([edited, added])
    expect(result.undo?.dayNotes).toEqual({ before: [edited], after: [edited, added] })
    expect(() => result.undo?.dayNotes?.after.pop()).toThrow(TypeError)
    expect(Object.isFrozen(result.undo?.dayNotes?.before[0])).toBe(true)
    for (const note of parsed.dayNotes ?? []) note.text = '修改备份对象'
    expect(await undoBackup(store, result.undo, null, undefined, undefined, storage))
      .toMatchObject({ removed: 0, restored: 0, dayNotes: 'restored' })
    expect(loadDayNotes(storage)).toEqual([edited])
  })

  it('备份较新时更新，撤回同时恢复本机备注并删除导入的记录', async () => {
    const store = new MemoryStore()
    const storage = noteStorage()
    const json = toJSON([makeEntry('a', '新增')], undefined, undefined, [newer])
    const result = await applyBackup(store, json, null, undefined, undefined, storage)
    expect(result.dayNotes).toMatchObject({ status: 'saved', updated: 1 })
    expect(loadDayNotes(storage)).toEqual([newer])
    expect(await undoBackup(store, result.undo, null, undefined, undefined, storage))
      .toMatchObject({ removed: 1, dayNotes: 'restored' })
    expect(loadDayNotes(storage)).toEqual([local])
    expect(await store.all()).toEqual([])
  })

  it('旧备份、字段损坏、空数组、无变化时，导入和撤回都不写备注', async () => {
    for (const dayNotes of [undefined, {}, [], [null], [{ ...local, text: '同一时间' }]]) {
      const store = new MemoryStore()
      const storage = noteStorage()
      const json = JSON.stringify({ version: 1, entries: [makeEntry('a', '新增')], dayNotes })
      const result = await applyBackup(store, json, null, undefined, undefined, storage)
      expect(result.undo).not.toHaveProperty('dayNotes')
      if (!Array.isArray(dayNotes)) expect(storage.getItem).not.toHaveBeenCalled()
      expect(await undoBackup(store, result.undo, null, undefined, undefined, storage)).not.toHaveProperty('dayNotes')
      expect(storage.setItem).not.toHaveBeenCalled()
      expect(loadDayNotes(storage)).toEqual([local])
    }
  })

  it('导入后改动原始备注，即使只是空格也整组保留，记录照常撤回', async () => {
    const store = new MemoryStore()
    const storage = noteStorage()
    const json = toJSON([makeEntry('a', '新增')], undefined, undefined, [newer, added])
    const { undo } = await applyBackup(store, json, null, undefined, undefined, storage)
    const changed = JSON.stringify([newer, { ...added, text: ' 出差' }])
    storage.setItem(DAY_NOTES_STORAGE_KEY, changed)
    expect(await undoBackup(store, undo, null, undefined, undefined, storage))
      .toMatchObject({ removed: 1, dayNotes: 'skipped' })
    expect(storage.getItem()).toBe(changed)
  })

  it('损坏的本机 JSON 可由备份恢复，导入后再次损坏则撤回不覆盖', async () => {
    const store = new MemoryStore()
    const storage = noteStorage()
    storage.setItem(DAY_NOTES_STORAGE_KEY, '{')
    const result = await applyBackup(store, toJSON([], undefined, undefined, [added]), null, undefined, undefined, storage)
    expect(loadDayNotes(storage)).toEqual([added])
    storage.setItem(DAY_NOTES_STORAGE_KEY, '[')
    expect(await undoBackup(store, result.undo, null, undefined, undefined, storage))
      .toMatchObject({ dayNotes: 'failed' })
    expect(storage.getItem()).toBe('[')
  })

  it.each(['getItem', 'setItem'] as const)('备注 %s 异常不影响记录，也不为备注创建快照', async method => {
    const store = new MemoryStore()
    const storage = noteStorage()
    storage[method].mockImplementationOnce(() => { throw new Error('不可用') })
    const json = toJSON([makeEntry('a', '新增')], undefined, undefined, [newer])
    const result = await applyBackup(store, json, null, undefined, undefined, storage)
    expect(result).toMatchObject({ added: 1, dayNotes: { status: 'failed' } })
    expect(result.undo).not.toHaveProperty('dayNotes')
    expect(loadDayNotes(storage)).toEqual([local])
  })
})

describe('常用片段备份', () => {
  const local = { id: 'a', label: '站会', body: '进度', createdAt: 1, updatedAt: 2 }
  const updated = { ...local, body: '新进度', updatedAt: 3 }
  const added = { ...local, id: 'b', body: '计划' }
  const first = { ...local, id: 'c', body: '复盘', createdAt: 3, updatedAt: 4 }

  function snippetStorage() {
    let raw = JSON.stringify([local])
    return {
      getItem: vi.fn(() => raw),
      setItem: vi.fn((_key: string, value: string) => { raw = value }),
    }
  }

  it('快照只包含实际保存的片段字段，额外的内存属性不影响撤回', async () => {
    const store = new MemoryStore()
    const storage = snippetStorage()
    const incoming = { ...updated, extra: '未写入存储' }
    const { undo } = await applyParsedBackup(store, { entries: [], invalid: 0, snippets: [incoming] }, null, storage)
    expect(undo?.snippets?.after).toStrictEqual([updated])
    expect(() => undo?.snippets?.before.pop()).toThrow(TypeError)
    expect(Object.isFrozen(incoming)).toBe(false)
    expect(await undoBackup(store, undo, null, storage)).toMatchObject({ snippets: 'restored' })
    expect(loadSnippets(storage)).toEqual([local])
  })

  it('只导入片段后未再改动，撤回恢复确认时的手动顺序，快照不受备份对象变化影响', async () => {
    const store = new MemoryStore()
    const storage = snippetStorage()
    const { parsed } = await previewBackup(store, toJSON([], [updated, added]), null, storage)
    const edited = { ...local, body: '确认前修改' }
    const last = { ...local, id: 'd', body: '周报', createdAt: 5, updatedAt: 5 }
    saveSnippets([first, edited, last], storage)
    const { undo } = await applyParsedBackup(store, parsed, null, storage)
    expect(loadSnippets(storage)).toEqual([first, updated, last, added])
    for (const item of parsed.snippets ?? []) item.body = '之后修改'
    expect(await undoBackup(store, undo, null, storage)).toEqual({
      removed: 0, restored: 0, skippedModified: 0, keptEntryIds: [], snippets: 'restored',
    })
    expect(loadSnippets(storage)).toEqual([first, edited, last])
    expect(await undoBackup(store, undo, null, storage)).toBeNull()
    expect(storage.setItem).toHaveBeenCalledTimes(3)
  })

  it('合并保留本机顺序并追加新片段，导入后只调整顺序也会在撤回时保留', async () => {
    const store = new MemoryStore()
    const storage = snippetStorage()
    const incoming = { ...added, createdAt: 5, updatedAt: 5 }
    saveSnippets([first, local], storage)
    const { undo } = await applyBackup(store, toJSON([], [incoming, updated]), null, storage)
    const merged = loadSnippets(storage)
    expect(merged).toEqual([first, updated, incoming])

    const reordered = moveSnippet(merged, incoming.id, 'up')
    saveSnippets(reordered, storage)
    expect(reordered).toEqual([first, incoming, updated])
    storage.setItem.mockClear()
    expect(await undoBackup(store, undo, null, storage)).toMatchObject({ snippets: 'skipped' })
    expect(storage.setItem).not.toHaveBeenCalled()
    expect(loadSnippets(storage)).toEqual(reordered)
  })

  it('撤回时只要片段列表有变化就整组保留，记录仍可撤回', async () => {
    const store = new MemoryStore()
    const storage = snippetStorage()
    const { undo } = await applyBackup(store, toJSON([makeEntry('a', '新增')], [updated, added]), null, storage)
    const edited = [{ ...updated, label: '改了标题' }, added]
    storage.setItem(SNIPPETS_STORAGE_KEY, JSON.stringify(edited))
    storage.setItem.mockClear()
    expect(await undoBackup(store, undo, null, storage)).toMatchObject({ removed: 1, snippets: 'skipped' })
    expect(storage.setItem).not.toHaveBeenCalled()
    expect(loadSnippets(storage)).toEqual(edited)
    expect(await store.all()).toEqual([])
  })

  it.each([
    { name: '首尾空格', raw: JSON.stringify([{ ...updated, body: ' 新进度 ' }]), status: 'skipped' },
    { name: '重复项', raw: JSON.stringify([updated, updated]), status: 'skipped' },
    { name: '坏项', raw: JSON.stringify([updated, null]), status: 'skipped' },
    { name: '损坏的 JSON', raw: '{bad', status: 'failed' },
  ])('撤回时保留原始片段中的$name，不用规范化后的值判断', async ({ raw, status }) => {
    const store = new MemoryStore()
    const storage = snippetStorage()
    const { undo } = await applyBackup(store, toJSON([], [updated]), null, storage)
    storage.setItem(SNIPPETS_STORAGE_KEY, raw)
    storage.setItem.mockClear()
    expect(await undoBackup(store, undo, null, storage)).toMatchObject({ snippets: status })
    expect(storage.setItem).not.toHaveBeenCalled()
    expect(storage.getItem()).toBe(raw)
  })

  it.each(['读取', '写入'])('撤回时片段%s失败，报告失败并保留原存储', async (action) => {
    const store = new MemoryStore()
    const storage = snippetStorage()
    const { undo } = await applyBackup(store, toJSON([], [updated]), null, storage)
    storage.setItem.mockClear()
    const fail = () => { throw new Error('存储出错') }
    if (action === '读取') storage.getItem.mockImplementationOnce(fail)
    else storage.setItem.mockImplementationOnce(fail)
    expect(await undoBackup(store, undo, null, storage)).toMatchObject({ snippets: 'failed' })
    expect(storage.setItem).toHaveBeenCalledTimes(action === '读取' ? 0 : 1)
    expect(loadSnippets(storage)).toEqual([updated])
  })

  it('只导入片段但保存失败时没有令牌', async () => {
    const storage = snippetStorage()
    storage.setItem.mockImplementation(() => { throw new Error('配额超限') })
    const result = await applyBackup(new MemoryStore(), toJSON([], [updated]), null, storage)
    expect(result.undo).toBeUndefined()
  })

  it('旧备份和非数组片段只导入记录，不访问片段存储', async () => {
    const entries = [makeEntry('a', '记录')]
    for (const snippets of [undefined, {}]) {
      const storage = snippetStorage()
      const store = new MemoryStore()
      const text = JSON.stringify({ version: 1, entries, snippets })
      const { parsed, diff } = await previewBackup(store, text, null, storage)
      expect(diff).not.toHaveProperty('snippets')
      expect(await applyParsedBackup(store, parsed, null, storage))
        .toStrictEqual({ added: 1, updated: 0, skipped: 0, undo: expect.objectContaining({ added: entries }) })
      expect(await store.all()).toEqual(entries)
      expect(storage.getItem).not.toHaveBeenCalled()
      expect(storage.setItem).not.toHaveBeenCalled()
      expect(loadSnippets(storage)).toEqual([local])
    }
  })

  it('预览和确认的片段计数一致，规范化后重复的正文和坏片段分开计数', async () => {
    const storage = snippetStorage()
    const store = new MemoryStore()
    const snippets = [updated, added, { ...added, id: 'c', body: '  计划  ' }, null]
    const text = JSON.stringify({ version: 1, entries: [], snippets })
    const { parsed, diff } = await previewBackup(store, text, null, storage)
    const counts = { added: 1, updated: 1, unchanged: 0, skipped: 1, invalid: 1 }
    expect(diff.snippets).toEqual(counts)
    expect(storage.setItem).not.toHaveBeenCalled()
    const result = await applyParsedBackup(store, parsed, null, storage)
    expect(result).toEqual({
      added: 0, updated: 0, skipped: 0, snippets: { ...counts, status: 'saved' },
      undo: expect.objectContaining({ added: [], updated: [], snippets: { before: [local], after: [updated, added] } }),
    })
    expect(storage.setItem).toHaveBeenCalledExactlyOnceWith(SNIPPETS_STORAGE_KEY, JSON.stringify([updated, added]))
  })

  it('确认时重读本机片段，保留预览之后的编辑', async () => {
    const storage = snippetStorage()
    const store = new MemoryStore()
    const { parsed, diff } = await previewBackup(store, toJSON([], [updated, added]), null, storage)
    expect(diff.snippets).toMatchObject({ added: 1, updated: 1 })
    const edited = { ...local, body: '刚编辑', updatedAt: 4 }
    storage.setItem(SNIPPETS_STORAGE_KEY, JSON.stringify([edited]))
    const result = await applyParsedBackup(store, parsed, null, storage)
    expect(result.snippets).toMatchObject({ added: 1, updated: 0, unchanged: 1, status: 'saved' })
    expect(loadSnippets(storage)).toEqual([edited, added])
  })

  it('空数组、同版本和冲突项都不触发片段写入', async () => {
    const storage = snippetStorage()
    const store = new MemoryStore()
    for (const snippets of [[], [local, { ...local, id: 'b' }]]) {
      const result = await applyBackup(store, toJSON([], snippets), null, storage)
      expect(result.snippets?.status).toBe('unchanged')
      expect(result.undo).toBeUndefined()
    }
    expect(storage.setItem).not.toHaveBeenCalled()
    expect(loadSnippets(storage)).toEqual([local])
  })

  it('本机片段读取失败时，仍导入记录，不覆盖未读到的片段', async () => {
    const storage = snippetStorage()
    storage.getItem.mockImplementation(() => { throw new Error('读取失败') })
    const store = new MemoryStore()
    const entries = [makeEntry('a', '记录')]
    const { diff, parsed } = await previewBackup(store, toJSON(entries, [added]), null, storage)
    expect(diff.snippets).toBeNull()
    const result = await applyParsedBackup(store, parsed, null, storage)
    expect(result.snippets).toEqual({ status: 'failed' })
    expect(await store.all()).toEqual(entries)
    expect(storage.setItem).not.toHaveBeenCalled()
  })

  it.each(['{bad', '{}'])('确认时本机片段损坏（%s），仍导入记录并保留原始存储', async (raw) => {
    const storage = snippetStorage()
    const store = new MemoryStore()
    const entries = [makeEntry('a', '记录')]
    const { parsed, diff } = await previewBackup(store, toJSON(entries, [added]), null, storage)
    expect(diff.snippets?.added).toBe(1)
    storage.getItem.mockReturnValue(raw)
    expect(await applyParsedBackup(store, parsed, null, storage)).toStrictEqual({
      added: 1, updated: 0, skipped: 0, snippets: { status: 'failed' },
      undo: expect.objectContaining({ added: entries, updated: [] }),
    })
    expect(await store.all()).toEqual(entries)
    expect(storage.setItem).not.toHaveBeenCalled()
  })

  it('片段写入失败时保留已导入的记录和原片段，单独报告失败', async () => {
    const storage = snippetStorage()
    storage.setItem.mockImplementation(() => { throw new Error('配额超限') })
    const store = new MemoryStore()
    const entries = [makeEntry('a', '记录')]
    const result = await applyBackup(store, toJSON(entries, [updated]), null, storage)
    expect(result).toMatchObject({ added: 1, updated: 0, skipped: 0, snippets: { status: 'failed' } })
    expect(result.undo).not.toHaveProperty('snippets')
    expect(await store.all()).toEqual(entries)
    expect(loadSnippets(storage)).toEqual([local])
  })

  it('记录写入失败时还没有改动片段', async () => {
    const storage = snippetStorage()
    const store = new MemoryStore()
    vi.spyOn(store, 'put').mockRejectedValueOnce(new Error('记录写入失败'))
    const text = toJSON([makeEntry('a', '记录')], [added])
    await expect(applyBackup(store, text, null, storage)).rejects.toThrow('记录写入失败')
    expect(storage.setItem).not.toHaveBeenCalled()
  })
})

describe('常用筛选备份', () => {
  const local: FilterPreset = {
    id: 'local', name: '本机筛选', filter: {
      query: '本机', tag: null, tags: [], tagMatchMode: 'any', dateRange: 'all',
    },
  }
  const incoming: FilterPreset = {
    id: 'incoming', name: '备份筛选', filter: {
      query: '备份', tag: null, tags: [], tagMatchMode: 'any', dateRange: 'all',
    },
  }

  function filterPresetStorage() {
    let raw = JSON.stringify([local])
    return {
      getItem: vi.fn(() => raw),
      setItem: vi.fn((_key: string, value: string) => { raw = value }),
    }
  }

  it('导入后能撤回到原预设，只有筛选变化时也会生成令牌', async () => {
    const store = new MemoryStore()
    const storage = filterPresetStorage()
    const { parsed, diff } = await previewBackup(
      store,
      toJSON([], undefined, [incoming]),
      null,
      undefined,
      storage,
    )
    expect(diff.filterPresets).toEqual({ added: 1, unchanged: 0, skipped: 0, invalid: 0 })

    const result = await applyParsedBackup(store, parsed, null, undefined, storage)
    expect(result.filterPresets).toMatchObject({ added: 1, status: 'saved' })
    expect(loadFilterPresets(storage)).toEqual([local, incoming])
    expect(result.undo?.filterPresets?.before).toEqual([local])
    expect(result.undo?.filterPresets?.after).toEqual([local, incoming])
    expect(() => result.undo?.filterPresets?.before.pop()).toThrow(TypeError)
    expect(() => result.undo?.filterPresets?.after[1]?.filter.tags?.push('修改')).toThrow(TypeError)
    parsed.filterPresets?.[0]?.filter.tags?.push('不影响快照')
    expect(await undoBackup(store, result.undo, null, undefined, storage)).toMatchObject({
      filterPresets: 'restored',
    })
    expect(storage.setItem).toHaveBeenLastCalledWith(FILTER_PRESETS_STORAGE_KEY, JSON.stringify([local]))
    expect(loadFilterPresets(storage)).toEqual([local])
  })

  it('坏筛选不影响记录和片段导入，确认时重读筛选并保留预览后的改名', async () => {
    const store = new MemoryStore()
    const storage = filterPresetStorage()
    const snippets = { getItem: () => null, setItem: vi.fn() }
    const entries = [makeEntry('a', '新记录')]
    const snippet = { id: 's', label: '例会', body: '进度', createdAt: 1, updatedAt: 1 }
    const text = JSON.stringify({
      version: 1, entries, snippets: [snippet, null],
      filterPresets: [null, { id: '缺字段' }, { ...local, name: ' ' }, { ...local, filter: {} }, local, incoming],
    })
    const { parsed, diff } = await previewBackup(store, text, null, snippets, storage)
    expect(diff.filterPresets).toEqual({ added: 1, unchanged: 1, skipped: 0, invalid: 4 })
    expect(diff.snippets).toMatchObject({ added: 1, invalid: 1 })
    expect(storage.setItem).not.toHaveBeenCalled()
    const renamed = { ...local, name: '预览后改名' }
    saveFilterPresets([renamed], storage)
    const result = await applyParsedBackup(store, parsed, null, snippets, storage)
    expect(result.filterPresets).toEqual({ status: 'saved', added: 1, unchanged: 0, skipped: 1, invalid: 4 })
    expect(result.snippets).toMatchObject({ status: 'saved', added: 1, invalid: 1 })
    expect(await store.all()).toEqual(entries)
    expect(loadFilterPresets(storage)).toEqual([renamed, incoming])
    expect(result.undo?.filterPresets?.before).toEqual([renamed])
  })

  it('导入后改动预设时撤回保留当前内容', async () => {
    const store = new MemoryStore()
    const storage = filterPresetStorage()
    const { parsed } = await previewBackup(store, toJSON([], undefined, [incoming]), null, undefined, storage)
    const result = await applyParsedBackup(store, parsed, null, undefined, storage)
    saveFilterPresets([incoming, { ...local, name: '后来改名' }], storage)

    expect(await undoBackup(store, result.undo, null, undefined, storage)).toMatchObject({
      filterPresets: 'skipped',
    })
    expect(loadFilterPresets(storage)).toEqual([incoming, { ...local, name: '后来改名' }])
  })

  it.each([
    { action: '重命名', changed: [local, { ...incoming, name: '后来改名' }] },
    { action: '排序', changed: [incoming, local] },
    { action: '删除', changed: [local] },
    { action: '添加会被规范化掉的字段', changed: [local, {
      ...incoming, filter: { ...incoming.filter, untaggedOnly: false },
    }] },
  ])('$action 后撤回保留原始存储', async ({ changed }) => {
    const store = new MemoryStore()
    const storage = filterPresetStorage()
    const { undo } = await applyBackup(store, toJSON([], undefined, [incoming]), null, undefined, storage)
    storage.setItem(FILTER_PRESETS_STORAGE_KEY, JSON.stringify(changed))
    storage.setItem.mockClear()
    expect(await undoBackup(store, undo, null, undefined, storage)).toMatchObject({ filterPresets: 'skipped' })
    expect(storage.setItem).not.toHaveBeenCalled()
    expect(storage.getItem()).toBe(JSON.stringify(changed))
  })

  it.each(['读取', '写入'])('撤回筛选时%s失败，保留已导入的筛选', async (action) => {
    const store = new MemoryStore()
    const storage = filterPresetStorage()
    const { undo } = await applyBackup(store, toJSON([], undefined, [incoming]), null, undefined, storage)
    const fail = () => { throw new Error(action + '失败') }
    if (action === '读取') storage.getItem.mockImplementationOnce(fail)
    else storage.setItem.mockImplementationOnce(fail)
    expect(await undoBackup(store, undo, null, undefined, storage)).toMatchObject({ filterPresets: 'failed' })
    expect(loadFilterPresets(storage)).toEqual([local, incoming])
  })

  it('旧备份和空筛选数组不写存储', async () => {
    const oldStorage = filterPresetStorage()
    const old = await applyParsedBackup(new MemoryStore(), { entries: [], invalid: 0 }, null, undefined, oldStorage)
    expect(old).not.toHaveProperty('filterPresets')
    expect(oldStorage.getItem).not.toHaveBeenCalled()
    expect(oldStorage.setItem).not.toHaveBeenCalled()

    const emptyStorage = filterPresetStorage()
    const empty = await applyParsedBackup(
      new MemoryStore(), { entries: [], invalid: 0, filterPresets: [], filterPresetsInvalid: 0 },
      null, undefined, emptyStorage,
    )
    expect(empty.filterPresets).toMatchObject({ added: 0, unchanged: 0, status: 'unchanged' })
    expect(empty.undo).toBeUndefined()
    expect(emptyStorage.setItem).not.toHaveBeenCalled()
  })

  it('筛选读取失败时预览为 null，确认重试失败也不覆盖存储', async () => {
    const readFailure = {
      getItem: vi.fn(() => { throw new Error('读取失败') }), setItem: vi.fn(),
    }
    const store = new MemoryStore()
    const entries = [makeEntry('a', '新记录')]
    const { parsed, diff } = await previewBackup(store, toJSON(entries, undefined, [incoming]), null, undefined, readFailure)
    expect(diff.filterPresets).toBeNull()
    const failedRead = await applyParsedBackup(store, parsed, null, undefined, readFailure)
    expect(failedRead.filterPresets).toEqual({ status: 'failed' })
    expect(failedRead.undo).not.toHaveProperty('filterPresets')
    expect(await store.all()).toEqual(entries)
    expect(readFailure.getItem).toHaveBeenCalledTimes(2)
    expect(readFailure.setItem).not.toHaveBeenCalled()
  })

  it('筛选写入失败时不生成撤回令牌', async () => {
    const writeFailure = {
      getItem: vi.fn(() => JSON.stringify([local])), setItem: vi.fn(() => { throw new Error('写入失败') }),
    }
    const failedWrite = await applyParsedBackup(
      new MemoryStore(), { entries: [], invalid: 0, filterPresets: [incoming] },
      null, undefined, writeFailure,
    )
    expect(failedWrite.filterPresets).toEqual({ status: 'failed' })
    expect(failedWrite.undo).toBeUndefined()
  })

  it('撤回窗口过期后不再读取或覆盖导入后的预设', async () => {
    const store = new MemoryStore()
    const storage = filterPresetStorage()
    const result = await applyParsedBackup(
      store, { entries: [], invalid: 0, filterPresets: [incoming] }, null, undefined, storage,
    )
    const undo = result.undo
    expect(undo).toBeDefined()
    storage.getItem.mockClear()
    storage.setItem.mockClear()
    const now = vi.spyOn(Date, 'now').mockReturnValue(undo!.deadline)
    try {
      expect(await undoBackup(store, undo, null, undefined, storage)).toBeNull()
    } finally {
      now.mockRestore()
    }
    expect(storage.getItem).not.toHaveBeenCalled()
    expect(storage.setItem).not.toHaveBeenCalled()
    expect(loadFilterPresets(storage)).toEqual([local, incoming])
  })
})

describe('applyBackup', () => {
  it('writes new entries to the store and reports the counts', async () => {
    const store = new MemoryStore()
    const incoming = [makeEntry('b', '新记录')]
    const summary = await run(store, backup(incoming))
    expect(summary).toMatchObject({ added: 1, updated: 0, skipped: 0, undo: { added: incoming } })
    expect(await store.all()).toEqual(incoming)
  })

  it('merges rather than replacing, keeping the newer version of an id', async () => {
    const store = new MemoryStore()
    const old = makeEntry('a', '旧', at - 60_000)
    const untouched = makeEntry('z', '本机原有')
    await store.put(old)
    await store.put(untouched)

    const newer = { ...old, text: '备份里较新', updatedAt: at }
    const summary = await run(store, backup([newer]))

    expect(summary).toMatchObject({ added: 0, updated: 1, skipped: 0, undo: { updated: [{ before: old, after: newer }] } })
    const all = await store.all()
    expect(all).toHaveLength(2)
    expect(all).toEqual(expect.arrayContaining([newer, untouched]))
  })

  it('skips bad entries, older duplicates and rows that lose an id conflict', async () => {
    const store = new MemoryStore()
    const current = makeEntry('a', '当前', at)
    await store.put(current)
    const stale = { ...current, text: '旧备份', updatedAt: at - 60_000 }

    const summary = await run(
      store,
      JSON.stringify({ version: 1, entries: [null, stale, { id: 'bad', text: 3 }] }),
    )

    expect(summary).toEqual({ added: 0, updated: 0, skipped: 3 })
    expect(await store.all()).toEqual([current])
  })

  it('throws a readable error for a malformed backup and writes nothing', async () => {
    const store = new MemoryStore()
    const existing = makeEntry('a', '原有')
    await store.put(existing)

    await expect(run(store, '{"version":2,"entries":[]}')).rejects.toThrow(/version 必须是 1/)
    expect(await store.all()).toEqual([existing])
  })

  it('does not resurrect a pending deletion or overwrite a tombstone', async () => {
    const store = new MemoryStore()
    const doomed = makeEntry('a', '刚删掉', at - 60_000)
    const tombstone = { ...doomed, deleteAfter: Date.now() + 5000 }
    const alsoDoomed = makeEntry('b', '也在撤销窗口', at - 60_000)
    await store.put(tombstone)
    await store.put({ ...alsoDoomed, deleteAfter: Date.now() + 5000 })

    const newerA = { ...doomed, text: '备份里的同 id', updatedAt: at }
    const newerB = { ...alsoDoomed, text: '备份里的 B', updatedAt: at }
    const summary = await run(store, backup([newerA, newerB]), 'b')

    expect(summary).toEqual({ added: 0, updated: 0, skipped: 2 })
    expect((await store.all()).find((e) => e.id === 'a')?.text).toBe('刚删掉')
    expect((await store.all()).find((e) => e.id === 'b')?.text).toBe('也在撤销窗口')
  })

  it('does not strip an existing deleteAfter marker that the backup also contains', async () => {
    const store = new MemoryStore()
    const tombstone = { ...makeEntry('a', '待删除'), deleteAfter: Date.now() + 5000 }
    await store.put(tombstone)
    // parseBackup 会丢掉备份里的 deleteAfter，但库里已有的墓碑不受影响。
    const summary = await run(store, backup([{ ...tombstone }]))
    expect(summary).toEqual({ added: 0, updated: 0, skipped: 1 })
    expect((await store.all())[0]?.deleteAfter).toBe(tombstone.deleteAfter)
  })

  it('an empty backup is a no-op', async () => {
    const store = new MemoryStore()
    const existing = makeEntry('a', '原有')
    await store.put(existing)
    const summary = await run(store, backup([]))
    expect(summary).toEqual({ added: 0, updated: 0, skipped: 0 })
    expect(await store.all()).toEqual([existing])
  })
})
