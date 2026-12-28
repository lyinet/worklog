import type { DayGroup, Entry, ReviewOrder } from './types'
import { dayKey, formatDayLabel, parseLocalDay, relativeDayLabel } from './time'

/** 保留输入顺序。备注命中日可以没有可见记录，同一天只建一个桶。 */
export function bucketEntriesByDay(
  entries: readonly Entry[],
  extraDays: Iterable<string> = [],
): Map<string, Entry[]> {
  const buckets = new Map<string, Entry[]>()
  for (const key of extraDays) buckets.set(key, [])
  for (const entry of entries) {
    const key = dayKey(entry.createdAt)
    const bucket = buckets.get(key)
    if (bucket) bucket.push(entry)
    else buckets.set(key, [entry])
  }
  return buckets
}

/** 按本地日分组，默认日期和日内记录都从新到旧。 */
export function groupByDay(
  entries: readonly Entry[],
  now = Date.now(),
  order: ReviewOrder = 'newest',
  extraDays?: Iterable<string>,
): DayGroup<Entry>[] {
  const buckets = bucketEntriesByDay(entries, extraDays)
  const groups = [...buckets.entries()]
    .map(([key, list]) => {
      const sorted = [...list].sort((a, b) => b.createdAt - a.createdAt)
      const at = sorted[0]?.createdAt ?? parseLocalDay(key)
      if (at === null) throw new Error('invalid local day')
      return {
        key,
        label: formatDayLabel(at),
        relative: relativeDayLabel(at, now),
        entries: sorted,
        at,
      }
    })
    .sort((a, b) => b.at - a.at)
    .map(({ at: _at, ...group }) => group)

  // 默认稳定排序保留同一时刻的输入顺序。反转排序结果，让并列项也严格反向。
  if (order === 'oldest') {
    groups.reverse()
    for (const group of groups) group.entries.reverse()
  }
  return groups
}
