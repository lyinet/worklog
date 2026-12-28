export const CAPTURE_DRAFT_STORAGE_KEY = 'worklog.captureDraft.v1'

export interface CaptureDraftStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

function browserStorage(): CaptureDraftStorage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage
  } catch {
    return undefined
  }
}

export function loadCaptureDraft(storage: CaptureDraftStorage | undefined = browserStorage()): string {
  if (!storage) return ''
  try {
    const text = storage.getItem(CAPTURE_DRAFT_STORAGE_KEY)
    return typeof text === 'string' && text.trim() ? text : ''
  } catch {
    return ''
  }
}

export function saveCaptureDraft(
  text: string,
  storage: CaptureDraftStorage | undefined = browserStorage(),
): boolean {
  if (!storage) return false
  if (!text.trim()) return clearCaptureDraft(storage)
  try {
    storage.setItem(CAPTURE_DRAFT_STORAGE_KEY, text)
    return true
  } catch {
    return false
  }
}

export function clearCaptureDraft(storage: CaptureDraftStorage | undefined = browserStorage()): boolean {
  if (!storage) return false
  try {
    storage.removeItem(CAPTURE_DRAFT_STORAGE_KEY)
    return true
  } catch {
    return false
  }
}
