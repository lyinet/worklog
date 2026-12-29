import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseBackup } from './import'
import type { Entry } from './types'
import {
  computeStats,
  dailyCounts,
  monthCompare,
  streakDays,
  summarize,
  tagDistribution,
  tagStatsForCustomRange,
  tagStatsForRange,
  tagStatsToPlainText,
  weekCompare,
} from './stats'

function entryAt(id: string, createdAt: number, tags: string[] = []): Entry {
  return { id, text: id, tags, createdAt, updatedAt: createdAt }
}

/** 用本地日历时间构造，测试不依赖运行环境的时区。 */
function entry(id: string, y: number, m: number, d: number, tags: string[] = []): Entry {
  return entryAt(id, new Date(y, m - 1, d, 10, 0).getTime(), tags)
}

// 2026-05-06 周三 12:00（本地）
const NOW = new Date(2026, 4, 6, 12, 0).getTime()

describe('streakDays', () => {
  it('空日志返回 0', () => {
    expect(streakDays([], NOW)).toBe(0)
  })

  it('只记了今天 → 1', () => {
    expect(streakDays([entry('a', 2026, 5, 6)], NOW)).toBe(1)
  })

  it('今天、昨天、前天都记了 → 3', () => {
    const list = [
      entry('a', 2026, 5, 6),
      entry('b', 2026, 5, 5),
      entry('c', 2026, 5, 4),
    ]
    expect(streakDays(list, NOW)).toBe(3)
  })

  it('今天没记但昨天记了，仍算连续（从昨天接着数）', () => {
    const list = [entry('b', 2026, 5, 5), entry('c', 2026, 5, 4)]
    expect(streakDays(list, NOW)).toBe(2)
  })

  it('今天和昨天都没记，断了就归零（哪怕更早有长连续）', () => {
    const list = [
      entry('a', 2026, 5, 3),
      entry('b', 2026, 5, 2),
      entry('c', 2026, 5, 1),
    ]
    expect(streakDays(list, NOW)).toBe(0)
  })

  it('连续中间断一天就停', () => {
    const list = [
      entry('a', 2026, 5, 6),
      entry('b', 2026, 5, 5),
      // 5 月 4 日空档
      entry('c', 2026, 5, 3),
    ]
    expect(streakDays(list, NOW)).toBe(2)
  })

  it('同一天多条只算一天', () => {
    const list = [
      entry('a', 2026, 5, 6),
      entry('b', 2026, 5, 6),
      entry('c', 2026, 5, 6),
      entry('d', 2026, 5, 5),
    ]
    expect(streakDays(list, NOW)).toBe(2)
  })

  it('跨月连续', () => {
    const now = new Date(2026, 4, 1, 12, 0).getTime()
    const list = [entry('a', 2026, 5, 1), entry('b', 2026, 4, 30)]
    expect(streakDays(list, now)).toBe(2)
  })

  it('跨年连续', () => {
    const now = new Date(2026, 0, 1, 12, 0).getTime()
    const list = [entry('a', 2026, 1, 1), entry('b', 2025, 12, 31)]
    expect(streakDays(list, now)).toBe(2)
  })
})

describe('weekCompare', () => {
  it('本周 vs 上周，默认周一起算', () => {
    const list = [
      entry('a', 2026, 5, 4), // 周一，本周
      entry('b', 2026, 5, 5),
      entry('c', 2026, 5, 6),
      entry('d', 2026, 4, 28), // 上周
      entry('e', 2026, 5, 2), // 上周六
    ]
    expect(weekCompare(list, NOW)).toEqual({ thisWeek: 3, lastWeek: 2, deltaPct: 50 })
  })

  it('上周 0 条时 deltaPct 为 null，不除零、不出 NaN', () => {
    const list = [entry('a', 2026, 5, 6), entry('b', 2026, 5, 5)]
    const result = weekCompare(list, NOW)
    expect(result).toEqual({ thisWeek: 2, lastWeek: 0, deltaPct: null })
    expect(Number.isNaN(result.deltaPct)).toBe(false)
  })

  it('空日志全是 0 且 deltaPct 为 null', () => {
    expect(weekCompare([], NOW)).toEqual({ thisWeek: 0, lastWeek: 0, deltaPct: null })
  })

  it('比上周少时为负百分比', () => {
    const list = [
      entry('a', 2026, 5, 6),
      entry('b', 2026, 4, 27),
      entry('c', 2026, 4, 28),
      entry('d', 2026, 4, 29),
      entry('e', 2026, 4, 30),
    ]
    expect(weekCompare(list, NOW).deltaPct).toBe(-75)
  })

  it('respects weekStartsOn=0（周日起算）', () => {
    // 5 月 3 日是周日：周一起算属上周，周日起算属本周
    const list = [entry('a', 2026, 5, 3)]
    expect(weekCompare(list, NOW, 1)).toEqual({ thisWeek: 0, lastWeek: 1, deltaPct: -100 })
    expect(weekCompare(list, NOW, 0)).toEqual({ thisWeek: 1, lastWeek: 0, deltaPct: null })
  })

  it('同一天多条按条数累加', () => {
    const list = [
      entry('a', 2026, 5, 6),
      entry('b', 2026, 5, 6),
      entry('c', 2026, 4, 29),
    ]
    expect(weekCompare(list, NOW)).toEqual({ thisWeek: 2, lastWeek: 1, deltaPct: 100 })
  })
})

describe('monthCompare', () => {
  it('元旦零点按本地时间切月，两个自然月都包含起点并排除终点', () => {
    const december = new Date(2025, 11, 1).getTime()
    const january = new Date(2026, 0, 1).getTime()
    const february = new Date(2026, 1, 1).getTime()
    const times = [december - 1, december, january - 1, january, january + 1, february - 1, february]
    const list = times.map((time) => entryAt(String(time), time))
    expect(monthCompare(list, january)).toEqual({
      thisMonth: 3, lastMonth: 2, thisMonthDays: 2, lastMonthDays: 2, delta: 1, deltaPct: 50,
    })
  })

  it('闰日零点与前一毫秒分属两天，计入同一个月', () => {
    const leap = new Date(2024, 1, 29).getTime()
    const list = [
      entryAt('a', leap - 1),
      entryAt('b', leap),
      entry('c', 2024, 2, 29),
    ]
    expect(monthCompare(list, leap)).toMatchObject({ thisMonth: 3, thisMonthDays: 2 })
    expect(monthCompare(list, new Date(2024, 2, 1).getTime())).toEqual({
      thisMonth: 0, lastMonth: 3, thisMonthDays: 0, lastMonthDays: 2, delta: -3, deltaPct: -100,
    })
  })

  it('按条数算增长并四舍五入，两个月分别按本地日去重', () => {
    const list = [
      entry('a', 2026, 5, 1),
      entry('b', 2026, 5, 6),
      entry('c', 2026, 5, 6),
      entry('d', 2026, 5, 6),
      entry('e', 2026, 4, 1),
      entry('f', 2026, 4, 2),
      entry('g', 2026, 4, 30),
    ]
    expect(monthCompare(list, NOW)).toEqual({
      thisMonth: 4, lastMonth: 3, thisMonthDays: 2, lastMonthDays: 3, delta: 1, deltaPct: 33,
    })
  })

  it('条数下降时返回负差值和负百分比', () => {
    const list = [
      entry('a', 2026, 5, 2),
      entry('b', 2026, 4, 1),
      entry('c', 2026, 4, 1),
      entry('d', 2026, 4, 30),
    ]
    expect(monthCompare(list, NOW)).toEqual({
      thisMonth: 1, lastMonth: 3, thisMonthDays: 1, lastMonthDays: 2, delta: -2, deltaPct: -67,
    })
  })

  it('上月为 0 时保留条数差值，百分比为 null', () => {
    expect(monthCompare([entry('a', 2026, 5, 1)], NOW)).toEqual({
      thisMonth: 1, lastMonth: 0, thisMonthDays: 1, lastMonthDays: 0, delta: 1, deltaPct: null,
    })
  })

  it('1 月对比上年 12 月，排除上年 11 月和当年 2 月的记录', () => {
    const now = new Date(2026, 0, 31, 12).getTime()
    const list = [
      entry('before', 2025, 11, 30),
      entry('a', 2025, 12, 1),
      entry('b', 2025, 12, 31),
      entry('c', 2026, 1, 1),
      entry('after', 2026, 2, 1),
    ]
    expect(monthCompare(list, now)).toEqual({
      thisMonth: 1, lastMonth: 2, thisMonthDays: 1, lastMonthDays: 2, delta: -1, deltaPct: -50,
    })
  })

  it('闰年 2 月 29 日只计入 2 月，3 月 1 日零点起计入 3 月', () => {
    const march = new Date(2024, 2, 1).getTime()
    const list = [
      entry('a', 2024, 2, 28),
      entryAt('b', march - 1),
      entryAt('c', march),
    ]
    expect(monthCompare(list, march - 1).thisMonth).toBe(2)
    expect(monthCompare(list, march)).toEqual({
      thisMonth: 1, lastMonth: 2, thisMonthDays: 1, lastMonthDays: 2, delta: -1, deltaPct: -50,
    })
  })
})

describe('dailyCounts', () => {
  it('默认返回 30 天，从旧到新，最后一天是今天', () => {
    const days = dailyCounts([], NOW)
    expect(days).toHaveLength(30)
    expect(days[0]?.key).toBe('2026-04-07')
    expect(days[29]?.key).toBe('2026-05-06')
    expect(days.every((d) => d.count === 0)).toBe(true)
  })

  it('跨月的窗口里按 dayKey 填条数，空日补 0', () => {
    const list = [
      entry('a', 2026, 5, 6),
      entry('b', 2026, 5, 6),
      entry('c', 2026, 5, 5),
      entry('d', 2026, 4, 7), // 窗口第一天
      entry('outside', 2026, 4, 1), // 窗口外，忽略
    ]
    const days = dailyCounts(list, NOW)
    const byKey = new Map(days.map((d) => [d.key, d.count]))
    expect(byKey.get('2026-05-06')).toBe(2)
    expect(byKey.get('2026-05-05')).toBe(1)
    expect(byKey.get('2026-04-07')).toBe(1)
    expect(byKey.get('2026-04-08')).toBe(0)
    expect(days.reduce((sum, d) => sum + d.count, 0)).toBe(4)
  })

  it('days=0 返回空数组', () => {
    expect(dailyCounts([], NOW, 0)).toEqual([])
  })

  it('自定义天数', () => {
    const days = dailyCounts([], NOW, 7)
    expect(days).toHaveLength(7)
    expect(days[0]?.key).toBe('2026-04-30')
    expect(days[6]?.key).toBe('2026-05-06')
  })
})

describe('tagDistribution', () => {
  it('按条数降序，同数按名字排，取前 8', () => {
    const list = [
      entry('a', 2026, 5, 6, ['api', 'bug']),
      entry('b', 2026, 5, 6, ['api']),
      entry('c', 2026, 5, 5, ['bug']),
      entry('d', 2026, 5, 4, ['deploy']),
      entry('e', 2026, 5, 3, ['test']),
      entry('f', 2026, 5, 2, ['x1']),
      entry('g', 2026, 5, 1, ['x2']),
      entry('h', 2026, 4, 30, ['x3']),
      entry('i', 2026, 4, 29, ['x4']),
      entry('j', 2026, 4, 28, ['x5']),
      entry('k', 2026, 4, 27, ['x6']),
    ]
    const tags = tagDistribution(list)
    expect(tags).toHaveLength(8)
    expect(tags[0]).toEqual({ tag: 'api', count: 2 })
    expect(tags[1]).toEqual({ tag: 'bug', count: 2 })
    // 剩下全是 1 条，按字母序，取到 x4 为止
    expect(tags.slice(2).map((t) => t.tag)).toEqual(['deploy', 'test', 'x1', 'x2', 'x3', 'x4'])
  })

  it('空日志返回空数组', () => {
    expect(tagDistribution([])).toEqual([])
  })

  it('limit=0 返回空数组', () => {
    expect(tagDistribution([entry('a', 2026, 5, 6, ['api'])], 0)).toEqual([])
  })
})

describe('按时间查看标签分布', () => {
  it('全部时间包括早期和未来记录，按条数降序，同数按名称排序', () => {
    const list = [
      entry('old', 2024, 1, 1, ['z', 'b']),
      entry('now', 2026, 5, 6, ['z', 'a']),
      entry('later', 2027, 1, 1, ['z']),
      entry('plain', 2026, 5, 6),
    ]
    const all = computeStats(list, NOW).tagsByRange.all
    expect(all.customRange).toBeUndefined()
    expect(all.untagged).toBe(1)
    expect(all.tags).toEqual([
      { tag: 'z', count: 3 }, { tag: 'a', count: 1 }, { tag: 'b', count: 1 },
    ])
  })

  it('旧备份同一条的多个标签各计一次，搜索栏仍按原始出现次数统计', () => {
    const backup = {
      version: 1,
      entries: [
        entry('a', 2026, 5, 6, ['b', 'a', 'b', 'b']),
        entry('b', 2026, 5, 5, ['a']),
      ],
    }
    const { entries } = parseBackup(JSON.stringify(backup), NOW)
    const expected = [{ tag: 'a', count: 2 }, { tag: 'b', count: 1 }]
    expect(tagStatsForRange(entries, 'thisWeek', NOW).tags).toEqual(expected)
    expect(tagDistribution(entries)).toEqual(expected)
    expect(summarize(entries, NOW)).toEqual({
      total: 2, today: 1, thisWeek: 2, activeDays: 2,
      tags: [{ tag: 'b', count: 3 }, { tag: 'a', count: 2 }],
    })
    expect(entries).toEqual(backup.entries)
  })

  it.each([
    ['thisWeek', '2026-05-04', '2026-05-04', '2026-05-10', '2026-05-11'],
    ['thisWeek', '2026-01-04', '2025-12-29', '2026-01-04', '2026-01-05'],
    ['thisWeek', '2026-05-01', '2026-04-27', '2026-05-03', '2026-05-04'],
    ['thisMonth', '2026-05-06', '2026-05-01', '2026-05-31', '2026-06-01'],
    ['lastMonth', '2026-01-01', '2025-12-01', '2025-12-31', '2026-01-01'],
    ['thisMonth', '2024-02-29', '2024-02-01', '2024-02-29', '2024-03-01'],
    ['lastMonth', '2024-03-15', '2024-02-01', '2024-02-29', '2024-03-01'],
  ] as const)('%s 在 %s 按本地日历取起止日，排除区间外相邻毫秒', (range, today, start, end, next) => {
    const first = new Date(start + 'T00:00:00').getTime()
    const after = new Date(next + 'T00:00:00').getTime()
    const stats = tagStatsForRange([
      entryAt('before', first - 1, ['before']),
      entryAt('start', first, ['first']),
      entryAt('end', after - 1, ['last']),
      entryAt('after', after, ['after']),
      entryAt('plain', first),
      entryAt('outside', after),
    ], range, new Date(today + 'T12:00:00').getTime())
    expect(stats).toEqual({
      customRange: { start, end },
      tags: [{ tag: 'first', count: 1 }, { tag: 'last', count: 1 }],
      untagged: 1,
      hasMultiTagEntry: false,
    })
  })

  it.each([
    ['2026-03-02', '2026-03-07', '2026-03-08', '2026-03-09'],
    ['2026-10-26', '2026-10-31', '2026-11-01', '2026-11-02'],
  ])('纽约夏令时切换周（%s 起）以本地午夜分日、分周', (start, saturday, sunday, monday) => {
    const changeDay = new Date(sunday + 'T00:00:00').getTime()
    const nextWeek = new Date(monday + 'T00:00:00').getTime()
    const list = [
      entryAt('sat', changeDay - 1, ['weekend']),
      entryAt('sun-start', changeDay, ['weekend']),
      entryAt('sun-end', nextWeek - 1, ['weekend']),
      entryAt('mon', nextWeek, ['next']),
    ]
    expect(dailyCounts(list, nextWeek, 3)).toEqual([
      { key: saturday, count: 1 }, { key: sunday, count: 2 }, { key: monday, count: 1 },
    ])
    const week = tagStatsForRange(list, 'thisWeek', nextWeek - 1)
    expect(week.customRange).toEqual({ start, end: sunday })
    expect(week.tags).toEqual([{ tag: 'weekend', count: 3 }])
    expect(tagStatsForRange(list, 'thisWeek', nextWeek).tags).toEqual([{ tag: 'next', count: 1 }])
  })
})

describe('自选日期标签分布', () => {
  it.each([
    ['2026-05-06', '2026-05-06', '2026-05-07'],
    ['2025-12-31', '2026-01-01', '2026-01-02'],
    ['2024-02-29', '2024-02-29', '2024-03-01'],
    // 纽约这两个本地日分别只有 23 小时和长达 25 小时。
    ['2026-03-08', '2026-03-08', '2026-03-09'],
    ['2026-11-01', '2026-11-01', '2026-11-02'],
  ])('%s 至 %s 包含首尾毫秒，排除相邻日期', (start, end, next) => {
    const first = new Date(start + 'T00:00:00').getTime()
    const after = new Date(next + 'T00:00:00').getTime()
    const stats = tagStatsForCustomRange([
      entryAt('before', first - 1, ['before']),
      entryAt('first', first, ['first']),
      entryAt('last', after - 1, ['last']),
      entryAt('after', after, ['after']),
    ], { start, end })
    expect(stats).toEqual({
      customRange: { start, end },
      tags: [{ tag: 'first', count: 1 }, { tag: 'last', count: 1 }],
      untagged: 0,
      hasMultiTagEntry: false,
    })
  })

  it('同条记录的标签去重，多条记录累加，无标签单独计数', () => {
    const range = { start: '2026-05-01', end: '2026-05-06' }
    expect(tagStatsForCustomRange([
      entry('multi', 2026, 5, 2, ['b', 'a', 'b', 'a']),
      entry('single', 2026, 5, 4, ['b']),
      entry('plain', 2026, 5, 6),
      entry('outside', 2026, 5, 7),
    ], range)).toEqual({
      customRange: range,
      tags: [{ tag: 'b', count: 2 }, { tag: 'a', count: 1 }],
      untagged: 1,
      hasMultiTagEntry: true,
    })
  })

  it.each([
    ['', '2026-05-06'],
    ['2026-05-01', ''],
    ['2026-02-29', '2026-03-01'],
    ['1900-02-28', '1900-02-29'],
    ['2026-02-01', '2026-02-30'],
    ['2026-5-01', '2027-01-01'],
    ['2026-05-01', '2026/05/06'],
    ['2026-05-07', '2026-05-06'],
  ])('拒绝无效区间「%s」至「%s」', (start, end) => {
    expect(tagStatsForCustomRange([entryAt('a', NOW, ['a'])], { start, end })).toBeNull()
  })

  it('有效空区间保留原日期且计数为零', () => {
    const range = { start: '2026-04-01', end: '2026-04-30' }
    expect(tagStatsForCustomRange([entryAt('a', NOW, ['a'])], range)).toEqual({
      customRange: range, tags: [], untagged: 0, hasMultiTagEntry: false,
    })
  })
})

describe('标签分布纯文本', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
  })
  afterEach(() => { vi.useRealTimers() })

  it('全部按完整排名输出，保留长标签，区分 #无标签 和无标签记录', () => {
    const long = '这是一个在手机上会被截断的完整标签名'
    const names = ['i', 'b', 'c', 'h', 'a', 'd', 'g', 'f', 'e', long, '无标签']
    const all = computeStats([
      entryAt('many', NOW, names), entryAt('again', NOW, ['h']), entryAt('plain', NOW),
    ], NOW).tagsByRange.all
    const lines = tagStatsToPlainText(all).split('\n')
    expect(lines[0]).toBe('标签分布：全部')
    expect(lines[1]).toBe('#h：2 条')
    expect(all.tags).toHaveLength(names.length)
    expect(lines.slice(1, -2)).toEqual(all.tags.map(({ tag, count }) => `#${tag}：${count} 条`))
    expect(lines).toContain(`#${long}：1 条`)
    expect(lines).toContain('#无标签：1 条')
    expect(lines.slice(-2)).toEqual(['无标签：1 条', '多标签记录会分别计入各个标签。'])
  })

  it.each([
    ['thisWeek', '2025-12-31', '2025-12-29', '2026-01-04'],
    ['thisWeek', '2026-03-04', '2026-03-02', '2026-03-08'],
    ['thisWeek', '2026-10-29', '2026-10-26', '2026-11-01'],
    ['thisMonth', '2024-02-10', '2024-02-01', '2024-02-29'],
    ['lastMonth', '2024-03-01', '2024-02-01', '2024-02-29'],
  ] as const)('%s 使用快照 %s 的完整自然范围，忽略当前系统时间', (preset, day, start, end) => {
    const snapshot = new Date(day + 'T12:00:00').getTime()
    const stats = computeStats([
      entryAt('first', new Date(start + 'T00:00:00').getTime(), ['a']),
      entryAt('last', new Date(end + 'T23:59:59.999').getTime(), ['a']),
    ], snapshot)
    expect(tagStatsToPlainText(stats.tagsByRange[preset])).toBe(`标签分布：${start} ~ ${end}\n#a：2 条`)
  })

  it.each(['2024-02-29', '2026-03-08', '2026-11-01'])('自选单日 %s 保留两个日期，排除相邻毫秒的多标签记录', day => {
    const first = new Date(day + 'T00:00:00').getTime()
    const last = new Date(day + 'T23:59:59.999').getTime()
    const stats = tagStatsForCustomRange([
      entryAt('before', first - 1, ['x', 'y']),
      entryAt('first', first, ['a']),
      entryAt('last', last, ['b']),
      entryAt('after', last + 1, ['x', 'y']),
    ], { start: day, end: day })
    expect(stats?.hasMultiTagEntry).toBe(false)
    expect(tagStatsToPlainText(stats!)).toBe(`标签分布：${day} ~ ${day}\n#a：1 条\n#b：1 条`)
  })

  it('仅有无标签记录时省略标签行和说明', () => {
    const stats = tagStatsForRange([entryAt('one', NOW), entryAt('two', NOW)], 'all', NOW)
    expect(tagStatsToPlainText(stats)).toBe('标签分布：全部\n无标签：2 条')
  })

  it('同条重复同一标签只计一次，不同记录各有一个标签也不加说明', () => {
    const stats = tagStatsForRange([
      entryAt('repeat', NOW, ['b', 'b']), entryAt('single', NOW, ['a']),
    ], 'thisWeek', NOW)
    expect(stats.hasMultiTagEntry).toBe(false)
    expect(tagStatsToPlainText(stats)).toBe('标签分布：2026-05-04 ~ 2026-05-10\n#a：1 条\n#b：1 条')
  })

  it('自选范围内有多条多标签记录时，末尾只加一次说明', () => {
    const stats = tagStatsForCustomRange([
      entryAt('one', NOW, ['a', 'b', 'a']), entryAt('two', NOW, ['b', 'a']),
    ], { start: '2026-04-30', end: '2026-05-06' })
    expect(stats?.hasMultiTagEntry).toBe(true)
    expect(tagStatsToPlainText(stats!)).toBe(
      '标签分布：2026-04-30 ~ 2026-05-06\n#a：2 条\n#b：2 条\n多标签记录会分别计入各个标签。',
    )
  })
})

describe('computeStats', () => {
  it('有历史记录时，即使近两个月均无记录，统计面板也有数据', () => {
    const stats = computeStats([entry('old', 2025, 5, 6)], NOW)
    expect(stats.total).toBe(1)
    expect(stats.month).toEqual({
      thisMonth: 0, lastMonth: 0, thisMonthDays: 0, lastMonthDays: 0, delta: 0, deltaPct: null,
    })
  })

  it('一次算完所有块，且共用一个 now', () => {
    const list = [
      entry('a', 2026, 5, 6, ['api']),
      entry('b', 2026, 5, 5, ['api']),
      entry('c', 2026, 5, 4),
    ]
    const s = computeStats(list, NOW)
    expect(s.total).toBe(3)
    expect(s.streak).toBe(3)
    expect(s.week.thisWeek).toBe(3)
    expect(s.month).toEqual(monthCompare(list, NOW))
    expect(s.days).toHaveLength(30)
    expect(s.tagsByRange.all.tags[0]).toEqual({ tag: 'api', count: 2 })
  })

  it('0 条记录时没有 NaN / Infinity', () => {
    const s = computeStats([], NOW)
    expect(s.total).toBe(0)
    expect(s.streak).toBe(0)
    expect(s.week).toEqual({ thisWeek: 0, lastWeek: 0, deltaPct: null })
    expect(s.month).toEqual({
      thisMonth: 0, lastMonth: 0, thisMonthDays: 0, lastMonthDays: 0, delta: 0, deltaPct: null,
    })
    expect(s.days).toHaveLength(30)
    expect(s.days.every((d) => d.count === 0)).toBe(true)
    expect(s.tagsByRange.all.tags).toEqual([])
    expect(Number.isNaN(s.week.deltaPct)).toBe(false)
    expect(JSON.stringify(s)).not.toContain('null,')
  })
})

describe('summarize (回归)', () => {
  it('仍按本地 dayKey 统计活跃天数，行为不变', () => {
    const list = [
      entry('a', 2026, 5, 6, ['api']),
      entry('b', 2026, 5, 5, ['api', 'bug']),
      entry('c', 2026, 3, 20),
    ]
    const s = summarize(list, NOW)
    expect(s.total).toBe(3)
    expect(s.today).toBe(1)
    // 3 月 20 日那条不在本周（周一 5 月 4 日起）
    expect(s.thisWeek).toBe(2)
    expect(s.activeDays).toBe(3)
    expect(s.tags[0]).toEqual({ tag: 'api', count: 2 })
  })
})
