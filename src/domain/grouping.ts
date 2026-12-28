import type { DayGroup, Entry, ReviewOrder } from './types'
import { dayKey, formatDayLabel, relativeDayLabel } from './time'

/** 按本地日分组，默认日期和日内记录都从新到旧。 */
export function groupByDay(
  entries: readonly Entry[],
  now = Date.now(),
  order: ReviewOrder = 'newest',
): DayGroup<Entry>[] {
  const buckets = new Map<string, Entry[]>()

  for (const entry of entries) {
    const key = dayKey(entry.createdAt)
    const bucket = buckets.get(key)
    if (bucket) bucket.push(entry)
    else buckets.set(key, [entry])
  }

  const groups = [...buckets.entries()]
    .map(([key, list]) => {
      const sorted = [...list].sort((a, b) => b.createdAt - a.createdAt)
      const first = sorted[0]
      if (!first) throw new Error('empty day bucket')
      return {
        key,
        label: formatDayLabel(first.createdAt),
        relative: relativeDayLabel(first.createdAt, now),
        entries: sorted,
        at: first.createdAt,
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
