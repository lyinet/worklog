import { describe, expect, it } from 'vitest'
import { deleteFilterPreset, restoreFilterPreset, type FilterPreset } from './filterPresets'

function preset(id: string): FilterPreset {
  return { id, name: '筛选' + id, filter: { query: id, tag: null } }
}

const review: FilterPreset = {
  id: 'review',
  name: '阶段复盘 A',
  filter: {
    query: '进度',
    excludeQuery: '草稿',
    tag: '计划',
    tags: ['计划', '复盘'],
    tagMatchMode: 'all',
    dateRange: 'all',
    customRange: { start: '2026-02-27', end: '2026-03-02' },
    pinnedOnly: true,
  },
}
const deleted = { preset: review, index: 1 }

describe('restoreFilterPreset', () => {
  it('首项、中间项和末项都按原位置恢复，不修改输入数组', () => {
    const list = Object.freeze([preset('a'), review, preset('b')])
    for (const [index, item] of list.entries()) {
      const remaining = Object.freeze(deleteFilterPreset(list, item.id).presets)
      const result = restoreFilterPreset(remaining, { preset: item, index })
      expect(result).toStrictEqual({ ok: true, presets: list, preset: item })
      expect(remaining).toEqual(list.filter((other) => other.id !== item.id))
    }
  })

  it('保留原 id、名称、自选日期、多标签、排除词和置顶条件，不改动其他筛选', () => {
    const before = structuredClone(review)
    const current = [preset('c'), preset('b'), preset('a')]
    const result = restoreFilterPreset(current, deleted)
    expect(result.preset).toStrictEqual(before)
    expect(result.presets).toStrictEqual([preset('c'), before, preset('b'), preset('a')])
    expect(review).toStrictEqual(before)
  })

  it('列表缩短后追加到末尾，空列表只恢复被删项', () => {
    const original = { preset: review, index: 3 }
    expect(restoreFilterPreset([preset('a')], original).presets).toEqual([preset('a'), review])
    expect(restoreFilterPreset([], original).presets).toEqual([review])
  })

  it('19 个时能恢复第 20 个，满额时优先报告容量限制', () => {
    const items = Array.from({ length: 19 }, (_, index) => preset(String(index)))
    const full = restoreFilterPreset(items, deleted)
    expect(full.ok).toBe(true)
    expect(full.presets).toHaveLength(20)
    expect(restoreFilterPreset(Object.freeze(full.presets), deleted)).toEqual({
      ok: false, error: 'restore-limit-reached', presets: full.presets,
    })
  })

  it('相同 id 或去掉首尾空白后同名时拒绝恢复，名称仍区分大小写', () => {
    const other = preset('other')
    for (const conflict of [{ ...other, id: review.id }, { ...other, name: '  阶段复盘 A  ' }]) {
      expect(restoreFilterPreset([conflict], deleted)).toEqual({
        ok: false, error: 'restore-duplicate', presets: [conflict],
      })
    }
    expect(restoreFilterPreset([{ ...other, name: '阶段复盘 a' }], deleted).ok).toBe(true)
  })

  it('标签顺序不影响等价判断，匹配模式或排除词不同则允许恢复', () => {
    const filter = { ...review.filter, tag: '复盘', tags: ['复盘', '计划'] }
    const other = { ...preset('other'), filter }
    expect(restoreFilterPreset([other], deleted)).toEqual({
      ok: false, error: 'restore-duplicate', presets: [other],
    })
    expect(restoreFilterPreset([{ ...other, filter: { ...filter, tagMatchMode: 'any' } }], deleted).ok).toBe(true)
    expect(restoreFilterPreset([{ ...other, filter: { ...filter, excludeQuery: '暂停' } }], deleted).ok).toBe(true)
  })
})
