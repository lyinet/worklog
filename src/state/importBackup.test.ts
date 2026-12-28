import { describe, expect, it, vi } from 'vitest'
import type { Entry } from '../domain/types'
import { MemoryStore } from '../storage/types'
import { applyBackup, applyParsedBackup, previewBackup } from './importBackup'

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
    const result = await applyParsedBackup(store, parsed, 'e')
    expect(result).toEqual({ added: 1, updated: 1, skipped: 5 })
    expect(diff).toMatchObject(result)
    expect(put).toHaveBeenCalledTimes(2)
    expect(put).toHaveBeenCalledWith(updated)
    expect(put).toHaveBeenCalledWith(added)
    expect(result).toEqual(await applyBackup(other, text, 'e'))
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
    expect(await applyParsedBackup(store, parsed, 'c')).toEqual({ added: 0, updated: 1, skipped: 3 })
    expect(await store.all()).toEqual([edited, deleted, makeEntry('d', '备份')])
  })
})

describe('applyBackup', () => {
  it('writes new entries to the store and reports the counts', async () => {
    const store = new MemoryStore()
    const incoming = [makeEntry('b', '新记录')]
    const summary = await run(store, backup(incoming))
    expect(summary).toEqual({ added: 1, updated: 0, skipped: 0 })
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

    expect(summary).toEqual({ added: 0, updated: 1, skipped: 0 })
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
