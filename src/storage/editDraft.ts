import type { EditDraftCandidate } from '../domain/editDraftRecovery'

export const EDIT_DRAFT_STORAGE_KEY = 'worklog.editDraft.v1'

export type EditDraft = EditDraftCandidate

export interface EditDraftStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

function browserStorage(): EditDraftStorage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage
  } catch {
    return undefined
  }
}

export function loadEditDraft(storage: EditDraftStorage | undefined = browserStorage()): EditDraft | null {
  if (!storage) return null
  try {
    const raw = storage.getItem(EDIT_DRAFT_STORAGE_KEY)
    if (raw === null) return null
    const value: unknown = JSON.parse(raw)
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return null
    const draft = value as Partial<EditDraft>
    if (typeof draft.entryId !== 'string' || !draft.entryId.trim()) return null
    if (typeof draft.text !== 'string') return null
    const result: EditDraft = { entryId: draft.entryId, text: draft.text }
    if (Number.isFinite(draft.createdAt)) result.createdAt = draft.createdAt
    return result
  } catch {
    return null
  }
}

export function saveEditDraft(
  draft: EditDraft,
  storage: EditDraftStorage | undefined = browserStorage(),
): boolean {
  if (!storage) return false
  try {
    storage.setItem(EDIT_DRAFT_STORAGE_KEY, JSON.stringify(draft))
    return true
  } catch {
    return false
  }
}

export function clearEditDraft(storage: EditDraftStorage | undefined = browserStorage()): boolean {
  if (!storage) return false
  try {
    storage.removeItem(EDIT_DRAFT_STORAGE_KEY)
    return true
  } catch {
    return false
  }
}
