import type { DayNote, Entry } from '../domain/types'
import { dayNoteFields, formatNoteParagraph, indexDayNotes, type NoteFormatOptions } from './dayNotes'
import { formatClock, dayKey } from '../domain/time'
import { stripTags } from '../domain/tags'
import { filterPresetFields, type FilterPreset } from './filterPresets'
import { bucketEntriesByDay } from './grouping'
import { snippetFields, type Snippet } from './snippets'
import { matchingDayNotes, type SearchFilters } from './search'
import {
  describeSearchFilters,
  formatSearchResultsPlainText,
  selectedSummaryTags,
  summaryBody,
  type SummaryTagGroup,
} from './summary'

function compareStrings(a: string, b: string): number {
  return a === b ? 0 : a < b ? -1 : 1
}

// 备份恢复保留原始标签。分节和 Markdown 行尾都沿用周报的规范化、去重规则。
function exportTags(entry: Entry): string[] {
  return selectedSummaryTags({ tags: entry.tags })
}

/** 先排好记录顺序，再按标签分发，保证同一条记录在各小节中的排序规则一致。 */
export function groupByTag(entries: readonly Entry[]): SummaryTagGroup[] {
  const ordered = [...entries].sort((a, b) => a.createdAt - b.createdAt || compareStrings(a.id, b.id))
  const byTag = new Map<string, Entry[]>()
  const untagged: Entry[] = []
  for (const entry of ordered) {
    const tags = exportTags(entry)
    if (!tags.length) {
      untagged.push(entry)
      continue
    }
    for (const tag of tags) {
      const bucket = byTag.get(tag)
      if (bucket) bucket.push(entry)
      else byTag.set(tag, [entry])
    }
  }

  const groups: SummaryTagGroup[] = [...byTag]
    .sort(([a, first], [b, second]) => second.length - first.length || compareStrings(a, b))
    .map(([tag, list]) => ({ tag, entries: list }))
  if (untagged.length) groups.push({ tag: null, entries: untagged })
  return groups
}

function markdownText(entry: Entry, tags = entry.tags): string {
  const suffix = tags.length ? ` ${tags.map((tag) => `#${tag}`).join(' ')}` : ''
  return (stripTags(entry.text) || entry.text) + suffix
}

export interface FilteredExportOptions extends NoteFormatOptions {
  matchedNotes?: ReadonlyMap<string, DayNote>
}

function markdownBody(
  entries: readonly Entry[],
  dayNotes: readonly DayNote[] = [],
  options: FilteredExportOptions = {},
) {
  // 命中日补齐日期，已有记录的日期仍导出当天的完整备注。
  const { matchedNotes } = options
  const notes = indexDayNotes(dayNotes)
  const byDay = bucketEntriesByDay(entries, matchedNotes?.keys())
  const days = [...byDay.entries()].sort(([a], [b]) => (a < b ? 1 : -1))
  const lines: string[] = []

  for (const [key, list] of days) {
    lines.push(`## ${key}`, '')
    const note = notes.get(key) ?? matchedNotes?.get(key)
    if (note) {
      lines.push(formatNoteParagraph(note, options))
      if (list.length) lines.push('')
    }
    for (const entry of [...list].sort((a, b) => a.createdAt - b.createdAt)) {
      lines.push(`- ${formatClock(entry.createdAt)} ${markdownText(entry)}`)
    }
    lines.push('')
  }

  return { lines, endsWithNote: days.at(-1)?.[1].length === 0 }
}

function tagBody(entries: readonly Entry[], format: 'markdown' | 'plain'): string[] {
  const sections: string[] = []
  const markdown = format === 'markdown'
  for (const group of groupByTag(entries)) {
    const title = group.tag === null ? '无标签' : '#' + group.tag
    const lines = markdown ? ['## ' + title, ''] : [title]
    for (const entry of group.entries) {
      const time = `${dayKey(entry.createdAt)} ${formatClock(entry.createdAt)}`
      lines.push(markdown
        ? `- ${time} ${markdownText(entry, exportTags(entry))}`
        : `${time} ${summaryBody(entry.text)}`)
    }
    // 小节末条正文可能自带换行，分节和文件结尾统一由导出格式控制。
    sections.push(lines.join('\n').replace(/[\r\n]+$/, ''), '')
  }
  return sections
}

function formatMarkdown(
  entries: readonly Entry[],
  grouping: 'day' | 'tag',
  filters?: SearchFilters,
  dayNotes?: readonly DayNote[],
  options?: FilteredExportOptions,
): string {
  const heading = filters
    ? ['# 工作记录（筛选结果）', describeSearchFilters(filters, entries.length) ?? `筛选：共 ${entries.length} 条`]
    : ['# 工作记录']
  const { lines, endsWithNote } = grouping === 'tag'
    ? { lines: tagBody(entries, 'markdown'), endsWithNote: false }
    : markdownBody(entries, dayNotes, options)
  const content = [...heading, '', ...lines].join('\n')
  // 分组已带末尾换行。仅合并文件末尾的换行，保留备注的行尾空格和内部空行。
  if (options?.preserveLineBreaks && endsWithNote) return content.replace(/\n+$/, '\n')
  return content.trimEnd() + '\n'
}

export function toMarkdown(
  entries: readonly Entry[],
  dayNotes?: readonly DayNote[],
  { preserveLineBreaks }: NoteFormatOptions = {},
): string {
  return formatMarkdown(entries, 'day', undefined, dayNotes, { preserveLineBreaks })
}

export function toFilteredMarkdown(
  entries: readonly Entry[],
  filters: SearchFilters,
  dayNotes: readonly DayNote[] = [],
  { matchedNotes = matchingDayNotes(dayNotes, filters), preserveLineBreaks }: FilteredExportOptions = {},
): string {
  return formatMarkdown(entries, 'day', filters, dayNotes, { matchedNotes, preserveLineBreaks })
}

export function toMarkdownByTag(entries: readonly Entry[]): string {
  return formatMarkdown(entries, 'tag')
}

export function toFilteredMarkdownByTag(entries: readonly Entry[], filters: SearchFilters): string {
  return formatMarkdown(entries, 'tag', filters)
}

export function toPlainText(
  entries: readonly Entry[],
  dayNotes?: readonly DayNote[],
  { preserveLineBreaks }: NoteFormatOptions = {},
): string {
  return formatSearchResultsPlainText(entries, undefined, 'newest', dayNotes, undefined, { preserveLineBreaks })
}

export function toFilteredPlainText(
  entries: readonly Entry[],
  filters: SearchFilters,
  dayNotes: readonly DayNote[] = [],
  { matchedNotes = matchingDayNotes(dayNotes, filters), preserveLineBreaks }: FilteredExportOptions = {},
): string {
  return formatSearchResultsPlainText(entries, filters, 'newest', dayNotes, matchedNotes, { preserveLineBreaks })
}

export function toPlainTextByTag(entries: readonly Entry[]): string {
  return tagBody(entries, 'plain').join('\n')
}

export function toFilteredPlainTextByTag(entries: readonly Entry[], filters: SearchFilters): string {
  if (!entries.length) return ''
  const description = describeSearchFilters(filters, entries.length)
  const body = toPlainTextByTag(entries)
  return description ? description + '\n\n' + body : body
}

export function toJSON(
  entries: readonly Entry[],
  snippets?: readonly Snippet[],
  filterPresets?: readonly FilterPreset[],
  dayNotes?: readonly DayNote[],
): string {
  return JSON.stringify({
    version: 1,
    exportedAt: new Date().toISOString(),
    entries,
    snippets: snippets?.map(snippetFields),
    filterPresets: filterPresets?.map(filterPresetFields),
    dayNotes: dayNotes?.map(dayNoteFields),
  }, null, 2)
}
