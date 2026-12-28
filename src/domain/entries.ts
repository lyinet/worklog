import { parseTags } from './tags'
import { dayKey, isLocalDay } from './time'
import type { Entry, EntryDraft } from './types'

export function newId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

/** Build a storable entry from a raw draft. Tags are always derived, never passed in. */
export function createEntry(draft: EntryDraft, now = Date.now()): Entry {
  const text = draft.text.trim()
  return {
    id: newId(),
    text,
    tags: parseTags(text),
    createdAt: draft.createdAt ?? now,
    updatedAt: now,
  }
}

export function duplicateEntry(entry: Entry, now = Date.now()): Entry {
  return {
    id: newId(),
    text: entry.text,
    tags: [...entry.tags],
    createdAt: now,
    updatedAt: now,
  }
}

// 备份合并只接受更晚的版本，同毫秒操作或时钟回拨时也要递增。
function nextUpdatedAt(entry: Entry, now: number): number {
  return Math.max(now, entry.updatedAt + 1, entry.createdAt)
}

export function editEntry(entry: Entry, text: string, now = Date.now(), createdAt = entry.createdAt): Entry {
  const trimmed = text.trim()
  const next = {
    ...entry,
    text: trimmed,
    tags: parseTags(trimmed),
    createdAt: Number.isFinite(createdAt) ? createdAt : entry.createdAt,
  }
  // 允许修正到未来，备份导入要求 updatedAt 不早于修正后的记录时间。
  next.updatedAt = nextUpdatedAt(next, now)
  return next
}

export function isEntryPinned(entry: Entry): boolean {
  return entry.pinned === true
}

function withPin(entry: Entry, pinned: boolean, updatedAt: number): Entry {
  const next = { ...entry, updatedAt }
  if (pinned) next.pinned = true
  else delete next.pinned
  return next
}

export function toggleEntryPin(entry: Entry, now = Date.now()): Entry {
  return withPin(entry, !isEntryPinned(entry), nextUpdatedAt(entry, now))
}

export function batchSetPinnedInEntries(
  entries: readonly Entry[],
  ids: readonly string[],
  pinned: boolean,
  now = Date.now(),
) {
  const selected = new Set(ids)
  const changed: Entry[] = []
  let skippedCount = 0
  const next = entries.map((entry) => {
    if (!selected.has(entry.id)) return entry
    if (isEntryPinned(entry) === pinned) {
      skippedCount++
      return entry
    }
    const updated = withPin(entry, pinned, Math.max(now, entry.updatedAt + 1))
    changed.push(updated)
    return updated
  })
  return { next, changed, updatedCount: changed.length, skippedCount }
}

export interface DateChange {
  createdAt: number
  updatedAt: number
  writtenUpdatedAt: number
}

export function batchSetDateInEntries(
  entries: readonly Entry[],
  ids: readonly string[],
  targetDate: string,
  now = Date.now(),
) {
  if (!isLocalDay(targetDate)) throw new RangeError('请选择有效日期。')
  const target = new Date(targetDate + 'T00:00:00')
  const selected = new Set(ids)
  const changed: Entry[] = []
  const undo = new Map<string, DateChange>()
  let skippedCount = 0
  const next = entries.map((entry) => {
    if (!selected.has(entry.id)) return entry
    if (dayKey(entry.createdAt) === targetDate) {
      skippedCount++
      return entry
    }
    // 一次替换本地年月日，保留时分秒和毫秒。夏令时跳过的时刻由 Date 顺延。
    const local = new Date(entry.createdAt)
    const createdAt = local.setFullYear(target.getFullYear(), target.getMonth(), target.getDate())
    const updated = { ...entry, createdAt }
    updated.updatedAt = nextUpdatedAt(updated, now)
    changed.push(updated)
    undo.set(entry.id, {
      createdAt: entry.createdAt, updatedAt: entry.updatedAt, writtenUpdatedAt: updated.updatedAt,
    })
    return updated
  })
  return { next, changed, updatedCount: changed.length, skippedCount, undo }
}

/** 按库中最新版本核对，只还原两个时间字段，绝不复活已删除记录。 */
export function undoDateInEntries(entries: readonly Entry[], undo: ReadonlyMap<string, DateChange>) {
  const writes: Entry[] = []
  const next = entries.map((entry) => {
    const previous = undo.get(entry.id)
    if (!previous || entry.deleteAfter !== undefined || entry.updatedAt !== previous.writtenUpdatedAt) return entry
    const restored = { ...entry, createdAt: previous.createdAt, updatedAt: previous.updatedAt }
    writes.push(restored)
    return restored
  })
  return { next, writes }
}

export function sortNewestFirst(entries: readonly Entry[]): Entry[] {
  return [...entries].sort((a, b) => b.createdAt - a.createdAt)
}
