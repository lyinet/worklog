import { describe, expect, it } from 'vitest'
import { updateDayNote } from './dayNotes'
import { groupByDay } from './grouping'
import {
  applyFilters,
  EMPTY_FILTERS,
  getSearchDateRangeStart,
  hasActiveFilters,
  matchesDateRange,
  matchesQuery,
  matchingDayNotes,
  mergeSearchFilters,
  searchFiltersAfterRename,
  selectedSearchTags,
  selectedTagsAfterRename,
  toggleSearchTag,
  type SearchDateRange,
  type SearchFilters,
} from './search'
import { summaryRange } from './summary'
import type { DayNote, Entry } from './types'

function entry(id: string, createdAt: number, text = '', tags: string[] = []): Entry {
  return { id, text, tags, createdAt, updatedAt: createdAt }
}

function withNewYorkTimezone(run: () => void) {
  const nodeProcess = (globalThis as typeof globalThis & {
    process: { env: Record<string, string | undefined> }
  }).process
  const previousTimezone = nodeProcess.env.TZ
  nodeProcess.env.TZ = 'America/New_York'
  try {
    run()
  } finally {
    if (previousTimezone === undefined) delete nodeProcess.env.TZ
    else nodeProcess.env.TZ = previousTimezone
  }
}

describe('matchesQuery', () => {
  // 标签单独提供，避免正文匹配掩盖标签分支。
  const record = entry('a', 0, '修复 Safari 登录超时', ['api'])

  it.each([
    ['far', true],
    ['  sAFARI ', true],
    ['登录超', true],
    ['#API', true],
    ['  #aPi  ', true],
    ['api', true],
    ['', true],
    ['  \t ', true],
    ['#bug', false],
  ] as const)('matches %j → %s', (query, expected) => {
    expect(matchesQuery(record, query)).toBe(expected)
  })
})

describe('搜索每日备注', () => {
  const now = new Date(2026, 0, 1, 12).getTime()
  const filters = { query: '出差', tag: null, now }
  const note = (day: string, text = '出差', updatedAt = 1): DayNote => ({ day, text, updatedAt })
  const today = note('2026-01-01')
  const yesterday = note('2025-12-31')
  const before = note('2025-12-30')

  it('当日记录都未命中，或记录删光后，仍显示备注和空记录列表', () => {
    const notes = matchingDayNotes([today], filters)
    for (const entries of [[entry('a', now, '开会')], []]) {
      const visible = applyFilters(entries, filters)
      expect(visible).toEqual([])
      expect(groupByDay(visible, now, 'newest', notes.keys())).toEqual([
        { key: today.day, label: '1月1日 周四', relative: '今天', entries: [] },
      ])
    }
  })

  it('同日命中合并一次，跨年插入仅备注的昨天，两个方向都保留记录和相对日期', () => {
    const late = entry('晚', now, '出差报销')
    const early = entry('早', now - 3600000, '出差准备')
    const old = entry('前天', new Date(2025, 11, 30, 23).getTime(), '出差计划')
    const visible = applyFilters([early, old, late], filters)
    const matches = matchingDayNotes([yesterday, today], filters)
    expect(matches.size).toBe(2)
    expect(groupByDay(visible, now, 'newest', matches.keys())).toEqual([
      { key: today.day, label: '1月1日 周四', relative: '今天', entries: [late, early] },
      { key: yesterday.day, label: '12月31日 周三', relative: '昨天', entries: [] },
      { key: before.day, label: '12月30日 周二', relative: '前天', entries: [old] },
    ])
    const oldest = groupByDay(visible, now, 'oldest', matches.keys())
    expect(oldest.map(group => group.key)).toEqual([before.day, yesterday.day, today.day])
    expect(oldest.flatMap(group => group.entries)).toEqual([old, early, late])
  })

  it.each([
    ['  aPi 出差  ', true], ['差报', true], ['api  出差', false], ['API出差', false],
    ['#出差', false], ['#项目', true], ['-出差', false], ['-返程', true], ['出差 返程', false],
  ] as const)('按单行正文匹配 %j，不解析标签或减号', (query, expected) => {
    const original = Object.freeze(note(today.day, 'API\r\n\n出差报销 #项目 -返程'))
    expect(matchingDayNotes([original], { ...filters, query }).has(today.day)).toBe(expected)
    expect(original.text).toBe('API\r\n\n出差报销 #项目 -返程')
  })

  it('排除词独立作用于记录和备注，保留另一方合格的日期', () => {
    const search = { ...filters, excludeQuery: '  DrAfT 版 ' }
    const kept = entry('保留', now, '出差')
    const hidden = entry('排除', new Date(2025, 11, 31, 15).getTime(), '出差 draft 版')
    const visible = applyFilters([hidden, kept], search)
    const notes = [note(today.day, '出差 DRAFT\n版'), yesterday, note(before.day, '出差 draft 版')]
    const matches = matchingDayNotes(notes, search)
    expect([...matches.values()]).toEqual([yesterday])
    expect(visible).toEqual([kept])
    const groups = groupByDay(visible, now, 'newest', matches.keys())
    expect(groups.map(group => [group.key, group.entries])).toEqual([[today.day, [kept]], [yesterday.day, []]])
    for (const excludeQuery of ['', '  ', '#出差', '-出差', 'draft  版']) {
      expect(matchingDayNotes(notes, { ...filters, excludeQuery }).size).toBe(3)
    }
  })

  it('没有关键词或启用任意记录属性时，不增加日期也不计备注命中', () => {
    const attributes: Partial<SearchFilters>[] = [
      { tag: '出差' }, { tags: ['a', 'b'], tagMatchMode: 'any' }, { tags: ['a', 'b'], tagMatchMode: 'all' },
      { pinnedOnly: true }, { untaggedOnly: true },
    ]
    for (const attr of attributes) {
      expect(matchingDayNotes([today], { ...filters, ...attr }).size).toBe(0)
    }
    for (const attr of [{}, { excludeQuery: '会议' }, { dayKey: today.day }, ...attributes]) {
      for (const query of ['', ' \t ']) {
        expect(matchingDayNotes([today], { ...filters, ...attr, query }).size).toBe(0)
      }
    }
  })

  it('只匹配同日最新备注，空白、清空或改为不匹配后移除仅靠备注出现的日期', () => {
    const notes = [today, note(today.day, '已改', 2), note(before.day, ' \n '), note(yesterday.day, '')]
    expect(matchingDayNotes(notes, filters).size).toBe(0)
    for (const value of [' \n ', '改为线上']) {
      const result = updateDayNote([today], today.day, value, now)
      if ('error' in result) throw new Error(result.error)
      const matches = matchingDayNotes(result.notes, filters)
      expect(groupByDay([], now, 'newest', matches.keys())).toEqual([])
    }
  })

  it.each([
    ['today', '2026-01-01', null],
    ['yesterday', '2025-12-31', '2026-01-01'],
    ['recent7', '2025-12-26', null],
    ['lastWeek', '2025-12-22', '2025-12-29'],
    ['thisWeek', '2025-12-29', null],
    ['thisMonth', '2026-01-01', null],
    ['lastMonth', '2025-12-01', '2026-01-01'],
    ['thisYear', '2026-01-01', '2027-01-01'],
    ['lastYear', '2025-01-01', '2026-01-01'],
  ] as const)('%s 与记录共用本地上下界，含起点、不含上界', (dateRange, start, end) => {
    const days = [
      '2024-12-31', '2025-01-01', '2025-11-30', '2025-12-01', '2025-12-21', '2025-12-22',
      '2025-12-25', '2025-12-26', '2025-12-28', '2025-12-29', '2025-12-30', '2025-12-31',
      '2026-01-01', '2026-12-31', '2027-01-01',
    ]
    const search = { ...filters, dateRange }
    const expected = days.filter(day => day >= start && (!end || day < end))
    const entries = days.map(day => entry(day, Date.parse(day + 'T23:59:59'), '出差'))
    expect(applyFilters(entries, search).map(item => item.id)).toEqual(expected)
    expect([...matchingDayNotes(days.map(day => note(day)), search).keys()]).toEqual(expected)
  })

  it('精确日与预设取交集，自选区间独占日期条件且含首尾，无效日期无结果', () => {
    const days = (changes: Partial<SearchFilters>) =>
      [...matchingDayNotes([before, yesterday, today], { ...filters, ...changes }).keys()]
    expect(days({ dayKey: yesterday.day, dateRange: 'lastMonth' })).toEqual([yesterday.day])
    expect(days({ dayKey: yesterday.day, dateRange: 'today' })).toEqual([])
    const range = { start: yesterday.day, end: today.day }
    expect(days({ customRange: range, dateRange: 'lastWeek', dayKey: before.day })).toEqual([yesterday.day, today.day])
    for (const invalid of ['', '2026-1-1', '2025-02-29', '2026-01-01T00:00']) {
      expect(days({ dayKey: invalid })).toEqual([])
      expect(days({ customRange: { ...range, start: invalid } })).toEqual([])
    }
    expect(days({ customRange: { start: today.day, end: before.day } })).toEqual([])
  })

  it('纽约夏令时切换后 UTC 已跨日，记录和备注仍同属本地昨天', () => {
    withNewYorkTimezone(() => {
      const at = Date.UTC(2026, 2, 9, 3, 30)
      const search = { ...filters, now: new Date(2026, 2, 9, 12).getTime(), dateRange: 'yesterday' as const }
      const visible = applyFilters([entry('夜间', at, '出差')], search)
      const matches = matchingDayNotes([note('2026-03-08'), note('2026-03-09')], search)
      expect([...matches.keys()]).toEqual(['2026-03-08'])
      expect(visible).toHaveLength(1)
      for (const list of [visible, []]) {
        expect(groupByDay(list, search.now, 'newest', matches.keys())).toEqual([
          { key: '2026-03-08', label: '3月8日 周日', relative: '昨天', entries: list },
        ])
      }
    })
  })
})

describe('排除关键词', () => {
  const weekly = entry('weekly', 0, '整理周会的会议纪要')
  const review = entry('review', 0, '评审会议')
  const other = entry('other', 0, '发布')
  const list = [weekly, review, other]

  it('只填排除时隐藏正文命中的记录，同时填关键词时排除优先', () => {
    const filters = { ...EMPTY_FILTERS, excludeQuery: '  周会  ' }
    expect(applyFilters(list, filters)).toEqual([review, other])
    expect(applyFilters(list, { ...filters, query: '会议' })).toEqual([review])
  })

  it('「会」和「周会」分别用作关键词时，都按完整排除词隐藏记录', () => {
    expect(applyFilters(list, { query: '会', tag: null, excludeQuery: '周会' })).toEqual([review])
    expect(applyFilters(list, { query: '周会', tag: null, excludeQuery: '会' })).toEqual([])
  })

  it('排除与关键词一样忽略大小写，但区分 cafe 和 café', () => {
    const plain = entry('plain', 0, 'Cafe')
    const accented = entry('accented', 0, 'Café')
    const records = [plain, accented]
    expect(matchesQuery(accented, 'cafe')).toBe(false)
    expect(matchesQuery(plain, 'CAFÉ')).toBe(false)
    expect(matchesQuery(accented, 'CAFÉ')).toBe(true)
    for (const excludeQuery of ['cafe', 'CAFÉ']) {
      expect(applyFilters(records, { ...EMPTY_FILTERS, excludeQuery })).toEqual(
        records.filter((record) => !matchesQuery(record, excludeQuery)),
      )
    }
  })

  it.each(['', '  \t '])('排除为 %j 时不改变原有结果', (excludeQuery) => {
    expect(applyFilters(list, { ...EMPTY_FILTERS, excludeQuery })).toEqual(list)
    expect(applyFilters(list, { query: '会议', tag: null, excludeQuery })).toEqual([weekly, review])
  })

  it('忽略大小写，保留内部空格并按整段子串匹配', () => {
    const phrase = entry('phrase', 0, '准备 API Review 材料')
    const doubleSpace = entry('double', 0, 'API  review')
    const word = entry('word', 0, 'API 联调')
    expect(applyFilters([phrase, doubleSpace, word], {
      ...EMPTY_FILTERS, excludeQuery: ' api REview ',
    })).toEqual([doubleSpace, word])
  })

  it('标签匹配只去掉开头的一个 #，正文匹配保留 #', () => {
    const tagged = entry('tagged', 0, '联调', ['openapi'])
    const plain = entry('plain', 0, 'API 文档')
    const records = [tagged, plain, other]
    expect(applyFilters(records, { ...EMPTY_FILTERS, excludeQuery: 'api' })).toEqual([other])
    expect(applyFilters(records, { ...EMPTY_FILTERS, excludeQuery: ' #API ' })).toEqual([plain, other])
    expect(applyFilters(records, { ...EMPTY_FILTERS, excludeQuery: '##api' })).toEqual(records)
  })

  it('主搜索中的减号仍是普通字符', () => {
    const literal = entry('literal', 0, '项目-周会')
    expect(applyFilters([...list, literal], { query: '-周会', tag: null })).toEqual([literal])
  })
})

describe('getSearchDateRangeStart / matchesDateRange', () => {
  function expectBoundary(range: SearchDateRange, now: number, start: number) {
    expect(getSearchDateRangeStart(range, now)).toBe(start)
    expect(matchesDateRange(entry('at', start), range, now)).toBe(true)
    expect(matchesDateRange(entry('before', start - 1), range, now)).toBe(false)
  }

  it('all has no lower bound', () => {
    expect(getSearchDateRangeStart('all')).toBeNull()
    expect(matchesDateRange(entry('old', 0), 'all')).toBe(true)
  })

  it('today starts at local midnight', () => {
    expectBoundary('today', new Date(2026, 4, 6, 17, 30).getTime(), new Date(2026, 4, 6).getTime())
  })

  it.each([
    ['普通日期', new Date(2026, 4, 6, 12), new Date(2026, 4, 5)],
    ['跨月', new Date(2026, 2, 1, 12), new Date(2026, 1, 28)],
    ['跨年', new Date(2027, 0, 1, 12), new Date(2026, 11, 31)],
    ['夏令时', new Date(2024, 2, 11, 12), new Date(2024, 2, 10)],
    ['秋季回拨', new Date(2024, 10, 4, 12), new Date(2024, 10, 3)],
  ] as const)('昨天按本地日历计算起止边界（%s）', (_, now, startDate) => {
    const nowMs = now.getTime()
    const start = startDate.getTime()
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
    expectBoundary('yesterday', nowMs, start)
    expect(matchesDateRange(entry('last', end - 1), 'yesterday', nowMs)).toBe(true)
    expect(matchesDateRange(entry('today', end), 'yesterday', nowMs)).toBe(false)
    expect(matchesDateRange(entry('future', end + 1), 'yesterday', nowMs)).toBe(false)
  })

  it.each([
    ['普通日期', new Date(2026, 4, 6, 12), new Date(2026, 3, 30)],
    ['跨月', new Date(2026, 2, 1, 12), new Date(2026, 1, 23)],
    ['跨年', new Date(2027, 0, 1, 12), new Date(2026, 11, 26)],
    ['夏令时', new Date(2024, 2, 11, 12), new Date(2024, 2, 5)],
    ['秋季回拨', new Date(2024, 10, 4, 12), new Date(2024, 9, 29)],
    ['春季切换当天', new Date(2024, 2, 10, 12), new Date(2024, 2, 4)],
    ['秋季切换当天', new Date(2024, 10, 3, 12), new Date(2024, 9, 28)],
  ] as const)('最近 7 天按本地日历计算起点（%s）', (_, now, startDate) => {
    const nowMs = now.getTime()
    const start = startDate.getTime()
    const summaryStart = summaryRange('recent7', nowMs).start
    expect(getSearchDateRangeStart('recent7', nowMs)).toBe(
      new Date(summaryStart + 'T00:00:00').getTime(),
    )
    expectBoundary('recent7', nowMs, start)
    expect(matchesDateRange(entry('future', new Date(2027, 0, 1).getTime()), 'recent7', nowMs)).toBe(true)
  })

  it('thisWeek starts on Monday, excluding the last millisecond of Sunday', () => {
    expectBoundary('thisWeek', new Date(2026, 4, 6, 12).getTime(), new Date(2026, 4, 4).getTime())
  })

  it('上周从本地周一零点开始，到本周周一零点前结束', () => {
    // America/New_York 在 2024-03-10 周日进入夏令时。
    const now = new Date(2024, 2, 13, 12).getTime()
    const monday = new Date(2024, 2, 11).getTime()
    expectBoundary('lastWeek', now, new Date(2024, 2, 4).getTime())
    expect(matchesDateRange(entry('sunday', monday - 1), 'lastWeek', now)).toBe(true)
    expect(matchesDateRange(entry('monday', monday), 'lastWeek', now)).toBe(false)
    expect(matchesDateRange(entry('future', now + 1), 'lastWeek', now)).toBe(false)
  })

  it.each([
    ['周一零点', '2026-05-04T00:00:00', '2026-04-27', '2026-05-03'],
    ['周日结束前', '2026-05-10T23:59:59.999', '2026-04-27', '2026-05-03'],
    ['跨年', '2027-01-05T12:00:00', '2026-12-28', '2027-01-03'],
  ] as const)('%s的上周与周报一致，不含本周记录', (_, time, start, end) => {
    const now = new Date(time).getTime()
    const last = new Date(end + 'T23:59:59.999').getTime()
    expect(summaryRange('lastWeek', now)).toEqual({ start, end })
    expectBoundary('lastWeek', now, new Date(start + 'T00:00:00').getTime())
    expect(matchesDateRange(entry('sunday', last), 'lastWeek', now)).toBe(true)
    expect(matchesDateRange(entry('monday', last + 1), 'lastWeek', now)).toBe(false)
    expect(matchesDateRange(entry('today', now), 'lastWeek', now)).toBe(false)
  })

  it('on Sunday goes back to Monday, even across a DST change', () => {
    // Asia/Jerusalem 在 2024-03-29 周五进入夏令时。
    const sunday = new Date(2024, 2, 31, 12)
    expect(sunday.getDay()).toBe(0)
    expectBoundary('thisWeek', sunday.getTime(), new Date(2024, 2, 25).getTime())
  })

  it('on January 1 thisWeek can include December while thisMonth starts in January', () => {
    const now = new Date(2026, 0, 1, 10).getTime()
    expectBoundary('thisWeek', now, new Date(2025, 11, 29).getTime())
    expectBoundary('thisMonth', now, new Date(2026, 0, 1).getTime())

    const newYearsEve = entry('dec31', new Date(2025, 11, 31, 23, 59, 59, 999).getTime())
    expect(matchesDateRange(newYearsEve, 'thisWeek', now)).toBe(true)
    expect(matchesDateRange(newYearsEve, 'thisMonth', now)).toBe(false)
  })

  it('includes leap day in February and excludes it from March', () => {
    const leapDay = new Date(2024, 1, 29, 12).getTime()
    expectBoundary('thisMonth', leapDay, new Date(2024, 1, 1).getTime())
    expect(matchesDateRange(entry('leap', leapDay), 'thisMonth', leapDay)).toBe(true)
    expectBoundary('thisMonth', new Date(2024, 2, 31, 12).getTime(), new Date(2024, 2, 1).getTime())
  })

  it.each([
    ['普通日期', '2026-05-06T12:00:00', '2026-04-01T00:00:00', '2026-05-01T00:00:00'],
    ['31 天月份', '2026-06-06T12:00:00', '2026-05-01T00:00:00', '2026-06-01T00:00:00'],
    ['30 天月份', '2026-05-06T12:00:00', '2026-04-01T00:00:00', '2026-05-01T00:00:00'],
    ['闰年二月', '2024-03-15T12:00:00', '2024-02-01T00:00:00', '2024-03-01T00:00:00'],
    ['非闰年二月', '2023-03-15T12:00:00', '2023-02-01T00:00:00', '2023-03-01T00:00:00'],
    ['一月跨年', '2026-01-01T12:00:00', '2025-12-01T00:00:00', '2026-01-01T00:00:00'],
    ['跨夏令时', '2024-04-15T12:00:00', '2024-03-01T00:00:00', '2024-04-01T00:00:00'],
  ] as const)('上月按本地日历计算有界半开区间（%s）', (_, nowText, startText, endText) => {
    const now = new Date(nowText).getTime()
    const start = new Date(startText).getTime()
    const end = new Date(endText).getTime()
    expectBoundary('lastMonth', now, start)
    expect(matchesDateRange(entry('end-before', end - 1), 'lastMonth', now)).toBe(true)
    expect(matchesDateRange(entry('end', end), 'lastMonth', now)).toBe(false)
    expect(matchesDateRange(entry('future', end + 1), 'lastMonth', now)).toBe(false)
  })

  it('纽约时区跨夏令时时仍使用本地月初边界', () => {
    withNewYorkTimezone(() => {
      const now = Date.parse('2024-04-15T12:00:00-04:00')
      const start = Date.parse('2024-03-01T00:00:00-05:00')
      const end = Date.parse('2024-04-01T00:00:00-04:00')
      expect(getSearchDateRangeStart('lastMonth', now)).toBe(start)
      expect(matchesDateRange(entry('start', start), 'lastMonth', now)).toBe(true)
      expect(matchesDateRange(entry('start-before', start - 1), 'lastMonth', now)).toBe(false)
      expect(matchesDateRange(entry('end-before', end - 1), 'lastMonth', now)).toBe(true)
      expect(matchesDateRange(entry('end', end), 'lastMonth', now)).toBe(false)
    })
  })

  it.each([2024, 2026])('今年按本地年初划分，包含年内未来记录，排除次年（%i）', (year) => {
    const now = new Date(year, 5, 15, 12).getTime()
    const start = new Date(year, 0, 1).getTime()
    const end = new Date(year + 1, 0, 1).getTime()
    expectBoundary('thisYear', now, start)
    expect(matchesDateRange(entry('end-before', end - 1), 'thisYear', now)).toBe(true)
    expect(matchesDateRange(entry('end', end), 'thisYear', now)).toBe(false)
  })

  it('今年包含闰年 2 月 29 日', () => {
    const now = new Date(2024, 0, 1).getTime()
    const leapDay = entry('leap', new Date(2024, 1, 29, 12).getTime())
    expect(matchesDateRange(leapDay, 'thisYear', now)).toBe(true)
  })

  it.each([2025, 2026])('去年覆盖上一个本地自然年，排除今年及年内未来记录（%i）', (year) => {
    const now = new Date(year, 5, 15, 12).getTime()
    const start = new Date(year - 1, 0, 1).getTime()
    const end = new Date(year, 0, 1).getTime()
    const future = entry('future', new Date(year, 11, 31, 12).getTime())
    expectBoundary('lastYear', now, start)
    expect(matchesDateRange(entry('end-before', end - 1), 'lastYear', now)).toBe(true)
    expect(matchesDateRange(entry('end', end), 'lastYear', now)).toBe(false)
    expect(matchesDateRange(future, 'lastYear', now)).toBe(false)
  })

  it('去年为闰年时包含 2 月 29 日', () => {
    const now = new Date(2025, 0, 1).getTime()
    const leapDay = entry('leap', new Date(2024, 1, 29, 12).getTime())
    expect(matchesDateRange(leapDay, 'lastYear', now)).toBe(true)
  })

  it.each(['all', 'today', 'recent7', 'thisWeek', 'thisMonth'] as const)('%s accepts future entries', (range) => {
    const now = new Date(2026, 4, 6, 12).getTime()
    expect(matchesDateRange(entry('future', new Date(2027, 0, 1).getTime()), range, now)).toBe(true)
  })
})

describe('selectedSearchTags', () => {
  it('未提供 tags 时读取旧 tag，显式空数组覆盖旧值', () => {
    const filters = { query: '', tag: 'api' }
    expect(selectedSearchTags(filters)).toEqual(['api'])
    expect(selectedSearchTags({ ...filters, tags: [] })).toEqual([])
  })

  it('按选择顺序去重、去掉空串，不修改原数组', () => {
    const tags = ['发布', '', 'api', '发布']
    expect(selectedSearchTags({ query: '', tag: '旧', tags })).toEqual(['发布', 'api'])
    expect(tags).toEqual(['发布', '', 'api', '发布'])
  })
})

describe('mergeSearchFilters', () => {
  const tagged = Object.freeze({ query: '联调', tag: 'api', pinnedOnly: true })
  const untagged = Object.freeze({
    ...tagged, tag: null, tags: [], tagMatchMode: 'any', untaggedOnly: true,
  })
  const multi: SearchFilters = { ...tagged, tags: ['api', 'bug'], tagMatchMode: 'all' }

  it('编辑或单独清除排除词保留其余条件，清空全部也会重置排除词', () => {
    const current = { ...multi, customRange: { start: '2026-05-01', end: '2026-05-06' } }
    const next = mergeSearchFilters(current, { excludeQuery: '周会 ' })
    expect(next).toEqual({ ...current, excludeQuery: '周会 ' })
    expect(mergeSearchFilters(next, { query: '会议' }).excludeQuery).toBe('周会 ')
    for (const excludeQuery of [undefined, '']) {
      const cleared = mergeSearchFilters(next, { excludeQuery })
      expect(cleared).toMatchObject(current)
      expect(cleared.excludeQuery).toBeFalsy()
    }
    expect(mergeSearchFilters(next, EMPTY_FILTERS)).toEqual(EMPTY_FILTERS)
  })

  it('打开无标签会清除具体标签，关闭时不恢复旧标签', () => {
    const next = mergeSearchFilters(tagged, Object.freeze({ untaggedOnly: true }))
    expect(next).toEqual(untagged)
    expect(mergeSearchFilters(next, { untaggedOnly: false })).toEqual({
      ...untagged, untaggedOnly: false,
    })
  })

  it('选中具体标签会关闭无标签，保留其余筛选', () => {
    expect(mergeSearchFilters(untagged, { tag: 'api' })).toEqual({
      ...tagged, tags: ['api'], tagMatchMode: 'any', untaggedOnly: false,
    })
  })

  it('统计面板从空筛选钻取标签时只启用目标标签', () => {
    expect(mergeSearchFilters(EMPTY_FILTERS, { tag: 'api' })).toEqual({
      ...EMPTY_FILTERS, tag: 'api', tags: ['api'],
    })
  })

  it('统计面板钻取具体日期时不启用标签或相对时间范围', () => {
    const dayKey = '2026-05-06'
    expect(mergeSearchFilters(EMPTY_FILTERS, { dayKey })).toEqual({ ...EMPTY_FILTERS, dayKey })
  })

  it('只改 dateRange 时保留已有精确日，仍按两者的交集匹配', () => {
    const now = new Date(2026, 4, 6, 12).getTime()
    const yesterday = entry('yesterday', new Date(2026, 4, 5, 12).getTime())
    const list = [yesterday, entry('today', now)]
    const exact = { ...EMPTY_FILTERS, dayKey: '2026-05-05' }
    const week = mergeSearchFilters(exact, { dateRange: 'thisWeek' })
    expect(week.dayKey).toBe(exact.dayKey)
    expect(applyFilters(list, { ...week, now })).toEqual([yesterday])
    const today = mergeSearchFilters(week, { dateRange: 'today' })
    expect(applyFilters(list, { ...today, now })).toEqual([])
  })

  it('自选日期与预设、精确日双向互斥，切换时保留其他条件', () => {
    const customRange = { start: '2026-12-03', end: '2026-12-18' }
    const dayKey = '2026-05-06'
    const preset = mergeSearchFilters(multi, { dateRange: 'lastYear' })
    const exact = mergeSearchFilters(preset, { dayKey })
    expect(exact).toEqual({ ...multi, dateRange: 'all', dayKey })
    const custom = mergeSearchFilters(exact, { customRange })
    expect(custom).toEqual({ ...multi, dateRange: 'all', customRange })
    expect(mergeSearchFilters(preset, { customRange })).toEqual(custom)
    expect(mergeSearchFilters(custom, { dateRange: 'lastYear' })).toEqual(preset)
    expect(mergeSearchFilters(custom, { dayKey })).toEqual(exact)
    expect(mergeSearchFilters(custom, { query: '回归' })).toEqual({ ...custom, query: '回归' })
    expect(mergeSearchFilters(custom, { dayKey: undefined })).toEqual({ ...multi, dateRange: 'all' })
    expect(mergeSearchFilters(custom, EMPTY_FILTERS)).toEqual(EMPTY_FILTERS)
  })

  it('时间线单选替换多选，保留关键词、日期和置顶', () => {
    const current = { ...multi, dayKey: '2026-05-06' }
    const next = mergeSearchFilters(current, { tag: '发布' })
    expect(next).toEqual({
      ...current, tag: '发布', tags: ['发布'], tagMatchMode: 'any', untaggedOnly: false,
    })
  })

  it('旧调用只传 tag: null 时清空多选，显式 tags 仍优先', () => {
    expect(mergeSearchFilters(multi, { tag: null })).toEqual({
      ...tagged, tag: null, tags: [], tagMatchMode: 'any',
    })
    expect(mergeSearchFilters(multi, { tag: null, tags: ['bug', '发布'] })).toMatchObject({
      tag: 'bug', tags: ['bug', '发布'], tagMatchMode: 'all',
    })
  })

  it('切换模式、关键词、日期范围和置顶均保留已选标签', () => {
    const exact = { ...multi, dayKey: '2026-05-06' }
    const any = mergeSearchFilters(exact, { tagMatchMode: 'any' })
    expect(any).toEqual({ ...exact, tagMatchMode: 'any' })
    const today = mergeSearchFilters(exact, { dateRange: 'today', dayKey: undefined })
    const unpinned = mergeSearchFilters(today, { pinnedOnly: false })
    expect(mergeSearchFilters(unpinned, { query: '回归' })).toEqual({
      ...multi, dateRange: 'today', query: '回归', pinnedOnly: false,
    })
  })

  it('关闭含残留多选的无标签筛选时，不恢复旧标签或匹配模式', () => {
    const legacy = { ...multi, untaggedOnly: true }
    expect(selectedSearchTags(legacy)).toEqual([])
    expect(mergeSearchFilters(legacy, { untaggedOnly: false })).toEqual({
      ...untagged, untaggedOnly: false,
    })
  })

  it('从无标签或多选点击全部标签时保留其他条件', () => {
    const allTags = { tags: [], untaggedOnly: false }
    const expected = { ...untagged, untaggedOnly: false }
    expect(mergeSearchFilters(untagged, allTags)).toEqual(expected)
    expect(mergeSearchFilters(multi, allTags)).toEqual(expected)
  })

  it('多选与无标签双向互斥，同时指定时无标签优先', () => {
    expect(mergeSearchFilters(multi, { untaggedOnly: true })).toEqual(untagged)
    expect(mergeSearchFilters(untagged, { tags: multi.tags })).toEqual({
      ...multi, tagMatchMode: 'any', untaggedOnly: false,
    })
    expect(mergeSearchFilters(multi, { tags: ['发布'], untaggedOnly: true })).toEqual(untagged)
  })

  it('切换标签保留选择顺序，降到单选后重置模式，取消最后一个回到全部标签', () => {
    const toggle = (filters: SearchFilters, tag: string) =>
      mergeSearchFilters(filters, toggleSearchTag(filters, tag))
    const two = toggle(tagged, 'bug')
    expect(two).toEqual({ ...multi, tagMatchMode: 'any', untaggedOnly: false })
    const all = mergeSearchFilters(two, { tagMatchMode: 'all' })
    const three = toggle(all, '发布')
    expect(three.tags).toEqual(['api', 'bug', '发布'])
    expect(three.tagMatchMode).toBe('all')
    const one = toggle(all, 'api')
    expect(one).toMatchObject({ tag: 'bug', tags: ['bug'], tagMatchMode: 'any' })
    expect(toggle(one, 'api').tagMatchMode).toBe('any')
    expect(toggle(one, 'bug')).toEqual({ ...untagged, untaggedOnly: false })
  })

  it('从无标签点击具体标签时只选中该标签', () => {
    expect(mergeSearchFilters(untagged, toggleSearchTag(untagged, 'api'))).toEqual({
      ...tagged, tags: ['api'], tagMatchMode: 'any', untaggedOnly: false,
    })
  })

  it('清空恢复空选择与默认模式，所有筛选都不生效', () => {
    expect(EMPTY_FILTERS).toMatchObject({
      tag: null, tags: [], tagMatchMode: 'any', untaggedOnly: false,
    })
    expect(hasActiveFilters(EMPTY_FILTERS)).toBe(false)
    expect(mergeSearchFilters({ ...untagged, dateRange: 'today' }, EMPTY_FILTERS)).toEqual(EMPTY_FILTERS)
    expect(mergeSearchFilters(multi, EMPTY_FILTERS)).toEqual(EMPTY_FILTERS)
  })

  it('清除标签不会关闭无标签，其他字段正常更新', () => {
    expect(mergeSearchFilters(untagged, { tag: null, query: '部署' })).toEqual({
      ...untagged, query: '部署',
    })
  })

  it('同一次更新有冲突时无标签优先', () => {
    expect(mergeSearchFilters(tagged, { tag: 'bug', untaggedOnly: true })).toEqual(untagged)
  })
})

describe('selectedTagsAfterRename / searchFiltersAfterRename', () => {
  const tags = ['api', 'bug', '发布']
  const plan = { kind: 'rename', sourceTag: 'bug', targetTag: '修复', affectedCount: 2 } as const
  const current: SearchFilters = {
    ...EMPTY_FILTERS, query: '联调', tag: 'bug', tags: ['bug', '发布'], tagMatchMode: 'all',
  }

  it('只替换源标签并保留顺序', () => {
    expect(selectedTagsAfterRename(tags, plan)).toEqual(['api', '修复', '发布'])
    expect(tags).toEqual(['api', 'bug', '发布'])
  })

  it('重命名首个已选标签会同步旧字段，保留全匹配与其他条件', () => {
    expect(searchFiltersAfterRename(current, plan)).toEqual({
      ...current, tag: '修复', tags: ['修复', '发布'],
    })
  })

  it('合并去重时保留首次出现的位置，缩为单选后同步旧字段并重置模式', () => {
    const merge = { ...plan, kind: 'merge', targetTag: '发布' } as const
    expect(selectedTagsAfterRename(['bug', 'api', '发布'], merge)).toEqual(['发布', 'api'])
    expect(searchFiltersAfterRename(current, merge)).toEqual({
      ...current, tags: ['发布'], tag: '发布', tagMatchMode: 'any',
    })
  })

  it('改名完成前用户已切换选择时，保留当前筛选', () => {
    const changed = mergeSearchFilters(current, toggleSearchTag(current, 'bug'))
    expect(searchFiltersAfterRename(changed, plan)).toBe(changed)
  })

  it('错误、无变化和无关标签均返回原选择', () => {
    expect(selectedTagsAfterRename(tags, { error: '无效' })).toBe(tags)
    expect(selectedTagsAfterRename(tags, { ...plan, targetTag: 'bug' })).toBe(tags)
    expect(selectedTagsAfterRename(tags, { ...plan, affectedCount: 0 })).toBe(tags)
    expect(selectedTagsAfterRename(tags, { ...plan, sourceTag: '其他' })).toBe(tags)
  })
})

describe('applyFilters', () => {
  const now = new Date(2026, 4, 6, 12).getTime()
  const midnight = new Date(2026, 4, 6).getTime()
  const first = entry('a', now, '登录修复 #api', ['api'])
  const second = entry('b', midnight, '登录测试 #api', ['api'])
  const older = entry('c', midnight - 1, '登录联调 #api', ['api'])
  const entries = [
    first,
    entry('d', now, '登录修复 #bug', ['bug']),
    entry('e', now, '部署 #api', ['api']),
    second,
    older,
  ]
  const filters = { query: '登录', tag: 'api' }

  it.each([
    { dateRange: 'today' },
    { dayKey: '2026-05-06' },
    { customRange: { start: '2026-05-06', end: '2026-05-07' } },
  ] as const)('排除词与关键词、标签和日期条件 %o 同时生效', (date) => {
    expect(applyFilters(entries, { ...filters, ...date, excludeQuery: '测试', now })).toEqual([first])
  })

  it('多标签任意和全部、无标签、仅看置顶均保留排除条件', () => {
    const both = entry('both', now, '联调', ['api', 'bug'])
    const hidden = entry('hidden', now, '周会', ['api', 'bug'])
    const pinned = { ...entry('pinned', now, '部署'), pinned: true }
    const list = [
      first, both, hidden, pinned,
      { ...entry('weekly', now, '周会'), pinned: true },
      { ...entry('tagged', now, '部署', ['发布']), pinned: true },
      entry('unpinned', now, '部署'),
    ]
    const exclude = { ...EMPTY_FILTERS, excludeQuery: '周会' }
    const multi = { ...exclude, tags: ['api', 'bug'] }
    expect(applyFilters(list, { ...multi, tagMatchMode: 'any' })).toEqual([first, both])
    expect(applyFilters(list, { ...multi, tagMatchMode: 'all' })).toEqual([both])
    expect(applyFilters(list, { ...exclude, pinnedOnly: true, untaggedOnly: true })).toEqual([pinned])
  })

  it('上周与关键词和标签取交集，排除两端之外的记录', () => {
    const start = new Date(2026, 3, 27).getTime()
    const end = new Date(2026, 4, 4).getTime()
    const list = [
      entry('before', start - 1, '登录', ['api']),
      entry('monday', start, '登录', ['api']),
      entry('otherQuery', start, '部署', ['api']),
      entry('otherTag', start, '登录', ['bug']),
      entry('sunday', end - 1, '登录', ['api']),
      entry('thisWeek', end, '登录', ['api']),
      first,
      entry('future', now + 1, '登录', ['api']),
    ]
    const result = applyFilters(list, { ...filters, dateRange: 'lastWeek', now })
    expect(result.map((e) => e.id)).toEqual(['monday', 'sunday'])
  })

  it('上周与仅看置顶、无标签和精确日取交集', () => {
    const sunday = new Date(2026, 4, 3, 12).getTime()
    const match = { ...entry('sunday', sunday), pinned: true }
    const friday = { ...entry('friday', new Date(2026, 4, 1, 12).getTime()), pinned: true }
    const list = [
      match,
      entry('unpinned', sunday),
      { ...entry('tagged', sunday, '联调 #api', ['api']), pinned: true },
      friday,
      { ...entry('today', now), pinned: true },
    ]
    const lastWeek = {
      ...EMPTY_FILTERS, dateRange: 'lastWeek', pinnedOnly: true, untaggedOnly: true, now,
    } as const
    expect(applyFilters(list, lastWeek)).toEqual([match, friday])
    expect(applyFilters(list, { ...lastWeek, dayKey: '2026-05-03' })).toEqual([match])
    expect(applyFilters(list, { ...lastWeek, dayKey: '2026-05-06' })).toEqual([])
  })

  it('昨天与关键词、标签匹配、置顶、无标签和精确日取交集', () => {
    const yesterdayStart = new Date(2026, 4, 5).getTime()
    const allTags = { ...entry('all', yesterdayStart + 9 * 60 * 60 * 1000, '登录联调', ['api', 'bug']), pinned: true }
    const anyTag = { ...entry('any', yesterdayStart + 10 * 60 * 60 * 1000, '登录修复', ['bug']), pinned: true }
    const untagged = { ...entry('untagged', yesterdayStart + 11 * 60 * 60 * 1000, '登录记录'), pinned: true }
    const list = [
      allTags,
      anyTag,
      untagged,
      entry('before', yesterdayStart - 1, '登录联调', ['api', 'bug']),
      entry('today', new Date(2026, 4, 6).getTime(), '登录联调', ['api', 'bug']),
    ]
    const filters = {
      ...EMPTY_FILTERS,
      query: '登录',
      tags: ['api', 'bug'],
      tag: 'api',
      tagMatchMode: 'all' as const,
      dateRange: 'yesterday' as const,
      pinnedOnly: true,
      now,
    }
    expect(applyFilters(list, filters).map((item) => item.id)).toEqual(['all'])
    expect(applyFilters(list, { ...filters, tagMatchMode: 'any' }).map((item) => item.id))
      .toEqual(['all', 'any'])
    expect(applyFilters(list, { ...filters, untaggedOnly: true }).map((item) => item.id))
      .toEqual(['untagged'])
    expect(applyFilters(list, { ...filters, dayKey: '2026-05-05' }).map((item) => item.id))
      .toEqual(['all'])
  })

  it('上月与关键词、标签匹配、置顶、无标签和精确日取交集', () => {
    const start = new Date(2026, 3, 1).getTime()
    const end = new Date(2026, 4, 1).getTime()
    const allTags = { ...entry('all', start + 9 * 60 * 60 * 1000, '登录联调', ['api', 'bug']), pinned: true }
    const anyTag = { ...entry('any', end - 1, '登录修复', ['bug']), pinned: true }
    const untagged = { ...entry('untagged', start + 11 * 24 * 60 * 60 * 1000, '登录记录'), pinned: true }
    const list = [
      allTags,
      anyTag,
      untagged,
      entry('before', start - 1, '登录联调', ['api', 'bug']),
      entry('this-month', end, '登录联调', ['api', 'bug']),
    ]
    const filters = {
      ...EMPTY_FILTERS,
      query: '登录',
      tags: ['api', 'bug'],
      tag: 'api',
      tagMatchMode: 'all' as const,
      dateRange: 'lastMonth' as const,
      pinnedOnly: true,
      now: new Date(2026, 4, 6, 12).getTime(),
    }
    expect(applyFilters(list, filters).map((item) => item.id)).toEqual(['all'])
    expect(applyFilters(list, { ...filters, tagMatchMode: 'any' }).map((item) => item.id))
      .toEqual(['all', 'any'])
    expect(applyFilters(list, { ...filters, untaggedOnly: true }).map((item) => item.id))
      .toEqual(['untagged'])
    expect(applyFilters(list, { ...filters, tagMatchMode: 'any', dayKey: '2026-04-30' }).map((item) => item.id))
      .toEqual(['any'])
  })

  it('今年在本地元旦零点切换到新的一年', () => {
    const midnight = new Date(2025, 0, 1).getTime()
    const last = entry('last', midnight - 1)
    const first = entry('first', midnight)
    const year = { ...EMPTY_FILTERS, dateRange: 'thisYear' as const }
    expect(applyFilters([last, first], { ...year, now: midnight - 1 })).toEqual([last])
    expect(applyFilters([last, first], { ...year, now: midnight })).toEqual([first])
  })

  it('去年在本地元旦零点切换到刚结束的自然年', () => {
    const midnight = new Date(2025, 0, 1).getTime()
    const start2024 = new Date(2024, 0, 1).getTime()
    const last2023 = entry('last-2023', start2024 - 1)
    const first2024 = entry('first-2024', start2024)
    const last2024 = entry('last-2024', midnight - 1)
    const list = [last2023, first2024, last2024, entry('first-2025', midnight)]
    const year = { ...EMPTY_FILTERS, dateRange: 'lastYear' as const }
    expect(applyFilters(list, { ...year, now: midnight - 1 })).toEqual([last2023])
    expect(applyFilters(list, { ...year, now: midnight })).toEqual([first2024, last2024])
  })

  it('去年为平年时保留二月底和三月初的记录，精确日 2 月 29 日不命中', () => {
    const march = new Date(2025, 2, 1).getTime()
    const list = [entry('feb-28', march - 1), entry('mar-1', march)]
    const year = { ...EMPTY_FILTERS, dateRange: 'lastYear' as const, now }
    expect(applyFilters(list, year)).toEqual(list)
    expect(applyFilters(list, { ...year, dayKey: '2025-02-29' })).toEqual([])
  })

  it.each([
    ['今年', 'thisYear', now],
    ['去年', 'lastYear', new Date(2027, 4, 6, 12).getTime()],
  ] as const)('%s与关键词、多标签、置顶、无标签和精确日取交集', (_, dateRange, referenceTime) => {
    const allTags = { ...entry('all', now, '登录联调', ['api', 'bug']), pinned: true }
    const december = new Date(2026, 11, 20, 10).getTime()
    const anyTag = { ...entry('any', december, '登录修复', ['bug']), pinned: true }
    const untagged = { ...entry('untagged', now, '登录记录'), pinned: true }
    const list = [
      allTags, anyTag, untagged,
      { ...allTags, id: 'wrong-query', text: '部署' },
      { ...allTags, id: 'wrong-tag', tags: ['发布'] },
      { ...allTags, id: 'unpinned', pinned: false },
      { ...allTags, id: 'previous-year', createdAt: new Date(2025, 11, 31, 12).getTime() },
      { ...allTags, id: 'next-year', createdAt: new Date(2027, 2, 1, 12).getTime() },
    ]
    const year = {
      ...filters, dateRange, now: referenceTime,
      tags: ['api', 'bug'], tagMatchMode: 'any' as const, pinnedOnly: true,
    }
    expect(applyFilters(list, year)).toEqual([allTags, anyTag])
    expect(applyFilters(list, { ...year, tagMatchMode: 'all' })).toEqual([allTags])
    expect(applyFilters(list, { ...year, untaggedOnly: true })).toEqual([untagged])
    expect(applyFilters(list, { ...year, dayKey: '2026-12-20' })).toEqual([anyTag])
    expect(applyFilters(list, { ...year, dayKey: '2027-03-01' })).toEqual([])
  })

  it('最近 7 天与关键词、标签匹配、置顶、无标签和精确日取交集', () => {
    const start = new Date(2026, 3, 30).getTime()
    const match = { ...entry('match', start + 9 * 60 * 60 * 1000, '登录联调', ['api', 'bug']), pinned: true }
    const anyTag = { ...entry('any', start + 10 * 60 * 60 * 1000, '登录修复', ['bug']), pinned: true }
    const untagged = { ...entry('untagged', start + 11 * 60 * 60 * 1000, '登录记录'), pinned: true }
    const list = [
      match,
      anyTag,
      untagged,
      entry('before', start - 1, '登录联调', ['api', 'bug']),
    ]
    const filters = {
      ...EMPTY_FILTERS,
      query: '登录',
      tags: ['api', 'bug'],
      tag: 'api',
      tagMatchMode: 'all' as const,
      dateRange: 'recent7' as const,
      pinnedOnly: true,
      now: new Date(2026, 4, 6, 12).getTime(),
    }
    expect(applyFilters(list, filters).map((item) => item.id)).toEqual(['match'])
    expect(applyFilters(list, { ...filters, tagMatchMode: 'any' }).map((item) => item.id))
      .toEqual(['match', 'any'])
    expect(applyFilters(list, { ...filters, untaggedOnly: true }).map((item) => item.id))
      .toEqual(['untagged'])
    expect(applyFilters(list, { ...filters, dayKey: '2026-04-30' }).map((item) => item.id))
      .toEqual(['match'])
  })

  it('空选择不过滤，单选与旧 tag 一致，显式 tags 优先', () => {
    expect(applyFilters(entries, { query: '', tag: 'api', tags: [] })).toEqual(entries)
    const single = { ...filters, tag: 'bug', tags: ['api'] }
    expect(applyFilters(entries, single)).toEqual(applyFilters(entries, filters))
    expect(applyFilters(entries, { ...single, tagMatchMode: 'all' })).toEqual([first, second, older])
  })

  it('默认和 any 取并集，all 取交集，均保留输入顺序', () => {
    const both = entry('both', now, '联调', ['bug', 'api', '发布'])
    const bug = entry('bug', now, '测试', ['bug'])
    const list = [first, entry('other', now, '部署', ['发布']), both, bug, entry('none', now)]
    const multi = { query: '', tag: null, tags: ['api', 'bug'] }
    expect(applyFilters(list, multi)).toEqual([first, both, bug])
    expect(applyFilters(list, { ...multi, tagMatchMode: 'any' })).toEqual([first, both, bug])
    expect(applyFilters(list, { ...multi, tagMatchMode: 'all' })).toEqual([both])
    expect(applyFilters(list, { ...multi, untaggedOnly: true })).toEqual([list[4]])
  })

  it('多标签与关键词、时间范围、具体日期和仅看置顶取交集', () => {
    const tags = ['api', 'bug']
    const match = { ...entry('both', midnight, '登录联调', tags), pinned: true }
    const list = [
      match,
      { ...first, pinned: true },
      { ...entry('other', now, '部署', tags), pinned: true },
      { ...entry('yesterday', midnight - 1, '登录联调', tags), pinned: true },
      entry('unpinned', now, '登录联调', tags),
    ]
    const multi = { ...filters, tags, tagMatchMode: 'all', dateRange: 'today', pinnedOnly: true, now } as const
    expect(applyFilters(list, multi)).toEqual([match])
    expect(applyFilters(list, { ...multi, tagMatchMode: 'any' })).toEqual([match, list[1]])
    expect(applyFilters(list, { ...multi, dayKey: '2026-05-05' })).toEqual([])
    expect(applyFilters(list, { ...multi, dayKey: '2026-05-05', dateRange: 'all' })).toEqual([list[3]])
  })

  it('无标签只保留 tags 为空的记录，关闭或省略时保持原结果', () => {
    const a = entry('a1', now, '联调')
    const b = entry('b1', midnight, '部署')
    const list = [first, a, second, b]
    const empty = { query: '', tag: null }
    expect(applyFilters(list, { ...empty, untaggedOnly: true })).toEqual([a, b])
    expect(applyFilters(list, { ...empty, untaggedOnly: false })).toEqual(list)
    expect(applyFilters(list, empty)).toEqual(list)
  })

  it('旧筛选同时包含具体标签和无标签时，忽略具体标签', () => {
    const untagged = entry('untagged', now, '登录联调')
    expect(applyFilters([first, untagged], { ...filters, untaggedOnly: true })).toEqual([untagged])
  })

  it('无标签与关键词、时间范围、精确日和置顶取交集', () => {
    const match = { ...entry('match', midnight, '登录联调'), pinned: true }
    const list = [
      match,
      { ...first, pinned: true },
      { ...entry('other', now, '部署'), pinned: true },
      { ...entry('yesterday', midnight - 1, '登录联调'), pinned: true },
      entry('unpinned', now, '登录联调'),
    ]
    const exact = {
      query: '登录', tag: null, untaggedOnly: true, pinnedOnly: true,
      dayKey: '2026-05-06', dateRange: 'thisWeek', now,
    } as const
    expect(applyFilters(list, exact)).toEqual([match])
    expect(applyFilters(list, { ...exact, query: '登录修复' })).toEqual([])
    const yesterday = { ...exact, dayKey: '2026-05-05' }
    expect(applyFilters(list, yesterday).map((e) => e.id)).toEqual(['yesterday'])
    expect(applyFilters(list, { ...yesterday, dateRange: 'today' })).toEqual([])
  })

  it('自选日期包含开始日零点和结束日最后一毫秒，排除前后两天', () => {
    const start = new Date(2026, 11, 3).getTime()
    const after = new Date(2026, 11, 19).getTime()
    const list = [
      entry('before', start - 1),
      entry('start', start),
      entry('middle', new Date(2026, 11, 10, 12).getTime()),
      entry('end', after - 1),
      entry('after', after),
    ]
    const customRange = { start: '2026-12-03', end: '2026-12-18' }
    const result = applyFilters(list, { ...EMPTY_FILTERS, customRange })
    expect(result.map((item) => item.id)).toEqual(['start', 'middle', 'end'])
  })

  it('纽约时区跨夏令时结束的自选区间包含首尾及两次出现的凌晨 1:30', () => {
    withNewYorkTimezone(() => {
      const start = Date.parse('2026-10-31T00:00:00-04:00')
      const after = Date.parse('2026-11-03T00:00:00-05:00')
      const list = [
        entry('before', start - 1),
        entry('start', start),
        entry('first', Date.parse('2026-11-01T01:30:00-04:00')),
        entry('second', Date.parse('2026-11-01T01:30:00-05:00')),
        entry('end', after - 1),
        entry('after', after),
      ]
      const customRange = { start: '2026-10-31', end: '2026-11-02' }
      const result = applyFilters(list, { ...EMPTY_FILTERS, customRange })
      expect(result.map((item) => item.id)).toEqual(['start', 'first', 'second', 'end'])
    })
  })

  it.each([
    ['2024-02-29', 2024, 1, 29],
    ['2026-03-08', 2026, 2, 8],
    ['2026-11-01', 2026, 10, 1],
  ] as const)('单日自选 %s 按本地日历覆盖闰日或夏令时切换日', (key, year, month, date) => {
    const start = new Date(year, month, date).getTime()
    const after = new Date(year, month, date + 1).getTime()
    const list = [
      entry('before', start - 1),
      entry('start', start),
      entry('end', after - 1),
      entry('after', after),
    ]
    const customRange = { start: key, end: key }
    expect(applyFilters(list, { ...EMPTY_FILTERS, customRange }).map((item) => item.id)).toEqual(['start', 'end'])
  })

  it.each([
    { start: '', end: '' },
    { start: '', end: '2026-05-07' },
    { start: '2026-05-01', end: '' },
    { start: '2026-05-07', end: '2026-05-01' },
    { start: '2026-02-30', end: '2026-05-07' },
    { start: '2026-05-01', end: '2026-06-31' },
    { start: '2025-02-29', end: '2026-05-07' },
    { start: '2026-05-01', end: '2026-5-7' },
  ])('自选日期 %o 无效时仍激活筛选且无匹配', (customRange) => {
    const invalid = { ...EMPTY_FILTERS, customRange }
    expect(hasActiveFilters(invalid)).toBe(true)
    expect(applyFilters(entries, invalid)).toEqual([])
  })

  it('自选日期和关键词、标签、置顶取交集', () => {
    const customRange = { start: '2026-05-06', end: '2026-05-07' }
    const list = entries.map((item) => ({ ...item, pinned: item !== first }))
    const result = applyFilters(list, { ...filters, customRange, pinnedOnly: true })
    expect(result.map((item) => item.id)).toEqual(['b'])
  })

  it('精确日按本地创建时间筛选，包含午夜和当天最后一毫秒', () => {
    const nextDay = new Date(2026, 4, 7).getTime()
    const end = entry('end', nextDay - 1)
    const list = [entry('next', nextDay), end, second, { ...older, updatedAt: now }]
    const empty = { query: '', tag: null }
    expect(applyFilters(list, { ...empty, dayKey: '2026-05-06' })).toEqual([end, second])
    expect(applyFilters(list, empty)).toEqual(list)
  })

  it('精确日和标签、关键词、置顶、时间范围取交集', () => {
    const list = entries.map((e) => ({ ...e, pinned: e !== first }))
    const exact = { ...filters, dayKey: '2026-05-06', pinnedOnly: true, now }
    expect(applyFilters(list, { ...exact, dateRange: 'thisWeek' }).map((e) => e.id)).toEqual(['b'])
    const yesterday = { ...exact, dayKey: '2026-05-05' }
    expect(applyFilters(list, yesterday).map((e) => e.id)).toEqual(['c'])
    expect(applyFilters(list, { ...yesterday, dateRange: 'today' })).toEqual([])
  })

  it('闰日可与本月范围叠加，跨入三月后交集为空', () => {
    const leap = new Date(2024, 1, 29).getTime()
    const march = new Date(2024, 2, 1).getTime()
    const list = [
      entry('before', leap - 1),
      entry('start', leap),
      entry('end', march - 1),
      entry('after', march),
    ]
    const exact = { query: '', tag: null, dayKey: '2024-02-29', dateRange: 'thisMonth' } as const
    expect(applyFilters(list, { ...exact, now: leap }).map((e) => e.id)).toEqual(['start', 'end'])
    expect(applyFilters(list, { ...exact, now: march })).toEqual([])
  })

  it('单独清除精确日后仍按关键词、标签、置顶和范围筛选', () => {
    const list = entries.map((e) => ({ ...e, pinned: e !== first }))
    const exact = { ...filters, dayKey: '2026-05-05', pinnedOnly: true, dateRange: 'today', now } as const
    expect(applyFilters(list, exact)).toEqual([])
    const cleared = { ...exact, dayKey: undefined }
    expect(hasActiveFilters(cleared)).toBe(true)
    expect(applyFilters(list, cleared).map((e) => e.id)).toEqual(['b'])
  })

  it.each(['', '2026-5-06', '2026/05/06', '2026-02-30', '2025-02-29'])('非法精确日 %j 无匹配', (dayKey) => {
    const invalid = { query: '', tag: null, dayKey }
    const march2 = entry('mar2', new Date(2026, 2, 2).getTime())
    const march1 = entry('mar1', new Date(2025, 2, 1).getTime())
    expect(applyFilters([first, march2, march1], invalid)).toEqual([])
    expect(hasActiveFilters(invalid)).toBe(true)
  })

  it('filters only pinned entries in input order and defaults to showing all', () => {
    const a = { ...older, pinned: true }
    const b = { ...first, pinned: true }
    const list = [a, second, { ...entry('d', now), pinned: false }, b]
    const empty = { query: '', tag: null }
    expect(applyFilters(list, { ...empty, pinnedOnly: true })).toEqual([a, b])
    expect(applyFilters(list, { ...empty, pinnedOnly: false })).toEqual(list)
    expect(applyFilters(list, empty)).toEqual(list)
    expect(applyFilters(entries, { ...empty, pinnedOnly: true })).toEqual([])
  })

  it('intersects pins with the keyword, tag and local date range', () => {
    const list = entries.map((e) => ({ ...e, pinned: e !== first, updatedAt: now }))
    const today = { ...filters, dateRange: 'today', now, pinnedOnly: true } as const
    expect(applyFilters(list, today).map((e) => e.id)).toEqual(['b'])
    expect(applyFilters(list, { ...today, dateRange: 'all' }).map((e) => e.id)).toEqual(['b', 'c'])
    expect(applyFilters(list, { ...today, pinnedOnly: false }).map((e) => e.id)).toEqual(['a', 'b'])
  })

  it('keeps a pin-only filter active at zero hits and clears it independently', () => {
    const onlyPins = { query: '  ', tag: null, dateRange: 'all', pinnedOnly: true } as const
    expect(hasActiveFilters(onlyPins)).toBe(true)
    expect(applyFilters([], onlyPins)).toEqual([])
    expect(applyFilters(entries, onlyPins)).toEqual([])
    const cleared = { ...onlyPins, pinnedOnly: false }
    expect(hasActiveFilters(cleared)).toBe(false)
    expect(applyFilters(entries, cleared)).toEqual(entries)
  })

  it('keeps a tag query and date range active when the last matching pin is removed', () => {
    const list = [{ ...older, pinned: true }, { ...second, pinned: false }]
    const active = { query: ' #API ', tag: 'api', dateRange: 'today', now, pinnedOnly: true } as const
    expect(hasActiveFilters(active)).toBe(true)
    expect(applyFilters(list, active)).toEqual([])
    const withoutPins = { ...active, pinnedOnly: false }
    expect(hasActiveFilters(withoutPins)).toBe(true)
    expect(applyFilters(list, withoutPins)).toEqual([list[1]])
  })

  it('combines all three filters, counting only matches in input order', () => {
    const matches = applyFilters(entries, { ...filters, dateRange: 'today', now })
    expect(matches).toHaveLength(2)
    expect(matches).toEqual([first, second])
  })

  it('keeps older matches when dateRange is omitted or all', () => {
    expect(applyFilters(entries, filters)).toEqual([first, second, older])
    expect(applyFilters(entries, { ...filters, dateRange: 'all', now })).toEqual([first, second, older])
  })

  it('supports a date range alone', () => {
    expect(applyFilters(entries, { query: '', tag: null, dateRange: 'today', now })).toHaveLength(4)
  })

  it('returns no matches for an empty intersection or an empty log', () => {
    expect(applyFilters([older], { ...filters, dateRange: 'today', now })).toEqual([])
    expect(applyFilters([], filters)).toEqual([])
  })
})

describe('hasActiveFilters', () => {
  it('仅有效的已选标签激活筛选，空选择覆盖旧标签，模式本身不算筛选', () => {
    expect(hasActiveFilters({ query: '', tag: null, tags: ['api', 'bug'] })).toBe(true)
    expect(hasActiveFilters({ query: '', tag: 'api', tags: [] })).toBe(false)
    expect(hasActiveFilters({ query: '', tag: null, tags: [''], tagMatchMode: 'all' })).toBe(false)
  })

  it('只有精确日时也算筛选，清除后不再生效', () => {
    const exact = { query: '', tag: null, dayKey: '2026-05-06' }
    expect(hasActiveFilters(exact)).toBe(true)
    expect(hasActiveFilters({ ...exact, dayKey: undefined })).toBe(false)
  })

  it.each([
    [{ query: '', tag: null }, false],
    [{ query: '', tag: null, excludeQuery: ' 周会 ' }, true],
    [{ query: '', tag: null, excludeQuery: ' \t ' }, false],
    [{ query: ' ', tag: null, pinnedOnly: false }, false],
    [{ query: '', tag: '', pinnedOnly: false }, false],
    [{ query: '', tag: null, untaggedOnly: false }, false],
    [{ query: '', tag: null, untaggedOnly: true }, true],
    [{ query: '', tag: null, pinnedOnly: true }, true],
    [{ query: '', tag: null, dateRange: 'all', pinnedOnly: true }, true],
    [{ query: '', tag: 'api', pinnedOnly: false }, true],
    [{ query: '  ', tag: null, dateRange: 'all' }, false],
    [{ query: ' 登录 ', tag: null }, true],
    [{ query: '', tag: 'api' }, true],
    [{ query: '', tag: null, dateRange: 'today' }, true],
    [{ query: '', tag: null, dateRange: 'yesterday' }, true],
    [{ query: '', tag: null, dateRange: 'recent7' }, true],
    [{ query: ' ', tag: null, dateRange: 'thisWeek' }, true],
    [{ query: '', tag: null, dateRange: 'thisMonth' }, true],
    [{ query: '', tag: null, dateRange: 'thisYear' }, true],
    [{ query: '', tag: null, dateRange: 'lastYear' }, true],
    [{ query: '登录', tag: 'api', dateRange: 'today' }, true],
  ] as const)('%j → %s', (filters, expected) => {
    expect(hasActiveFilters(filters)).toBe(expected)
  })

  it('clears a date-only filter when switching back to all', () => {
    const ranges: SearchDateRange[] = [
      'all', 'today', 'yesterday', 'recent7', 'lastWeek', 'thisWeek', 'thisMonth', 'lastMonth',
      'thisYear', 'lastYear', 'all',
    ]
    const active = ranges.map((dateRange) => hasActiveFilters({ query: ' ', tag: null, dateRange }))
    expect(active).toEqual([false, true, true, true, true, true, true, true, true, true, false])
  })

  it.each([
    { query: '登录', tag: null },
    { query: '', tag: 'api' },
  ])('keeps $query / $tag active when switching back to all', (filters) => {
    expect(hasActiveFilters({ ...filters, dateRange: 'today' })).toBe(true)
    expect(hasActiveFilters({ ...filters, dateRange: 'all' })).toBe(true)
  })
})
