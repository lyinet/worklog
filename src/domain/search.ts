import { indexDayNotes, singleLineNote } from './dayNotes'
import { isEntryPinned } from './entries'
import type { TagRenamePreview } from './tagManage'
import { dayKey, isInDayRange, isValidDayRange, parseLocalDay, startOfDay, startOfMonth, startOfWeek } from './time'
import type { DayNote, DayRange, Entry } from './types'

export type SearchDateRange =
  | 'all'
  | 'today'
  | 'yesterday'
  | 'recent7'
  | 'lastWeek'
  | 'thisWeek'
  | 'thisMonth'
  | 'lastMonth'
  | 'thisYear'
  | 'lastYear'

export interface SearchFilters {
  query: string
  /** 与关键词使用相同的匹配规则，命中时隐藏记录。 */
  excludeQuery?: string
  /** 兼容单选调用。提供 tags 时以它为准，合并后 tag 同步为首个已选标签。 */
  tag: string | null
  tags?: string[]
  /** 默认 any（满足任意），多选时保留之前已命中的记录。 */
  tagMatchMode?: 'any' | 'all'
  dateRange?: SearchDateRange
  /** 本地日历日 YYYY-MM-DD。只有 undefined 表示未筛选，非法值无匹配。 */
  dayKey?: string
  /** 自选日期模式。填写中的空值也保留，区间无效时无匹配。 */
  customRange?: DayRange
  pinnedOnly?: boolean
  untaggedOnly?: boolean
}

export const EMPTY_FILTERS: SearchFilters = {
  query: '',
  excludeQuery: '',
  tag: null,
  tags: [],
  tagMatchMode: 'any',
  dateRange: 'all',
  pinnedOnly: false,
  untaggedOnly: false,
}

export function selectedSearchTags({ tag, tags, untaggedOnly }: Partial<SearchFilters>): string[] {
  if (untaggedOnly) return []
  if (tags === undefined) return tag ? [tag] : []
  return [...new Set(tags.filter(Boolean))]
}

export function toggleSearchTag(filters: SearchFilters, tag: string): Partial<SearchFilters> {
  const tags = selectedSearchTags(filters)
  return { tags: tags.includes(tag) ? tags.filter((t) => t !== tag) : [...tags, tag] }
}

export function selectedTagsAfterRename(
  tags: string[],
  plan: TagRenamePreview | { error: string },
): string[] {
  if ('error' in plan || plan.affectedCount === 0) return tags
  const { sourceTag, targetTag } = plan
  if (sourceTag === targetTag || !tags.includes(sourceTag)) return tags
  return [...new Set(tags.map((tag) => tag === sourceTag ? targetTag : tag))]
}

export function mergeSearchFilters(
  current: SearchFilters,
  changes: Partial<SearchFilters>,
): SearchFilters {
  const next = { ...current, ...changes }
  // 自选日期独占日期条件。旧调用只改 dateRange 时保留精确日，搜索栏切预设会显式清空它。
  if (changes.customRange !== undefined) {
    next.dateRange = 'all'
    delete next.dayKey
  } else if (changes.dateRange !== undefined || 'dayKey' in changes) {
    delete next.customRange
    if (changes.dayKey !== undefined) next.dateRange = 'all'
    else if ('dayKey' in changes) delete next.dayKey
  }

  // 同一次更新同时指定无标签和具体标签时，无标签优先。
  if (changes.untaggedOnly) {
    next.tags = []
  } else if (changes.tags !== undefined || changes.tag !== undefined) {
    // 只传 tag 时替换整个选择，传 null 则清空。
    next.tags = selectedSearchTags(changes)
    if (next.tags.length) next.untaggedOnly = false
  } else {
    // 关闭无标签时沿用之前的有效选择，忽略可能残留的旧标签。
    next.tags = selectedSearchTags(current)
  }
  next.tag = next.tags[0] ?? null
  if (next.tags.length < 2 || !next.tagMatchMode) next.tagMatchMode = 'any'
  return next
}

export function searchFiltersAfterRename(
  current: SearchFilters,
  plan: TagRenamePreview,
): SearchFilters {
  const tags = selectedSearchTags(current)
  const renamed = selectedTagsAfterRename(tags, plan)
  return renamed === tags ? current : mergeSearchFilters(current, { tags: renamed })
}

interface SearchDateBounds {
  start: number | null
  endExclusive?: number
}

function searchDateBounds(range: SearchDateRange, now = Date.now()): SearchDateBounds {
  switch (range) {
    case 'all':
      return { start: null }
    case 'today':
      return { start: startOfDay(now) }
    case 'yesterday': {
      const today = new Date(startOfDay(now))
      const start = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1)
      return { start: start.getTime(), endExclusive: today.getTime() }
    }
    case 'recent7': {
      const today = new Date(startOfDay(now))
      const start = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 6)
      return { start: start.getTime() }
    }
    case 'lastWeek': {
      const endExclusive = startOfWeek(now, 1)
      const monday = new Date(endExclusive)
      const start = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() - 7)
      return { start: start.getTime(), endExclusive }
    }
    case 'thisWeek':
      return { start: startOfWeek(now, 1) }
    case 'thisMonth':
      return { start: startOfMonth(now) }
    case 'lastMonth': {
      const d = new Date(startOfDay(now))
      const start = new Date(d.getFullYear(), d.getMonth() - 1, 1)
      return { start: start.getTime(), endExclusive: startOfMonth(now) }
    }
    case 'thisYear': {
      const year = new Date(now).getFullYear()
      return {
        start: new Date(year, 0, 1).getTime(),
        endExclusive: new Date(year + 1, 0, 1).getTime(),
      }
    }
    case 'lastYear': {
      const year = new Date(now).getFullYear()
      return {
        start: new Date(year - 1, 0, 1).getTime(),
        endExclusive: new Date(year, 0, 1).getTime(),
      }
    }
  }
}

export function getSearchDateRangeStart(range: SearchDateRange, now?: number): number | null {
  return searchDateBounds(range, now).start
}

// 未设上限的范围仍包含未来时间戳。
function createdInRange(at: number, { start, endExclusive }: SearchDateBounds): boolean {
  return (
    (start === null || at >= start) &&
    (endExclusive === undefined || at < endExclusive)
  )
}

export function matchesDateRange(entry: Entry, range: SearchDateRange, now?: number): boolean {
  return createdInRange(entry.createdAt, searchDateBounds(range, now))
}

/** 记录用创建时间，备注用所属本地日的零点。自选日期独占日期条件。 */
function searchDateMatcher(filters: SearchFilters & { now?: number }) {
  const { dateRange = 'all', dayKey: exactDay, customRange, now } = filters
  if (customRange !== undefined) {
    if (!isValidDayRange(customRange)) return null
    return (at: number) => isInDayRange(at, customRange)
  }
  if (exactDay !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(exactDay)) return null
  const bounds = searchDateBounds(dateRange, now)
  // 旧筛选可能同时保存了预设和精确日，继续取交集。
  return (at: number) => createdInRange(at, bounds) && (exactDay === undefined || dayKey(at) === exactDay)
}

export function hasActiveFilters(filters: SearchFilters): boolean {
  const { query, dateRange = 'all', dayKey: exactDay, pinnedOnly, untaggedOnly } = filters
  return (
    pinnedOnly ||
    untaggedOnly ||
    query.trim().length > 0 ||
    Boolean(filters.excludeQuery?.trim()) ||
    selectedSearchTags(filters).length > 0 ||
    dateRange !== 'all' ||
    exactDay !== undefined ||
    filters.customRange !== undefined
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

/** 只在单行备注正文里查找，不走记录的标签匹配分支。 */
export function matchingDayNotes(
  notes: readonly DayNote[],
  filters: SearchFilters & { now?: number },
): ReadonlyMap<string, DayNote> {
  const matches = new Map<string, DayNote>()
  const query = filters.query.trim().toLowerCase()
  if (!query || filters.pinnedOnly || filters.untaggedOnly || selectedSearchTags(filters).length) return matches
  const matchesDate = searchDateMatcher(filters)
  if (!matchesDate) return matches
  const exclude = filters.excludeQuery?.trim().toLowerCase()
  for (const [day, note] of indexDayNotes(notes)) {
    const text = singleLineNote(note).toLowerCase()
    if (!text.includes(query) || (exclude && text.includes(exclude))) continue
    const at = parseLocalDay(day)
    if (at !== null && matchesDate(at)) matches.set(day, note)
  }
  return matches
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
  const { query, pinnedOnly, untaggedOnly } = filters
  const matchesDate = searchDateMatcher(filters)
  if (!matchesDate) return []
  const tags = selectedSearchTags(filters)
  const excludeQuery = filters.excludeQuery?.trim()

  function matchesTags(entry: Entry): boolean {
    if (untaggedOnly) return entry.tags.length === 0
    if (!tags.length) return true
    return filters.tagMatchMode === 'all'
      ? tags.every((tag) => entry.tags.includes(tag))
      : tags.some((tag) => entry.tags.includes(tag))
  }
  return entries.filter(
    (e) =>
      (!pinnedOnly || isEntryPinned(e)) &&
      matchesDate(e.createdAt) &&
      matchesTags(e) &&
      matchesQuery(e, query) &&
      (!excludeQuery || !matchesQuery(e, excludeQuery)),
  )
}
