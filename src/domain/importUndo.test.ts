import { describe, expect, it } from 'vitest'
import {
  formatImportUndoResult, planImportUndo, sameFilterPresets, sameSnippets, snapshotImport,
} from './importUndo'
import type { Entry } from './types'

const before: Entry = { id: 'a', text: '旧', tags: [], createdAt: 1, updatedAt: 2, pinned: true }
const after: Entry = { id: 'a', text: '新', tags: ['a', 'b'], createdAt: 1, updatedAt: 3 }
const added = { ...after, id: 'b' }

describe('planImportUndo', () => {
  it('按确认写入前的 id 分类，只移除新增、恢复覆盖，不处理无关记录', () => {
    const snapshot = snapshotImport([before], [after, added])
    const plan = planImportUndo([added, after, { ...after, id: 'local' }], snapshot)
    expect(plan).toEqual({ deletes: ['b'], writes: [before], skippedModified: 0, keptEntryIds: [] })
  })

  it('只列出跳过的 id，按新增、覆盖的快照顺序去重，计数与列表一致', () => {
    const another = { ...added, id: 'z' }
    const restored = { ...before, id: 'c' }
    const removed = { ...added, id: 'd' }
    const snapshot = snapshotImport(
      [before, restored],
      [after, another, removed, added, another, { ...after, id: 'c' }, after],
    )
    const changed = [after, added, another].map((entry) => ({ ...entry, text: '之后修改' }))
    const plan = planImportUndo([...changed, removed, { ...after, id: 'c' }], snapshot)
    expect(plan.deletes).toEqual(['d'])
    expect(plan.writes).toEqual([restored])
    expect(plan.keptEntryIds).toEqual(['z', 'b', 'a'])
    expect(plan.skippedModified).toBe(plan.keptEntryIds.length)
  })

  it('快照里同一 id 有不同版本时，已移除或恢复的 id 不再计为保留', () => {
    const snapshot = snapshotImport([before], [
      { ...added, text: '另一个新增版本' }, added, after, { ...after, text: '另一个覆盖版本' },
    ])
    expect(planImportUndo([added, after], snapshot)).toEqual({
      deletes: ['b'], writes: [before], skippedModified: 0, keptEntryIds: [],
    })
  })

  it.each<[string, Partial<Entry>]>([
    ['id', { id: 'missing' }],
    ['text', { text: '已编辑' }],
    ['tags 内容', { tags: ['a', 'c'] }],
    ['tags 长度', { tags: ['a'] }],
    ['tags 顺序', { tags: ['b', 'a'] }],
    ['tags 缺项', { tags: new Array<string>(2) }],
    ['createdAt', { createdAt: 2 }],
    ['updatedAt', { updatedAt: 4 }],
    ['pinned', { pinned: true }],
    ['deleteAfter', { deleteAfter: 0 }],
  ])('仅 %s 改变也同时保护新增和更新的记录', (_, change) => {
    const snapshot = snapshotImport([before], [after, added])
    const current = [after, added].map((entry) => ({ ...entry, ...change }))
    expect(planImportUndo(current, snapshot)).toEqual({
      deletes: [], writes: [], skippedModified: 2, keptEntryIds: ['b', 'a'],
    })
  })

  it('待删除 id 即使尚未标记也受保护，已删除的记录不会复活', () => {
    const snapshot = snapshotImport([before], [after, added])
    expect(planImportUndo([added], snapshot, added.id)).toEqual({
      deletes: [], writes: [], skippedModified: 2, keptEntryIds: ['b', 'a'],
    })
  })

  it('修改本机、备份或撤回计划的 tags 不影响快照', () => {
    const [local, incoming, extra] = [structuredClone(before), structuredClone(after), structuredClone(added)] as const
    const snapshot = snapshotImport([local], [incoming, extra])
    for (const entry of [local, incoming, extra]) entry.tags.push('变动')
    const plan = planImportUndo([after, added], snapshot)
    plan.writes[0]?.tags.push('变动')
    expect(snapshot).toEqual({ added: [added], updated: [{ before, after }] })
  })
})

describe('sameSnippets', () => {
  const item = { id: 's', label: '例会', body: '进度', createdAt: 1, updatedAt: 2 }
  const other = { ...item, id: 't' }

  it('检查片段数量、顺序和所有字段', () => {
    expect(sameSnippets([{ ...item }], [item])).toBe(true)
    expect(sameSnippets([], [item])).toBe(false)
    expect(sameSnippets([other, item], [item, other])).toBe(false)
    for (const change of [{ id: 'x' }, { label: '新' }, { body: '新' }, { createdAt: 2 }, { updatedAt: 3 }]) {
      expect(sameSnippets([{ ...item, ...change }], [item])).toBe(false)
    }
    expect(sameSnippets([{ ...item, extra: true }], [item])).toBe(false)
    expect(sameSnippets([null], [item])).toBe(false)
    expect(sameSnippets(['片段'], [item])).toBe(false)
  })
})

describe('sameFilterPresets', () => {
  const preset = {
    id: 'p',
    name: '筛选',
    filter: {
      query: '联调', tag: 'api', tags: ['api', 'web'], tagMatchMode: 'all' as const,
      dayKey: '2026-12-28', pinnedOnly: true,
    },
  }

  it('比较筛选内部字段、标签顺序、可选字段和预设顺序', () => {
    expect(sameFilterPresets([structuredClone(preset)], [preset])).toBe(true)
    expect(sameFilterPresets([{ ...preset, filter: { ...preset.filter, tags: ['web', 'api'] } }], [preset])).toBe(false)
    expect(sameFilterPresets([{ ...preset, filter: { ...preset.filter, pinnedOnly: false } }], [preset])).toBe(false)
    expect(sameFilterPresets([{ ...preset, filter: { ...preset.filter, untaggedOnly: false } }], [preset])).toBe(false)
    expect(sameFilterPresets([{ ...preset, filter: { ...preset.filter, dayKey: '2026-12-27' } }], [preset])).toBe(false)
    expect(sameFilterPresets([preset, { ...preset, id: 'q' }], [preset])).toBe(false)
    const other = { ...preset, id: 'q', filter: { query: '', tag: null, untaggedOnly: true } }
    expect(sameFilterPresets([other, preset], [preset, other])).toBe(false)
    expect(sameFilterPresets([{ ...other, filter: { query: '', tag: null } }], [other])).toBe(false)
  })
})

describe('formatImportUndoResult', () => {
  const counts = { removed: 2, restored: 1, skippedModified: 0, keptEntryIds: [] }

  it('区分没有令牌、全部撤回和保留部分修改', () => {
    expect(formatImportUndoResult(null)).toBe('没有可撤回的导入')
    expect(formatImportUndoResult(counts)).toBe('已撤回本次导入：移除 2 条、恢复 1 条')
    expect(formatImportUndoResult({ ...counts, skippedModified: 3, keptEntryIds: ['a', 'b', 'c'] }))
      .toContain('3 条在导入后被修改过，已保留')
  })

  it('区分片段恢复、内容变化和存储失败', () => {
    expect(formatImportUndoResult({ ...counts, snippets: 'restored' })).toContain('常用片段已恢复')
    expect(formatImportUndoResult({ ...counts, snippets: 'skipped' })).toContain('常用片段有变动，已保留')
    expect(formatImportUndoResult({ ...counts, snippets: 'failed' })).toContain('常用片段读写失败，未恢复')
  })

  it('区分常用筛选恢复、内容变化和存储失败', () => {
    expect(formatImportUndoResult({ ...counts, filterPresets: 'restored' })).toContain('常用筛选已恢复')
    expect(formatImportUndoResult({ ...counts, filterPresets: 'skipped' })).toContain('常用筛选有变动，已保留')
    expect(formatImportUndoResult({ ...counts, filterPresets: 'failed' })).toContain('常用筛选读写失败，未恢复')
  })
})
