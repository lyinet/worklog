import { describe, expect, it } from 'vitest'
import {
  areSearchFiltersEqual, renameFilterPreset, snapshotFilterPreset, type FilterPreset,
} from './filterPresets'

const original: FilterPreset = {
  id: 'review', name: '复盘',
  filter: {
    query: '进度', excludeQuery: '待定', tag: '甲', tags: ['甲', '乙', '丙'], tagMatchMode: 'all',
    customRange: { start: '2028-02-29', end: '2028-03-02' }, pinnedOnly: true,
  },
}
const other: FilterPreset = { id: 'plan', name: '计划', filter: { tag: null, query: '安排' } }

describe('按编辑开始时的快照重命名常用筛选', () => {
  it('改名、修改条件或删除后拒绝覆盖，冲突优先于同名和空名校验', () => {
    const renamed = { ...original, name: '总结' }
    const changed = { ...original, filter: { ...original.filter, excludeQuery: '搁置' } }
    for (const latest of [[other, renamed], [changed, other], [other]]) {
      const before = structuredClone(latest)
      for (const name of ['总结', '  ', other.name]) {
        expect(renameFilterPreset(Object.freeze(latest), original.id, name, original)).toStrictEqual({
          ok: false, error: 'update-conflict', presets: before,
        })
        expect(latest).toStrictEqual(before)
      }
    }
  })

  it('标签换序即使搜索等价也算条件变化，快照独立保留原标签和日期', () => {
    const current = structuredClone(original)
    const snapshot = snapshotFilterPreset(current)
    // 首个标签不变，单独验证 tags 中的顺序。
    current.filter.tags!.splice(1, 2, '丙', '乙')
    expect(areSearchFiltersEqual(current.filter, snapshot.filter)).toBe(true)
    expect(renameFilterPreset([current], current.id, '汇总', snapshot).error).toBe('update-conflict')
    current.filter.tags!.splice(1, 2, '乙', '丙')
    current.filter.customRange!.end = '2028-03-05'
    expect(renameFilterPreset([current], current.id, '汇总', snapshot).error).toBe('update-conflict')
    expect(snapshot).toStrictEqual(original)
  })

  it('只换序时在最新位置改名，保留其他行的新增和修改，输入不变', () => {
    const updated = { ...other, name: '新计划', filter: { ...other.filter, pinnedOnly: true } }
    const added = { id: 'list', name: '清单', filter: { tag: null, query: '材料' } }
    const current = structuredClone(original)
    const latest = Object.freeze([added, updated, current])
    const before = structuredClone(latest)
    const renamed = { ...current, name: '周复盘' }
    const result = renameFilterPreset(latest, original.id, ' 周复盘 ', original)
    expect(result).toStrictEqual({
      ok: true, presets: [added, updated, renamed], preset: renamed, renamed: { before: current, after: renamed },
    })
    expect(result.presets[0]).toBe(added)
    expect(result.presets[1]).toBe(updated)
    expect(latest).toStrictEqual(before)
  })

  it('名称先去空白，24 字原样保留，超长截断后再判重', () => {
    const prefix = '甲'.repeat(23)
    const list = [original, other]
    const rename = (name: string) => renameFilterPreset(list, original.id, name, original)
    expect(rename('  ').error).toBe('empty-name')
    expect(rename(' 计划 ').error).toBe('duplicate-name')
    expect(rename(' ' + prefix + '末 ').preset?.name).toBe(prefix + '末')
    const truncated = rename(prefix + '末尾')
    expect(truncated.preset?.name).toBe(prefix + '…')
    expect(renameFilterPreset(truncated.presets, other.id, prefix + '另外', other).error).toBe('duplicate-name')
  })

  it('去空白后名称未变时沿用最新列表中的每个对象', () => {
    const current = structuredClone(original)
    const latest = [other, current]
    const result = renameFilterPreset(latest, original.id, ' 复盘 ', original)
    expect(result).toStrictEqual({ ok: true, presets: latest, preset: current })
    expect(result.presets[0]).toBe(other)
    expect(result.presets[1]).toBe(current)
    expect(result.preset).toBe(current)
  })

  it('快照必须对应目标，旧调用仍按 id 改名，缺失时返回 not-found', () => {
    const current = { ...original, name: '总结' }
    const latest = [current, other]
    expect(renameFilterPreset(latest, current.id, '变更', { ...current, id: other.id }).error).toBe('update-conflict')
    expect(renameFilterPreset(latest, current.id, '变更').presets).toStrictEqual([{ ...current, name: '变更' }, other])
    expect(renameFilterPreset([other], current.id, '变更').error).toBe('not-found')
  })
})
