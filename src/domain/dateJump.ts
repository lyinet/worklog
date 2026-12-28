import { singleLineNote } from './dayNotes'
import type { DayGroup, DayNote, Entry } from './types'

/** Map 保留日期首次出现的顺序，让跳转列表与当前可见分组一致。 */
export function getAvailableDays(groups: readonly DayGroup<Entry>[]) {
  const counts = new Map<string, number>()
  for (const { key, entries } of groups) {
    if (!entries.length || !isValidDayKey(key)) continue
    counts.set(key, (counts.get(key) ?? 0) + entries.length)
  }
  return [...counts].map(([dayKey, count]) => ({ dayKey, count }))
}

/** 只筛选列表行，日期输入始终使用完整的可跳转日期。 */
export function getDayJumpRows(
  days: readonly { dayKey: string; count: number }[],
  notes: ReadonlyMap<string, DayNote> | undefined,
  query: string,
) {
  const keyword = query.trim().toLowerCase()
  return days.flatMap(day => {
    const note = notes?.get(day.dayKey)
    const preview = note ? singleLineNote(note).trim() : ''
    if (keyword && !preview.toLowerCase().includes(keyword)) return []
    return [{ ...day, preview }]
  })
}

// 已经是本地日历日。用 UTC 零点作比较坐标，避免夏令时影响两天之间的距离。
function calendarTime(value: unknown): number | null {
  if (typeof value !== 'string') return null
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2]) - 1
  const day = Number(match[3])
  if (year === 0) return null

  const date = new Date(0)
  const time = date.setUTCFullYear(year, month, day)
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month || date.getUTCDate() !== day) {
    return null
  }
  return time
}

export function isValidDayKey(value: unknown): boolean {
  return calendarTime(value) !== null
}

export function resolveNearestDayKey(targetDayKey: string, availableDayKeys: readonly string[]) {
  const target = calendarTime(targetDayKey)
  if (target === null) return null
  if (availableDayKeys.includes(targetDayKey)) return { dayKey: targetDayKey, exact: true }

  let nearest: string | null = null
  let distance = Infinity
  for (const key of availableDayKeys) {
    const time = calendarTime(key)
    if (time === null) continue
    const diff = Math.abs(time - target)
    if (diff < distance || (diff === distance && time > target)) {
      nearest = key
      distance = diff
    }
  }
  return nearest === null ? null : { dayKey: nearest, exact: false }
}
