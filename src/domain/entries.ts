import { parseTags } from './tags'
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

export function editEntry(entry: Entry, text: string, now = Date.now()): Entry {
  const next = text.trim()
  return { ...entry, text: next, tags: parseTags(next), updatedAt: nextUpdatedAt(entry, now) }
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

export function sortNewestFirst(entries: readonly Entry[]): Entry[] {
  return [...entries].sort((a, b) => b.createdAt - a.createdAt)
}
