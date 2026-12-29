import type { DayGroup, DayNote, DayRange, Entry, ReviewOrder } from './types'
import { formatNoteParagraph, indexDayNotes, type NoteFormatOptions } from './dayNotes'
import { selectedSearchTags, type SearchDateRange, type SearchFilters } from './search'
import { groupByDay } from './grouping'
import { normalizeTag } from './tags'
import { dayKey, formatClock, isInDayRange, isValidDayRange, startOfDay } from './time'

export type SummaryPreset =
  | 'thisWeek'
  | 'lastWeek'
  | 'recent7'
  | 'thisMonth'
  | 'lastMonth'
  | 'thisYear'
  | 'lastYear'

export type SummaryRange = DayRange

export interface SummaryTagOption {
  tag: string
  count: number
}

export interface SummaryTagGroup {
  tag: string | null
  entries: Entry[]
}

export type SummaryTagMatchMode = 'any' | 'all'

export interface SummaryFilterOptions {
  tag?: string | null
  tags?: readonly string[]
  tagMatchMode?: SummaryTagMatchMode
}

export interface WorkSummary {
  range: SummaryRange
  rangeLabel: string
  filterTag: string | null
  filterTags: string[]
  tagMatchMode: SummaryTagMatchMode
  total: number
  activeDays: number
  tags: SummaryTagGroup[]
  timeline: DayGroup<Entry>[]
}

export function summaryRange(preset: SummaryPreset, now = Date.now()): SummaryRange {
  const today = new Date(startOfDay(now))
  const year = today.getFullYear()
  const month = today.getMonth()
  const date = today.getDate()
  const monday = date - (today.getDay() + 6) % 7
  let start: Date
  let end: Date

  switch (preset) {
    case 'thisWeek':
      start = new Date(year, month, monday)
      end = new Date(year, month, monday + 6)
      break
    case 'lastWeek':
      start = new Date(year, month, monday - 7)
      end = new Date(year, month, monday - 1)
      break
    case 'recent7':
      start = new Date(year, month, date - 6)
      end = today
      break
    case 'thisMonth':
      start = new Date(year, month, 1)
      end = new Date(year, month + 1, 0)
      break
    case 'lastMonth':
      start = new Date(year, month - 1, 1)
      end = new Date(year, month, 0)
      break
    case 'thisYear':
      start = new Date(year, 0, 1)
      end = new Date(year, 11, 31)
      break
    case 'lastYear':
      start = new Date(year - 1, 0, 1)
      end = new Date(year - 1, 11, 31)
      break
  }

  return { start: dayKey(start.getTime()), end: dayKey(end.getTime()) }
}

export function isSummaryRangeValid(range: SummaryRange): boolean {
  return isValidDayRange(range)
}

export function normalizeSummaryTag(raw: string): string {
  return normalizeTag(raw.replace(/^[\s#]+/, ''))
}

export function selectedSummaryTags(options?: Pick<SummaryFilterOptions, 'tag' | 'tags'>): string[] {
  const rawTags = options?.tags === undefined ? [options?.tag ?? ''] : options.tags
  return [...new Set(rawTags.map(normalizeSummaryTag).filter(Boolean))]
}

export function reconcileSummaryTags(selected: string[], available: readonly SummaryTagOption[]): string[] {
  if (selected.every((tag) => available.some((option) => option.tag === tag))) return selected
  const availableTags = new Set(available.map(({ tag }) => tag))
  return selected.filter((tag) => availableTags.has(tag))
}

export function toggleSummaryTag(selected: readonly string[], rawTag: string): string[] {
  const tag = normalizeSummaryTag(rawTag)
  if (!tag) return [...selected]
  return selected.includes(tag)
    ? selected.filter((item) => item !== tag)
    : [...selected, tag]
}

export function clearSummaryTags(): string[] {
  return []
}

export function summaryTagFilterLabel(
  selected: readonly string[],
  tagMatchMode: SummaryTagMatchMode = 'any',
): string {
  const tags = selectedSummaryTags({ tags: selected }).map((tag) => '#' + tag)
  if (tags.length === 0) return ''
  if (tags.length === 1) return tags[0]!
  return tagMatchMode === 'all'
    ? `${tags.join(' + ')}（满足全部）`
    : `${tags.join(' / ')}（满足任意）`
}

function summaryTags(entry: Entry): Set<string> {
  return new Set(entry.tags.map(normalizeSummaryTag).filter(Boolean))
}

export function collectSummaryTags(entries: readonly Entry[], range: SummaryRange): SummaryTagOption[] {
  if (!isSummaryRangeValid(range)) return []

  const counts = new Map<string, number>()
  for (const entry of entries) {
    if (!isInDayRange(entry.createdAt, range)) continue
    for (const tag of summaryTags(entry)) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1)
    }
  }
  return [...counts]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
}

export function createSummary(
  entries: readonly Entry[],
  range: SummaryRange,
  options?: SummaryFilterOptions,
): WorkSummary {
  if (!isSummaryRangeValid(range)) throw new Error('请选择有效的日期范围')

  const filterTags = selectedSummaryTags(options)
  const filterTag = filterTags.length === 1 ? filterTags[0]! : null
  const tagMatchMode: SummaryTagMatchMode = filterTags.length >= 2 && options?.tagMatchMode === 'all'
    ? 'all'
    : 'any'
  const selected: Entry[] = []
  const buckets = new Map<string | null, Entry[]>()
  for (const entry of entries) {
    if (!isInDayRange(entry.createdAt, range)) continue
    const tags = summaryTags(entry)
    if (
      filterTags.length > 0 &&
      (tagMatchMode === 'all'
        ? !filterTags.every((tag) => tags.has(tag))
        : !filterTags.some((tag) => tags.has(tag)))
    ) continue
    selected.push(entry)
    for (const tag of tags.size ? tags : [null]) {
      const bucket = buckets.get(tag)
      if (bucket) bucket.push(entry)
      else buckets.set(tag, [entry])
    }
  }

  const tags = [...buckets.entries()]
    .map(([tag, list]) => ({ tag, entries: list.sort((a, b) => a.createdAt - b.createdAt) }))
    .sort((first, second) => second.entries.length - first.entries.length
      || (first.tag ?? '未分类').localeCompare(second.tag ?? '未分类'))
  const timeline = groupByDay(selected, new Date(range.end + 'T00:00:00').getTime())
    .reverse()
    .map((group) => ({ ...group, entries: [...group.entries].reverse() }))

  return {
    range: { ...range },
    rangeLabel: range.start + ' ~ ' + range.end,
    filterTag,
    filterTags,
    tagMatchMode,
    total: selected.length,
    activeDays: timeline.length,
    tags,
    timeline,
  }
}

export function summaryBody(text: string): string {
  return text.trim() ? text : text + '（无正文）'
}

function timedBody(entry: Entry, text = entry.text): string {
  const body = summaryBody(text).replace(/(\r\n?|\n)/g, '$1  ')
  return formatClock(entry.createdAt) + ' ' + body
}

export function dayToMarkdown(group: DayGroup<Entry>, note?: DayNote, options?: NoteFormatOptions): string {
  return formatDay(group, 'markdown', note, options)
}

export function dayToPlainText(group: DayGroup<Entry>, note?: DayNote, options?: NoteFormatOptions): string {
  return formatDay(group, 'plain', note, options)
}

function formatDay(
  group: DayGroup<Entry>,
  format: 'markdown' | 'plain',
  note?: DayNote,
  options?: NoteFormatOptions,
): string {
  const markdown = format === 'markdown'
  const lines = [(markdown ? '# ' : '') + '工作日报 · ' + group.label, '']
  if (note?.day === group.key) lines.push(formatNoteParagraph(note, options), '')
  if (!group.entries.length) lines.push('当天没有记录。')
  for (const entry of [...group.entries].sort((a, b) => a.createdAt - b.createdAt)) {
    // 周报沿用原始空白，日报的纯空白条目只显示提示。
    const text = entry.text.trim() ? entry.text : ''
    lines.push(markdown
      ? '- ' + timedBody(entry, text)
      : formatClock(entry.createdAt) + ' ' + summaryBody(text))
  }
  return lines.join('\n') + '\n'
}

const RANGE_LABELS: Record<Exclude<SearchDateRange, 'all'>, string> = {
  today: '今天',
  yesterday: '昨天',
  recent7: '最近 7 天',
  lastWeek: '上周',
  thisWeek: '本周',
  thisMonth: '本月',
  lastMonth: '上月',
  thisYear: '今年',
  lastYear: '去年',
}

export function describeSearchConditions(filters: SearchFilters): string | null {
  const { query, dateRange = 'all', dayKey: exactDay, customRange, pinnedOnly, untaggedOnly } = filters
  const excludeQuery = filters.excludeQuery?.trim()
  const tags = selectedSearchTags(filters).map((tag) => '#' + tag)
  const conditions: string[] = []
  if (query.trim()) conditions.push('关键词 ' + JSON.stringify(query.trim()))
  if (excludeQuery) conditions.push('排除：' + excludeQuery)
  if (tags.length > 1) {
    conditions.push(
      filters.tagMatchMode === 'all'
        ? `${tags.join(' + ')}（满足全部）`
        : `${tags.join(' / ')}（满足任意）`,
    )
  } else if (tags[0]) {
    conditions.push(tags[0])
  }
  if (customRange !== undefined) {
    conditions.push(isValidDayRange(customRange) ? `${customRange.start} ~ ${customRange.end}` : '自选日期（无效）')
  } else {
    if (dateRange !== 'all') conditions.push(RANGE_LABELS[dateRange])
    if (exactDay !== undefined) conditions.push(exactDay)
  }
  if (pinnedOnly) conditions.push('仅看置顶')
  if (untaggedOnly) conditions.push('无标签')
  return conditions.length ? conditions.join(' · ') : null
}

export function describeSearchFilters(filters: SearchFilters, count: number): string | null {
  const conditions = describeSearchConditions(filters)
  return conditions === null ? null : `筛选：${conditions} · 共 ${count} 条`
}

type SearchResultsFormat = 'markdown' | 'plain'

/** 由调用方提供可见记录和命中备注，筛选条件仅用于说明。 */
function formatSearchResults(
  entries: readonly Entry[],
  filters: SearchFilters | undefined,
  format: SearchResultsFormat,
  order: ReviewOrder = 'newest',
  matchedNotes?: ReadonlyMap<string, DayNote>,
  dayNotes?: readonly DayNote[],
  options?: NoteFormatOptions,
): string {
  if (!entries.length && !matchedNotes?.size) return ''

  const markdown = format === 'markdown'
  const lines: string[] = []
  if (filters) {
    const description = describeSearchFilters(filters, entries.length)
    if (description) lines.push(description, '')
  }

  // 复制只传命中备注。文件导出还传入全部备注，保留每个记录日的备注。
  const exportNotes = dayNotes && indexDayNotes(dayNotes)
  for (const group of groupByDay(entries, undefined, order, matchedNotes?.keys())) {
    lines.push(markdown ? '## ' + group.key : group.key)
    if (markdown) lines.push('')
    const note = exportNotes?.get(group.key) ?? matchedNotes?.get(group.key)
    if (note) {
      lines.push(formatNoteParagraph(note, options))
      if (markdown && group.entries.length) lines.push('')
    }
    for (const entry of group.entries) {
      const timed = markdown
        ? timedBody(entry)
        : formatClock(entry.createdAt) + ' ' + summaryBody(entry.text)
      lines.push(markdown ? '- ' + timed : timed)
    }
    lines.push('')
  }
  return lines.join('\n')
}

export function formatSearchResultsMarkdown(
  entries: readonly Entry[],
  filters?: SearchFilters,
  order?: ReviewOrder,
  matchedNotes?: ReadonlyMap<string, DayNote>,
  options?: NoteFormatOptions,
): string {
  return formatSearchResults(entries, filters, 'markdown', order, matchedNotes, undefined, options)
}

export function formatSearchResultsPlainText(
  entries: readonly Entry[],
  filters?: SearchFilters,
  order?: ReviewOrder,
  dayNotes?: readonly DayNote[],
  matchedNotes?: ReadonlyMap<string, DayNote>,
  options?: NoteFormatOptions,
): string {
  return formatSearchResults(entries, filters, 'plain', order, matchedNotes, dayNotes, options)
}

export function formatSelectedEntriesMarkdown(entries: readonly Entry[]): string {
  if (!entries.length) return ''
  return `# 所选记录 · 共 ${entries.length} 条\n\n${formatSearchResultsMarkdown(entries)}`
}

export function formatSelectedEntriesPlainText(entries: readonly Entry[]): string {
  if (!entries.length) return ''
  return `所选记录 · 共 ${entries.length} 条\n\n${formatSearchResultsPlainText(entries)}`
}

export function summaryStatsLine(summary: WorkSummary): string {
  const filterLabel = summaryTagFilterLabel(summary.filterTags, summary.tagMatchMode)
  const filter = filterLabel ? ' · 筛选 ' + filterLabel : ''
  return `共 ${summary.total} 条记录 · 有记录 ${summary.activeDays} 天${filter}`
}

export function summaryToMarkdown(
  summary: WorkSummary, dayNotes?: readonly DayNote[], options?: NoteFormatOptions,
): string {
  return formatSummary(summary, 'markdown', dayNotes, options)
}

export function summaryToPlainText(
  summary: WorkSummary, dayNotes?: readonly DayNote[], options?: NoteFormatOptions,
): string {
  return formatSummary(summary, 'plain', dayNotes, options)
}

function formatSummary(
  summary: WorkSummary,
  format: 'markdown' | 'plain',
  dayNotes?: readonly DayNote[],
  options?: NoteFormatOptions,
): string {
  const markdown = format === 'markdown'
  const lines: string[] = []

  function addHeading(level: number, title: string) {
    if (markdown) lines.push('#'.repeat(level) + ' ' + title, '')
    else lines.push(title)
  }

  function addEntries(entries: readonly Entry[], includeDate: boolean) {
    for (const entry of entries) {
      const date = includeDate ? dayKey(entry.createdAt) + ' ' : ''
      lines.push(markdown
        ? '- ' + date + timedBody(entry)
        : date + formatClock(entry.createdAt) + ' ' + summaryBody(entry.text))
    }
    lines.push('')
  }

  addHeading(1, '工作周报 · ' + summary.rangeLabel)
  lines.push(summaryStatsLine(summary), '')
  if (summary.total === 0) {
    lines.push('这段时间没有记录。', '')
  } else {
    for (const group of summary.tags) {
      addHeading(2, group.tag === null ? '未分类' : '#' + group.tag)
      addEntries(group.entries, true)
    }

    addHeading(2, '时间线')
    const notesByDay = dayNotes && indexDayNotes(dayNotes)
    for (const day of summary.timeline) {
      addHeading(3, day.label)
      const note = notesByDay?.get(day.key)
      if (note?.text.trim()) {
        lines.push(formatNoteParagraph(note, options))
        if (markdown) lines.push('')
      }
      addEntries(day.entries, false)
    }
  }

  if (!markdown) lines.pop()
  return lines.join('\n')
}
