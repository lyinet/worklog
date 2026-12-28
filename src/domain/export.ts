import type { Entry } from '../domain/types'
import { formatClock, dayKey } from '../domain/time'
import { stripTags } from '../domain/tags'
import { filterPresetFields, type FilterPreset } from './filterPresets'
import { snippetFields, type Snippet } from './snippets'
import type { SearchFilters } from './search'
import { describeSearchFilters, formatSearchResultsPlainText } from './summary'

function markdownBody(entries: readonly Entry[]): string[] {
  const byDay = new Map<string, Entry[]>()
  for (const entry of entries) {
    const key = dayKey(entry.createdAt)
    const bucket = byDay.get(key)
    if (bucket) bucket.push(entry)
    else byDay.set(key, [entry])
  }

  const days = [...byDay.entries()].sort(([a], [b]) => (a < b ? 1 : -1))
  const lines: string[] = []

  for (const [key, list] of days) {
    lines.push(`## ${key}`, '')
    for (const entry of [...list].sort((a, b) => a.createdAt - b.createdAt)) {
      const tags = entry.tags.length ? ` ${entry.tags.map((t) => `#${t}`).join(' ')}` : ''
      const body = stripTags(entry.text) || entry.text
      lines.push(`- ${formatClock(entry.createdAt)} ${body}${tags}`)
    }
    lines.push('')
  }

  return lines
}

/** Markdown by day, ready to paste into a report or a chat. */
export function toMarkdown(entries: readonly Entry[]): string {
  return ['# 工作记录', '', ...markdownBody(entries)].join('\n').trimEnd() + '\n'
}

export function toFilteredMarkdown(entries: readonly Entry[], filters: SearchFilters): string {
  const description = describeSearchFilters(filters, entries.length) ?? `筛选：共 ${entries.length} 条`
  return [
    '# 工作记录（筛选结果）',
    description,
    '',
    ...markdownBody(entries),
  ].join('\n').trimEnd() + '\n'
}

export function toPlainText(entries: readonly Entry[]): string {
  return formatSearchResultsPlainText(entries)
}

export function toFilteredPlainText(entries: readonly Entry[], filters: SearchFilters): string {
  return formatSearchResultsPlainText(entries, filters)
}

export function toJSON(
  entries: readonly Entry[],
  snippets?: readonly Snippet[],
  filterPresets?: readonly FilterPreset[],
): string {
  return JSON.stringify({
    version: 1,
    exportedAt: new Date().toISOString(),
    entries,
    snippets: snippets?.map(snippetFields),
    filterPresets: filterPresets?.map(filterPresetFields),
  }, null, 2)
}
