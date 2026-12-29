import { parseSnippetList, serializeSnippets, tryParseSnippets, type Snippet } from '../domain/snippets'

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

function readSnippets<T>(
  parse: (raw: string | null) => T | null,
  storage: SnippetStorage | undefined = browserStorage(),
): T | null {
  if (!storage) return null
  try {
    return parse(storage.getItem(SNIPPETS_STORAGE_KEY))
  } catch {
    return null
  }
}

/** 合并前需要区分读取失败和本机确实没有片段，避免覆盖没读到的内容。 */
export function tryLoadSnippets(storage?: SnippetStorage): Snippet[] | null {
  return readSnippets(tryParseSnippets, storage)
}

/** 撤回前按原样比较，避免修剪空格、去重或过滤坏项后误判为未改动。 */
export function tryLoadRawSnippets(storage?: SnippetStorage): unknown[] | null {
  return readSnippets((raw) => {
    if (raw === null) return []
    const list: unknown = JSON.parse(raw)
    return Array.isArray(list) ? list : null
  }, storage)
}

/** 允许旧片段规范化空白和字段。解析只会逐项保留或跳过，数量减少表示有数据会丢失。 */
export function tryLoadSnippetsForAppend(storage?: SnippetStorage): Snippet[] | null {
  const raw = tryLoadRawSnippets(storage)
  if (!raw) return null
  const snippets = parseSnippetList(raw)
  return raw.length === snippets.length ? snippets : null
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
