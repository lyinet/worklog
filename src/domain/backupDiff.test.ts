import { describe, expect, it } from 'vitest'
import { backupDiff, planBackup } from './backupDiff'
import { importSummary, mergeEntries, parseBackup } from './import'
import type { Entry } from './types'

const at = Date.UTC(2025, 1, 1)

function entry(id: string, text = id, updatedAt = at): Entry {
  return { id, text, tags: [], createdAt: at - 100, updatedAt }
}

function parse(entries: unknown[]) {
  return parseBackup(JSON.stringify({ version: 1, entries }), at)
}

describe('backupDiff', () => {
  it('区分新增、覆盖和保留本地，样例展示更新前后的内容，输入保持原样', () => {
    const local = entry('a', '本机')
    const existing = [local, entry('b')]
    const added = entry('c')
    const newer = entry('a', '备份', at + 1)
    const parsed = parse([added, newer])
    const before = structuredClone({ existing, parsed })
    expect(backupDiff(existing, parsed, null)).toEqual({
      added: 1, updated: 1, unchanged: 0, localOnly: 1,
      blocked: 0, invalid: 0, duplicates: 0, skipped: 0,
      addedSamples: [added], updatedSamples: [{ local, incoming: newer }],
    })
    expect({ existing, parsed }).toEqual(before)
  })

  it.each([
    ['备份更旧', entry('a', '旧', at - 1)],
    ['更新时间相等但正文不同', entry('a', '不同')],
    ['更新时间相等但置顶不同', { ...entry('a'), pinned: true }],
    ['内容完全相同', entry('a')],
  ] as const)('%s 时无变化', (_, incoming) => {
    expect(backupDiff([entry('a')], parse([incoming]), null)).toMatchObject({
      added: 0, updated: 0, unchanged: 1, localOnly: 0, skipped: 1, updatedSamples: [],
    })
  })

  it('只改变置顶状态，备份时间更晚时也会更新', () => {
    const local = entry('a')
    const pinned = { ...entry('a', 'a', at + 1), pinned: true }
    const diff = backupDiff([local], parse([pinned]), null)
    expect(diff).toMatchObject({
      added: 0, updated: 1, unchanged: 0, skipped: 0,
      updatedSamples: [{ local, incoming: pinned }],
    })
  })

  it('本机重复 id 以最新版本为准，同时间保留先出现的版本作为更新前样例', () => {
    const current = entry('a', '最新')
    const existing = [
      current, entry('a', '同时间'), entry('a', '较旧', at - 1),
      entry('b'), entry('b', '较旧', at - 1),
    ]
    const newer = entry('a', '新备份', at + 2)
    const parsed = parse([entry('a', '第一版', at + 1), newer, entry('b', '同时间')])
    expect(backupDiff(existing, parsed, null)).toMatchObject({
      updated: 1, unchanged: 1, localOnly: 0, duplicates: 1, skipped: 2,
      updatedSamples: [{ local: current, incoming: newer }],
    })
  })

  it('写入对象与原先按备份引用筛选的胜者相同，任一本机副本带墓碑就保护该 id', () => {
    const existing = [
      entry('a'), entry('a', '旧', at - 1), entry('b'),
      { ...entry('c', '墓碑', at - 1), deleteAfter: at }, entry('c'),
    ]
    const parsed = parse([
      entry('a', '较新', at + 1), entry('a', '最新', at + 2), entry('a', '同时间', at + 2),
      entry('b', '同时间'), entry('c', '更新墓碑', at + 1), entry('d'), entry('e'),
    ])
    const merged = mergeEntries(existing, parsed.entries)
    const incoming = new Set(parsed.entries)
    const expected = merged.merged.filter((e) => incoming.has(e) && e.id !== 'c' && e.id !== 'd')
    const { writes, summary } = planBackup(existing, parsed, 'd')
    expect(summary).toEqual({ added: 1, updated: 1, skipped: 5 })
    expect(writes).toHaveLength(2)
    expect(writes).toHaveLength(expected.length)
    expected.forEach((winner, index) => expect(writes[index]).toBe(winner))
    expect(writes.find((e) => e.id === 'a')).toBe(parsed.entries[1])
  })

  it('坏条目单列，不占用有效 id', () => {
    const parsed = parse([null, { id: 'a' }, entry('b')])
    expect(backupDiff([entry('a')], parsed, null)).toMatchObject({
      added: 1, localOnly: 1, unchanged: 0, invalid: 2, skipped: 2,
    })
  })

  it('命中墓碑或撤销窗口时单列为不会恢复，不展示写入样例', () => {
    const existing = [
      { ...entry('a'), deleteAfter: at + 1 },
      { ...entry('b'), deleteAfter: at - 1 },
      entry('c'),
    ]
    const parsed = parse([entry('a', '新版', at + 1), entry('b'), entry('c', '新版', at + 1)])
    expect(backupDiff(existing, parsed, 'c')).toMatchObject({
      added: 0, updated: 0, unchanged: 0, localOnly: 0, blocked: 3, skipped: 3,
      addedSamples: [], updatedSamples: [],
    })
  })

  it('待撤销 id 尚不在库里也不能作为新增写入', () => {
    expect(backupDiff([], parse([entry('pending')]), 'pending')).toMatchObject({
      added: 0, blocked: 1, skipped: 1, addedSamples: [],
    })
  })

  it('同 id 只展示最终胜者，多余行单列，计数与 importSummary 一致', () => {
    const local = entry('a')
    const existing = [local, entry('b'), { ...entry('c'), deleteAfter: at + 1 }]
    const updated = entry('a', '后来较新', at + 2)
    const added = entry('d', '最终新增', at + 1)
    const parsed = parse([
      entry('a', '较新', at + 1), updated, entry('a', '同时间', at + 2),
      entry('b'), entry('b', '旧', at - 1),
      entry('c'), entry('c', '更新墓碑', at + 1),
      entry('d'), added, entry('e'), null,
    ])
    const diff = backupDiff(existing, parsed, 'e')
    expect(diff).toMatchObject({
      added: 1, updated: 1, unchanged: 1, localOnly: 0,
      duplicates: 5, invalid: 1, blocked: 2, skipped: 9,
      addedSamples: [added], updatedSamples: [{ local, incoming: updated }],
    })
    const merged = mergeEntries(existing, parsed.entries)
    expect(diff).toMatchObject(importSummary(parsed, merged, new Set(['c', 'e'])))
    expect(diff.unchanged + diff.duplicates + diff.invalid + diff.blocked).toBe(diff.skipped)
  })

  it('空备份只保留可见的本机记录', () => {
    const existing = [entry('a'), { ...entry('b'), deleteAfter: at }, entry('c')]
    expect(backupDiff(existing, parse([]), 'c')).toMatchObject({
      added: 0, updated: 0, unchanged: 0, localOnly: 1, blocked: 0, skipped: 0,
    })
  })

  it('空本机只新增，双方都空时没有变化', () => {
    expect(backupDiff([], parse([entry('a')]), null)).toMatchObject({
      added: 1, updated: 0, unchanged: 0, localOnly: 0, skipped: 0,
    })
    expect(backupDiff([], parse([]), null)).toMatchObject({
      added: 0, updated: 0, unchanged: 0, localOnly: 0, skipped: 0,
    })
  })

  it('新增和更新各最多展示三条，计数不截断', () => {
    const local = Array.from({ length: 5 }, (_, i) => entry(String(i)))
    const parsed = parse(local.flatMap(({ id }) => [entry(id, '更新', at + 1), entry('new-' + id)]))
    const diff = backupDiff(local, parsed, null)
    expect(diff).toMatchObject({ added: 5, updated: 5 })
    expect(diff.addedSamples).toHaveLength(3)
    expect(diff.updatedSamples).toHaveLength(3)
  })
})
