import { importSummary, latestEntriesById, mergeEntries, type ParsedBackup } from './import'
import { pendingIdSet, type PendingIds } from './removal'
import type { BackupDiff, Entry } from './types'

const SAMPLE_LIMIT = 3

/** 预览和确认共用同一套合并、排除和计数规则。确认时用最新的全量记录重新计算。 */
export function planBackup(existing: readonly Entry[], parsed: ParsedBackup, pendingIds: PendingIds) {
  const hidden = pendingIdSet(pendingIds)
  for (const entry of existing) {
    if (entry.deleteAfter !== undefined) hidden.add(entry.id)
  }

  const merged = mergeEntries(existing, parsed.entries)
  // 一旦某个 id 在备份中胜出，之后只能被另一条更新的备份记录取代。
  // 因此按 winners 从最终合并结果中取出的，正是原先按备份对象引用筛出的记录。
  const writes = merged.merged.filter((entry) => merged.winners.has(entry.id) && !hidden.has(entry.id))
  return { writes, hidden, summary: importSummary(parsed, merged, hidden) }
}

export function backupDiff(
  existing: readonly Entry[],
  parsed: ParsedBackup,
  pendingIds: PendingIds,
): BackupDiff {
  const { writes, hidden, summary } = planBackup(existing, parsed, pendingIds)
  const localById = latestEntriesById(existing)
  const backupIds = new Set(parsed.entries.map((entry) => entry.id))

  let localOnly = 0
  for (const id of localById.keys()) {
    if (!hidden.has(id) && !backupIds.has(id)) localOnly++
  }
  let blocked = 0
  for (const id of backupIds) {
    if (hidden.has(id)) blocked++
  }

  const addedSamples: BackupDiff['addedSamples'] = []
  const updatedSamples: BackupDiff['updatedSamples'] = []
  for (const incoming of writes) {
    const local = localById.get(incoming.id)
    if (local) {
      if (updatedSamples.length < SAMPLE_LIMIT) updatedSamples.push({ local, incoming })
    } else if (addedSamples.length < SAMPLE_LIMIT) {
      addedSamples.push(incoming)
    }
  }

  // 有效 id 分为新增、更新、受删除保护和无变化。保护优先于新旧比较，
  // 每个 id 只占一类，其余同 id 行单独计为重复。
  return {
    ...summary,
    unchanged: backupIds.size - summary.added - summary.updated - blocked,
    localOnly,
    blocked,
    invalid: parsed.invalid,
    duplicates: parsed.entries.length - backupIds.size,
    addedSamples,
    updatedSamples,
  }
}
