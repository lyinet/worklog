import { serializeSnippets, tryParseSnippets, type Snippet } from '../domain/snippets'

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

/** 合并前需要区分读取失败和本机确实没有片段，避免覆盖没读到的内容。 */
export function tryLoadSnippets(storage: SnippetStorage | undefined = browserStorage()): Snippet[] | null {
  if (!storage) return null
  try {
    return tryParseSnippets(storage.getItem(SNIPPETS_STORAGE_KEY))
  } catch {
    return null
  }
}

export function loadSnippets(storage?: SnippetStorage): Snippet[] {
  return tryLoadSnippets(storage) ?? []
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
