import { describe, expect, it } from 'vitest'
import {
  MAX_FILTER_PRESET_NAME_LENGTH, renameFilterPreset, undoFilterPresetRename,
  type FilterPreset, type UpdatedFilterPreset,
} from './filterPresets'

const before: FilterPreset = {
  id: 'review', name: '复盘',
  filter: {
    query: '进度', excludeQuery: '草稿', tag: '甲', tags: ['甲', '乙', '丙'], tagMatchMode: 'all',
    dateRange: 'all', customRange: { start: '2028-02-29', end: '2028-03-02' }, pinnedOnly: true,
  },
}
const after = { ...before, name: '月复盘' }
const other: FilterPreset = { id: 'list', name: '清单', filter: { query: '材料', tag: null } }
const renamed = { before, after }

function expectConflict(items: FilterPreset[], record: UpdatedFilterPreset = renamed) {
  const saved = structuredClone(items)
  expect(undoFilterPresetRename(Object.freeze(items), record)).toStrictEqual({
    ok: false, error: 'undo-update-conflict', presets: saved,
  })
  expect(items).toStrictEqual(saved)
}

describe('撤销常用筛选重命名', () => {
  it('只记录实际保存的名称，前后快照的标签和日期均独立于输入和结果', () => {
    const current = structuredClone(before)
    const items = Object.freeze([current, other])
    const result = renameFilterPreset(items, current.id, ' 月复盘 ', before)
    expect(items).toStrictEqual([before, other])
    expect(result.renamed).toStrictEqual(renamed)
    current.filter.tags!.reverse()
    result.preset!.filter.customRange!.end = '2028-03-11'
    expect(result.renamed).toStrictEqual(renamed)
    expect(result.renamed!.before.filter.tags).not.toBe(result.renamed!.after.filter.tags)
    expect(result.renamed!.before.filter.customRange).not.toBe(result.renamed!.after.filter.customRange)
  })

  it('未变化、校验失败、目标缺失和编辑冲突都不生成撤销记录', () => {
    const items = Object.freeze([before, other])
    const unchanged = renameFilterPreset(items, before.id, ' 复盘 ', before)
    expect(unchanged.ok).toBe(true)
    expect(unchanged).not.toHaveProperty('renamed')
    for (const result of [
      renameFilterPreset(items, before.id, ' '),
      renameFilterPreset(items, before.id, other.name),
      renameFilterPreset(items, 'missing', after.name),
      renameFilterPreset(items, before.id, after.name, after),
    ]) {
      expect(result.ok).toBe(false)
      expect(result).not.toHaveProperty('renamed')
    }
  })

  it('原位恢复旧版单标签筛选，只改名称，不补写可选字段，也不能撤销两次', () => {
    const legacy: FilterPreset = { ...before, filter: { query: '进度', tag: '甲' } }
    const result = renameFilterPreset([other, legacy], legacy.id, after.name)
    const saved = structuredClone(result.presets)
    const restored = undoFilterPresetRename(Object.freeze(result.presets), result.renamed!)
    expect(restored).toStrictEqual({ ok: true, presets: [other, legacy], preset: legacy })
    expect(result.presets).toStrictEqual(saved)
    expectConflict(restored.presets, result.renamed!)
  })

  it('列表换序后跟随最新位置，其他筛选的新增和修改保持不变', () => {
    const result = renameFilterPreset([before, other], before.id, after.name, before)
    const changed = { ...other, name: '新清单', filter: { ...other.filter, untaggedOnly: true } }
    const added = { ...other, id: 'next', filter: { query: '下次', tag: null } }
    const latest = Object.freeze([added, changed, structuredClone(after)])
    const saved = structuredClone(latest)
    const restored = undoFilterPresetRename(latest, result.renamed!)
    expect(restored.presets).toStrictEqual([added, changed, before])
    expect(restored.presets[0]).toBe(added)
    expect(restored.presets[1]).toBe(changed)
    expect(latest).toStrictEqual(saved)
  })

  it('目标被删除、同名替换、再次改名或条件变化时拒绝，标签顺序也要一致', () => {
    expectConflict([other])
    expectConflict([{ ...after, id: 'replacement' }])
    expectConflict([other, { ...after, name: '总结' }])
    for (const filter of [
      { ...after.filter, excludeQuery: '待定' },
      { ...after.filter, tags: ['甲', '丙', '乙'] },
      { ...after.filter, customRange: { start: '2028-02-29', end: '2028-03-03' } },
    ]) expectConflict([{ ...after, filter }, other])
  })

  it('原名称已占用时拒绝恢复，判重时去掉空白并按名称上限截断', () => {
    const prefix = '甲'.repeat(MAX_FILTER_PRESET_NAME_LENGTH - 1)
    for (const [name, occupied] of [
      [before.name, before.name], [before.name, ' 复盘 '], [prefix + '…', ' ' + prefix + '尾部 '],
    ] as const) {
      const items = Object.freeze([{ ...other, name: occupied }, after])
      const saved = structuredClone(items)
      expect(undoFilterPresetRename(items, { before: { ...before, name }, after })).toStrictEqual({
        ok: false, error: 'restore-duplicate', presets: saved,
      })
      expect(items).toStrictEqual(saved)
    }
  })

  it('拒绝前后 id 不同、名称相同或条件不同的记录', () => {
    for (const invalid of [
      { ...before, id: other.id },
      { ...before, name: after.name },
      { ...before, filter: { ...before.filter, query: '变更' } },
      { ...before, filter: { ...before.filter, tags: ['甲', '丙', '乙'] } },
    ]) expectConflict([after, other], { before: invalid, after })
  })

  it('不让规范化掩盖快照缺失或多出的字段，单纯字段排列不同仍可撤销', () => {
    const incomplete = structuredClone(before)
    delete incomplete.filter.dateRange
    const missingName = { id: before.id, filter: before.filter } as FilterPreset
    const extra = { ...before, extra: true }
    const extraCondition = { ...before, filter: { ...before.filter, untaggedOnly: false } }
    for (const invalid of [incomplete, missingName, extra, extraCondition]) {
      expectConflict([after], { before: invalid, after })
    }
    expectConflict([{ ...after, filter: { ...after.filter, untaggedOnly: false } }])
    const reordered = { ...after, filter: { ...after.filter, customRange: { end: '2028-03-02', start: '2028-02-29' } } }
    expect(undoFilterPresetRename([reordered], renamed).presets).toStrictEqual([before])
  })

  it('写回与判重使用同一个去空白、截断后的名称，拒绝空名和规范化后未变化的记录', () => {
    const prefix = '长'.repeat(MAX_FILTER_PRESET_NAME_LENGTH - 1)
    const previous = { ...before, name: '  ' + prefix + '尾部  ' }
    const record = { before: previous, after }
    expect(undoFilterPresetRename([after], record).preset?.name).toBe(prefix + '…')
    expect(undoFilterPresetRename([after, { ...other, name: prefix + '…' }], record).error).toBe('restore-duplicate')
    for (const name of ['   ', ' 月复盘 ']) expectConflict([after], { before: { ...before, name }, after })
  })
})
