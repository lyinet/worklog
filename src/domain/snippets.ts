export interface Snippet {
  id: string
  label: string
  body: string
  createdAt: number
  updatedAt: number
}

export interface SnippetDraft {
  label?: string
  body: string
}

export type SnippetCopyResult =
  | { ok: true; draft: Required<SnippetDraft> }
  | { ok: false; error: 'not-found' | 'storage-read-failed' }

export interface DeletedSnippet {
  snippet: Snippet
  index: number
}

export interface EditedSnippet {
  before: Snippet
  after: Snippet
}

export type SnippetMoveDirection = 'up' | 'down'

export type SnippetError =
  | 'empty-body'
  | 'body-too-long'
  | 'invalid-input'
  | 'limit-reached'
  | 'duplicate-body'
  | 'edit-conflict'
  | 'undo-edit-conflict'
  | 'restore-limit-reached'
  | 'restore-duplicate'
  | 'not-found'
  | 'storage-read-failed'
  | 'storage-failed'

export interface SnippetMutationResult {
  ok: boolean
  snippets: Snippet[]
  snippet?: Snippet
  deleted?: DeletedSnippet
  edited?: EditedSnippet
  error?: SnippetError
}

export interface SnippetMutationOptions {
  now?: number
  makeId?: () => string
}

export const MAX_SNIPPETS = 30
export const MAX_SNIPPET_LABEL_LENGTH = 48
export const MAX_SNIPPET_BODY_LENGTH = 500

export function normalizeSnippetQuery(query: string): string {
  return query.trim().toLowerCase()
}

export function filterSnippets(snippets: readonly Snippet[], query: string): Snippet[] {
  const normalizedQuery = normalizeSnippetQuery(query)
  if (!normalizedQuery) return [...snippets]
  return snippets.filter(({ label, body }) =>
    label.toLowerCase().includes(normalizedQuery) || body.toLowerCase().includes(normalizedQuery),
  )
}

function defaultId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

function failure(snippets: readonly Snippet[], error: SnippetError): SnippetMutationResult {
  return { ok: false, snippets: [...snippets], error }
}

// 旧 WebView 缺少字素分段器。前置符、韩文字母和带组合符的连写文字在边界处保守地一起保留或舍去。
const prepend = /[\u0600-\u0605\u06dd\u070f\u0890\u0891\u08e2\u0d4e\u{110bd}\u{110cd}\u{111c2}\u{111c3}\u{113d1}\u{1193f}\u{11941}\u{11a3a}\u{11a84}-\u{11a89}\u{11d46}\u{11f02}]/u
const hangulLeading = /[\u1100-\u115f\ua960-\ua97c]/u
const hangulVowelOrTrailing = /[\u1160-\u11ff\ud7b0-\ud7c6\ud7cb-\ud7fb]/u
const conjunctScript = /[\u0900-\u0dff\u1000-\u109f\u1780-\u17ff\u1a00-\u1cff\ua800-\uabff\u{11000}-\u{11fff}]/u

function fallbackLabelPrefix(text: string, limit: number): string {
  let end = 0
  let index = 0
  let previous = ''
  let regionalCount = 0
  for (const char of text) {
    if (index > limit) break
    const regional = /\p{Regional_Indicator}/u.test(char)
    // 也要看起点恰好在 limit 的码点，它可能和前面的码点属于同一字素。
    const joined = /[\p{Grapheme_Extend}\p{M}\p{Emoji_Modifier}\u200d\u0e33\u0eb3]/u.test(char)
      || previous === '\u200d' || prepend.test(previous)
      || (regional && regionalCount % 2 === 1)
      || (previous === '\r' && char === '\n')
      || (hangulLeading.test(previous) && /\p{Script=Hangul}/u.test(char))
      || (/\p{Script=Hangul}/u.test(previous) && hangulVowelOrTrailing.test(char))
      || (/[\p{Grapheme_Extend}\p{M}]/u.test(previous) && conjunctScript.test(char))
    if (!joined) end = index
    regionalCount = regional ? regionalCount + 1 : 0
    previous = char
    index += char.length
  }
  return text.slice(0, end)
}

// 长度按 UTF-16 计数，保留完整后缀，截断点取第一个放不下的字素的起点。
function textWithSuffix(text: string, suffix: string, maxLength: number): string {
  const limit = maxLength - suffix.length
  if (text.length <= limit) return text + suffix
  if (typeof Intl === 'undefined' || typeof Intl.Segmenter !== 'function') {
    return fallbackLabelPrefix(text, limit) + suffix
  }
  const segments = new Intl.Segmenter().segment(text)
  return text.slice(0, segments.containing(limit)?.index ?? 0) + suffix
}

function labelWithSuffix(label: string, suffix: string): string {
  return textWithSuffix(label, suffix, MAX_SNIPPET_LABEL_LENGTH)
}

export function snippetLabel(body: string, label?: string): string {
  const candidate = label?.trim() || body.trimStart().split(/[\r\n]/, 1)[0]?.trimEnd() || ''
  if (candidate.length <= MAX_SNIPPET_LABEL_LENGTH) return candidate
  return labelWithSuffix(candidate, '…')
}

const MAX_SNIPPET_PREVIEW_LENGTH = 40

export function snippetBodyPreview(body: string): string {
  const normalized = body.replace(/\s+/gu, ' ').trim()
  if (!normalized || normalized.length <= MAX_SNIPPET_PREVIEW_LENGTH) return normalized
  return textWithSuffix(normalized, '…', MAX_SNIPPET_PREVIEW_LENGTH).replace(/ +…$/u, '…')
}

export function snippetPreviewText(label: string, bodyPreview: string): string {
  return bodyPreview ? `${label}（${bodyPreview}）` : label
}

export function snippetPreviewLine(
  snippets: readonly Snippet[],
  focusedId: string | null,
  insertedId: string | null,
  inputEmpty: boolean,
): string | null {
  const byId = (id: string | null) =>
    id === null ? undefined : snippets.find((snippet) => snippet.id === id)

  // 按当前列表取最新内容，跳过已删除的片段。焦点优先，空草稿只显示焦点片段。
  const snippet = byId(focusedId) ?? (inputEmpty ? undefined : byId(insertedId))
  return snippet ? snippetPreviewText(snippet.label, snippetBodyPreview(snippet.body)) : null
}

export function snippetCopyDraft({ label, body }: Pick<Snippet, 'label' | 'body'>): Required<SnippetDraft> {
  return { label: labelWithSuffix(label, '（副本）'), body }
}

type BodyResult = { value: string } | { error: SnippetError }

function normalizedBody(body: unknown): BodyResult {
  if (typeof body !== 'string') return { error: 'invalid-input' }
  const value = body.trim()
  if (!value) return { error: 'empty-body' }
  if (value.length > MAX_SNIPPET_BODY_LENGTH) return { error: 'body-too-long' }
  return { value }
}

function normalizeDraft(draft: SnippetDraft): { body: string; label: string } | SnippetError {
  if (!draft || typeof draft !== 'object') return 'invalid-input'
  const body = normalizedBody(draft.body)
  if ('error' in body) return body.error
  if (draft.label !== undefined && typeof draft.label !== 'string') return 'invalid-input'
  return { body: body.value, label: snippetLabel(body.value, draft.label) }
}

function hasDuplicateBody(snippets: readonly Snippet[], body: string, exceptId?: string): boolean {
  return snippets.some((snippet) => snippet.id !== exceptId && snippet.body === body)
}

export function addSnippet(
  snippets: readonly Snippet[],
  draft: SnippetDraft,
  options: SnippetMutationOptions = {},
): SnippetMutationResult {
  const normalized = normalizeDraft(draft)
  if (typeof normalized === 'string') return failure(snippets, normalized)
  if (snippets.length >= MAX_SNIPPETS) return failure(snippets, 'limit-reached')
  if (hasDuplicateBody(snippets, normalized.body)) return failure(snippets, 'duplicate-body')

  const now = options.now ?? Date.now()
  const snippet: Snippet = {
    id: (options.makeId ?? defaultId)(),
    label: normalized.label,
    body: normalized.body,
    createdAt: now,
    updatedAt: now,
  }
  return { ok: true, snippets: [...snippets, snippet], snippet }
}

function sameSnippet(current: Snippet, snapshot: Snippet): boolean {
  return current.id === snapshot.id && current.label === snapshot.label &&
    current.body === snapshot.body && current.createdAt === snapshot.createdAt &&
    current.updatedAt === snapshot.updatedAt
}

// 撤销和后续编辑都必须比上一版新，避免时钟回拨后合并旧备份又引入已撤销的内容。
function nextUpdatedAt(current: Snippet, now = Date.now()): number {
  return Math.max(now, current.updatedAt + 1)
}

export function updateSnippet(
  snippets: readonly Snippet[],
  id: string,
  draft: SnippetDraft,
  options: SnippetMutationOptions & { original?: Snippet } = {},
): SnippetMutationResult {
  const index = snippets.findIndex((snippet) => snippet.id === id)
  const current = snippets[index]
  if (options.original && (!current || !sameSnippet(current, options.original))) {
    return failure(snippets, 'edit-conflict')
  }
  if (!current) return failure(snippets, 'not-found')

  const normalized = normalizeDraft(draft)
  if (typeof normalized === 'string') return failure(snippets, normalized)
  if (normalized.label === current.label && normalized.body === current.body) {
    return { ok: true, snippets: [...snippets], snippet: current }
  }
  if (hasDuplicateBody(snippets, normalized.body, id)) return failure(snippets, 'duplicate-body')

  const snippet: Snippet = {
    ...current,
    label: normalized.label,
    body: normalized.body,
    updatedAt: nextUpdatedAt(current, options.now),
  }
  const edited = { before: snippetFields(current), after: snippetFields(snippet) }
  const next = [...snippets]
  next[index] = snippet
  return { ok: true, snippets: next, snippet, edited }
}

export function undoSnippetEdit(
  snippets: readonly Snippet[],
  { before, after }: EditedSnippet,
  options: SnippetMutationOptions = {},
): SnippetMutationResult {
  const index = snippets.findIndex((snippet) => snippet.id === after.id)
  const current = snippets[index]
  if (!current || before.id !== after.id || !sameSnippet(current, after)) {
    return failure(snippets, 'undo-edit-conflict')
  }
  if (hasDuplicateBody(snippets, before.body, current.id)) return failure(snippets, 'restore-duplicate')

  const snippet: Snippet = {
    ...current,
    label: before.label,
    body: before.body,
    updatedAt: nextUpdatedAt(current, options.now),
  }
  const next = [...snippets]
  next[index] = snippet
  return { ok: true, snippets: next, snippet }
}

export function deleteSnippet(snippets: readonly Snippet[], id: string): SnippetMutationResult {
  const index = snippets.findIndex((snippet) => snippet.id === id)
  const snippet = snippets[index]
  if (!snippet) return failure(snippets, 'not-found')

  const next = [...snippets]
  next.splice(index, 1)
  return { ok: true, snippets: next, deleted: { snippet: snippetFields(snippet), index } }
}

/** 只插回删除时的版本，保留当前列表中其他片段的内容和相对顺序。 */
export function restoreSnippet(
  snippets: readonly Snippet[],
  { snippet, index }: DeletedSnippet,
): SnippetMutationResult {
  if (snippets.length >= MAX_SNIPPETS) return failure(snippets, 'restore-limit-reached')
  if (snippets.some((item) => item.id === snippet.id) || hasDuplicateBody(snippets, snippet.body)) {
    return failure(snippets, 'restore-duplicate')
  }

  const next = [...snippets]
  next.splice(clampIndex(index, next.length) ?? next.length, 0, snippet)
  return { ok: true, snippets: next, snippet }
}

export function moveSnippet(
  snippets: readonly Snippet[],
  id: string,
  direction: SnippetMoveDirection,
): Snippet[] {
  const next = [...snippets]
  if (direction !== 'up' && direction !== 'down') return next

  const index = snippets.findIndex((snippet) => snippet.id === id)
  const target = index + (direction === 'up' ? -1 : 1)
  const current = snippets[index]
  const neighbor = snippets[target]
  if (!current || !neighbor) return next

  next[index] = neighbor
  next[target] = current
  return next
}

export function storedSnippet(value: unknown): Snippet | null {
  if (!value || typeof value !== 'object') return null
  const item = value as Partial<Snippet>
  if (
    typeof item.id !== 'string' || !item.id ||
    typeof item.label !== 'string' ||
    typeof item.body !== 'string' ||
    typeof item.createdAt !== 'number' || !Number.isFinite(item.createdAt) ||
    typeof item.updatedAt !== 'number' || !Number.isFinite(item.updatedAt)
  ) return null
  const body = normalizedBody(item.body)
  if ('error' in body) return null
  return {
    id: item.id,
    label: snippetLabel(body.value, item.label),
    body: body.value,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  }
}

export function parseSnippetList(value: readonly unknown[]): Snippet[] {
  const result: Snippet[] = []
  const bodies = new Set<string>()
  const ids = new Set<string>()
  for (const item of value) {
    const snippet = storedSnippet(item)
    if (!snippet || bodies.has(snippet.body) || ids.has(snippet.id)) continue
    result.push(snippet)
    bodies.add(snippet.body)
    ids.add(snippet.id)
    if (result.length >= MAX_SNIPPETS) break
  }
  return result
}

/** 缺少存储值表示还没有片段。已有值无法解析时返回 null，防止合并或刷新覆盖原数据。 */
export function tryParseSnippets(raw: string | null | undefined): Snippet[] | null {
  if (raw == null) return []
  try {
    const value: unknown = JSON.parse(raw)
    return Array.isArray(value) ? parseSnippetList(value) : null
  } catch {
    return null
  }
}

export function parseSnippets(raw: string | null | undefined): Snippet[] {
  return tryParseSnippets(raw) ?? []
}

export function snippetFields({ id, label, body, createdAt, updatedAt }: Snippet): Snippet {
  return { id, label, body, createdAt, updatedAt }
}

export function serializeSnippets(snippets: readonly Snippet[]): string {
  return JSON.stringify(snippets.map(snippetFields))
}

/** 两边都已校验、规范化。备份内同 id 取最新，时间相同取第一条。 */
export function mergeSnippets(existing: readonly Snippet[], incoming: readonly Snippet[]) {
  const latest = new Map<string, Snippet>()
  for (const snippet of incoming) {
    const prev = latest.get(snippet.id)
    if (!prev || snippet.updatedAt > prev.updatedAt) latest.set(snippet.id, snippet)
  }

  const merged = [...existing]
  let added = 0
  let updated = 0
  let unchanged = 0
  let skipped = incoming.length - latest.size
  for (const snippet of latest.values()) {
    const index = merged.findIndex((item) => item.id === snippet.id)
    const local = merged[index]
    if (local && snippet.updatedAt <= local.updatedAt) {
      unchanged++
    } else if ((!local && merged.length >= MAX_SNIPPETS) || hasDuplicateBody(merged, snippet.body, snippet.id)) {
      skipped++
    } else if (local) {
      merged[index] = snippet
      updated++
    } else {
      merged.push(snippet)
      added++
    }
  }
  return { merged, added, updated, unchanged, skipped }
}

function clampIndex(value: number, length: number): number | null {
  if (!Number.isFinite(value)) return null
  return Math.min(length, Math.max(0, Math.trunc(value)))
}

export function canInsertSnippet({ composing }: { composing: boolean }): boolean {
  return !composing
}

function selectionRange(
  textLength: number,
  selectionStart: number | null,
  selectionEnd: number | null,
): [number, number] {
  if (selectionStart === null || selectionEnd === null) return [textLength, textLength]
  const start = clampIndex(selectionStart, textLength)
  const end = clampIndex(selectionEnd, textLength)
  if (start === null || end === null) return [textLength, textLength]
  return start <= end ? [start, end] : [end, start]
}

export function insertSnippetAtCursor(
  currentText: string,
  selectionStart: number | null,
  selectionEnd: number | null,
  snippetBody: string,
): { text: string; caret: number } {
  const [start, end] = selectionRange(currentText.length, selectionStart, selectionEnd)
  const body = snippetBody.replace(/\r\n?|\n/g, ' ').trim()
  const left = currentText.slice(0, start)
  const right = currentText.slice(end)
  if (!body) return { text: currentText, caret: start }

  const leftChar = left.at(-1)
  const rightChar = right.at(0)
  const bodyFirst = body.at(0)
  const bodyLast = body.at(-1)
  const isAsciiWordOrTag = (char: string | undefined) => !!char && /^[A-Za-z0-9#]$/.test(char)
  const needsLeftSpace = Boolean(
    isAsciiWordOrTag(leftChar) && isAsciiWordOrTag(bodyFirst) && leftChar !== '#',
  )
  const needsRightSpace = Boolean(
    rightChar === '#'
      ? bodyLast !== '#' && !/\s/.test(bodyLast ?? '')
      : isAsciiWordOrTag(rightChar) && isAsciiWordOrTag(bodyLast) && bodyLast !== '#',
  )
  const insertion = `${needsLeftSpace ? ' ' : ''}${body}${needsRightSpace ? ' ' : ''}`
  return { text: `${left}${insertion}${right}`, caret: start + insertion.length }
}
