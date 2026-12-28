import { isEntryPinned } from './entries'
import { dayKey, startOfDay, startOfMonth, startOfWeek } from './time'
import type { Entry } from './types'

export type SearchDateRange = 'all' | 'today' | 'thisWeek' | 'thisMonth'

export interface SearchFilters {
  query: string
  tag: string | null
  dateRange?: SearchDateRange
  /** 本地日历日 YYYY-MM-DD。只有 undefined 表示未筛选，非法值无匹配。 */
  dayKey?: string
  pinnedOnly?: boolean
}

export function getSearchDateRangeStart(range: SearchDateRange, now = Date.now()): number | null {
  switch (range) {
    case 'all':
      return null
    case 'today':
      return startOfDay(now)
    case 'thisWeek':
      return startOfWeek(now, 1)
    case 'thisMonth':
      return startOfMonth(now)
  }
}

// 与顶部统计一致，包含起点，不设上限，未来时间戳也命中。
function createdSince(entry: Entry, start: number | null): boolean {
  return start === null || entry.createdAt >= start
}

export function matchesDateRange(entry: Entry, range: SearchDateRange, now?: number): boolean {
  return createdSince(entry, getSearchDateRangeStart(range, now))
}

export function hasActiveFilters({
  query,
  tag,
  dateRange = 'all',
  dayKey: exactDay,
  pinnedOnly = false,
}: SearchFilters): boolean {
  return (
    pinnedOnly || query.trim().length > 0 || Boolean(tag) || dateRange !== 'all' || exactDay !== undefined
  )
}

/**
 * Case-insensitive substring match over prose and tags. Substring (not token)
 * matching is deliberate: it works for Chinese, where words are not
 * whitespace-delimited, and for half-typed queries.
 */
export function matchesQuery(entry: Entry, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  if (entry.text.toLowerCase().includes(q)) return true
  return entry.tags.some((tag) => tag.includes(q.replace(/^#/, '')))
}

/** Every entry that carries the given tag (already normalized). */
export function filterByTag(entries: readonly Entry[], tag: string | null): Entry[] {
  if (!tag) return [...entries]
  return entries.filter((e) => e.tags.includes(tag))
}

export function applyFilters(
  entries: readonly Entry[],
  filters: SearchFilters & { now?: number },
): Entry[] {
  const { query, tag, dateRange = 'all', dayKey: exactDay, pinnedOnly = false, now } = filters
  // 直接比对本地日键，不解析输入，避免不存在的日期被自动顺延到下月。
  if (exactDay !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(exactDay)) return []
  const start = getSearchDateRangeStart(dateRange, now)
  return entries.filter(
    (e) =>
      (!pinnedOnly || isEntryPinned(e)) &&
      createdSince(e, start) &&
      (exactDay === undefined || dayKey(e.createdAt) === exactDay) &&
      (!tag || e.tags.includes(tag)) &&
      matchesQuery(e, query),
  )
}
