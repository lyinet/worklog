import { dayNoteFields, indexDayNotes, storedDayNote } from '../domain/dayNotes'
import type { DayNote } from '../domain/types'

export const DAY_NOTES_STORAGE_KEY = 'worklog.dayNotes.v1'
export type DayNoteStorage = Pick<Storage, 'getItem' | 'setItem'>

function readList(storage: DayNoteStorage | undefined, malformed: unknown[] | null): unknown[] | null {
  let raw: string | null
  try {
    raw = (storage ?? globalThis.localStorage).getItem(DAY_NOTES_STORAGE_KEY)
  } catch {
    // 读不到时合并不能覆盖未知的本机数据。
    return null
  }
  if (raw === null) return []
  try {
    const list: unknown = JSON.parse(raw)
    return Array.isArray(list) ? list : malformed
  } catch {
    return malformed
  }
}

/** 撤回时按原始值比较，不能先去重或丢弃坏项。 */
export function tryLoadRawDayNotes(storage?: DayNoteStorage): unknown[] | null {
  return readList(storage, null)
}

export function tryLoadDayNotes(storage?: DayNoteStorage): DayNote[] | null {
  // 损坏的 JSON 视为空，允许用合法备份恢复。
  const raw = readList(storage, [])
  if (!raw) return null
  const notes = raw.map(storedDayNote).filter(note => note !== null)
  return [...indexDayNotes(notes).values()]
}

export function loadDayNotes(storage?: DayNoteStorage): DayNote[] {
  return tryLoadDayNotes(storage) ?? []
}

export function saveDayNotes(notes: readonly DayNote[], storage?: DayNoteStorage): boolean {
  try {
    const target = storage ?? globalThis.localStorage
    target.setItem(DAY_NOTES_STORAGE_KEY, JSON.stringify(notes.map(dayNoteFields)))
    return true
  } catch {
    return false
  }
}
