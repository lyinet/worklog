import type { FilterPreset } from './filterPresets'
import { latestEntriesById } from './import'
import type { Snippet } from './snippets'
import { pendingIdSet, type PendingIds } from './removal'
import type { DayNote, Entry } from './types'

export interface ImportUndoSnapshot {
  added: Entry[]
  updated: { before: Entry; after: Entry }[]
  snippets?: { before: Snippet[]; after: Snippet[] }
  filterPresets?: { before: FilterPreset[]; after: FilterPreset[] }
  dayNotes?: { before: DayNote[]; after: DayNote[] }
}

export interface ImportUndoResult {
  removed: number
  restored: number
  skippedModified: number
  keptEntryIds: string[]
  snippets?: 'restored' | 'skipped' | 'failed'
  filterPresets?: 'restored' | 'skipped' | 'failed'
  dayNotes?: 'restored' | 'skipped' | 'failed'
}

function copyEntry(entry: Entry): Entry {
  return { ...entry, tags: [...entry.tags] }
}

/** 只保存确认时实际写入的胜者，和库里的原记录、备份对象都不共享 tags。 */
export function snapshotImport(existing: readonly Entry[], writes: readonly Entry[]): ImportUndoSnapshot {
  const snapshot: ImportUndoSnapshot = { added: [], updated: [] }
  const byId = latestEntriesById(existing)
  for (const entry of writes) {
    const before = byId.get(entry.id)
    if (before) snapshot.updated.push({ before: copyEntry(before), after: copyEntry(entry) })
    else snapshot.added.push(copyEntry(entry))
  }
  return snapshot
}

function sameEntry(a: Entry, b: Entry): boolean {
  return a.id === b.id && a.text === b.text && a.createdAt === b.createdAt &&
    a.updatedAt === b.updatedAt && a.pinned === b.pinned && a.deleteAfter === b.deleteAfter &&
    Array.isArray(a.tags) && a.tags.length === b.tags.length && b.tags.every((tag, i) => tag === a.tags[i])
}

export function planImportUndo(
  current: readonly Entry[],
  snapshot: ImportUndoSnapshot,
  pendingIds: PendingIds = null,
) {
  const byId = latestEntriesById(current)
  const pending = pendingIdSet(pendingIds)
  function unchanged(after: Entry): boolean {
    const entry = byId.get(after.id)
    return !!entry && !pending.has(entry.id) && entry.deleteAfter === undefined && sameEntry(entry, after)
  }

  const deletes: string[] = []
  const writes: Entry[] = []
  const kept = new Set<string>()
  for (const entry of snapshot.added) {
    if (unchanged(entry)) deletes.push(entry.id)
    else kept.add(entry.id)
  }
  for (const { before, after } of snapshot.updated) {
    if (unchanged(after)) writes.push(copyEntry(before))
    else kept.add(after.id)
  }
  // 正常导入已按 id 去重。即使快照含同一 id 的多个版本，也只列出实际未撤回的记录。
  if (kept.size) {
    for (const id of deletes) kept.delete(id)
    for (const entry of writes) kept.delete(entry.id)
  }
  return { deletes, writes, skippedModified: kept.size, keptEntryIds: [...kept] }
}

/** 按快照逐层核对原始 JSON，数组顺序和额外字段都算变动。 */
function sameStoredValue(current: unknown, saved: unknown): boolean {
  if (current === saved) return true
  if (!current || typeof current !== 'object' || !saved || typeof saved !== 'object') return false
  if (Array.isArray(saved)) {
    return Array.isArray(current) && current.length === saved.length &&
      saved.every((item, i) => sameStoredValue(current[i], item))
  }
  const fields = Object.entries(saved)
  return !Array.isArray(current) && Object.keys(current).length === fields.length &&
    fields.every(([key, value]) => Object.hasOwn(current, key) &&
      sameStoredValue((current as Record<string, unknown>)[key], value))
}

export function sameSnippets(current: readonly unknown[], after: readonly Snippet[]): boolean {
  return sameStoredValue(current, after)
}

export function sameFilterPresets(current: readonly unknown[], after: readonly FilterPreset[]): boolean {
  return sameStoredValue(current, after)
}

export function sameDayNotes(current: readonly unknown[], after: readonly DayNote[]): boolean {
  return sameStoredValue(current, after)
}

export function formatImportUndoResult(result: ImportUndoResult | null): string {
  if (!result) return '没有可撤回的导入'
  let text = `已撤回本次导入：移除 ${result.removed} 条、恢复 ${result.restored} 条`
  if (result.skippedModified) text += `。${result.skippedModified} 条在导入后被修改过，已保留`
  if (result.snippets === 'restored') text += '。常用片段已恢复'
  if (result.snippets === 'skipped') text += '。常用片段有变动，已保留'
  if (result.snippets === 'failed') text += '。常用片段读写失败，未恢复'
  if (result.filterPresets === 'restored') text += '。常用筛选已恢复'
  if (result.filterPresets === 'skipped') text += '。常用筛选有变动，已保留'
  if (result.filterPresets === 'failed') text += '。常用筛选读写失败，未恢复'
  if (result.dayNotes === 'restored') text += '。每日备注已恢复'
  if (result.dayNotes === 'skipped') text += '。每日备注有变动，已保留'
  if (result.dayNotes === 'failed') text += '。每日备注读写失败，未恢复'
  return text
}
