import { describe, expect, it } from 'vitest'
import { getAvailableDays, getDayJumpRows, isValidDayKey, resolveNearestDayKey } from './dateJump'
import { indexDayNotes } from './dayNotes'
import { groupByDay } from './grouping'
import type { Entry } from './types'

function entry(id: string, createdAt: number): Entry {
  return { id, text: id, tags: [], createdAt, updatedAt: createdAt }
}

describe('可跳转日期', () => {
  it('合并同一天的分组，保留日期首次出现的顺序，不改动入参', () => {
    const first = new Date(2026, 11, 18, 12).getTime()
    const last = new Date(2026, 11, 20, 12).getTime()
    const groups = [
      ...groupByDay([entry('a', first)]),
      ...groupByDay([entry('b', last), entry('c', last), entry('d', first)]),
    ]
    const before = structuredClone(groups)
    expect(getAvailableDays(groups)).toEqual([
      { dayKey: '2026-12-18', count: 2 },
      { dayKey: '2026-12-20', count: 2 },
    ])
    expect(groups).toEqual(before)
  })

  it('跟随回看顺序，两个日期等距时始终跳到较晚一天', () => {
    const entries = [entry('a', new Date(2026, 11, 18).getTime()), entry('b', new Date(2026, 11, 20).getTime())]
    for (const order of ['newest', 'oldest'] as const) {
      const groups = groupByDay(entries, undefined, order)
      const keys = getAvailableDays(groups).map((day) => day.dayKey)
      expect(keys).toEqual(groups.map((group) => group.key))
      expect(resolveNearestDayKey('2026-12-19', keys)).toEqual({ dayKey: '2026-12-20', exact: false })
    }
  })

  it('只在本地午夜切换日期', () => {
    const midnight = new Date(2026, 0, 1).getTime()
    const groups = groupByDay([
      entry('a', midnight - 1), entry('b', midnight), entry('c', midnight + 1),
    ])
    expect(getAvailableDays(groups)).toEqual([
      { dayKey: '2026-01-01', count: 2 },
      { dayKey: '2025-12-31', count: 1 },
    ])
  })

  it('没有记录或日期无效时不提供选项', () => {
    expect(getAvailableDays([])).toEqual([])
    const group = groupByDay([entry('a', 0)])[0]!
    expect(getAvailableDays([{ ...group, entries: [] }, { ...group, key: '2026-04-31' }])).toEqual([])
  })
})

describe('跳转日期的备注预览', () => {
  const days = [
    { dayKey: '2026-12-20', count: 2 },
    { dayKey: '2026-12-19', count: 1 },
    { dayKey: '2026-12-18', count: 1 },
  ]
  const notes = indexDayNotes([
    { day: '2026-12-20', text: '完成 API\r\n联调验收', updatedAt: 2 },
    { day: '2026-12-20', text: '过期备注', updatedAt: 1 },
    { day: '2026-12-18', text: 'API  联调', updatedAt: 1 },
    { day: '2026-12-17', text: 'API 联调', updatedAt: 1 },
  ])

  it('只给可跳转日期补上最新的单行备注，空白查询保留无备注日期', () => {
    expect(getDayJumpRows(days, notes, '  ')).toEqual([
      { dayKey: '2026-12-20', count: 2, preview: '完成 API 联调验收' },
      { dayKey: '2026-12-19', count: 1, preview: '' },
      { dayKey: '2026-12-18', count: 1, preview: 'API  联调' },
    ])
    expect(notes.get('2026-12-20')?.text).toBe('完成 API\r\n联调验收')
  })

  it('忽略首尾空白和大小写，按整段子串匹配，保留内部空格且不匹配日期', () => {
    const keys = (query: string) => getDayJumpRows(days, notes, query).map(row => row.dayKey)
    expect(keys('  aPi 联调  ')).toEqual(['2026-12-20'])
    expect(keys('api  联调')).toEqual(['2026-12-18'])
    expect(keys('API 验收')).toEqual([])
    expect(keys('2026-12')).toEqual([])
    expect(keys('api')).toEqual(['2026-12-20', '2026-12-18'])
  })
})

describe('日期校验', () => {
  it('只接受字符串，不隐式转换其他类型', () => {
    expect(isValidDayKey(['2026-01-01'])).toBe(false)
    expect(isValidDayKey(null)).toBe(false)
  })

  it.each(['2024-02-29', '2000-02-29', '2026-04-30', '0096-02-29'])('接受 %s', (value) => {
    expect(isValidDayKey(value)).toBe(true)
  })

  it.each([
    '', '2026-1-01', '2026-01-1', ' 2026-01-01', '2026-01-01T00:00:00Z', '2026/01/01',
    '0000-01-01', '2025-02-29', '1900-02-29', '2026-04-31', '2026-13-01', '2026-00-01', '2026-01-00',
  ])('拒绝无效日期 "%s"，不回退到邻近日期', (value) => {
    expect(isValidDayKey(value)).toBe(false)
    expect(resolveNearestDayKey(value, [value, '2026-01-01'])).toBeNull()
  })
})

describe('按日历日查找最近日期', () => {
  it('优先精确命中', () => {
    expect(resolveNearestDayKey('2026-12-20', ['2026-12-19', '2026-12-20'])).toEqual({
      dayKey: '2026-12-20', exact: true,
    })
  })

  it.each([
    ['2026-12-20', '2026-12-19', '2026-12-22', '2026-12-19'],
    ['2026-12-20', '2026-12-17', '2026-12-21', '2026-12-21'],
    ['2026-12-20', '2026-12-18', '2026-12-22', '2026-12-22'],
    ['2026-01-01', '2025-12-31', '2026-01-03', '2025-12-31'],
    ['2026-01-01', '2025-12-31', '2026-01-02', '2026-01-02'],
    ['2024-02-28', '2024-02-27', '2024-03-01', '2024-02-27'],
    ['2024-02-29', '2024-02-28', '2024-03-01', '2024-03-01'],
    ['2026-11-01', '2026-10-31', '2026-11-02', '2026-11-02'],
  ])('%s 的最近日期是 %s 和 %s 中的 %s，与顺序无关', (target, a, b, dayKey) => {
    const expected = { dayKey, exact: false }
    expect(resolveNearestDayKey(target, [a, b])).toEqual(expected)
    expect(resolveNearestDayKey(target, [b, a])).toEqual(expected)
  })

  it('乱序、重复和非法日期不影响最近日期或精确命中', () => {
    const keys = Object.freeze([
      '2026-05-03', '2026-04-31', '2026-04-30', '', '2026-05-02',
      '2026-05-02', '2026-5-1', '2026-04-28', '2026-04-30',
    ])
    expect(resolveNearestDayKey('2026-05-01', keys)).toEqual({ dayKey: '2026-05-02', exact: false })
    expect(resolveNearestDayKey('2026-04-30', keys)).toEqual({ dayKey: '2026-04-30', exact: true })
  })

  it('没有有效的可用日期时返回 null', () => {
    expect(resolveNearestDayKey('2026-01-01', [])).toBeNull()
    expect(resolveNearestDayKey('2026-01-01', ['2026-02-30'])).toBeNull()
  })
})
