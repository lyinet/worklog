import { describe, expect, it } from 'vitest'
import {
  applyFilters,
  getSearchDateRangeStart,
  hasActiveFilters,
  matchesDateRange,
  matchesQuery,
  mergeSearchFilters,
  type SearchDateRange,
} from './search'
import type { Entry } from './types'

function entry(id: string, createdAt: number, text = '', tags: string[] = []): Entry {
  return { id, text, tags, createdAt, updatedAt: createdAt }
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

  it('thisWeek starts on Monday, excluding the last millisecond of Sunday', () => {
    expectBoundary('thisWeek', new Date(2026, 4, 6, 12).getTime(), new Date(2026, 4, 4).getTime())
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

  it.each(['today', 'thisWeek', 'thisMonth'] as const)('%s accepts future entries', (range) => {
    const now = new Date(2026, 4, 6, 12).getTime()
    expect(matchesDateRange(entry('future', new Date(2027, 0, 1).getTime()), range, now)).toBe(true)
  })
})

describe('mergeSearchFilters', () => {
  const empty = { query: '', tag: null, dateRange: 'all', pinnedOnly: false, untaggedOnly: false } as const
  const tagged = Object.freeze({ query: '联调', tag: 'api', pinnedOnly: true })
  const untagged = Object.freeze({ ...tagged, tag: null, untaggedOnly: true })

  it('打开无标签会清除具体标签，关闭时不恢复旧标签', () => {
    const next = mergeSearchFilters(tagged, Object.freeze({ untaggedOnly: true }))
    expect(next).toEqual(untagged)
    expect(mergeSearchFilters(next, { untaggedOnly: false })).toEqual({
      ...untagged, untaggedOnly: false,
    })
  })

  it('选中具体标签会关闭无标签，保留其余筛选', () => {
    expect(mergeSearchFilters(untagged, { tag: 'api' })).toEqual({ ...tagged, untaggedOnly: false })
  })

  it('统计面板从空筛选钻取标签时只启用目标标签', () => {
    expect(mergeSearchFilters(empty, { tag: 'api' })).toEqual({ ...empty, tag: 'api' })
  })

  it('清空后关闭无标签，所有筛选都不生效', () => {
    const cleared = mergeSearchFilters({ ...untagged, dateRange: 'today' }, empty)
    expect(cleared.untaggedOnly).toBe(false)
    expect(hasActiveFilters(cleared)).toBe(false)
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
  it('只有精确日时也算筛选，清除后不再生效', () => {
    const exact = { query: '', tag: null, dayKey: '2026-05-06' }
    expect(hasActiveFilters(exact)).toBe(true)
    expect(hasActiveFilters({ ...exact, dayKey: undefined })).toBe(false)
  })

  it.each([
    [{ query: '', tag: null }, false],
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
    [{ query: ' ', tag: null, dateRange: 'thisWeek' }, true],
    [{ query: '', tag: null, dateRange: 'thisMonth' }, true],
    [{ query: '登录', tag: 'api', dateRange: 'today' }, true],
  ] as const)('%j → %s', (filters, expected) => {
    expect(hasActiveFilters(filters)).toBe(expected)
  })

  it('clears a date-only filter when switching back to all', () => {
    const ranges: SearchDateRange[] = ['all', 'today', 'thisWeek', 'thisMonth', 'all']
    const active = ranges.map((dateRange) => hasActiveFilters({ query: ' ', tag: null, dateRange }))
    expect(active).toEqual([false, true, true, true, false])
  })

  it.each([
    { query: '登录', tag: null },
    { query: '', tag: 'api' },
  ])('keeps $query / $tag active when switching back to all', (filters) => {
    expect(hasActiveFilters({ ...filters, dateRange: 'today' })).toBe(true)
    expect(hasActiveFilters({ ...filters, dateRange: 'all' })).toBe(true)
  })
})
