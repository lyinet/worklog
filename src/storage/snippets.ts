import { parseSnippets, serializeSnippets, type Snippet } from '../domain/snippets'

export const SNIPPETS_STORAGE_KEY = 'worklog.snippets.v1'

export interface SnippetStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

function browserStorage(): SnippetStorage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage
  } catch {
    return undefined
  }
}

export function loadSnippets(storage: SnippetStorage | undefined = browserStorage()): Snippet[] {
  if (!storage) return []
  try {
    return parseSnippets(storage.getItem(SNIPPETS_STORAGE_KEY))
  } catch {
    return []
  }
}

export function saveSnippets(
  snippets: readonly Snippet[],
  storage: SnippetStorage | undefined = browserStorage(),
): boolean {
  if (!storage) return false
  try {
    storage.setItem(SNIPPETS_STORAGE_KEY, serializeSnippets(snippets))
    return true
  } catch {
    return false
  }
}
