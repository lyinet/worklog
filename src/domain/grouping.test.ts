import { describe, expect, it } from 'vitest'
import type { Entry } from './types'
import { getAvailableDays } from './dateJump'
import { editEntry, sortNewestFirst } from './entries'
import { groupByDay } from './grouping'
import { applyFilters, EMPTY_FILTERS } from './search'
import { summarize } from './stats'
import { dayKey, formatClock, formatLocalDateTime, parseLocalDateTime, relativeDayLabel, startOfWeek } from './time'

function entry(id: string, text: string, iso: string): Entry {
  return {
    id,
    text,
    tags: [],
    createdAt: new Date(iso).getTime(),
    updatedAt: new Date(iso).getTime(),
  }
}

describe('dayKey', () => {
  it('uses local time, not UTC', () => {
    // 2026-01-01T00:30 local is still Jan 1 locally even when UTC is Dec 31.
    const ms = new Date(2026, 0, 1, 0, 30).getTime()
    expect(dayKey(ms)).toBe('2026-01-01')
  })
})

describe('formatClock', () => {
  it('pads to HH:MM', () => {
    expect(formatClock(new Date(2026, 4, 6, 9, 5).getTime())).toBe('09:05')
  })
})

describe('编辑记录时间', () => {
  it('从周一改到上周日后重新排序，分组、跳转、统计和筛选都使用新时间', () => {
    const now = new Date(2026, 4, 4, 12).getTime()
    const original = entry('a', '补记', '2026-05-04T09:00')
    const monday = entry('b', '今天', '2026-05-04T08:00')
    const sunday = entry('c', '昨晚', '2026-05-03T23:30')
    const moved = editEntry(original, original.text, now, new Date(2026, 4, 3, 23, 15).getTime())
    const sorted = sortNewestFirst([moved, monday, sunday])
    expect(sorted).toEqual([monday, sunday, moved])

    const groups = groupByDay(sorted, now)
    expect(groups.map((group) => group.entries)).toEqual([[monday], [sunday, moved]])
    expect(getAvailableDays(groups)).toEqual([
      { dayKey: '2026-05-04', count: 1 },
      { dayKey: '2026-05-03', count: 2 },
    ])
    expect(summarize(sorted, now)).toMatchObject({ today: 1, thisWeek: 1, total: 3 })
    expect(applyFilters(sorted, { ...EMPTY_FILTERS, now, dateRange: 'today' })).toEqual([monday])
    expect(applyFilters(sorted, { ...EMPTY_FILTERS, now, dateRange: 'thisWeek' })).toEqual([monday])
    expect(applyFilters(sorted, { ...EMPTY_FILTERS, now, dateRange: 'lastWeek' })).toEqual([sunday, moved])
  })

  it('按本地日期和分钟显示、解析，拒绝空值和不存在的日期', () => {
    const local = '2026-01-01T00:05'
    expect(formatLocalDateTime(new Date(2026, 0, 1, 0, 5, 30, 123).getTime())).toBe(local)
    expect(parseLocalDateTime(local)).toBe(new Date(2026, 0, 1, 0, 5).getTime())
    expect(parseLocalDateTime('')).toBeNull()
    expect(parseLocalDateTime('2026-02-30T00:05')).toBeNull()
  })
})

describe('startOfWeek', () => {
  it('starts on Monday by default', () => {
    const wed = new Date(2026, 4, 6, 15, 0).getTime()
    expect(new Date(startOfWeek(wed)).getDay()).toBe(1)
  })
})

describe('relativeDayLabel', () => {
  const now = new Date(2026, 4, 6, 12, 0).getTime()

  it('labels today, yesterday and the day before', () => {
    expect(relativeDayLabel(new Date(2026, 4, 6, 1, 0).getTime(), now)).toBe('今天')
    expect(relativeDayLabel(new Date(2026, 4, 5, 23, 0).getTime(), now)).toBe('昨天')
    expect(relativeDayLabel(new Date(2026, 4, 4, 9, 0).getTime(), now)).toBe('前天')
  })

  it('returns null for older days', () => {
    expect(relativeDayLabel(new Date(2026, 4, 1).getTime(), now)).toBeNull()
  })
})

describe('groupByDay', () => {
  const now = new Date(2026, 4, 6, 12, 0).getTime()

  it('groups by local day, newest day first', () => {
    const groups = groupByDay(
      [
        entry('a', 'old', '2026-05-04T10:00:00'),
        entry('b', 'new', '2026-05-06T09:00:00'),
        entry('c', 'mid', '2026-05-05T18:00:00'),
      ],
      now,
    )
    expect(groups.map((g) => g.key)).toEqual(['2026-05-06', '2026-05-05', '2026-05-04'])
    expect(groups[0]?.relative).toBe('今天')
  })

  it('sorts entries newest first inside a day', () => {
    const groups = groupByDay(
      [
        entry('a', 'morning', '2026-05-06T08:00:00'),
        entry('b', 'evening', '2026-05-06T20:00:00'),
      ],
      now,
    )
    expect(groups[0]?.entries.map((e) => e.id)).toEqual(['b', 'a'])
  })

  it('从早到晚反转日期和日内记录，跨本地午夜仍按原日分桶，切回后恢复默认', () => {
    const entries = Object.freeze([
      entry('night', '深夜', '2026-05-05T23:59:59'),
      entry('noon', '午间', '2026-05-06T12:00:00'),
      entry('early', '早会', '2026-05-05T08:00:00'),
      entry('midnight', '零点', '2026-05-06T00:00:00'),
    ])
    const newest = groupByDay(entries, now)
    const oldest = groupByDay(entries, now, 'oldest')
    expect(oldest.map(({ key, relative, entries }) => [key, relative, entries.map((e) => e.id)])).toEqual([
      ['2026-05-05', '昨天', ['early', 'night']],
      ['2026-05-06', '今天', ['midnight', 'noon']],
    ])
    expect(newest.map((group) => group.entries.map((e) => e.id))).toEqual([['noon', 'midnight'], ['night', 'early']])
    expect(groupByDay(entries, now, 'newest')).toEqual(newest)
  })

  it('同一时间默认保持输入顺序，从早到晚严格反转并列项，重复分组结果一致', () => {
    const entries = ['b', 'a', 'c'].map((id) => entry(id, id, '2026-05-06T10:00'))
    expect(groupByDay(entries, now)[0]?.entries).toEqual(entries)
    const oldest = groupByDay(entries, now, 'oldest')
    expect(oldest[0]?.entries.map((e) => e.id)).toEqual(['c', 'a', 'b'])
    expect(groupByDay(entries, now, 'oldest')).toEqual(oldest)
    expect(entries.map((e) => e.id)).toEqual(['b', 'a', 'c'])
  })

  it('关键词筛选只保留命中记录，置顶仍按时间排在所属日期内', () => {
    const morning = entry('a', '联调准备', '2026-05-04T08:00')
    const pinned = { ...entry('b', '联调进展', '2026-05-04T10:00'), pinned: true }
    const evening = entry('c', '联调复盘', '2026-05-04T18:00')
    const next = entry('d', '联调完成', '2026-05-06T12:00')
    const hidden = entry('e', '其他', '2026-05-05T10:00')
    const visible = applyFilters([pinned, next, morning, hidden, evening], { ...EMPTY_FILTERS, query: '联调' })
    expect(groupByDay(visible, now).map((day) => day.entries)).toEqual([[next], [evening, pinned, morning]])
    expect(groupByDay(visible, now, 'oldest').map((day) => day.entries)).toEqual([[morning, pinned, evening], [next]])
  })

  it('returns an empty list for no entries', () => {
    expect(groupByDay([], now)).toEqual([])
    expect(groupByDay([], now, 'oldest')).toEqual([])
  })
})
