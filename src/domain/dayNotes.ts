import { findHighlightRanges, splitHighlightRanges } from './highlight'
import { dayKey, isLocalDay } from './time'
import type { DayGroup, DayNote, DayNoteLineFilter, DayRange, Entry, ReviewOrder } from './types'

const MAX_NOTE_LENGTH = 200

function tooLong(text: string): boolean {
  // 长文本先按 UTF-16 长度排除，避免为整段粘贴内容分配数组。
  return text.length > MAX_NOTE_LENGTH * 2 || [...text].length > MAX_NOTE_LENGTH
}

export function dayNoteFields({ day, text, updatedAt }: DayNote): DayNote {
  return { day, text, updatedAt }
}

export function storedDayNote(value: unknown): DayNote | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const { day, text, updatedAt } = value as Record<string, unknown>
  if (!isLocalDay(day) || typeof text !== 'string' ||
    typeof updatedAt !== 'number' || !Number.isFinite(updatedAt)) return null
  const trimmed = text.trim()
  return trimmed && !tooLong(trimmed) ? { day, text: trimmed, updatedAt } : null
}

/** 新增不允许用空文本删除备注，且要在询问是否替换前完成校验。 */
export function parseDayNoteInput(
  day: string,
  value: string,
  mode: 'add' | 'edit',
): { text: string } | { error: string } {
  if (!isLocalDay(day)) return { error: mode === 'add' ? '请选择有效日期。' : '日期无效。' }
  const text = value.trim()
  if (mode === 'add' && !text) return { error: '请输入备注。' }
  if (tooLong(text)) return { error: '备注最多 200 个字。' }
  return { text }
}

export function parseDayNoteCopyInput(sourceDay: string, targetDay: string, value: string) {
  if (sourceDay === targetDay) return { error: '目标日期不能与来源日期相同。' }
  return parseDayNoteInput(targetDay, value, 'add')
}

export function updateDayNote(
  notes: readonly DayNote[],
  day: string,
  value: string,
  updatedAt: number,
): { notes: DayNote[] } | { error: string } {
  const input = parseDayNoteInput(day, value, 'edit')
  if ('error' in input) return input
  if (!Number.isFinite(updatedAt)) return { error: '更新时间无效。' }
  const next = notes.filter(note => note.day !== day)
  if (input.text) next.push({ day, text: input.text, updatedAt })
  return { notes: next }
}

/** 撤销只补回原版本，同日已有备注时不比较更新时间。 */
export function restoreClearedDayNote(
  notes: readonly DayNote[],
  cleared: DayNote,
): { notes: DayNote[] } | { error: string } {
  if (notes.some(note => note.day === cleared.day && note.text.trim())) {
    return { error: '这一天已有备注，无法撤销' }
  }
  return updateDayNote(notes, cleared.day, cleared.text, cleared.updatedAt)
}

const lineBreaks = /[\r\n\u2028\u2029]+/g
const lineBreak = /\r\n|[\r\n\u2028\u2029]/

export function dayNoteLineCount(text: string): number {
  return text === '' ? 0 : text.split(lineBreak).length
}

export function singleLineNote(note: DayNote): string {
  return note.text.replace(lineBreaks, ' ')
}

export interface NoteFormatOptions {
  preserveLineBreaks?: boolean
}

/** 日期标题下的备注是独立段落，续行无需列表缩进。 */
export function formatNoteParagraph(note: DayNote, options?: NoteFormatOptions): string {
  const text = options?.preserveLineBreaks ? note.text.split(lineBreak).join('\n') : singleLineNote(note)
  return '备注：' + text
}

/** 沿用单行预览的命中范围，在原文中保留完整的换行。 */
export function splitDayNoteHighlight(note: DayNote, query: string) {
  const preview = singleLineNote(note)
  const ranges = findHighlightRanges(preview, query)
  if (!ranges.length || preview.length === note.text.length) {
    return splitHighlightRanges(note.text, ranges)
  }

  const breaks = [...note.text.matchAll(lineBreaks)]
  function originalIndex(index: number) {
    // 每跨过一个折叠空格，补回这一段换行少占的 UTF-16 长度。
    for (const run of breaks) {
      if (run.index >= index) break
      index += run[0].length - 1
    }
    return index
  }

  return splitHighlightRanges(note.text, ranges.map(({ start, end }) => ({
    start: originalIndex(start), end: originalIndex(end),
  })))
}

export function canExpandDayNote(text: string): boolean {
  const trimmed = text.trim()
  // 390px 屏宽下预览约有 270px，14px 字号约能放 19 个汉字。
  // 有内部换行就可展开，否则修剪后的原文即单行预览，超过 18 个 Unicode 码点视为可能截断。
  return /[\r\n\u2028\u2029]/.test(trimmed) || [...trimmed].length > 18
}

/** 同日只保留最新版本，时间相同取先出现的。 */
export function indexDayNotes(notes: readonly DayNote[]): Map<string, DayNote> {
  const byDay = new Map<string, DayNote>()
  for (const note of notes) {
    const current = byDay.get(note.day)
    if (!current || note.updatedAt > current.updatedAt) byDay.set(note.day, note)
  }
  return byDay
}

/** 用备注的本地日键列出全部日期。count 为 null 表示没有标题，0 表示备注命中的空分组。 */
export function getDayNoteRows(
  notes: readonly DayNote[],
  groups: readonly DayGroup<Entry>[],
  order: ReviewOrder = 'newest',
) {
  const counts = new Map<string, number>()
  for (const { key, entries } of groups) counts.set(key, entries.length)
  const rows = [...indexDayNotes(notes)].flatMap(([dayKey, note]) => {
    const preview = singleLineNote(note).trim()
    return preview ? [{ dayKey, text: note.text, preview, count: counts.get(dayKey) ?? null }] : []
  })
  rows.sort((a, b) => a.dayKey.localeCompare(b.dayKey))
  return order === 'newest' ? rows.reverse() : rows
}

/** 按本地日历取完整月份或年份，null 表示全部日期。 */
export function dayNotePresetRange(
  preset: 'all' | 'thisMonth' | 'lastMonth' | 'thisYear' | 'lastYear',
  now: number,
): DayRange | null {
  if (preset === 'all') return null
  const today = new Date(now)
  const year = today.getFullYear()
  const month = today.getMonth()
  const key = (y: number, m: number, d: number) => dayKey(new Date(y, m, d).getTime())
  switch (preset) {
    case 'thisMonth':
      return { start: key(year, month, 1), end: key(year, month + 1, 0) }
    case 'lastMonth':
      return { start: key(year, month - 1, 1), end: key(year, month, 0) }
    case 'thisYear':
      return { start: key(year, 0, 1), end: key(year, 11, 31) }
    case 'lastYear':
      return { start: key(year - 1, 0, 1), end: key(year - 1, 11, 31) }
  }
}

/** 日期、预览关键词和原文行数取交集，保留总览当前的排序。 */
export function filterDayNoteRows(
  rows: ReturnType<typeof getDayNoteRows>,
  query: string,
  range: DayRange | null = null,
  lineFilter: DayNoteLineFilter = 'all',
) {
  const keyword = query.trim().toLowerCase()
  if (!range && !keyword && lineFilter === 'all') return rows
  return rows.filter(row => {
    if (range && (row.dayKey < range.start || row.dayKey > range.end)) return false
    if (keyword && !row.preview.toLowerCase().includes(keyword)) return false
    if (lineFilter === 'all') return true
    const count = dayNoteLineCount(row.text)
    return lineFilter === 'single' ? count === 1 : count > 1
  })
}

type DayNoteExportRow = { dayKey: string; preview: string; text?: string }
type DayNoteExportOptions = NoteFormatOptions & {
  range?: DayRange | null
  query?: string
  lineFilter?: DayNoteLineFilter
  separateByNote?: boolean
}

function formatDayNoteRows(
  rows: readonly DayNoteExportRow[],
  title: string,
  prefix: string,
  { range, query = '', lineFilter = 'all', preserveLineBreaks = false, separateByNote = false }: DayNoteExportOptions = {},
): string {
  if (!rows.length) return ''
  const keyword = query.trim()
  const filters: string[] = []
  if (range) filters.push(`范围：${range.start} ~ ${range.end}`)
  if (keyword) filters.push(`查找：${keyword}`)
  if (lineFilter !== 'all') filters.push(lineFilter === 'single' ? '行数：单行' : '行数：多行')
  const description = filters.length ? `\n${filters.join('；')}` : ''
  // Markdown 续行与列表项内容对齐，空行也保留这两个空格。
  const continuation = prefix ? '\n  ' : '\n'
  const lines = rows.map(({ dayKey, preview, text }) => {
    if (separateByNote) {
      const content = (text ?? preview).split(lineBreak).join('\n')
      return `${dayKey}\n${content}`.replace(/\n+$/, '')
    }
    const content = preserveLineBreaks && text !== undefined
      ? text.split(lineBreak).join(continuation)
      : preview
    return `${prefix}${dayKey} ${content}`
  })
  return `${title}${description}\n\n${lines.join(separateByNote ? '\n\n' : '\n')}\n`
}

export function dayNotesMarkdown(rows: readonly DayNoteExportRow[], options?: DayNoteExportOptions): string {
  return formatDayNoteRows(rows, '# 每日备注', '- ', options)
}

export function dayNotesPlainText(rows: readonly DayNoteExportRow[], options?: DayNoteExportOptions): string {
  return formatDayNoteRows(rows, '每日备注', '', options)
}

export function dayNoteRowPlainText(row: { dayKey: string; text: string }): string {
  return `${row.dayKey}\n${row.text}`
}

export function mergeDayNotes(local: readonly DayNote[], incoming: readonly DayNote[]) {
  const byDay = indexDayNotes(local)
  const latest = indexDayNotes(incoming)
  let added = 0
  let updated = 0
  for (const [day, note] of latest) {
    const current = byDay.get(day)
    if (current && current.updatedAt >= note.updatedAt) continue
    byDay.set(day, note)
    if (current) updated++
    else added++
  }
  return {
    merged: [...byDay.values()],
    added,
    updated,
    unchanged: latest.size - added - updated,
    duplicates: incoming.length - latest.size,
  }
}
