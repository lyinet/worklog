import { describe, expect, it } from 'vitest'
import { undoFilterPresetUpdate, updateFilterPreset, type FilterPreset } from './filterPresets'
import type { SearchFilters } from './search'
import { describeSearchConditions } from './summary'

const original: FilterPreset = {
  id: 'review',
  name: '阶段复盘',
  filter: {
    query: '进度', excludeQuery: '草稿', pinnedOnly: true,
    tag: '计划', tags: ['计划', '复盘'], tagMatchMode: 'all',
    dateRange: 'all', customRange: { start: '2028-02-29', end: '2028-03-03' },
  },
}
const exact: SearchFilters = {
  query: '待办', tag: null, tags: [], tagMatchMode: 'any',
  dateRange: 'all', dayKey: '2028-03-01', untaggedOnly: true,
}

function item(id: string): FilterPreset {
  return { id, name: '筛选' + id, filter: { query: id, tag: null } }
}

describe('更新常用筛选的条件', () => {
  it('原位替换为指定日和无标签，撤销恢复完整的跨月条件，两次都不修改输入', () => {
    const list = Object.freeze([item('a'), original, item('b')])
    const before = structuredClone(list)
    const after = { ...original, filter: exact }
    const result = updateFilterPreset(list, original, exact)
    expect(result).toStrictEqual({
      ok: true, presets: [item('a'), after, item('b')], preset: after, updated: { before: original, after },
    })
    expect(list).toStrictEqual(before)
    const saved = structuredClone(result.presets)
    expect(undoFilterPresetUpdate(Object.freeze(result.presets), result.updated!)).toStrictEqual({
      ok: true, presets: before, preset: original,
    })
    expect(result.presets).toStrictEqual(saved)
  })

  it('更新时规范化关键词、多标签与日期，快照不和输入或结果共用可变字段', () => {
    const draft = {
      ...original.filter, query: ' 进度 ', excludeQuery: ' 草稿 ',
      tags: ['计划', '复盘', '计划'], customRange: { start: '2028-02-29', end: '2028-03-03' },
      dayKey: '2028-01-01',
    }
    const prior = structuredClone(original)
    prior.filter.query = '旧进度'
    const previous = structuredClone(prior)
    const result = updateFilterPreset([prior], prior, draft)
    expect(result.preset).toStrictEqual(original)
    expect(draft.tags).toHaveLength(3)
    expect(draft.dayKey).toBe('2028-01-01')
    draft.tags.pop()
    draft.customRange.end = '2028-03-10'
    prior.filter.tags!.reverse()
    prior.filter.customRange!.start = '2028-02-28'
    result.preset!.filter.tags!.pop()
    result.preset!.filter.customRange!.end = '2028-03-20'
    expect(result.updated).toStrictEqual({ before: previous, after: original })
    const restored = undoFilterPresetUpdate([original], result.updated!)
    expect(restored.preset).toStrictEqual(previous)
    expect(restored.preset!.filter.tags).not.toBe(result.updated!.before.filter.tags)
    expect(restored.preset!.filter.customRange).not.toBe(result.updated!.before.filter.customRange)
  })

  it('撤销保留旧版单标签条件的原始字段，不补写缺省字段', () => {
    const legacy: FilterPreset = { ...item('old'), filter: { query: '进度', tag: '计划', dateRange: 'lastWeek' } }
    const result = updateFilterPreset([legacy], legacy, exact)
    expect(result.updated!.before).toStrictEqual(legacy)
    expect(undoFilterPresetUpdate(result.presets, result.updated!).presets).toStrictEqual([legacy])
  })

  it('空条件和未填完、倒置或不存在的日期均拒绝，不能仅保存剩余的关键词', () => {
    const list = [original]
    expect(updateFilterPreset(list, original, { query: ' ', excludeQuery: '  ', tag: null })).toEqual({
      ok: false, error: 'empty-filter', presets: list,
    })
    for (const customRange of [
      { start: '', end: '2028-03-01' }, { start: '2028-03-01', end: '' },
      { start: '2028-03-02', end: '2028-03-01' }, { start: '2028-02-30', end: '2028-03-01' },
    ]) {
      const filter = { query: '有效关键词', tag: null, customRange }
      expect(updateFilterPreset(list, original, filter)).toEqual({ ok: false, error: 'invalid-range', presets: list })
    }
  })

  it('标签倒序仍等价，区分自身未变化、与其他项重复以及匹配方式变化', () => {
    const other = item('other')
    const list = [original, other]
    const reversed = { ...original.filter, tags: ['复盘', '计划'], tag: '复盘' }
    expect(updateFilterPreset(list, original, reversed)).toEqual({ ok: false, presets: list, error: 'unchanged-filter' })
    expect(updateFilterPreset(list, other, reversed)).toEqual({ ok: false, presets: list, error: 'duplicate-filter' })
    const result = updateFilterPreset(list, other, { ...reversed, tagMatchMode: 'any' })
    expect(result.preset?.filter.tagMatchMode).toBe('any')
  })

  it('已满 20 个仍可更新，撤销跟随目标的新位置，不能再次撤销', () => {
    const others = Array.from({ length: 19 }, (_, index) => item(String(index)))
    const result = updateFilterPreset([...others, original], original, exact)
    expect(result.presets).toStrictEqual([...others, { ...original, filter: exact }])
    const moved = [result.preset!, ...others]
    const restored = undoFilterPresetUpdate(moved, result.updated!)
    expect(restored.presets).toStrictEqual([original, ...others])
    expect(undoFilterPresetUpdate(restored.presets, result.updated!)).toEqual({
      ok: false, presets: restored.presets, error: 'undo-update-conflict',
    })
  })

  it('条件说明涵盖多标签、组合日期和开关，空条件返回 null，均不带条数', () => {
    expect(describeSearchConditions(original.filter)).toBe(
      '关键词 "进度" · 排除：草稿 · #计划 + #复盘（满足全部） · 2028-02-29 ~ 2028-03-03 · 仅看置顶',
    )
    expect(describeSearchConditions({ ...exact, dateRange: 'thisMonth' })).toBe(
      '关键词 "待办" · 本月 · 2028-03-01 · 无标签',
    )
    expect(describeSearchConditions({ query: '', tag: null })).toBeNull()
  })
})
