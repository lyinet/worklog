import type { DayRange, Entry } from './types'
import { summaryRange } from './summary'
import { dayKey, isInDayRange, isValidDayRange, startOfDay, startOfMonth, startOfWeek } from './time'

export interface Summary {
  total: number
  today: number
  thisWeek: number
  /** Days with at least one entry, most recent first. */
  activeDays: number
  tags: TagCount[]
}

export interface TagCount {
  tag: string
  count: number
}

export const DEFAULT_TAG_LIMIT = 8
export type TagStatsRange = 'all' | 'thisWeek' | 'thisMonth' | 'lastMonth'

export interface TagStats {
  /** 和搜索的自选日期共用闭区间，全部时间时不设日期。 */
  customRange?: DayRange
  tags: TagCount[]
  untagged: number
  hasMultiTagEntry: boolean
}

/** One cell of the 30-day heatmap. */
export interface DayCount {
  /** Local calendar day, `YYYY-MM-DD`. */
  key: string
  count: number
}

export interface WeekCompare {
  thisWeek: number
  lastWeek: number
  /** 相对上周的百分比变化（四舍五入）。上周 0 条时为 null，避免除零 / NaN。 */
  deltaPct: number | null
}

export interface MonthCompare {
  thisMonth: number
  lastMonth: number
  thisMonthDays: number
  lastMonthDays: number
  delta: number
  /** 相对上月的条数变化百分比，上月无记录时为 null。 */
  deltaPct: number | null
}

/** Everything the stats sheet needs, computed from one `now` snapshot. */
export interface Stats {
  total: number
  streak: number
  week: WeekCompare
  month: MonthCompare
  days: DayCount[]
  tagsByRange: Record<TagStatsRange, TagStats>
  initialCustomRange: DayRange
}

/** 每本地日的条数。统计一律以 dayKey 分桶，不碰 UTC。 */
function countByDay(entries: readonly Entry[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const entry of entries) {
    const key = dayKey(entry.createdAt)
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return counts
}

/**
 * 最近 `days` 个本地日的 key，从旧到新，最后一天是 `now` 当天。
 * 用日历日构造而不是减 86400000，跨 DST / 跨月都不会错一天。
 */
function recentDayKeys(now: number, days: number): string[] {
  const base = new Date(startOfDay(now))
  const keys: string[] = []
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() - i)
    keys.push(dayKey(d.getTime()))
  }
  return keys
}

/** 本周与上周围起始日的 key。同样走日历日，避开 ms 运算的 DST 偏移。 */
function weekStartKeys(now: number, weekStartsOn: number): [lastWeek: string, thisWeek: string] {
  const base = new Date(startOfDay(now))
  const diff = (base.getDay() - weekStartsOn + 7) % 7
  const thisStart = new Date(base.getFullYear(), base.getMonth(), base.getDate() - diff)
  const lastStart = new Date(
    thisStart.getFullYear(),
    thisStart.getMonth(),
    thisStart.getDate() - 7,
  )
  return [dayKey(lastStart.getTime()), dayKey(thisStart.getTime())]
}

function sortedTagCounts(totals: ReadonlyMap<string, number>): TagCount[] {
  return [...totals]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
}

/** 每条记录对每个标签只贡献一次。无标签单独计数，不占标签排名。 */
function countTags(entries: readonly Entry[], customRange?: DayRange): TagStats {
  const totals = new Map<string, number>()
  let untagged = 0
  let hasMultiTagEntry = false
  for (const entry of entries) {
    if (customRange && !isInDayRange(entry.createdAt, customRange)) continue
    if (entry.tags.length === 0) {
      untagged += 1
      continue
    }
    const uniqueTags = new Set(entry.tags)
    if (uniqueTags.size > 1) hasMultiTagEntry = true
    for (const tag of uniqueTags) totals.set(tag, (totals.get(tag) ?? 0) + 1)
  }
  return { customRange, tags: sortedTagCounts(totals), untagged, hasMultiTagEntry }
}

export function tagStatsForRange(
  entries: readonly Entry[],
  range: TagStatsRange,
  now = Date.now(),
): TagStats {
  // 汇总用完整自然周和自然月，钻取时沿用相同起止日，避免搜索预设多算未来记录。
  return countTags(entries, range === 'all' ? undefined : summaryRange(range, now))
}

/** 无效日期返回 null，与有效范围内没有记录区分。 */
export function tagStatsForCustomRange(entries: readonly Entry[], range: DayRange): TagStats | null {
  return isValidDayRange(range) ? countTags(entries, range) : null
}

/** 沿用统计快照的起止日和完整排名，不受面板折叠影响。 */
export function tagStatsToPlainText({ customRange, tags, untagged, hasMultiTagEntry }: TagStats): string {
  const range = customRange ? `${customRange.start} ~ ${customRange.end}` : '全部'
  const lines = [`标签分布：${range}`]
  for (const { tag, count } of tags) lines.push(`#${tag}：${count} 条`)
  if (untagged > 0) lines.push(`无标签：${untagged} 条`)
  if (hasMultiTagEntry) lines.push('多标签记录会分别计入各个标签。')
  return lines.join('\n')
}

export function summarize(entries: readonly Entry[], now = Date.now(), weekStartsOn = 1): Summary {
  const dayStart = startOfDay(now)
  const weekStart = startOfWeek(now, weekStartsOn)
  const days = new Set<string>()
  const totals = new Map<string, number>()
  let today = 0
  let thisWeek = 0

  for (const entry of entries) {
    if (entry.createdAt >= dayStart) today += 1
    if (entry.createdAt >= weekStart) thisWeek += 1
    days.add(dayKey(entry.createdAt))
    // 搜索栏沿用原来的出现次数，旧备份中的重复标签也保留计数。
    for (const tag of entry.tags) totals.set(tag, (totals.get(tag) ?? 0) + 1)
  }

  return { total: entries.length, today, thisWeek, activeDays: days.size, tags: sortedTagCounts(totals) }
}

/**
 * 连续记录天数：从今天往回数有记录的日子。
 * 今天没记但昨天记了，仍算连续（从昨天接着数）；再往前断档就归零。
 */
export function streakDays(entries: readonly Entry[], now = Date.now()): number {
  const counts = countByDay(entries)
  if (counts.size === 0) return 0

  const base = new Date(startOfDay(now))
  const active = (offset: number): boolean => {
    const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() - offset)
    return (counts.get(dayKey(d.getTime())) ?? 0) > 0
  }

  const start = active(0) ? 0 : active(1) ? 1 : -1
  if (start < 0) return 0

  // 上界用不同天数，保证一定会遇到空格而停，不会死循环。
  let streak = 0
  for (let i = 0; i <= counts.size; i++) {
    if (!active(start + i)) break
    streak += 1
  }
  return streak
}

/** 本周 vs 上周条数。周起点跟随 `weekStartsOn`（默认周一）。 */
export function weekCompare(
  entries: readonly Entry[],
  now = Date.now(),
  weekStartsOn = 1,
): WeekCompare {
  const [lastKey, thisKey] = weekStartKeys(now, weekStartsOn)
  let thisWeek = 0
  let lastWeek = 0

  for (const [key, count] of countByDay(entries)) {
    if (key >= thisKey) thisWeek += count
    else if (key >= lastKey) lastWeek += count
  }

  const deltaPct =
    lastWeek === 0 ? null : Math.round(((thisWeek - lastWeek) / lastWeek) * 100)
  return { thisWeek, lastWeek, deltaPct }
}

/** 比较相邻两个本地自然月，每月按创建日期去重统计有记录天数。 */
export function monthCompare(entries: readonly Entry[], now = Date.now()): MonthCompare {
  const base = new Date(now)
  const year = base.getFullYear()
  const month = base.getMonth()
  const lastStart = new Date(year, month - 1, 1).getTime()
  const thisStart = new Date(year, month, 1).getTime()
  const nextStart = new Date(year, month + 1, 1).getTime()
  const thisDays = new Set<string>()
  const lastDays = new Set<string>()
  let thisMonth = 0
  let lastMonth = 0

  for (const { createdAt } of entries) {
    if (createdAt >= thisStart && createdAt < nextStart) {
      thisMonth += 1
      thisDays.add(dayKey(createdAt))
    } else if (createdAt >= lastStart && createdAt < thisStart) {
      lastMonth += 1
      lastDays.add(dayKey(createdAt))
    }
  }

  const delta = thisMonth - lastMonth
  return {
    thisMonth,
    lastMonth,
    thisMonthDays: thisDays.size,
    lastMonthDays: lastDays.size,
    delta,
    deltaPct: lastMonth === 0 ? null : Math.round((delta * 100) / lastMonth),
  }
}

/** 最近 `days` 天每日条数，从旧到新；没有记录的日子补 0，热力图可直接铺。 */
export function dailyCounts(
  entries: readonly Entry[],
  now = Date.now(),
  days = 30,
): DayCount[] {
  const length = Math.max(0, Math.floor(days))
  const counts = countByDay(entries)
  return recentDayKeys(now, length).map((key) => ({ key, count: counts.get(key) ?? 0 }))
}

/** 标签分布：按条数降序，同数按名字排，取前 `limit` 个。 */
export function tagDistribution(entries: readonly Entry[], limit = DEFAULT_TAG_LIMIT): TagCount[] {
  return tagStatsForRange(entries, 'all').tags.slice(0, Math.max(0, Math.floor(limit)))
}

/** 面板一次算完，共用一个 `now`，避免跨午夜时各块对不上。 */
export function computeStats(
  entries: readonly Entry[],
  now = Date.now(),
  weekStartsOn = 1,
): Stats {
  return {
    total: entries.length,
    streak: streakDays(entries, now),
    week: weekCompare(entries, now, weekStartsOn),
    month: monthCompare(entries, now),
    days: dailyCounts(entries, now),
    initialCustomRange: { start: dayKey(startOfMonth(now)), end: dayKey(now) },
    tagsByRange: {
      all: tagStatsForRange(entries, 'all', now),
      thisWeek: tagStatsForRange(entries, 'thisWeek', now),
      thisMonth: tagStatsForRange(entries, 'thisMonth', now),
      lastMonth: tagStatsForRange(entries, 'lastMonth', now),
    },
  }
}
