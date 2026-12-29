import { describe, expect, it } from 'vitest'
import { toJSON } from './export'
import {
  MAX_FILTER_PRESETS,
  MAX_FILTER_PRESET_NAME_LENGTH,
  areSearchFiltersEqual,
  createFilterPreset,
  deleteFilterPreset,
  filterFilterPresets,
  isPresetActive,
  mergeFilterPresets,
  moveFilterPreset,
  normalizeFilterPreset,
  normalizeFilterPresetQuery,
  normalizeSearchFilter,
  parseFilterPresets,
  presetToFilters,
  renameFilterPreset,
  serializeFilterPresets,
  syncFilterPresetsOnTagRename,
  tryParseFilterPresets,
  type FilterPreset,
} from './filterPresets'
import { parseBackup } from './import'
import { EMPTY_FILTERS, type SearchFilters } from './search'

function filter(changes: Partial<SearchFilters> = {}): SearchFilters {
  return { ...EMPTY_FILTERS, ...changes }
}

function preset(id: string, changes: Partial<SearchFilters> = {}, name = id): FilterPreset {
  return normalizeFilterPreset({ id, name, filter: filter(changes) })
}

describe('filter presets', () => {
  it('按名称或关键词匹配预设，忽略大小写和查询首尾空白', () => {
    const values = [
      preset('release', { query: '发布' }, 'WEEKLY REVIEW'),
      preset('review', { query: '复盘' }, 'weekly plan'),
      preset('plan', { query: '周报' }, 'Alpha Release'),
    ]
    const before = values.map((value) => ({ ...value }))

    expect(normalizeFilterPresetQuery('  WEEKLY  ')).toBe('weekly')
    const weeklyMatches = filterFilterPresets(values, '  weekly  ')
    expect(weeklyMatches.map(({ id }) => id)).toEqual(['release', 'review'])
    expect(weeklyMatches[0]).toBe(values[0])
    expect(weeklyMatches[1]).toBe(values[1])
    expect(filterFilterPresets(values, 'WEEKLY').map(({ id }) => id)).toEqual(['release', 'review'])
    expect(filterFilterPresets(values, 'lease').map(({ id }) => id)).toEqual(['plan'])
    expect(filterFilterPresets(values, ' 发布 ')).toEqual([values[0]])
    expect(filterFilterPresets(values, '归档')).toEqual([])
    expect(values).toEqual(before)
  })

  it('按面板显示的标签、排除文字、日期和空条件文案查找', () => {
    const tagged = preset('tagged', { tags: ['Blue'] })
    const excluded = preset('excluded', { excludeQuery: '草稿' })
    const weekly = preset('weekly', { dateRange: 'thisWeek' })
    const day = preset('day', { dayKey: '2026-05-12' })
    const empty = { id: 'empty', name: '全部', filter: filter({}) }
    const values = [tagged, excluded, weekly, day, empty]

    expect(filterFilterPresets(values, '  #bLuE  ')).toEqual([tagged])
    expect(filterFilterPresets(values, '排除：草稿')).toEqual([excluded])
    expect(filterFilterPresets(values, '本周')).toEqual([weekly])
    expect(filterFilterPresets(values, '2026-05-12')).toEqual([day])
    expect(filterFilterPresets(values, '无筛选条件')).toEqual([empty])
  })

  it('名称和条件混合命中时保留原顺序，每个预设只出现一次', () => {
    const byCondition = preset('first', { query: 'Blue sky' }, '绘画')
    const other = preset('second', { query: '手工' }, '折纸')
    const byName = preset('third', { query: '音乐' }, 'Blue notes')
    const both = preset('fourth', { tags: ['blue'] }, 'BLUE')
    const values = [byCondition, other, byName, both]

    expect(filterFilterPresets(values, '  bLUe ')).toEqual([byCondition, byName, both])
    expect(values).toEqual([byCondition, other, byName, both])
  })

  it('空查询返回保持顺序的浅拷贝，且不修改输入', () => {
    const values = [
      preset('first', { query: '一' }, '第一项'),
      preset('second', { query: '二' }, '第二项'),
    ]
    const before = [...values]
    const firstName = values[0]!.name
    const firstFilter = values[0]!.filter

    const empty = filterFilterPresets(values, '')

    expect(empty).toEqual(values)
    expect(empty).not.toBe(values)
    expect(empty[0]).toBe(values[0])
    expect(empty[1]).toBe(values[1])
    expect(values).toEqual(before)
    expect(values[0]!.name).toBe(firstName)
    expect(values[0]!.filter).toBe(firstFilter)
    expect(filterFilterPresets(values, '   ')).toEqual(values)
    expect(filterFilterPresets(values, '不存在')).toEqual([])
  })

  it('按 id、名称和等价筛选去重，并在 20 个上限后跳过', () => {
    const local = [
      preset('same-id', { query: '本机' }, '本机名称'),
      preset('same-name', { query: '旧条件' }, '相同名称'),
      preset('same-filter', { query: '等价' }, '本机筛选'),
    ]
    const incoming = [
      preset('same-id', { query: '备份' }, '备份名称'),
      preset('new-name', { query: '新条件' }, '相同名称'),
      preset('new-filter', { query: '等价' }, '另一个名称'),
      preset('new', { query: '新的' }, '新的'),
      preset('new-duplicate', { query: '新的' }, '新的副本'),
    ]
    expect(mergeFilterPresets(local, incoming)).toEqual({
      merged: [...local, incoming[3]],
      added: 1,
      unchanged: 0,
      skipped: 4,
    })

    const full = Array.from({ length: MAX_FILTER_PRESETS }, (_, index) =>
      preset(String(index), { query: String(index) }),
    )
    expect(mergeFilterPresets(full, [preset('extra', { query: '额外' })])).toMatchObject({
      merged: full, added: 0, unchanged: 0, skipped: 1,
    })
    expect(mergeFilterPresets(full, full)).toEqual({
      merged: full, added: 0, unchanged: 0, skipped: MAX_FILTER_PRESETS,
    })

    const almostFull = full.slice(0, MAX_FILTER_PRESETS - 1)
    const last = preset('last', { query: '最后一个' })
    const overflow = preset('overflow', { query: '超额' })
    const limited = mergeFilterPresets(almostFull, [last, overflow])
    expect(limited.merged).toEqual([...almostFull, last])
    expect(limited).toMatchObject({ added: 1, unchanged: 0, skipped: 1 })
    expect(limited.added + limited.unchanged + limited.skipped).toBe(2)
  })

  it('备份内每个 id 只处理第一项，首项冲突时也不会再导入同 id 的另一项', () => {
    const local = preset('local', { query: '本机' }, '本机名称')
    const first = preset('first', { query: '一' })
    const last = preset('last', { query: '二' })
    const incoming = [
      preset('conflict', { query: '同名' }, local.name),
      preset('conflict', { query: '换名称' }),
      first,
      preset('first', { query: '换条件' }, '另一项'),
      preset('other', { query: '别的条件' }, first.name),
      last,
    ]
    expect(mergeFilterPresets([local], incoming)).toEqual({
      merged: [local, first, last], added: 2, unchanged: 0, skipped: 4,
    })
  })

  it('只有同 id、同名且条件等价才记一次无变化，其余冲突均跳过', () => {
    const tags = ['api', 'web']
    const reversed = ['web', 'api']
    const local = [preset('a', { tags }), preset('b', { query: '查询' }), preset('c', { pinnedOnly: true })]
    const equivalent = preset('a', { tags: reversed })
    const incoming = [
      equivalent, equivalent,
      preset('b', { query: '查询' }, '改名'),
      preset('c', { pinnedOnly: true, query: '改条件' }),
      preset('d', { tags: reversed }),
    ]
    expect(mergeFilterPresets(local, incoming)).toEqual({
      merged: local, added: 0, unchanged: 1, skipped: 4,
    })
  })

  it('规范化名称、查询、标签、布尔值和日期字段', () => {
    const value = normalizeFilterPreset({
      id: 'a',
      name: `  ${'很长的名称'.repeat(8)}  `,
      filter: {
        query: '  联调  ',
        tag: '旧镜像',
        tags: [' 发布 ', '', '测试', '发布'],
        tagMatchMode: 'all',
        dateRange: 'bad' as SearchFilters['dateRange'],
        dayKey: '2026-02-31',
        pinnedOnly: false,
        untaggedOnly: false,
      },
    })
    expect(value.name.length).toBe(24)
    expect(value.filter).toEqual({
      query: '联调',
      tag: '发布',
      tags: ['发布', '测试'],
      tagMatchMode: 'all',
      dateRange: 'all',
      dayKey: '2026-02-31',
    })
    expect(normalizeFilterPreset({
      id: 'b',
      name: '无标签',
      filter: filter({ tags: ['发布'], untaggedOnly: true, tagMatchMode: 'all' }),
    }).filter).toEqual({
      query: '', tag: null, tags: [], tagMatchMode: 'any', dateRange: 'all', untaggedOnly: true,
    })
  })

  it('创建成功并拒绝空筛选、空名称、重名、重复筛选和超限', () => {
    const created = createFilterPreset([], '  置顶联调  ', filter({ query: '联调', pinnedOnly: true }), {
      makeId: () => 'a',
    })
    expect(created.ok).toBe(true)
    expect(created.preset).toMatchObject({ id: 'a', name: '置顶联调' })
    expect(created.presets).toHaveLength(1)
    expect(createFilterPreset([], '  ', filter({ query: '联调' })).error).toBe('empty-name')
    expect(createFilterPreset([], '空', filter()).error).toBe('empty-filter')
    expect(createFilterPreset([], '空白查询', filter({ query: '   ', dateRange: 'all' })).error).toBe('empty-filter')
    expect(createFilterPreset(created.presets, ' 置顶联调 ', filter({ query: '其他' })).error)
      .toBe('duplicate-name')
    expect(createFilterPreset(created.presets, '其他', filter({ query: '联调', pinnedOnly: true })).error)
      .toBe('duplicate-filter')

    const full = Array.from({ length: MAX_FILTER_PRESETS }, (_, index) => preset(String(index), { query: String(index) }))
    expect(createFilterPreset(full, '新预设', filter({ query: '新' })).error).toBe('limit-reached')
  })

  it.each([
    ['lastWeek', '上周'],
    ['yesterday', '昨天'],
    ['recent7', '最近 7 天'],
    ['lastMonth', '上月'],
    ['thisYear', '今年'],
    ['lastYear', '去年'],
  ] as const)('只选%s也能保存，序列化后重新应用仍保留时间范围', (dateRange, name) => {
    const range = filter({ dateRange })
    const created = createFilterPreset([], name, range)
    expect(created.ok).toBe(true)
    const restored = parseFilterPresets(serializeFilterPresets(created.presets))
    expect(restored).toHaveLength(1)
    const saved = restored[0]!
    expect(presetToFilters(saved).dateRange).toBe(dateRange)
    expect(isPresetActive(saved, range)).toBe(true)
    expect(isPresetActive(saved, EMPTY_FILTERS)).toBe(false)
  })

  it('仅排除也可保存和应用，按去掉首尾空白的排除词判断重复和选中状态', () => {
    const current = filter({ excludeQuery: '  API Review  ' })
    const created = createFilterPreset([], '跳过评审', current)
    expect(created.ok).toBe(true)
    expect(created.preset?.filter.excludeQuery).toBe('API Review')
    const restored = parseFilterPresets(serializeFilterPresets(created.presets))
    expect(restored).toEqual(created.presets)
    const saved = restored[0]!
    expect(presetToFilters(saved).excludeQuery).toBe('API Review')
    expect(isPresetActive(saved, current)).toBe(true)
    expect(isPresetActive(saved, EMPTY_FILTERS)).toBe(false)
    expect(createFilterPreset(restored, '重复', current).error).toBe('duplicate-filter')
    const other = filter({ excludeQuery: '周会' })
    expect(isPresetActive(saved, other)).toBe(false)
    expect(createFilterPreset(restored, '跳过周会', other).ok).toBe(true)
  })

  it('空白排除视为未设置，不写入存储或备份', () => {
    const blank = { excludeQuery: ' \t ' }
    expect(createFilterPreset([], '空', filter(blank)).error).toBe('empty-filter')
    const current = filter({ query: '会议', ...blank })
    expect(areSearchFiltersEqual(current, { query: '会议', tag: null })).toBe(true)
    expect(normalizeSearchFilter(current)).not.toHaveProperty('excludeQuery')
    const presets = [{ id: 'a', name: '会议', filter: current }]
    expect(serializeFilterPresets(presets)).not.toContain('excludeQuery')
    expect(toJSON([], [], presets)).not.toContain('excludeQuery')
  })

  it('JSON 备份往返保留排除词，合并时区分关键词相同、排除不同的预设', () => {
    const presets = [
      { id: 'a', name: '其他会议', filter: filter({ query: '会议', excludeQuery: ' 周会 ' }) },
      { id: 'b', name: '跳过例会', filter: filter({ excludeQuery: '例会' }) },
    ]
    const backup = parseBackup(toJSON([], undefined, presets))
    expect(backup.filterPresetsInvalid).toBe(0)
    expect(backup.filterPresets).toEqual([
      preset('a', { query: '会议', excludeQuery: '周会' }, '其他会议'),
      preset('b', { excludeQuery: '例会' }, '跳过例会'),
    ])
    const local = preset('local', { query: '会议' })
    expect(mergeFilterPresets([local], backup.filterPresets!).added).toBe(2)
  })

  it('旧预设和排除字段损坏的预设仍可读取，丢弃坏字段后为空的项跳过', () => {
    const legacy = { id: '旧', name: '旧', filter: { query: '会议' } }
    const damaged = [null, 1, true, ['周会'], {}].map((excludeQuery, i) => ({
      id: String(i), name: String(i), filter: { query: '联调', pinnedOnly: true, excludeQuery },
    }))
    const values = [legacy, ...damaged, { id: '空', name: '空', filter: { excludeQuery: false } }]
    const expected = [
      preset('旧', { query: '会议' }),
      ...damaged.map(({ id }) => preset(id, { query: '联调', pinnedOnly: true })),
    ]
    expect(tryParseFilterPresets(JSON.stringify(values))).toStrictEqual(expected)
    const backup = parseBackup(JSON.stringify({ version: 1, entries: [], filterPresets: values }))
    expect(backup.filterPresets).toStrictEqual(expected)
    expect(backup.filterPresetsInvalid).toBe(1)
  })

  it('规范化自选日期只保留起止日，清除旧精确日和预设范围', () => {
    const customRange = { start: '2026-12-03', end: '2026-12-18', extra: '忽略' }
    const result = normalizeSearchFilter({ customRange, dayKey: '2026-12-01', dateRange: 'today' })
    expect(result.dateRange).toBe('all')
    expect(result).not.toHaveProperty('dayKey')
    expect(result.customRange).toEqual({ start: '2026-12-03', end: '2026-12-18' })
  })

  it('自选日期可单独保存、序列化和应用，任一端不同时不算重复', () => {
    const customRange = { start: '2024-02-29', end: '2024-03-05' }
    const current = filter({ customRange })
    const created = createFilterPreset([], '跨月', current)
    expect(created.ok).toBe(true)
    const restored = parseFilterPresets(serializeFilterPresets(created.presets))
    expect(restored).toHaveLength(1)
    const saved = restored[0]!
    expect(presetToFilters(saved).customRange).toEqual(customRange)
    expect(isPresetActive(saved, current)).toBe(true)
    expect(isPresetActive(saved, EMPTY_FILTERS)).toBe(false)
    expect(createFilterPreset(restored, '相同', current).error).toBe('duplicate-filter')
    for (const changed of [{ start: '2024-02-28' }, { end: '2024-03-06' }]) {
      const other = filter({ customRange: { ...customRange, ...changed } })
      expect(isPresetActive(saved, other)).toBe(false)
      expect(createFilterPreset(restored, '不同', other).ok).toBe(true)
    }
  })

  it('填写中的自选区间不命中同关键词的预设，也不能丢掉日期后保存', () => {
    const draft = filter({ query: '联调', customRange: { start: '2026-12-03', end: '' } })
    expect(areSearchFiltersEqual(draft, filter({ query: '联调' }))).toBe(false)
    expect(createFilterPreset([], '联调', draft).error).toBe('invalid-range')
  })

  it('存储中损坏的区间单独丢弃，其他条件和旧预设仍可读取', () => {
    const damaged = [
      null, '2026-12-03', { start: '2026-12-03' },
      { start: ['2026-12-03'], end: '2026-12-18' },
      { start: '2026-02-30', end: '2026-12-18' },
      { start: '2026-12-18', end: '2026-12-03' },
    ].map((customRange, i) => ({ id: String(i), name: String(i), filter: { query: String(i), customRange } }))
    const legacy = preset('旧', { dateRange: 'yesterday' })
    const raw = JSON.stringify([...damaged, { id: '空', name: '空', filter: { customRange: {} } }, legacy])
    expect(tryParseFilterPresets(raw)).toEqual([
      ...damaged.map(({ id }) => preset(id, { query: id })),
      legacy,
    ])
  })

  it('标签顺序不同的筛选视为等价，单标签 all 也回到 any', () => {
    const left = filter({ tags: ['发布', '测试'], tagMatchMode: 'all' })
    const right = filter({ tags: ['测试', '发布'], tagMatchMode: 'all' })
    expect(areSearchFiltersEqual(left, right)).toBe(true)
    expect(areSearchFiltersEqual(
      filter({ tags: ['发布'], tagMatchMode: 'all' }),
      filter({ tags: ['发布'], tagMatchMode: 'any' }),
    )).toBe(true)
  })

  it('重命名、删除和移动预设', () => {
    const values = [preset('a', { query: 'a' }), preset('b', { query: 'b' }), preset('c', { query: 'c' })]
    const renamed = renameFilterPreset(values, 'b', '  常用  ')
    expect(renamed.presets[1]?.name).toBe('常用')
    expect(renamed.presets.map(({ id }) => id)).toEqual(['a', 'b', 'c'])
    expect(renameFilterPreset(values, 'b', '  b  ')).toMatchObject({ ok: true })
    expect(renameFilterPreset(values, 'b', '新名称').presets.map(({ id }) => id)).toEqual(['a', 'b', 'c'])
    expect(renameFilterPreset(values, 'b', '新名称').presets[1]?.name).toBe('新名称')
    expect(renameFilterPreset(values, 'b', '新名称'.repeat(MAX_FILTER_PRESET_NAME_LENGTH)).presets[1]?.name)
      .toHaveLength(MAX_FILTER_PRESET_NAME_LENGTH)
    expect(renameFilterPreset(renamed.presets, 'b', '常用').presets).toEqual(renamed.presets)
    expect(renameFilterPreset(values, 'b', '   ').error).toBe('empty-name')
    expect(renameFilterPreset(renamed.presets, 'b', 'a').error).toBe('duplicate-name')
    expect(renameFilterPreset(values, 'missing', '新').error).toBe('not-found')
    expect(deleteFilterPreset(values, 'missing').presets).toEqual(values)
    expect(deleteFilterPreset(values, 'b').presets.map(({ id }) => id)).toEqual(['a', 'c'])
    expect(moveFilterPreset(values, 'c', 'up').map(({ id }) => id)).toEqual(['a', 'c', 'b'])
    expect(moveFilterPreset(values, 'a', 'down').map(({ id }) => id)).toEqual(['b', 'a', 'c'])
    expect(moveFilterPreset(values, 'b', 'up').map(({ id }) => id)).toEqual(['b', 'a', 'c'])
    expect(moveFilterPreset(values, 'b', 'down').map(({ id }) => id)).toEqual(['a', 'c', 'b'])
    expect(moveFilterPreset(values, 'a', 'up')).toBe(values)
    expect(moveFilterPreset(values, 'c', 'down')).toBe(values)
    expect(moveFilterPreset(values, 'missing', 'down')).toBe(values)
    const single = [preset('single', { query: 'single' })]
    expect(moveFilterPreset(single, 'single', 'up')).toBe(single)
    expect(moveFilterPreset(single, 'single', 'down')).toBe(single)
  })

  it('标签重命名或合并后同步筛选并去重，未变化时保持引用', () => {
    const first = preset('first', { tags: ['旧', '保留'], tagMatchMode: 'all' })
    const duplicateAfterRename = preset('second', { tags: ['新', '保留'], tagMatchMode: 'all' })
    const unchanged = preset('third', { query: '其他' })
    const values = [first, duplicateAfterRename, unchanged]
    const synced = syncFilterPresetsOnTagRename(values, '旧', '新')
    expect(synced).toHaveLength(2)
    expect(synced[0]?.filter).toMatchObject({ tags: ['新', '保留'], tag: '新', tagMatchMode: 'all' })
    expect(synced[1]).toBe(unchanged)
    expect(syncFilterPresetsOnTagRename(values, '没有', '新')).toBe(values)
    expect(syncFilterPresetsOnTagRename(values, { error: '失败' })).toBe(values)
    expect(syncFilterPresetsOnTagRename(values, {
      kind: 'merge', sourceTag: '旧', targetTag: '新', affectedCount: 0,
    })).toBe(values)

    const collapsed = [preset('collapsed', { tags: ['旧', '新'], tagMatchMode: 'all' })]
    const collapsedResult = syncFilterPresetsOnTagRename(collapsed, '旧', '新')
    expect(collapsedResult[0]?.filter).toMatchObject({ tags: ['新'], tag: '新', tagMatchMode: 'any' })
  })

  it('判断当前命中的预设并安全解析存储', () => {
    const saved = preset('a', { query: '联调', tags: ['发布', '测试'], tagMatchMode: 'all', dayKey: 'bad' })
    expect(isPresetActive(saved, filter({ query: ' 联调 ', tags: ['测试', '发布'], tagMatchMode: 'all', dayKey: 'bad' }))).toBe(true)
    expect(isPresetActive(
      preset('flags', { query: 'x', pinnedOnly: true }),
      filter({ query: 'x', pinnedOnly: false }),
    )).toBe(false)
    expect(isPresetActive(
      preset('flags', { query: 'x' }),
      filter({ query: 'x', pinnedOnly: false }),
    )).toBe(true)
    expect(isPresetActive(
      preset('date', { query: 'x', dayKey: '2026-02-01' }),
      filter({ query: 'x', dayKey: '2026-02-02' }),
    )).toBe(false)
    const raw = JSON.stringify([
      saved,
      { ...saved, id: 'a' },
      { ...saved, id: 'b', name: '坏筛选', filter: {} },
      { bad: true },
    ])
    expect(parseFilterPresets(raw)).toEqual([saved])
    expect(tryParseFilterPresets('{bad')).toBeNull()
    expect(tryParseFilterPresets('{}')).toBeNull()
    expect(tryParseFilterPresets(null)).toEqual([])
  })

  it('解析时跳过坏项、重复 id，并截断到上限', () => {
    const values = Array.from({ length: MAX_FILTER_PRESETS + 2 }, (_, index) => ({
      id: `id-${index}`,
      name: `预设${index}`,
      filter: { query: `查询${index}`, tag: null },
    }))
    values.splice(3, 0, { ...values[0]!, id: values[0]!.id })
    values.push({ id: '', name: '坏 id', filter: { query: 'x', tag: null } })
    const parsed = parseFilterPresets(JSON.stringify(values))
    expect(parsed).toHaveLength(MAX_FILTER_PRESETS)
    expect(new Set(parsed.map(({ id }) => id)).size).toBe(MAX_FILTER_PRESETS)
    expect(parsed.at(-1)?.id).toBe(`id-${MAX_FILTER_PRESETS - 1}`)
  })

  it('应用预设返回完整规范化筛选并清掉缺省字段', () => {
    const result = presetToFilters(normalizeFilterPreset({
      id: 'all',
      name: '完整',
      filter: {
        query: '  联调 ',
        tag: '旧',
        tags: [' 发布 ', '测试'],
        tagMatchMode: 'all',
        dateRange: 'thisMonth',
        dayKey: '2026-02-01',
        pinnedOnly: true,
        untaggedOnly: false,
      },
    }))
    expect(result).toEqual({
      query: '联调',
      tag: '发布',
      tags: ['发布', '测试'],
      tagMatchMode: 'all',
      dateRange: 'thisMonth',
      dayKey: '2026-02-01',
      pinnedOnly: true,
    })
  })
})
