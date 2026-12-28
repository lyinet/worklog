import { describe, expect, it } from 'vitest'
import { updateDayNote } from './dayNotes'
import { toFilteredMarkdown, toFilteredPlainText, toJSON, toMarkdown, toPlainText } from './export'
import { groupByDay } from './grouping'
import { applyFilters, matchingDayNotes, type SearchFilters } from './search'
import { dayKey } from './time'
import type { DayGroup, Entry } from './types'
import {
  collectSummaryTags,
  createSummary,
  dayToMarkdown,
  dayToPlainText,
  describeSearchFilters,
  formatSearchResultsMarkdown,
  formatSearchResultsPlainText,
  formatSelectedEntriesMarkdown,
  formatSelectedEntriesPlainText,
  isSummaryRangeValid,
  reconcileSummaryTags,
  summaryBody,
  summaryRange,
  summaryStatsLine,
  summaryTagFilterLabel,
  summaryToMarkdown,
  summaryToPlainText,
  toggleSummaryTag,
} from './summary'
import type { SummaryPreset } from './summary'

function entry(id: string, date: string, tags: string[] = [], text = id): Entry {
  const createdAt = new Date(date).getTime()
  return { id, text, tags, createdAt, updatedAt: createdAt }
}

const RANGE = { start: '2026-11-10', end: '2026-11-16' }
const NOW = new Date(2026, 10, 18, 12).getTime()

describe('collectSummaryTags', () => {
  it('只统计范围内的标签，每条记录去重，按条数降序、同数按名称排序', () => {
    const entries = [
      entry('before', '2026-11-09T23:59:59.999', ['b']),
      entry('start', '2026-11-10T00:00:00', ['开发', 'b', 'b', 'B']),
      entry('plain', '2026-11-13T10:00:00'),
      entry('end', '2026-11-16T23:59:59.999', ['a', '开发']),
      entry('after', '2026-11-17T00:00:00', ['其他']),
    ]
    expect(collectSummaryTags(entries, RANGE)).toEqual([
      { tag: '开发', count: 2 },
      { tag: 'a', count: 1 },
      { tag: 'b', count: 1 },
    ])
  })

  it('日期无效或倒置时没有选项', () => {
    const entries = [entry('a', '2026-11-14T09:00:00', ['开发'])]
    expect(collectSummaryTags(entries, { ...RANGE, start: '2026-02-30' })).toEqual([])
    expect(collectSummaryTags(entries, { start: RANGE.end, end: RANGE.start })).toEqual([])
  })
})

describe('createSummary', () => {
  it('同条记录中的大小写变体只统计一次、归入同一组，保留正文原文', () => {
    const entries = [entry('a', '2026-11-14T10:00:00', ['API', 'api'], '调通 #API')]
    expect(collectSummaryTags(entries, RANGE)).toEqual([{ tag: 'api', count: 1 }])
    const summary = createSummary(entries, RANGE)
    expect(summary.tags).toEqual([{ tag: 'api', entries }])
    expect(summaryToMarkdown(summary)).toContain('## #api\n\n- 2026-11-14 10:00 调通 #API\n')
  })

  it('统计、筛选和分组都忽略前导井号和空标签', () => {
    const entries = [
      entry('a', '2026-11-14T10:00:00', ['#API']),
      entry('b', '2026-11-14T11:00:00', ['  ###API  ', 'api', '  ', '#']),
    ]
    expect(collectSummaryTags(entries, RANGE)).toEqual([{ tag: 'api', count: 2 }])
    const summary = createSummary(entries, RANGE, { tag: '  ###API  ' })
    expect(summary.filterTag).toBe('api')
    expect(summary.tags).toEqual([{ tag: 'api', entries }])
    expect(summaryToMarkdown(summary)).not.toContain('## ##')
  })

  it('归一化后没有有效标签的记录只归入未分类', () => {
    const entries = [entry('a', '2026-11-14T10:00:00', ['', '  ', '#', ' ### '])]
    expect(collectSummaryTags(entries, RANGE)).toEqual([])
    expect(createSummary(entries, RANGE).tags).toEqual([{ tag: null, entries }])
  })

  it('按归一化的完整标签筛选，单标签和多标签记录都只计一次', () => {
    const summary = createSummary([
      entry('single', '2026-11-10T09:00:00', ['api']),
      entry('multi', '2026-11-11T09:00:00', ['开发', 'api', 'api']),
      entry('partial', '2026-11-12T09:00:00', ['api-v2']),
      entry('plain', '2026-11-13T09:00:00', [], '检查 API'),
      entry('outside', '2026-11-17T00:00:00', ['api']),
    ], RANGE, { tag: ' #Api ' })
    expect(summary.filterTag).toBe('api')
    expect(summary.total).toBe(2)
    expect(summary.activeDays).toBe(2)
    expect(summary.timeline.flatMap((day) => day.entries.map((item) => item.id))).toEqual(['single', 'multi'])
    expect(summary.tags.map((group) => group.tag)).toEqual(['api', '开发'])
  })

  it('旧单标签调用与等价的 tags 调用结果一致', () => {
    const entries = [
      entry('work', '2026-11-10T09:00:00', ['work']),
      entry('other', '2026-11-11T09:00:00', ['ops']),
    ]
    expect(createSummary(entries, RANGE, { tag: '#Work' }))
      .toEqual(createSummary(entries, RANGE, { tags: ['work'] }))
  })

  it('多标签按选择顺序归一化去重，满足任意或全部', () => {
    const entries = [
      entry('both', '2026-11-10T09:00:00', ['work', 'ops']),
      entry('work', '2026-11-11T09:00:00', ['work']),
      entry('ops', '2026-11-12T09:00:00', ['ops']),
      entry('other', '2026-11-13T09:00:00', ['design']),
    ]
    const any = createSummary(entries, RANGE, {
      tags: [' #Work ', 'ops', 'WORK', ''],
      tagMatchMode: 'any',
    })
    const all = createSummary(entries, RANGE, {
      tags: [' #Work ', 'ops', 'WORK', ''],
      tagMatchMode: 'all',
    })

    expect(any).toMatchObject({ filterTags: ['work', 'ops'], filterTag: null, tagMatchMode: 'any', total: 3 })
    expect(all).toMatchObject({ filterTags: ['work', 'ops'], filterTag: null, tagMatchMode: 'all', total: 1 })
    expect(all.timeline.flatMap((day) => day.entries.map((item) => item.id))).toEqual(['both'])
  })

  it('三个标签满足全部时，只含其中两个的记录不命中', () => {
    const summary = createSummary([
      entry('two', '2026-11-10T09:00:00', ['work', 'ops']),
      entry('three', '2026-11-11T09:00:00', ['work', 'ops', 'release']),
    ], RANGE, { tags: ['work', 'ops', 'release'], tagMatchMode: 'all' })

    expect(summary.total).toBe(1)
    expect(summary.timeline.flatMap((day) => day.entries.map((item) => item.id))).toEqual(['three'])
  })

  it('0 个标签不过滤，单个 tags 标签保留兼容字段', () => {
    const entries = [
      entry('api', '2026-11-10T09:00:00', ['api']),
      entry('plain', '2026-11-11T09:00:00'),
    ]
    const empty = createSummary(entries, RANGE, { tags: [], tagMatchMode: 'all' })
    const single = createSummary(entries, RANGE, { tags: [' #API '], tagMatchMode: 'all' })

    expect(empty).toMatchObject({ filterTags: [], filterTag: null, tagMatchMode: 'any', total: 2 })
    expect(single).toMatchObject({ filterTags: ['api'], filterTag: 'api', tagMatchMode: 'any', total: 1 })
  })

  it('重复或带井号的标签去重后只剩一个时按单标签处理', () => {
    const summary = createSummary([
      entry('work', '2026-11-10T09:00:00', ['work']),
      entry('ops', '2026-11-11T09:00:00', ['ops']),
    ], RANGE, { tags: ['#Work', 'work', ' ##WORK '], tagMatchMode: 'all' })

    expect(summary).toMatchObject({ filterTags: ['work'], filterTag: 'work', tagMatchMode: 'any', total: 1 })
  })

  it('日期范围和多标签筛选同时生效，范围外记录不参与匹配', () => {
    const summary = createSummary([
      entry('inside', '2026-11-16T23:59:59.999', ['work', 'ops']),
      entry('outside', '2026-11-17T00:00:00', ['work', 'ops']),
      entry('partial', '2026-11-16T12:00:00', ['work']),
    ], { start: '2026-11-16', end: '2026-11-16' }, { tags: ['work', 'ops'], tagMatchMode: 'all' })

    expect(summary.total).toBe(1)
    expect(summary.timeline[0]?.entries.map((item) => item.id)).toEqual(['inside'])
  })

  it('多标签没有匹配记录时保留筛选条件', () => {
    const summary = createSummary(
      [entry('api', '2026-11-14T10:00:00', ['api'])],
      RANGE,
      { tags: ['work', 'ops'], tagMatchMode: 'all' },
    )
    expect(summary).toMatchObject({ filterTags: ['work', 'ops'], filterTag: null, tagMatchMode: 'all', total: 0 })
    expect(summary.tags).toEqual([])
    expect(summary.timeline).toEqual([])
    expect(summaryToMarkdown(summary)).toContain([
      '共 0 条记录 · 有记录 0 天 · 筛选 #work + #ops（满足全部）',
      '',
      '这段时间没有记录。',
    ].join('\n'))
  })

  it('摘要筛选标签说明和统计行按单标签、任意、全部输出', () => {
    const entries = [entry('both', '2026-11-14T10:00:00', ['work', 'ops'])]
    const one = createSummary(entries, RANGE, { tags: ['work'] })
    const any = createSummary(entries, RANGE, { tags: ['work', 'ops'], tagMatchMode: 'any' })
    const all = createSummary(entries, RANGE, { tags: ['work', 'ops'], tagMatchMode: 'all' })

    expect(summaryTagFilterLabel([], 'all')).toBe('')
    expect(summaryTagFilterLabel(['work'])).toBe('#work')
    expect(summaryTagFilterLabel(['work', 'ops'], 'any')).toBe('#work / #ops（满足任意）')
    expect(summaryTagFilterLabel(['work', 'ops'], 'all')).toBe('#work + #ops（满足全部）')
    expect(summaryStatsLine(one)).toBe('共 1 条记录 · 有记录 1 天 · 筛选 #work')
    expect(summaryStatsLine(any)).toContain('筛选 #work / #ops（满足任意）')
    expect(summaryToMarkdown(all)).toContain('共 1 条记录 · 有记录 1 天 · 筛选 #work + #ops（满足全部）')
  })

  it('没有匹配记录时保留筛选条件', () => {
    const summary = createSummary([entry('a', '2026-11-14T10:00:00', ['开发'])], RANGE, { tag: '设计' })
    expect(summary).toMatchObject({ filterTag: '设计', total: 0, activeDays: 0, tags: [], timeline: [] })
  })

  it.each(['   ', '#', ' ### '])('只有空白或井号的筛选条件 %j 视为未筛选', (tag) => {
    const entries = [entry('a', '2026-11-14T09:00:00', ['开发']), entry('b', '2026-11-14T10:00:00')]
    const summary = createSummary(entries, RANGE, { tag })
    expect(summary.filterTag).toBeNull()
    expect(summary.total).toBe(2)
  })

  it('未传选项、空标签和 null 均保留全部记录', () => {
    const entries = [entry('a', '2026-11-14T09:00:00', ['开发']), entry('b', '2026-11-14T10:00:00')]
    const all = createSummary(entries, RANGE)
    expect(all.filterTag).toBeNull()
    expect(all.total).toBe(2)
    for (const tag of [undefined, null, '']) {
      expect(createSummary(entries, RANGE, { tag })).toEqual(all)
    }
  })

  it('含开始和结束当天，排除相邻范围外的记录', () => {
    const summary = createSummary([
      entry('before', '2026-11-09T23:59:59.999'),
      entry('start', '2026-11-10T00:00:00'),
      entry('end', '2026-11-16T23:59:59.999'),
      entry('after', '2026-11-17T00:00:00'),
    ], RANGE)
    expect(summary.total).toBe(2)
    expect(summary.activeDays).toBe(2)
    expect(summary.rangeLabel).toBe('2026-11-10 ~ 2026-11-16')
    expect(summary.timeline.map((day) => day.key)).toEqual(['2026-11-10', '2026-11-16'])
  })

  it('午夜记录以本地日期分桶，而非 UTC 日期', () => {
    const summary = createSummary([
      entry('early', '2026-01-01T00:30:00'),
      entry('late', '2026-01-01T23:30:00'),
    ], { start: '2026-01-01', end: '2026-01-01' })
    expect(summary.total).toBe(2)
    expect(summary.activeDays).toBe(1)
    expect(summary.timeline[0]?.key).toBe('2026-01-01')
    expect(summary.timeline[0]?.entries.map((item) => item.id)).toEqual(['early', 'late'])
  })

  it('空列表返回空摘要', () => {
    const summary = createSummary([], RANGE)
    expect(summary.total).toBe(0)
    expect(summary.activeDays).toBe(0)
    expect(summary.tags).toEqual([])
    expect(summary.timeline).toEqual([])
  })

  it('范围内无记录返回空摘要', () => {
    expect(createSummary([entry('old', '2026-10-10T12:00:00')], RANGE).total).toBe(0)
  })

  it('多标签分别归组，概览只计一次；组间按条数降序', () => {
    const summary = createSummary([
      entry('a', '2026-11-14T10:00:00', ['产品', '开发']),
      entry('b', '2026-11-15T10:00:00', ['开发']),
    ], RANGE)
    expect(summary.total).toBe(2)
    expect(summary.tags.map((group) => [group.tag, group.entries.length])).toEqual([
      ['开发', 2], ['产品', 1],
    ])
  })

  it('无标签归到未分类，与真正的 #未分类 标签不混组', () => {
    const summary = createSummary([
      entry('plain', '2026-11-14T10:00:00'),
      entry('tagged', '2026-11-14T11:00:00', ['未分类']),
    ], RANGE)
    expect(summary.tags.find((group) => group.tag === null)?.entries[0]?.id).toBe('plain')
    expect(summary.tags.find((group) => group.tag === '未分类')?.entries[0]?.id).toBe('tagged')
    expect(summaryToMarkdown(summary)).toContain('## 未分类\n')
    expect(summaryToMarkdown(summary)).toContain('## #未分类\n')
    const text = summaryToPlainText(summary)
    expect(text).toContain('\n未分类\n2026-11-14 10:00 plain\n')
    expect(text).toContain('\n#未分类\n2026-11-14 11:00 tagged\n')
  })

  it('组内与时间线按时间正序，不改变输入数组', () => {
    const entries = [
      entry('late', '2026-11-15T18:00:00', ['开发']),
      entry('mid', '2026-11-14T18:00:00', ['开发']),
      entry('early', '2026-11-14T08:00:00', ['开发']),
    ]
    const frozen = Object.freeze(entries.map((item) => Object.freeze(item)))
    const summary = createSummary(frozen, RANGE)
    expect(summary.tags[0]?.entries.map((item) => item.id)).toEqual(['early', 'mid', 'late'])
    expect(summary.timeline.map((day) => day.key)).toEqual(['2026-11-14', '2026-11-15'])
    expect(summary.timeline[0]?.entries.map((item) => item.id)).toEqual(['early', 'mid'])
    expect(entries.map((item) => item.id)).toEqual(['late', 'mid', 'early'])
  })

  it('相同条数组按名称排序，重复标签只归组一次', () => {
    const summary = createSummary([
      entry('b', '2026-11-14T10:00:00', ['b', 'b']),
      entry('a', '2026-11-14T11:00:00', ['a']),
    ], RANGE)
    expect(summary.tags.map((group) => [group.tag, group.entries.length])).toEqual([['a', 1], ['b', 1]])
  })

  it('周一零点不会混入上周', () => {
    const entries = [
      entry('sunday', '2026-11-15T23:59:59.999'),
      entry('monday', '2026-11-16T00:00:00'),
    ]
    const now = new Date(2026, 10, 16).getTime()
    expect(createSummary(entries, summaryRange('thisWeek', now)).total).toBe(1)
    expect(createSummary(entries, summaryRange('lastWeek', now)).tags[0]?.entries[0]?.id).toBe('sunday')
  })

  it('跨年范围按本地日排序', () => {
    const summary = createSummary([
      entry('new', '2026-01-01T00:30:00'),
      entry('old', '2025-12-31T23:30:00'),
    ], { start: '2025-12-31', end: '2026-01-01' })
    expect(summary.activeDays).toBe(2)
    expect(summary.timeline.map((day) => day.key)).toEqual(['2025-12-31', '2026-01-01'])
  })
})

describe('summary tag helpers', () => {
  it('移除当前范围不存在的标签，全部存在时复用原数组', () => {
    const selected = ['work', 'ops']
    const available = [{ tag: 'work', count: 1 }, { tag: 'ops', count: 1 }]
    expect(reconcileSummaryTags(selected, available)).toBe(selected)
    expect(reconcileSummaryTags(selected, [{ tag: 'work', count: 1 }])).toEqual(['work'])
    expect(reconcileSummaryTags(selected, [])).toEqual([])
  })

  it('切换标签保持顺序并去掉已选项，空标签不改变选择', () => {
    const selected = ['work']
    expect(toggleSummaryTag(selected, ' #ops ')).toEqual(['work', 'ops'])
    expect(toggleSummaryTag(['work', 'ops'], '#work')).toEqual(['ops'])
    expect(toggleSummaryTag(selected, ' ### ')).toEqual(['work'])
  })
})

describe('summaryRange', () => {
  it.each<[SummaryPreset, string, string]>([
    ['thisWeek', '2026-11-16', '2026-11-22'],
    ['lastWeek', '2026-11-09', '2026-11-15'],
    ['recent7', '2026-11-12', '2026-11-18'],
    ['thisMonth', '2026-11-01', '2026-11-30'],
    ['lastMonth', '2026-10-01', '2026-10-31'],
  ])('%s 预设使用完整本地日历范围', (preset, start, end) => {
    expect(summaryRange(preset, NOW)).toEqual({ start, end })
  })

  it('周日仍属于当前周，周一切换到新周', () => {
    expect(summaryRange('thisWeek', new Date(2026, 10, 15, 23, 59).getTime()))
      .toEqual({ start: '2026-11-09', end: '2026-11-15' })
    expect(summaryRange('thisWeek', new Date(2026, 10, 16).getTime()))
      .toEqual({ start: '2026-11-16', end: '2026-11-22' })
  })

  it('今年覆盖全年，年初和年末作为 now 时结果一致', () => {
    const expected = { start: '2026-01-01', end: '2026-12-31' }
    expect(summaryRange('thisYear', new Date(2026, 0, 1).getTime())).toEqual(expected)
    expect(summaryRange('thisYear', new Date(2026, 11, 31, 23, 59, 59, 999).getTime()))
      .toEqual(expected)
  })

  it.each([
    [2025, '2024-01-01', '2024-12-31'],
    [2026, '2025-01-01', '2025-12-31'],
  ] as const)('去年覆盖上一整年（now 为 %i）', (year, start, end) => {
    expect(summaryRange('lastYear', new Date(year, 6, 15, 12).getTime())).toEqual({ start, end })
  })

  it('跨年周和最近 7 天不截断到当年', () => {
    const now = new Date(2026, 0, 1, 12).getTime()
    expect(summaryRange('thisWeek', now)).toEqual({ start: '2025-12-29', end: '2026-01-04' })
    expect(summaryRange('lastWeek', now)).toEqual({ start: '2025-12-22', end: '2025-12-28' })
    expect(summaryRange('recent7', now)).toEqual({ start: '2025-12-26', end: '2026-01-01' })
  })

  it('闰年二月包含 29 日', () => {
    expect(summaryRange('thisMonth', new Date(2024, 1, 12).getTime()))
      .toEqual({ start: '2024-02-01', end: '2024-02-29' })
  })

  it.each([
    [2026, 5, '2026-05-01', '2026-05-31'],
    [2026, 6, '2026-06-01', '2026-06-30'],
    [2000, 2, '2000-02-01', '2000-02-29'],
    [2024, 2, '2024-02-01', '2024-02-29'],
    [2025, 2, '2025-02-01', '2025-02-28'],
    [2026, 0, '2025-12-01', '2025-12-31'],
  ] as const)('上月覆盖月末边界（%i-%i）', (year, month, start, end) => {
    expect(summaryRange('lastMonth', new Date(year, month, 15, 12).getTime()))
      .toEqual({ start, end })
  })

  it.each([
    [2026, 2, '2026-02-01', '2026-02-28'],
    [2026, 10, '2026-10-01', '2026-10-31'],
  ] as const)('跨夏令时仍按本地日历计算上月（%i-%i）', (year, month, start, end) => {
    expect(summaryRange('lastMonth', new Date(year, month, 15, 12).getTime()))
      .toEqual({ start, end })
  })

  it('本月首日和末日作为 now 时上月范围一致', () => {
    const expected = { start: '2026-10-01', end: '2026-10-31' }
    expect(summaryRange('lastMonth', new Date(2026, 10, 1, 0, 0, 0, 0).getTime())).toEqual(expected)
    expect(summaryRange('lastMonth', new Date(2026, 10, 30, 23, 59, 59, 999).getTime())).toEqual(expected)
  })

  it.each<[number, number, number, string, string, string, string]>([
    [2026, 2, 9, '2026-03-09', '2026-03-15', '2026-03-02', '2026-03-08'],
    [2026, 10, 2, '2026-11-02', '2026-11-08', '2026-10-26', '2026-11-01'],
  ])('夏令时切换后仍从周一开始（%i-%i-%i）', (year, month, date, start, end, lastStart, lastEnd) => {
    const now = new Date(year, month, date, 12).getTime()
    expect(summaryRange('thisWeek', now)).toEqual({ start, end })
    expect(summaryRange('lastWeek', now)).toEqual({ start: lastStart, end: lastEnd })
  })

  it('最近 7 天跨夏令时仍是 7 个日历日', () => {
    expect(summaryRange('recent7', new Date(2026, 10, 3, 12).getTime()))
      .toEqual({ start: '2026-10-28', end: '2026-11-03' })
  })
})

describe('annual summary boundaries', () => {
  it('今年包含首尾两天，排除前后相邻年份', () => {
    const range = summaryRange('thisYear', new Date(2026, 5, 15, 12).getTime())
    const summary = createSummary([
      entry('before', '2025-12-31T23:59:59.999'),
      entry('start', '2026-01-01T00:00:00'),
      entry('end', '2026-12-31T23:59:59.999'),
      entry('after', '2027-01-01T00:00:00'),
    ], range)

    expect(summary.total).toBe(2)
    expect(summary.timeline.flatMap((day) => day.entries.map((item) => item.id)))
      .toEqual(['start', 'end'])
  })

  it('去年包含首尾两天，排除前年和今年', () => {
    const range = summaryRange('lastYear', new Date(2026, 5, 15, 12).getTime())
    const summary = createSummary([
      entry('before', '2024-12-31T23:59:59.999'),
      entry('start', '2025-01-01T00:00:00'),
      entry('end', '2025-12-31T23:59:59.999'),
      entry('after', '2026-01-01T00:00:00'),
    ], range)

    expect(summary.total).toBe(2)
    expect(summary.timeline.flatMap((day) => day.entries.map((item) => item.id)))
      .toEqual(['start', 'end'])
  })

  it('闰年 2024 包含 2 月 29 日，非闰年 2025 仍以 12 月 31 日为结束日', () => {
    const leapThisYear = summaryRange('thisYear', new Date(2024, 1, 29, 12).getTime())
    const leapLastYear = summaryRange('lastYear', new Date(2025, 1, 28, 12).getTime())
    const nonLeapThisYear = summaryRange('thisYear', new Date(2025, 1, 28, 12).getTime())
    const nonLeapLastYear = summaryRange('lastYear', new Date(2026, 1, 28, 12).getTime())

    expect(leapThisYear).toEqual({ start: '2024-01-01', end: '2024-12-31' })
    expect(leapLastYear).toEqual(leapThisYear)
    expect(createSummary([entry('leap-day', '2024-02-29T23:59:59.999')], leapThisYear).total).toBe(1)
    expect(createSummary([entry('leap-day', '2024-02-29T23:59:59.999')], leapLastYear).total).toBe(1)
    expect(nonLeapThisYear).toEqual({ start: '2025-01-01', end: '2025-12-31' })
    expect(nonLeapLastYear).toEqual(nonLeapThisYear)
  })

  it('去年在上一年年初和年末作为 now 时范围一致', () => {
    const expected = { start: '2024-01-01', end: '2024-12-31' }
    expect(summaryRange('lastYear', new Date(2025, 0, 1).getTime())).toEqual(expected)
    expect(summaryRange('lastYear', new Date(2025, 11, 31, 23, 59, 59, 999).getTime()))
      .toEqual(expected)
  })

  it.each([
    ['thisYear', new Date(2026, 5, 15, 12).getTime(), '2025-12-31', '2026-06-15', '2027-01-01'],
    ['lastYear', new Date(2026, 5, 15, 12).getTime(), '2024-12-31', '2025-06-15', '2026-01-01'],
  ] as const)('%s 范围内的标签筛选排除范围外同标签记录', (preset, now, before, inside, after) => {
    const summary = createSummary([
      entry('before', before + 'T23:59:59.999', ['work']),
      entry('inside', inside + 'T09:00:00', ['work']),
      entry('other', inside + 'T10:00:00', ['ops']),
      entry('after', after + 'T00:00:00', ['work']),
    ], summaryRange(preset, now), { tag: 'work' })

    expect(summary.total).toBe(1)
    expect(summary.timeline.flatMap((day) => day.entries.map((item) => item.id))).toEqual(['inside'])
  })

  it.each([
    ['thisYear', new Date(2026, 5, 15, 12).getTime(), '2026-01-01 ~ 2026-12-31'],
    ['lastYear', new Date(2026, 5, 15, 12).getTime(), '2025-01-01 ~ 2025-12-31'],
  ] as const)('%s 的 Markdown 和纯文本标题包含计算出的范围', (preset, now, label) => {
    const summary = createSummary([], summaryRange(preset, now))

    expect(summaryToMarkdown(summary)).toContain('# 工作周报 · ' + label)
    expect(summaryToPlainText(summary)).toContain('工作周报 · ' + label)
  })
})

describe('lastMonth summary boundaries', () => {
  const range = summaryRange('lastMonth', new Date(2026, 10, 15, 12).getTime())

  it('包含上月首日和末日全天，排除相邻月份记录', () => {
    const summary = createSummary([
      entry('before', '2026-09-30T23:59:59.999'),
      entry('start', '2026-10-01T00:00:00'),
      entry('end', '2026-10-31T23:59:59.999'),
      entry('after', '2026-11-01T00:00:00'),
    ], range)

    expect(summary.total).toBe(2)
    expect(summary.tags[0]?.entries.map((item) => item.id)).toEqual(['start', 'end'])
  })

  it('范围内的标签筛选排除范围外同标签记录', () => {
    const summary = createSummary([
      entry('before', '2026-09-30T23:59:59.999', ['work']),
      entry('inside', '2026-10-15T09:00:00', ['work']),
      entry('other', '2026-10-16T09:00:00', ['ops']),
      entry('after', '2026-11-01T00:00:00', ['work']),
    ], range, { tag: 'work' })

    expect(summary.total).toBe(1)
    expect(summary.tags[0]?.entries.map((item) => item.id)).toEqual(['inside'])
  })
})

describe('日期校验', () => {
  it.each([
    { start: '', end: '2026-11-16' },
    { start: '2026-11-17', end: '2026-11-16' },
    { start: '2026-02-30', end: '2026-11-16' },
    { start: '2026-1-1', end: '2026-11-16' },
  ])('拒绝无效或倒置日期 %o', (range) => {
    expect(isSummaryRangeValid(range)).toBe(false)
    expect(() => createSummary([], range)).toThrow('请选择有效的日期范围')
  })
})

describe('summaryToMarkdown', () => {
  it('上月摘要的 Markdown 标题包含计算出的日期范围', () => {
    const range = summaryRange('lastMonth', new Date(2026, 10, 18, 12).getTime())
    const markdown = summaryToMarkdown(createSummary([], range))

    expect(markdown).toContain('# 工作周报 · 2026-10-01 ~ 2026-10-31')
  })

  it('筛选结果为空时同时显示筛选标签和空记录提示', () => {
    const entries = [entry('a', '2026-11-14T10:00:00', ['开发'])]
    expect(summaryToMarkdown(createSummary(entries, RANGE, { tag: '设计' }))).toBe([
      '# 工作周报 · 2026-11-10 ~ 2026-11-16', '',
      '共 0 条记录 · 有记录 0 天 · 筛选 #设计', '',
      '这段时间没有记录。', '',
    ].join('\n'))
  })

  it('仅筛选时在统计行追加标签', () => {
    const entries = [entry('a', '2026-11-14T09:05:00', ['开发'], '完成周报 #开发')]
    const all = summaryToMarkdown(createSummary(entries, RANGE))
    const filtered = summaryToMarkdown(createSummary(entries, RANGE, { tag: '#开发' }))
    expect(all).not.toContain('筛选')
    expect(filtered).toBe(all.replace('有记录 1 天', '有记录 1 天 · 筛选 #开发'))
  })

  it('生成中文标题、概览、标签小节和每天的时间线', () => {
    const summary = createSummary([
      entry('a', '2026-11-14T09:05:00', ['开发'], '完成周报导出 #开发'),
    ], RANGE)
    expect(summaryToMarkdown(summary)).toBe([
      '# 工作周报 · 2026-11-10 ~ 2026-11-16', '',
      '共 1 条记录 · 有记录 1 天', '',
      '## #开发', '',
      '- 2026-11-14 09:05 完成周报导出 #开发', '',
      '## 时间线', '',
      '### 11月14日 周六', '',
      '- 09:05 完成周报导出 #开发', '',
    ].join('\n'))
  })

  it('空范围也输出可阅读的周报', () => {
    expect(summaryToMarkdown(createSummary([], RANGE))).toBe([
      '# 工作周报 · 2026-11-10 ~ 2026-11-16', '',
      '共 0 条记录 · 有记录 0 天', '',
      '这段时间没有记录。', '',
    ].join('\n'))
  })

  it('纯标签正文不丢失，多行正文保持在列表项内', () => {
    const markdown = summaryToMarkdown(createSummary([
      entry('tags', '2026-11-14T10:00:00', ['开发'], '#开发'),
      entry('multiline', '2026-11-14T11:00:00', [], '检查构建\n补充测试'),
    ], RANGE))
    expect(markdown).toContain('- 2026-11-14 10:00 #开发')
    expect(markdown).toContain('- 2026-11-14 11:00 检查构建\n  补充测试')
  })
})

describe('summaryToPlainText', () => {
  it('上月摘要的纯文本标题包含计算出的日期范围', () => {
    const range = summaryRange('lastMonth', new Date(2026, 10, 18, 12).getTime())
    const text = summaryToPlainText(createSummary([], range))

    expect(text).toContain('工作周报 · 2026-10-01 ~ 2026-10-31')
  })

  it('先列标签和未分类记录，再按天列时间线，不添加 Markdown 标题或列表标记', () => {
    const summary = createSummary([
      entry('b', '2026-11-15T10:00:00', ['开发'], '发布 #开发'),
      entry('c', '2026-11-14T11:30:00', [], '整理会议纪要'),
      entry('a', '2026-11-14T09:05:00', ['开发'], '完成周报 #开发'),
    ], RANGE)
    const text = summaryToPlainText(summary)
    expect(text).toBe([
      '工作周报 · 2026-11-10 ~ 2026-11-16',
      '共 3 条记录 · 有记录 2 天', '',
      '#开发',
      '2026-11-14 09:05 完成周报 #开发',
      '2026-11-15 10:00 发布 #开发', '',
      '未分类',
      '2026-11-14 11:30 整理会议纪要', '',
      '时间线',
      '11月14日 周六',
      '09:05 完成周报 #开发',
      '11:30 整理会议纪要', '',
      '11月15日 周日',
      '10:00 发布 #开发',
    ].join('\n'))
    expect(text).not.toMatch(/^(?:#{1,3}|-) /m)
  })

  it('分组和时间线均原样保留正文里的符号、换行和空白，不给续行加缩进', () => {
    const body = '  检查 #api *结果*\r\n## 原标题\n- 原列表\n  保留缩进  '
    const text = summaryToPlainText(createSummary([
      entry('a', '2026-11-14T09:05:00', ['api'], body),
    ], RANGE))
    expect(text).toContain('2026-11-14 09:05 ' + body + '\n')
    expect(text).toContain('\n09:05 ' + body)
  })

  it('纯空白正文在分组和时间线中都保留空白并追加提示', () => {
    const text = summaryToPlainText(createSummary([
      entry('blank', '2026-11-14T09:05:00', [], ' \t '),
    ], RANGE))
    expect(text).toContain('2026-11-14 09:05  \t （无正文）\n')
    expect(text).toContain('\n09:05  \t （无正文）')
  })

  it('单标签筛选不显示匹配模式，命中的多标签记录分别归组且只进一次时间线', () => {
    const text = summaryToPlainText(createSummary([
      entry('both', '2026-11-14T09:05:00', ['a', 'b'], '联调 #a #b'),
    ], RANGE, { tag: 'a' }))
    expect(text.split('\n')[1]).toBe('共 1 条记录 · 有记录 1 天 · 筛选 #a')
    expect(text).toContain('\n#a\n2026-11-14 09:05 联调 #a #b\n')
    expect(text).toContain('\n#b\n2026-11-14 09:05 联调 #a #b\n')
    expect(text.split('\n时间线\n')[1]).toBe('11月14日 周六\n09:05 联调 #a #b')
  })

  it('空范围仍输出标题、统计和空记录提示', () => {
    expect(summaryToPlainText(createSummary([], RANGE))).toBe([
      '工作周报 · 2026-11-10 ~ 2026-11-16',
      '共 0 条记录 · 有记录 0 天', '',
      '这段时间没有记录。',
    ].join('\n'))
  })

  it.each([
    ['any', '#a / #b（满足任意）'],
    ['all', '#a + #b（满足全部）'],
  ] as const)('统计行保留多标签筛选说明（%s）', (tagMatchMode, label) => {
    const summary = createSummary([
      entry('a', '2026-11-14T09:05:00', ['a', 'b'], '联调 #a #b'),
    ], RANGE, { tags: ['a', 'b'], tagMatchMode })
    expect(summaryToPlainText(summary).split('\n')[1]).toBe('共 1 条记录 · 有记录 1 天 · 筛选 ' + label)
  })
})

describe('日报、周报、搜索复制与按天筛选导出的备注换行', () => {
  const entries = [entry('发布记录', '2026-11-14T09:05:00')]
  const group = groupByDay(entries, NOW)[0]!
  const summary = createSummary(entries, RANGE)
  const filters = { query: '发布', tag: null }
  const preserve = { preserveLineBreaks: true }

  function reports(text: string, options?: { preserveLineBreaks: boolean }) {
    const note = { day: '2026-11-14', text, updatedAt: 1 }
    const matches = matchingDayNotes([note], filters)
    return {
      dayMarkdown: dayToMarkdown(group, note, options),
      dayPlain: dayToPlainText(group, note, options),
      weekMarkdown: summaryToMarkdown(summary, [note], options),
      weekPlain: summaryToPlainText(summary, [note], options),
      copyMarkdown: formatSearchResultsMarkdown(entries, filters, 'newest', matches, options),
      copyPlain: formatSearchResultsPlainText(entries, filters, 'newest', undefined, matches, options),
      fileMarkdown: toFilteredMarkdown(entries, filters, [note], options),
      filePlain: toFilteredPlainText(entries, filters, [note], options),
    }
  }

  function expected(text: string) {
    const note = '备注：' + text
    const header = '筛选：关键词 "发布" · 共 1 条\n\n'
    const markdown = header + '## 2026-11-14\n\n' + note + '\n\n- 09:05 发布记录\n'
    const plain = header + '2026-11-14\n' + note + '\n09:05 发布记录\n'
    return {
      dayMarkdown: '# 工作日报 · 11月14日 周六\n\n' + note + '\n\n- 09:05 发布记录\n',
      dayPlain: '工作日报 · 11月14日 周六\n\n' + note + '\n\n09:05 发布记录\n',
      weekMarkdown: [
        '# 工作周报 · 2026-11-10 ~ 2026-11-16', '', '共 1 条记录 · 有记录 1 天', '',
        '## 未分类', '', '- 2026-11-14 09:05 发布记录', '', '## 时间线', '',
        '### 11月14日 周六', '', note, '', '- 09:05 发布记录', '',
      ].join('\n'),
      weekPlain: [
        '工作周报 · 2026-11-10 ~ 2026-11-16', '共 1 条记录 · 有记录 1 天', '',
        '未分类', '2026-11-14 09:05 发布记录', '', '时间线', '11月14日 周六', note, '09:05 发布记录',
      ].join('\n'),
      copyMarkdown: markdown,
      copyPlain: plain,
      fileMarkdown: '# 工作记录（筛选结果）\n' + markdown,
      filePlain: plain,
    }
  }

  it('省略选项和显式关闭时，八种输出均合并连续换行，标题、筛选说明和空行逐字不变', () => {
    const text = '发布\r\n验收\n\n回归\r复盘\u2028交接\u2029收尾'
    const original = expected('发布 验收 回归 复盘 交接 收尾')
    expect(reports(text)).toEqual(original)
    expect(reports(text, { preserveLineBreaks: false })).toEqual(original)
  })

  it('单行备注在两种模式下完全相同', () => {
    expect(reports('发布  验收', preserve)).toEqual(expected('发布  验收'))
    expect(reports('发布  验收', preserve)).toEqual(reports('发布  验收'))
  })

  it.each([
    ['LF', '发布\n验收\n\n回归'],
    ['CRLF', '发布\r\n验收\r\n\r\n回归'],
    ['混合分隔符', '发布\r验收\u2028\u2029回归'],
  ])('%s 保留内部空行，续行不加前缀，记录前仍沿用各格式原有间隔', (_, text) => {
    expect(reports(text, preserve)).toEqual(expected('发布\n验收\n\n回归'))
  })

  it('各行原有空格、制表符和只含空格的行都保留', () => {
    expect(reports('  发布  \r\n 验收 \n  \n\t回归  ', preserve))
      .toEqual(expected('  发布  \n 验收 \n  \n\t回归  '))
  })

  it('筛选 Markdown 只在末行是备注时保留行尾空格，文件结尾恰好一个换行', () => {
    const note = { day: '2026-11-14', text: '发布\r\n\r\n回归  ', updatedAt: 1 }
    const notes = [note]
    const matches = matchingDayNotes(notes, filters)
    const title = '筛选：关键词 "发布" · 共 0 条\n\n'
    const markdown = title + '## 2026-11-14\n\n备注：发布\n\n回归  \n'
    const plain = title + '2026-11-14\n备注：发布\n\n回归  \n'
    expect(formatSearchResultsMarkdown([], filters, 'newest', matches, preserve)).toBe(markdown)
    expect(formatSearchResultsPlainText([], filters, 'newest', undefined, matches, preserve)).toBe(plain)
    expect(toFilteredPlainText([], filters, notes, preserve)).toBe(plain)
    const heading = '# 工作记录（筛选结果）\n'
    const original = heading + title + '## 2026-11-14\n\n备注：发布 回归\n'
    for (const ending of ['', '\n', '\r\n\r\n', '\r\u2028\u2029']) {
      const rows = [{ ...note, text: note.text + ending }]
      expect(toFilteredMarkdown([], filters, rows, preserve)).toBe(heading + markdown)
      expect(toFilteredMarkdown([], filters, rows)).toBe(original)
      expect(toFilteredMarkdown([], filters, rows, { preserveLineBreaks: false })).toBe(original)
    }

    // 日期倒序，最后一天只有记录。纯标签正文回退到原文，末尾空格仍按记录规则清理。
    const older = entry('旧记录', '2026-11-13T09:05:00', [], '#发布  ')
    expect(toFilteredMarkdown([older], filters, notes, preserve)).toBe(
      heading + '筛选：关键词 "发布" · 共 1 条\n\n' +
      '## 2026-11-14\n\n备注：发布\n\n回归  \n\n## 2026-11-13\n\n- 09:05 #发布\n',
    )
  })
})

describe('周报时间线的每日备注', () => {
  it('只在对应日期标题下写一次最新备注，合并换行，标签、未分类和其他日期原样保留', () => {
    const summary = createSummary([
      entry('联调', '2026-11-14T09:05', ['开发', '测试']),
      entry('整理清单', '2026-11-14T11:30'),
      entry('回访', '2026-11-15T10:00', ['开发']),
    ], RANGE)
    const notes = [
      { day: '2026-11-14', text: '版本发布\r联调\n回归\r\n上线\u2028交接\u2029复盘', updatedAt: 2 },
      { day: '2026-11-14', text: '旧备注', updatedAt: 1 },
    ]
    const line = '备注：版本发布 联调 回归 上线 交接 复盘'
    const markdown = summaryToMarkdown(summary, notes)
    const plain = summaryToPlainText(summary, notes)

    expect(markdown).toContain('### 11月14日 周六\n\n' + line + '\n\n- 09:05 联调')
    expect(plain).toContain('11月14日 周六\n' + line + '\n09:05 联调')
    expect(markdown.split('## 时间线\n')[0]).not.toContain('备注：')
    expect(plain.split('\n时间线\n')[0]).not.toContain('备注：')
    expect(markdown.replace(line + '\n\n', '')).toBe(summaryToMarkdown(summary))
    expect(plain.replace(line + '\n', '')).toBe(summaryToPlainText(summary))
  })

  it('满足任意时保留分别命中两个标签的日期和备注，排除整日未命中的记录和备注', () => {
    const summary = createSummary([
      entry('联调', '2026-11-13T09:00', ['开发']),
      entry('例会', '2026-11-13T10:00', ['行政']),
      entry('报销', '2026-11-14T11:00', ['行政']),
      entry('回归', '2026-11-15T14:00', ['测试']),
    ], RANGE, { tags: ['开发', '测试'], tagMatchMode: 'any' })
    const notes = [
      { day: '2026-11-13', text: '开发完成', updatedAt: 1 },
      { day: '2026-11-14', text: '未入选', updatedAt: 1 },
      { day: '2026-11-15', text: '验收通过', updatedAt: 1 },
    ]
    expect(summary.timeline.map(day => day.key)).toEqual(['2026-11-13', '2026-11-15'])
    for (const format of [summaryToMarkdown, summaryToPlainText]) {
      const text = format(summary, notes)
      expect(text.match(/^备注：.*$/gm)).toEqual(['备注：开发完成', '备注：验收通过'])
      expect(text).not.toMatch(/例会|报销|11月14日|未入选/)
    }
  })

  it('满足全部时只保留有入选记录的日期和备注，不补入只有备注的日期', () => {
    const summary = createSummary([
      entry('联调', '2026-11-14T09:05', ['开发', '测试']),
      entry('讨论', '2026-11-14T10:00', ['开发']),
      entry('回归', '2026-11-15T11:00', ['测试']),
    ], RANGE, { tags: ['开发', '测试'], tagMatchMode: 'all' })
    const notes = [
      { day: '2026-11-14', text: '版本发布', updatedAt: 1 },
      { day: '2026-11-15', text: '未入选', updatedAt: 1 },
      { day: '2026-11-16', text: '仅备注', updatedAt: 1 },
    ]
    const empty = createSummary([], RANGE)
    expect(summary.timeline.map(day => day.key)).toEqual(['2026-11-14'])
    for (const format of [summaryToMarkdown, summaryToPlainText]) {
      const text = format(summary, notes)
      expect(text.match(/^备注：.*$/gm)).toEqual(['备注：版本发布'])
      expect(text).not.toMatch(/讨论|回归|11月15日|11月16日|未入选|仅备注/)
      expect(format(empty, notes)).toBe(format(empty))
    }
  })

  it('本地午夜前后各一分钟的记录分别使用当天备注', () => {
    // 在纽约，这两个本地时刻对应同一个 UTC 日期。
    const summary = createSummary([
      entry('收尾', '2026-11-14T23:59'),
      entry('交接', '2026-11-15T00:01'),
    ], RANGE)
    const notes = [
      { day: '2026-11-14', text: '发布前', updatedAt: 1 },
      { day: '2026-11-15', text: '发布后', updatedAt: 2 },
    ]
    expect(summaryToMarkdown(summary, notes).split('## 时间线\n\n')[1]).toBe([
      '### 11月14日 周六', '', '备注：发布前', '', '- 23:59 收尾', '',
      '### 11月15日 周日', '', '备注：发布后', '', '- 00:01 交接', '',
    ].join('\n'))
    expect(summaryToPlainText(summary, notes).split('\n时间线\n')[1]).toBe([
      '11月14日 周六', '备注：发布前', '23:59 收尾', '',
      '11月15日 周日', '备注：发布后', '00:01 交接',
    ].join('\n'))
  })

  it('未提供备注、空列表、空文本、纯空白和已删除备注的输出逐字相同', () => {
    const summary = createSummary([entry('联调', '2026-11-14T09:05', ['开发'])], RANGE)
    const note = { day: '2026-11-14', text: '版本发布', updatedAt: 1 }
    const deleted = updateDayNote([note], note.day, '', 2)
    if ('error' in deleted) throw new Error(deleted.error)

    for (const format of [summaryToMarkdown, summaryToPlainText]) {
      const original = format(summary)
      expect(format(summary, [])).toBe(original)
      expect(format(summary, [{ ...note, text: '' }])).toBe(original)
      expect(format(summary, [{ ...note, text: ' \t\r\n\u2028\u2029 ' }])).toBe(original)
      expect(format(summary, deleted.notes)).toBe(original)
    }
  })

  it.each([
    'thisWeek', 'lastWeek', 'recent7', 'thisMonth', 'lastMonth', 'thisYear', 'lastYear', 'custom',
  ] as const)('%s 按本地日包含首尾两天的备注，排除范围外备注', preset => {
    const range = preset === 'custom'
      ? { start: '2025-12-31', end: '2026-01-01' }
      : summaryRange(preset, new Date(2026, 0, 1, 12).getTime())
    const first = entry('开始', range.start + 'T00:00:00')
    const last = entry('结束', range.end + 'T23:59:59.999')
    const before = dayKey(first.createdAt - 1)
    const after = dayKey(last.createdAt + 1)
    const summary = createSummary([
      entry('前一天', before + 'T23:59:59.999'), first, last, entry('后一天', after + 'T00:00:00'),
    ], range)
    const notes = [
      { day: before, text: '范围前', updatedAt: 1 },
      { day: range.end, text: '末日', updatedAt: 1 },
      { day: range.start, text: '首日', updatedAt: 1 },
      { day: after, text: '范围后', updatedAt: 1 },
    ]
    for (const format of [summaryToMarkdown, summaryToPlainText]) {
      const text = format(summary, notes)
      expect(text.match(/^备注：.*$/gm)).toEqual(['备注：首日', '备注：末日'])
      expect(text).not.toMatch(/前一天|后一天|范围前|范围后/)
    }
  })
})

describe('dayToMarkdown', () => {
  const day: DayGroup<Entry> = { key: '2026-11-14', label: '11月14日 周六', relative: '今天', entries: [] }

  it('同一时间戳的记录保持输入顺序', () => {
    const entries = [
      entry('b', '2026-11-14T10:15:20'),
      entry('early', '2026-11-14T08:00:00'),
      entry('a', '2026-11-14T10:15:20'),
    ]
    expect(dayToMarkdown({ ...day, entries })).toBe(
      '# 工作日报 · 11月14日 周六\n\n- 08:00 early\n- 10:15 b\n- 10:15 a\n',
    )
  })

  it('保留 CRLF 和 Markdown 标记，每个续行只添加两格缩进', () => {
    const text = '*完成* _联调_\r\n检查 `api_v2`\r\n[变更记录](https://example.com/change_log)'
    const entries = [entry('a', '2026-11-14T10:00:00', [], text)]
    expect(dayToMarkdown({ ...day, entries })).toBe(
      '# 工作日报 · 11月14日 周六\n\n- 10:00 *完成* _联调_\r\n  检查 `api_v2`\r\n  [变更记录](https://example.com/change_log)\n',
    )
  })

  it('按时间升序输出，使用完整日期标题，不改变原顺序', () => {
    const entries = [
      entry('晚', '2026-11-14T18:30:00'),
      entry('早', '2026-11-14T08:05:00'),
      entry('中', '2026-11-14T12:00:00'),
    ]
    expect(dayToMarkdown({ ...day, entries })).toBe(
      '# 工作日报 · 11月14日 周六\n\n- 08:05 早\n- 12:00 中\n- 18:30 晚\n',
    )
    expect(entries.map((item) => item.id)).toEqual(['晚', '早', '中'])
  })

  it('保留特殊字符、中文标签和标点，续行缩进两格', () => {
    const text = '核对 #上线/支付，金额 < 100 & 状态！\r\n检查 [v2] *结果*\n发版。'
    const entries = [entry('a', '2026-11-14T10:00:00', ['上线/支付'], text)]
    expect(dayToMarkdown({ ...day, entries })).toBe(
      '# 工作日报 · 11月14日 周六\n\n- 10:00 核对 #上线/支付，金额 < 100 & 状态！\r\n  检查 [v2] *结果*\n  发版。\n',
    )
  })

  it.each(['', ' \t\n '])('空白正文 %j 显示提示', (text) => {
    const entries = [entry('blank', '2026-11-14T09:05:00', [], text)]
    expect(dayToMarkdown({ ...day, entries })).toBe('# 工作日报 · 11月14日 周六\n\n- 09:05 （无正文）\n')
  })

  it('空记录天显示说明', () => {
    expect(dayToMarkdown(day)).toBe('# 工作日报 · 11月14日 周六\n\n当天没有记录。\n')
  })
})

describe('dayToPlainText', () => {
  const day: DayGroup<Entry> = { key: '2026-11-14', label: '11月14日 周六', relative: '今天', entries: [] }

  it('单条记录保留标签原文和首尾空白', () => {
    const entries = [entry('a', '2026-11-14T09:05:00', ['api'], '  联调 #API  ')]
    expect(dayToPlainText({ ...day, entries })).toBe('工作日报 · 11月14日 周六\n\n09:05   联调 #API  \n')
  })

  it('同一时间戳的记录保持输入顺序', () => {
    const entries = [
      entry('b', '2026-11-14T10:15:20'),
      entry('a', '2026-11-14T10:15:20'),
    ]
    expect(dayToPlainText({ ...day, entries })).toBe('工作日报 · 11月14日 周六\n\n10:15 b\n10:15 a\n')
  })

  it('置顶不改变日报的内容和顺序', () => {
    const early = entry('早', '2026-11-14T08:05:00')
    const late = entry('晚', '2026-11-14T18:30:00')
    expect(dayToPlainText({ ...day, entries: [early, { ...late, pinned: true }] }))
      .toBe(dayToPlainText({ ...day, entries: [early, late] }))
  })

  it('按时间升序输出完整日期和记录，不加标题和列表符号，也不改变输入顺序', () => {
    const entries = [
      entry('晚', '2026-11-14T18:30:00'),
      entry('早', '2026-11-14T08:05:00'),
    ]
    expect(dayToPlainText({ ...day, entries })).toBe('工作日报 · 11月14日 周六\n\n08:05 早\n18:30 晚\n')
    expect(entries.map((item) => item.id)).toEqual(['晚', '早'])
  })

  it('保留正文自带的标记、换行和缩进', () => {
    const text = '联调 #api\r\n- *检查*\n  补测试'
    const entries = [entry('a', '2026-11-14T10:00:00', [], text)]
    expect(dayToPlainText({ ...day, entries })).toBe('工作日报 · 11月14日 周六\n\n10:00 ' + text + '\n')
  })

  it('纯空白正文只显示提示', () => {
    const entries = [entry('blank', '2026-11-14T09:05:00', [], ' \t\r\n ')]
    expect(dayToPlainText({ ...day, entries })).toBe('工作日报 · 11月14日 周六\n\n09:05 （无正文）\n')
  })

  it('空字符串正文显示提示', () => {
    const entries = [entry('empty', '2026-11-14T09:05:00', [], '')]
    expect(dayToPlainText({ ...day, entries })).toBe('工作日报 · 11月14日 周六\n\n09:05 （无正文）\n')
  })

  it('空的一天显示说明', () => {
    expect(dayToPlainText(day)).toBe('工作日报 · 11月14日 周六\n\n当天没有记录。\n')
  })
})

describe('formatSelectedEntriesMarkdown', () => {
  it('标题含条数，按本地日期和时间倒序，保留同一时间的顺序和多行正文', () => {
    const entries = [
      entry('昨晚', '2026-12-26T23:59:00'),
      entry('凌晨', '2026-12-27T00:00:00'),
      entry('联调', '2026-12-27T17:30:00', ['api'], '联调 #api\n补测试'),
      entry('同步', '2026-12-27T17:30:00'),
    ]
    expect(formatSelectedEntriesMarkdown(entries)).toBe([
      '# 所选记录 · 共 4 条', '',
      '## 2026-12-27', '',
      '- 17:30 联调 #api',
      '  补测试',
      '- 17:30 同步',
      '- 00:00 凌晨', '',
      '## 2026-12-26', '',
      '- 23:59 昨晚', '',
    ].join('\n'))
  })

  it('没有所选记录时返回空串', () => {
    expect(formatSelectedEntriesMarkdown([])).toBe('')
  })
})

describe('formatSelectedEntriesPlainText', () => {
  it('单条记录只输出一次正文中的标签，保留原始大小写', () => {
    const entries = [entry('a', '2026-12-27T08:05:00', ['api', '开发'], '联调 #API #开发')]
    expect(formatSelectedEntriesPlainText(entries)).toBe('所选记录 · 共 1 条\n\n2026-12-27\n08:05 联调 #API #开发\n')
  })

  it('跨天交错输入时与 Markdown 分组一致，同一时间戳保持输入顺序', () => {
    const entries = [
      entry('b', '2026-12-27T00:00:00'),
      entry('前一天', '2026-12-26T23:59:59'),
      entry('a', '2026-12-27T00:00:00'),
      entry('当天晚些时候', '2026-12-27T08:00:00'),
    ]
    expect(formatSelectedEntriesPlainText(entries)).toBe([
      '所选记录 · 共 4 条', '',
      '2026-12-27',
      '08:00 当天晚些时候',
      '00:00 b',
      '00:00 a', '',
      '2026-12-26',
      '23:59 前一天', '',
    ].join('\n'))
    expect(entries.map((item) => item.id)).toEqual(['b', '前一天', 'a', '当天晚些时候'])
  })

  it('纯空白正文沿用搜索结果的规则，保留空白并追加提示', () => {
    const entries = [entry('blank', '2026-12-27T09:05:00', [], ' \t\r\n ')]
    expect(formatSelectedEntriesPlainText(entries)).toBe('所选记录 · 共 1 条\n\n2026-12-27\n09:05  \t\r\n （无正文）\n')
  })

  it('置顶不改变所选记录的内容和顺序', () => {
    const early = entry('早', '2026-12-27T08:05:00')
    const late = entry('晚', '2026-12-27T18:30:00')
    expect(formatSelectedEntriesPlainText([{ ...early, pinned: true }, late]))
      .toBe(formatSelectedEntriesPlainText([early, late]))
  })

  it('按本地日期和时间倒序，标题含条数，日期和记录均不加 Markdown 标记', () => {
    const entries = [
      entry('昨晚', '2026-12-26T23:59:00'),
      entry('凌晨', '2026-12-27T00:00:00'),
      entry('同步', '2026-12-27T17:30:00'),
    ]
    expect(formatSelectedEntriesPlainText(entries)).toBe([
      '所选记录 · 共 3 条', '',
      '2026-12-27',
      '17:30 同步',
      '00:00 凌晨', '',
      '2026-12-26',
      '23:59 昨晚', '',
    ].join('\n'))
  })

  it('保留多行正文原文，不额外缩进续行', () => {
    const text = '联调 #api\r\n- 补测试\n  *发布*'
    const entries = [entry('a', '2026-12-27T08:05:00', [], text)]
    expect(formatSelectedEntriesPlainText(entries)).toBe('所选记录 · 共 1 条\n\n2026-12-27\n08:05 ' + text + '\n')
  })

  it('没有所选记录时返回空串', () => {
    expect(formatSelectedEntriesPlainText([])).toBe('')
  })
})

describe('排除关键词的筛选说明', () => {
  it('只填排除也显示说明，忽略空白排除', () => {
    const filters = { query: '', tag: null }
    expect(describeSearchFilters({ ...filters, excludeQuery: ' 周会 ' }, 0)).toBe('筛选：排除：周会 · 共 0 条')
    expect(describeSearchFilters({ ...filters, excludeQuery: ' \t ' }, 2)).toBeNull()
  })

  it('Markdown 和纯文本复制、导出均保留排除后的正文、条数和筛选顺序', () => {
    const entries = [
      entry('周会的会议纪要', '2026-12-03T09:15:00'),
      entry('评审会议', '2026-12-03T10:30:00'),
      entry('发布', '2026-12-03T11:00:00'),
    ]
    const filters = { query: '会议', tag: null, excludeQuery: ' 周会 ', dayKey: '2026-12-03' }
    const visible = applyFilters(entries, filters)
    const description = '筛选：关键词 "会议" · 排除：周会 · 2026-12-03 · 共 1 条'
    for (const format of [formatSearchResultsMarkdown, formatSearchResultsPlainText, toFilteredMarkdown, toFilteredPlainText]) {
      const output = format(visible, filters)
      expect(output.split('\n')).toContain(description)
      expect(output).toContain('评审会议')
      expect(output).not.toContain('周会的会议纪要')
      expect(output).not.toContain('发布')
    }
  })
})

describe('搜索每日备注的复制和按天导出', () => {
  const filters = { query: '出差', excludeQuery: '取消', tag: null }
  const notes = [
    { day: '2026-01-04', text: '无关备注', updatedAt: 1 },
    { day: '2026-01-03', text: '出差取消', updatedAt: 1 },
    { day: '2026-01-02', text: '出差取消', updatedAt: 1 },
    { day: '2026-01-01', text: '出差\n首日', updatedAt: 1 },
    { day: '2025-12-31', text: '出差准备', updatedAt: 1 },
    { day: '2025-12-30', text: '其他备注', updatedAt: 1 },
  ]
  const matches = matchingDayNotes(notes, filters)
  const entries = applyFilters([
    entry('出差复盘', '2026-01-02T13:00'),
    entry('出差取消', '2026-01-01T10:00'),
    entry('申请出差', '2025-12-31T09:00'),
    entry('出差计划', '2025-12-30T17:00'),
  ], filters)
  const header = '筛选：关键词 "出差" · 排除：取消 · 共 3 条\n\n'
  const markdown = [
    '## 2025-12-30\n\n- 17:00 出差计划',
    '## 2025-12-31\n\n备注：出差准备\n\n- 09:00 申请出差',
    '## 2026-01-01\n\n备注：出差 首日',
    '## 2026-01-02\n\n- 13:00 出差复盘',
  ]
  const plain = [
    '2025-12-30\n17:00 出差计划',
    '2025-12-31\n备注：出差准备\n09:00 申请出差',
    '2026-01-01\n备注：出差 首日',
    '2026-01-02\n13:00 出差复盘',
  ]

  it.each(['oldest', 'newest'] as const)('搜索复制按 %s 回看顺序插入仅备注日期，只写命中备注，条数只计记录', order => {
    const expected = (days: string[]) =>
      header + (order === 'oldest' ? days : [...days].reverse()).join('\n\n') + '\n'
    expect(formatSearchResultsMarkdown(entries, filters, order, matches)).toBe(expected(markdown))
    expect(formatSearchResultsPlainText(entries, filters, order, undefined, matches)).toBe(expected(plain))
  })

  it('筛选文件按日期倒序加入仅备注命中日，记录日保留未命中和被排除词命中的备注', () => {
    expect(toFilteredMarkdown(entries, filters, notes)).toBe(
      '# 工作记录（筛选结果）\n' + header +
      '## 2026-01-02\n\n备注：出差取消\n\n- 13:00 出差复盘\n\n' +
      '## 2026-01-01\n\n备注：出差 首日\n\n' +
      '## 2025-12-31\n\n备注：出差准备\n\n- 09:00 申请出差\n\n' +
      '## 2025-12-30\n\n备注：其他备注\n\n- 17:00 出差计划\n',
    )
    expect(toFilteredPlainText(entries, filters, notes)).toBe(
      header +
      '2026-01-02\n备注：出差取消\n13:00 出差复盘\n\n' +
      '2026-01-01\n备注：出差 首日\n\n' +
      '2025-12-31\n备注：出差准备\n09:00 申请出差\n\n' +
      '2025-12-30\n备注：其他备注\n17:00 出差计划\n',
    )
  })

  it('仅有备注时保留筛选说明和零条计数，不产生虚构的记录或空日提示', () => {
    const title = '筛选：关键词 "出差" · 排除：取消 · 共 0 条\n\n'
    const md = title + '## 2026-01-01\n\n备注：出差 首日\n\n## 2025-12-31\n\n备注：出差准备\n'
    const text = title + '2026-01-01\n备注：出差 首日\n\n2025-12-31\n备注：出差准备\n'
    expect(formatSearchResultsMarkdown([], filters, 'newest', matches)).toBe(md)
    expect(formatSearchResultsPlainText([], filters, 'newest', undefined, matches)).toBe(text)
    expect(toFilteredMarkdown([], filters, notes)).toBe('# 工作记录（筛选结果）\n' + md)
    expect(toFilteredPlainText([], filters, notes)).toBe(text)
  })

  it('只填排除词时，复制不带备注，文件仅附上可见记录日的备注', () => {
    const search = { query: ' \t ', tag: null, excludeQuery: '取消' }
    const visible = applyFilters([
      entry('出差复盘', '2026-01-02T13:00'),
      entry('出差取消', '2026-01-01T10:00'),
    ], search)
    const hits = matchingDayNotes(notes, search)
    const title = '筛选：排除：取消 · 共 1 条\n\n'
    expect(formatSearchResultsMarkdown(visible, search, 'oldest', hits))
      .toBe(title + '## 2026-01-02\n\n- 13:00 出差复盘\n')
    expect(formatSearchResultsPlainText(visible, search, 'oldest', undefined, hits))
      .toBe(title + '2026-01-02\n13:00 出差复盘\n')
    expect(toFilteredMarkdown(visible, search, notes)).toBe(
      '# 工作记录（筛选结果）\n' + title + '## 2026-01-02\n\n备注：出差取消\n\n- 13:00 出差复盘\n',
    )
    expect(toFilteredPlainText(visible, search, notes))
      .toBe(title + '2026-01-02\n备注：出差取消\n13:00 出差复盘\n')
  })

  it('没有备注命中时复制不带备注，文件保留原有的记录日备注和日期倒序', () => {
    const noHits = notes.filter(note => !matches.has(note.day))
    const empty = matchingDayNotes(noHits, filters)
    expect(formatSearchResultsMarkdown(entries, filters, 'oldest', empty)).toBe(
      header + '## 2025-12-30\n\n- 17:00 出差计划\n\n## 2025-12-31\n\n- 09:00 申请出差\n\n## 2026-01-02\n\n- 13:00 出差复盘\n',
    )
    expect(formatSearchResultsPlainText(entries, filters, 'oldest', undefined, empty)).toBe(
      header + '2025-12-30\n17:00 出差计划\n\n2025-12-31\n09:00 申请出差\n\n2026-01-02\n13:00 出差复盘\n',
    )
    expect(toFilteredMarkdown(entries, filters, noHits)).toBe(
      '# 工作记录（筛选结果）\n' + header +
      '## 2026-01-02\n\n备注：出差取消\n\n- 13:00 出差复盘\n\n## 2025-12-31\n\n- 09:00 申请出差\n\n' +
      '## 2025-12-30\n\n备注：其他备注\n\n- 17:00 出差计划\n',
    )
    expect(toFilteredPlainText(entries, filters, noHits)).toBe(
      header + '2026-01-02\n备注：出差取消\n13:00 出差复盘\n\n2025-12-31\n09:00 申请出差\n\n' +
      '2025-12-30\n备注：其他备注\n17:00 出差计划\n',
    )
    expect(formatSelectedEntriesMarkdown(entries)).not.toContain('备注：')
    expect(formatSelectedEntriesPlainText(entries)).not.toContain('备注：')
  })
})

describe('回看时的复制和导出顺序', () => {
  const filters = { query: '联调', tag: null }
  const visible = applyFilters([
    entry('联调开始', '2026-11-14T09:00'),
    entry('联调准备', '2026-11-13T18:00'),
    entry('其他任务', '2026-11-15T09:00'),
    entry('联调完成', '2026-11-14T17:00'),
  ], filters)
  const description = '筛选：关键词 "联调" · 共 3 条\n\n'
  const newestMarkdown = '## 2026-11-14\n\n- 17:00 联调完成\n- 09:00 联调开始\n\n## 2026-11-13\n\n- 18:00 联调准备\n'
  const newestPlain = '2026-11-14\n17:00 联调完成\n09:00 联调开始\n\n2026-11-13\n18:00 联调准备\n'

  it('搜索复制的两种格式都跟随可见日期和日内顺序，切回后恢复默认', () => {
    const oldestMarkdown = '## 2026-11-13\n\n- 18:00 联调准备\n\n## 2026-11-14\n\n- 09:00 联调开始\n- 17:00 联调完成\n'
    const oldestPlain = '2026-11-13\n18:00 联调准备\n\n2026-11-14\n09:00 联调开始\n17:00 联调完成\n'
    expect(formatSearchResultsMarkdown(visible, filters)).toBe(description + newestMarkdown)
    expect(formatSearchResultsPlainText(visible, filters)).toBe(description + newestPlain)
    expect(formatSearchResultsMarkdown(visible, filters, 'oldest')).toBe(description + oldestMarkdown)
    expect(formatSearchResultsPlainText(visible, filters, 'oldest')).toBe(description + oldestPlain)
    expect(formatSearchResultsMarkdown(visible, filters, 'newest')).toBe(description + newestMarkdown)
    expect(formatSearchResultsPlainText(visible, filters, 'newest')).toBe(description + newestPlain)
  })

  it('从早到晚复制未筛选的结果时，同一时刻也严格反转', () => {
    const entries = [entry('甲', '2026-11-14T09:00'), entry('乙', '2026-11-14T09:00')]
    expect(formatSearchResultsMarkdown(entries, undefined, 'oldest')).toBe('## 2026-11-14\n\n- 09:00 乙\n- 09:00 甲\n')
    expect(formatSearchResultsPlainText(entries, undefined, 'oldest')).toBe('2026-11-14\n09:00 乙\n09:00 甲\n')
  })

  it('精确日期筛选后，两种回看顺序下按日复制都从早到晚', () => {
    const matches = applyFilters(visible, { ...filters, dayKey: '2026-11-14' })
    for (const order of ['newest', 'oldest'] as const) {
      const day = groupByDay(matches, NOW, order)[0]!
      expect(dayToMarkdown(day)).toBe('# 工作日报 · 11月14日 周六\n\n- 09:00 联调开始\n- 17:00 联调完成\n')
      expect(dayToPlainText(day)).toBe('工作日报 · 11月14日 周六\n\n09:00 联调开始\n17:00 联调完成\n')
    }
  })

  it('从早到晚复制后，纯文本导出和多选复制仍按日期和日内时间倒序', () => {
    expect(formatSearchResultsPlainText(visible, filters, 'oldest')).not.toBe(description + newestPlain)
    expect(toPlainText(visible)).toBe(newestPlain)
    expect(toFilteredPlainText(visible, filters)).toBe(description + newestPlain)
    expect(formatSelectedEntriesPlainText(visible)).toBe('所选记录 · 共 3 条\n\n' + newestPlain)
    expect(formatSelectedEntriesMarkdown(visible)).toBe('# 所选记录 · 共 3 条\n\n' + newestMarkdown)
  })

  it('回看不改变 JSON 备份的记录顺序，也不写入排序偏好', () => {
    const original = structuredClone(visible)
    groupByDay(visible, NOW, 'oldest')
    expect(JSON.parse(toJSON(visible))).toEqual({
      version: 1, exportedAt: expect.any(String), entries: original,
    })
  })

  it('Markdown 文件仍按日期倒序、日内正序，周报时间线始终正序', () => {
    const body = '## 2026-11-14\n\n- 09:00 联调开始\n- 17:00 联调完成\n\n## 2026-11-13\n\n- 18:00 联调准备\n'
    expect(toMarkdown(visible)).toBe('# 工作记录\n\n' + body)
    expect(toFilteredMarkdown(visible, filters)).toBe('# 工作记录（筛选结果）\n' + description + body)
    expect(createSummary(visible, RANGE).timeline.map((day) => day.entries.map((item) => item.id))).toEqual([
      ['联调准备'], ['联调开始', '联调完成'],
    ])
  })
})

describe('formatSearchResultsMarkdown', () => {
  it('未筛选时输出全部可见记录，按天、按时间倒序且不修改输入', () => {
    const entries = [
      entry('早', '2026-12-27T09:05:00'),
      entry('前一天', '2026-12-26T18:00:00'),
      entry('晚', '2026-12-27T17:30:00'),
      entry('同时', '2026-12-27T17:30:00'),
    ]
    const expected = [
      '## 2026-12-27', '',
      '- 17:30 晚',
      '- 17:30 同时',
      '- 09:05 早', '',
      '## 2026-12-26', '',
      '- 18:00 前一天', '',
    ].join('\n')
    expect(formatSearchResultsMarkdown(entries)).toBe(expected)
    expect(formatSearchResultsMarkdown(entries, {
      query: '   ', tag: null, dateRange: 'all', pinnedOnly: false,
    })).toBe(expected)
    expect(entries.map((item) => item.id)).toEqual(['早', '前一天', '晚', '同时'])
  })

  it('本地午夜前后一分钟分属两天', () => {
    const entries = [
      entry('昨晚', '2026-12-26T23:59:00'),
      entry('凌晨', '2026-12-27T00:00:00'),
    ]
    expect(formatSearchResultsMarkdown(entries)).toBe(
      '## 2026-12-27\n\n- 00:00 凌晨\n\n## 2026-12-26\n\n- 23:59 昨晚\n',
    )
  })

  it('置顶记录只在所属日期的原时间位置出现一次，不加标记', () => {
    const entries = [
      { ...entry('置顶项', '2026-12-26T12:00:00'), pinned: true },
      entry('今天', '2026-12-27T09:00:00'),
      entry('普通项', '2026-12-26T14:00:00'),
    ]
    expect(formatSearchResultsMarkdown(entries)).toBe(
      '## 2026-12-27\n\n- 09:00 今天\n\n## 2026-12-26\n\n- 14:00 普通项\n- 12:00 置顶项\n',
    )
  })

  it('在首行列出组合筛选与可见条数', () => {
    const entries = [
      { ...entry('联调 #api', '2026-12-03T09:15:00', ['api']), pinned: true },
      { ...entry('完成联调 #api', '2026-12-03T16:20:00', ['api']), pinned: true },
      entry('未置顶的联调 #api', '2026-12-03T18:00:00', ['api']),
      { ...entry('昨天联调 #api', '2026-12-02T19:00:00', ['api']), pinned: true },
    ]
    const filters = { pinnedOnly: true, dayKey: '2026-12-03', tag: 'api', query: ' 联调 ' }
    expect(formatSearchResultsMarkdown(applyFilters(entries, filters), filters)).toBe([
      '筛选：关键词 "联调" · #api · 2026-12-03 · 仅看置顶 · 共 2 条', '',
      '## 2026-12-03', '',
      '- 16:20 完成联调 #api', '- 09:15 联调 #api', '',
    ].join('\n'))
  })

  it.each([
    [['api', 'api', ''], undefined, '#api'],
    [['api', '发布'], undefined, '#api / #发布（满足任意）'],
    [['api', '发布', 'bug'], 'any', '#api / #发布 / #bug（满足任意）'],
    [['api', '发布', 'bug'], 'all', '#api + #发布 + #bug（满足全部）'],
  ] as const)('按选择顺序说明标签 %j 和匹配模式 %s', (tags, tagMatchMode, label) => {
    const entries = [entry('联调 #api #发布 #bug', '2026-12-03T09:15:00', ['api', '发布', 'bug'])]
    const filters = {
      query: '联调', tag: '旧', tags: [...tags], tagMatchMode,
      dateRange: 'thisWeek' as const, dayKey: '2026-12-03', pinnedOnly: true,
    }
    expect(formatSearchResultsMarkdown(entries, filters).split('\n')[0]).toBe(
      `筛选：关键词 "联调" · ${label} · 本周 · 2026-12-03 · 仅看置顶 · 共 1 条`,
    )
  })

  it.each([
    [false, '无标签'],
    [true, '仅看置顶 · 无标签'],
  ] as const)('筛选说明包含无标签，和仅看置顶相邻且顺序固定（置顶筛选 %s）', (pinnedOnly, label) => {
    const entries = [{ ...entry('联调', '2026-12-03T09:15:00'), pinned: true }]
    const filters = { query: '', tag: null, pinnedOnly, untaggedOnly: true }
    expect(formatSearchResultsMarkdown(entries, filters)).toBe(
      `筛选：${label} · 共 1 条\n\n## 2026-12-03\n\n- 09:15 联调\n`,
    )
  })

  it('依次说明关键词、日期、仅看置顶和无标签，忽略残留的具体标签', () => {
    const entries = [{ ...entry('完成联调', '2026-12-03T09:15:00'), pinned: true }]
    const filters = {
      query: '联调', tag: 'api', tags: ['api', '发布'], tagMatchMode: 'all' as const,
      dayKey: '2026-12-03', pinnedOnly: true, untaggedOnly: true,
    }
    expect(formatSearchResultsMarkdown(entries, filters)).toBe([
      '筛选：关键词 "联调" · 2026-12-03 · 仅看置顶 · 无标签 · 共 1 条', '',
      '## 2026-12-03', '', '- 09:15 完成联调', '',
    ].join('\n'))
  })

  it.each([
    ['today', '今天'], ['yesterday', '昨天'], ['recent7', '最近 7 天'], ['lastWeek', '上周'], ['thisWeek', '本周'], ['thisMonth', '本月'], ['lastMonth', '上月'],
  ] as const)('说明 %s 时间范围，不按当前时间重新筛选', (dateRange, label) => {
    const entries = [entry('记录', '2026-12-01T09:15:00')]
    expect(formatSearchResultsMarkdown(entries, { query: '', tag: null, dateRange })).toBe(
      `筛选：${label} · 共 1 条\n\n## 2026-12-01\n\n- 09:15 记录\n`,
    )
  })

  it('多行正文的每个续行都缩进两格，保留换行和原始缩进', () => {
    const entries = [entry('首行\r\n- 第二行\n  第三行', '2026-12-27T08:00:00')]
    expect(formatSearchResultsMarkdown(entries)).toBe(
      '## 2026-12-27\n\n- 08:00 首行\r\n  - 第二行\n    第三行\n',
    )
  })

  it('首尾空行、段落和单独的回车都保留在同一列表项内', () => {
    const entries = [
      entry('多行', '2026-12-27T10:30:00', [], '\r\n开头\r\n\r\n## 小标题\r- 子项\n\n'),
      entry('下一条', '2026-12-27T09:00:00'),
    ]
    expect(formatSearchResultsMarkdown(entries)).toBe(
      '## 2026-12-27\n\n- 10:30 \r\n  开头\r\n  \r\n  ## 小标题\r  - 子项\n  \n  \n- 09:00 下一条\n',
    )
  })

  it.each([
    ['', '（无正文）'],
    ['\n', '\n  （无正文）'],
    ['\r\n\r\n', '\r\n  \r\n  （无正文）'],
    [' \t ', ' \t （无正文）'],
    [' \t\n \r\n', ' \t\n   \r\n  （无正文）'],
  ])('空白正文 %j 保留空白且无正文提示仍在列表项中', (text, body) => {
    const entries = [entry('空白', '2026-12-27T08:05:00', [], text)]
    expect(formatSearchResultsMarkdown(entries)).toBe('## 2026-12-27\n\n- 08:05 ' + body + '\n')
  })

  it('不存在的日期不会顺延到三月，也不生成筛选说明', () => {
    const filters = { query: '', tag: null, dayKey: '2026-02-30' }
    const entries = [entry('三月', '2026-03-02T10:00:00')]
    expect(formatSearchResultsMarkdown(applyFilters(entries, filters), filters)).toBe('')
  })

  it('空列表返回空字符串，即使有筛选条件也不输出说明', () => {
    expect(formatSearchResultsMarkdown([])).toBe('')
    expect(formatSearchResultsMarkdown([], { query: '未命中', tag: null })).toBe('')
  })
})

describe('formatSearchResultsPlainText', () => {
  it.each([
    ['关键词', { query: ' 联调 ', tag: null }, '筛选：关键词 "联调" · 共 1 条'],
    ['单标签', { query: '', tag: 'api' }, '筛选：#api · 共 1 条'],
    ['多标签满足任意', { query: '', tag: 'api', tags: ['api', '发布'], tagMatchMode: 'any' }, '筛选：#api / #发布（满足任意） · 共 1 条'],
    ['多标签满足全部', { query: '', tag: 'api', tags: ['api', '发布'], tagMatchMode: 'all' }, '筛选：#api + #发布（满足全部） · 共 1 条'],
    ['今天', { query: '', tag: null, dateRange: 'today' }, '筛选：今天 · 共 1 条'],
    ['最近 7 天', { query: '', tag: null, dateRange: 'recent7' }, '筛选：最近 7 天 · 共 1 条'],
    ['上月', { query: '', tag: null, dateRange: 'lastMonth' }, '筛选：上月 · 共 1 条'],
    ['今年', { query: '', tag: null, dateRange: 'thisYear' }, '筛选：今年 · 共 1 条'],
    ['去年', { query: '', tag: null, dateRange: 'lastYear' }, '筛选：去年 · 共 1 条'],
    ['精确日', { query: '', tag: null, dayKey: '2026-12-03' }, '筛选：2026-12-03 · 共 1 条'],
    ['仅看置顶', { query: '', tag: null, pinnedOnly: true }, '筛选：仅看置顶 · 共 1 条'],
    ['无标签', { query: '', tag: null, untaggedOnly: true }, '筛选：无标签 · 共 1 条'],
    ['组合条件', {
      query: ' 联调 ', tag: 'api', tags: ['api', '发布'], tagMatchMode: 'all',
      dateRange: 'recent7', dayKey: '2026-12-03', pinnedOnly: true,
    }, '筛选：关键词 "联调" · #api + #发布（满足全部） · 最近 7 天 · 2026-12-03 · 仅看置顶 · 共 1 条'],
  ] as const)('筛选说明 %s 与 Markdown 首行完全相同', (_name, filters, expected) => {
    const entries = [entry('联调', '2026-12-03T09:15:00')]
    const markdownFirstLine = formatSearchResultsMarkdown(entries, filters as SearchFilters).split('\n')[0]
    const plainFirstLine = formatSearchResultsPlainText(entries, filters as SearchFilters).split('\n')[0]
    expect(markdownFirstLine).toBe(expected)
    expect(plainFirstLine).toBe(markdownFirstLine)
  })

  it('沿用 Markdown 的分组和倒序，去掉标题、列表符号和续行缩进', () => {
    const entries = [
      entry('早', '2026-12-27T09:05:00'),
      entry('前一天', '2026-12-26T18:00:00'),
      entry('晚', '2026-12-27T17:30:00', [], '晚 #标签\n- 第二行\n  * 第三行'),
    ]
    const original = entries.map((item) => item.id)
    expect(formatSearchResultsPlainText(entries)).toBe([
      '2026-12-27',
      '17:30 晚 #标签\n- 第二行\n  * 第三行',
      '09:05 早', '',
      '2026-12-26',
      '18:00 前一天', '',
    ].join('\n'))
    expect(entries.map((item) => item.id)).toEqual(original)
  })

  it('保留与 Markdown 相同的筛选说明和空白正文提示', () => {
    const filters = { query: ' 联调 ', tag: null, pinnedOnly: true }
    expect(formatSearchResultsPlainText([
      entry('空白', '2026-12-03T09:15:00', [], ' \t '),
    ], filters)).toBe([
      '筛选：关键词 "联调" · 仅看置顶 · 共 1 条', '',
      '2026-12-03',
      '09:15  \t （无正文）', '',
    ].join('\n'))
  })

  it('保留 CRLF、单独 CR 和正文自带缩进，纯文本不添加 Markdown 续行缩进', () => {
    const text = '首行\r\n  - 第二行\r第三行\n\t第四行'
    const entries = [entry('多行', '2026-12-27T08:00:00', [], text)]
    expect(formatSearchResultsMarkdown(entries)).toBe(
      '## 2026-12-27\n\n- 08:00 首行\r\n    - 第二行\r  第三行\n  \t第四行\n',
    )
    expect(formatSearchResultsPlainText(entries)).toBe(
      '2026-12-27\n08:00 ' + text + '\n',
    )
  })

  it.each([
    ['', '（无正文）'],
    ['\n', '\n（无正文）'],
    ['\r\n\r\n', '\r\n\r\n（无正文）'],
    [' \t\n \r\n', ' \t\n \r\n（无正文）'],
  ])('纯空白正文 %j 保留原换行并显示提示', (text, body) => {
    const entries = [entry('空白', '2026-12-27T08:05:00', [], text)]
    expect(formatSearchResultsPlainText(entries)).toBe('2026-12-27\n08:05 ' + body + '\n')
  })

  it('空列表返回空字符串，即使有筛选条件也不输出说明', () => {
    expect(formatSearchResultsPlainText([])).toBe('')
    expect(formatSearchResultsPlainText([], { query: '未命中', tag: null })).toBe('')
  })
})

describe('summaryBody', () => {
  it.each([
    '补 #api 的限流中间件',
    '调通了 #api 的鉴权，token 过期能自动刷新了',
    '和 #需求 方过了一版交互稿',
    '写 #测试 覆盖编辑回滚',
    '补了 #测试 ，覆盖标签解析的边界情况',
  ])('保留中文原文及行内标签：%s', (text) => {
    expect(summaryBody(text)).toBe(text)
  })

  it.each([
    '补 #api ，token 过期后刷新',
    '补了 #测试 ， token 过期后刷新',
    '完成 API #开发 测试 3 次',
    '写 #测试 覆盖 3 个 API',
  ])('保留中英数字混排原文：%s', (text) => {
    expect(summaryBody(text)).toBe(text)
  })

  it('保留多行原文和标点两侧空格', () => {
    const text = '完成 #开发 ， #测试 补测试\n检查 #构建 结果'
    expect(summaryBody(text)).toBe(text)
  })

  it('保留前后空格和制表符', () => {
    const text = '  检查\tAPI #开发 ，完成测试  '
    expect(summaryBody(text)).toBe(text)
  })

  it('纯标签原样保留，时间线不追加重复标签', () => {
    expect(summaryBody('#测试')).toBe('#测试')
    const markdown = summaryToMarkdown(createSummary([
      entry('tag-only', '2026-11-14T10:00:00', ['测试'], '#测试'),
    ], RANGE))
    expect(markdown).toContain('- 2026-11-14 10:00 #测试')
    expect(markdown).toContain('- 10:00 #测试\n')
    expect(markdown).not.toContain('#测试 #测试')
  })

  it('相邻多标签和分隔空格原样保留', () => {
    expect(summaryBody('补 #api#测试 的边界情况')).toBe('补 #api#测试 的边界情况')
    expect(summaryBody('和 #设计 #产品 方对齐')).toBe('和 #设计 #产品 方对齐')
  })

  it('整条相邻多标签不去重或改写', () => {
    expect(summaryBody('#开发#测试 #开发')).toBe('#开发#测试 #开发')
  })

  it('空白正文保留原空白并加提示，不输出空列表项', () => {
    expect(summaryBody(' \t ')).toBe(' \t （无正文）')
  })

  it('生成的正文原样包含词中间夹标签的记录', () => {
    const text = '和 #需求 方过了一版交互稿'
    const markdown = summaryToMarkdown(createSummary([
      entry('requirement', '2026-11-14T10:00:00', ['需求'], text),
    ], RANGE))
    expect(markdown).toContain('- 2026-11-14 10:00 ' + text + '\n')
    expect(markdown).toContain('- 10:00 ' + text + '\n')
    expect(markdown).not.toContain('和方')
  })

  it('标签分组标题不变，多标签记录原文出现在每个组', () => {
    const text = '补 #api#测试 的边界情况'
    const markdown = summaryToMarkdown(createSummary([
      entry('multi', '2026-11-14T11:00:00', ['api', '测试'], text),
    ], RANGE))
    expect(markdown).toContain('## #api\n\n- 2026-11-14 11:00 ' + text)
    expect(markdown).toContain('## #测试\n\n- 2026-11-14 11:00 ' + text)
    expect(markdown.split('- 2026-11-14 11:00 ' + text).length - 1).toBe(2)
  })

  it('Markdown 保留多行正文的字符、CRLF 和末尾空格，只加列表缩进', () => {
    const text = '  和 #需求 方对齐\r\n检查 #api 的结果  '
    const markdown = summaryToMarkdown(createSummary([
      entry('multiline-raw', '2026-11-14T12:00:00', ['需求', 'api'], text),
    ], RANGE))
    expect(markdown).toContain('- 2026-11-14 12:00   和 #需求 方对齐\r\n  检查 #api 的结果  \n')
    expect(markdown).toContain('- 12:00   和 #需求 方对齐\r\n  检查 #api 的结果  \n')
  })
})
