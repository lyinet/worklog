import { describe, expect, it } from 'vitest'
import {
  applyFilters,
  getSearchDateRangeStart,
  hasActiveFilters,
  matchesDateRange,
  matchesQuery,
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
  it.each([
    [{ query: '', tag: null }, false],
    [{ query: ' ', tag: null, pinnedOnly: false }, false],
    [{ query: '', tag: '', pinnedOnly: false }, false],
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
