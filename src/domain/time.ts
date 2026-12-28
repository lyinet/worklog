import type { DayRange } from './types'

const DAY_MS = 24 * 60 * 60 * 1000
const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const

function pad(n: number): string {
  return n < 10 ? `0${n}` : String(n)
}

/** Local calendar day key, `YYYY-MM-DD`. Never use toISOString for this. */
export function dayKey(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function parseLocalDay(value: unknown): number | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  // 用本地日键回读，拒绝 2 月 30 日等会被 Date 自动进位的日期。
  const ms = new Date(value + 'T00:00:00').getTime()
  return Number.isFinite(ms) && dayKey(ms) === value ? ms : null
}

export function isLocalDay(value: unknown): value is string {
  return parseLocalDay(value) !== null
}

export function isValidDayRange(range: unknown): range is DayRange {
  if (!range || typeof range !== 'object' || !('start' in range) || !('end' in range)) return false
  return isLocalDay(range.start) && isLocalDay(range.end) && range.start <= range.end
}

/** 调用方先校验一次区间，再逐条比对本地日键。 */
export function isInDayRange(ms: number, range: DayRange): boolean {
  const key = dayKey(ms)
  return key >= range.start && key <= range.end
}

/** Epoch ms of local midnight for the given moment. */
export function startOfDay(ms: number): number {
  const d = new Date(ms)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

export function startOfWeek(ms: number, weekStartsOn = 1): number {
  const d = new Date(ms)
  const diff = (d.getDay() - weekStartsOn + 7) % 7
  // 按本地日历回退，跨夏令时的一天可能只有 23 小时或长达 25 小时。
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - diff).getTime()
}

export function startOfMonth(ms: number): number {
  const d = new Date(ms)
  return new Date(d.getFullYear(), d.getMonth(), 1, 0, 0, 0, 0).getTime()
}

export function isSameDay(a: number, b: number): boolean {
  return dayKey(a) === dayKey(b)
}

/** `09:05` — 24h, no locale surprises. */
export function formatClock(ms: number): string {
  const d = new Date(ms)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function formatLocalDateTime(ms: number): string {
  return `${dayKey(ms)}T${formatClock(ms)}`
}

/** 无时区后缀的日期时间按本地时间解析，回读校验可拦住自动进位和夏令时跳过的分钟。 */
export function parseLocalDateTime(value: string): number | null {
  const ms = new Date(value).getTime()
  return Number.isFinite(ms) && formatLocalDateTime(ms) === value ? ms : null
}

/** `10月8日 周三` */
export function formatDayLabel(ms: number): string {
  const d = new Date(ms)
  return `${d.getMonth() + 1}月${d.getDate()}日 ${WEEKDAYS[d.getDay()]}`
}

/** Only meaningful for the most recent days, which is where the eye goes first. */
export function relativeDayLabel(ms: number, now = Date.now()): string | null {
  const diffDays = Math.round((startOfDay(now) - startOfDay(ms)) / DAY_MS)
  if (diffDays === 0) return '今天'
  if (diffDays === 1) return '昨天'
  if (diffDays === 2) return '前天'
  return null
}

/** Coarse duration for the "已记录 N 天" stat line. */
export function daysBetween(a: number, b: number): number {
  return Math.round((startOfDay(b) - startOfDay(a)) / DAY_MS)
}
