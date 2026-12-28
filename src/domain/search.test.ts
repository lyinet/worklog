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
