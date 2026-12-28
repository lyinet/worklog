import type { TagCount } from './stats'
import { normalizeTag, parseTags, TAG_STOP_CHARS, tokenizeTags } from './tags'
import type { Entry } from './types'

export interface TagRenamePreview {
  kind: 'rename' | 'merge'
  sourceTag: string
  targetTag: string
  affectedCount: number
}

export interface InlineTag {
  tag: string
  start: number
  end: number
}

// 解析器也会收录链接锚点。管理时跳过网址、相对路径和查询串内的 #，
// 不能简单要求 # 前有空格，否则会漏掉「完成#上线」。
const LINK_MARKER = /[/?]|www\.|[\w-]\.[a-z]{2,}/iu
// 句点、冒号和问号可在域名、端口或查询串中出现，不能直接按 TAG_STOP_CHARS 切分。
const LINK_BOUNDARY = /[\s，。！？、；：“”‘’<>()\[\]{}"',;]+/u
// 锚点之前，路径中的成对括号、IPv6 地址和参数内的分隔符仍属于网址。
const URL_PART = /\([\w.%+-]+\)|\[[\da-f]*:[\da-f:]+\]|[,;](?=[\w%-])/giu

function hasLinkPrefix(text: string): boolean {
  const words = text.replace(URL_PART, '').split(LINK_BOUNDARY)
  return LINK_MARKER.test(words.at(-1) ?? '')
}

export function inlineTags(text: string): InlineTag[] {
  const tags: InlineTag[] = []
  if (!text.includes('#')) return tags
  let offset = 0
  let inLink = false
  for (const part of tokenizeTags(text)) {
    const start = offset
    offset += part.value.length
    if (part.kind === 'text') {
      // 只从正文识别链接起点，#上线/支付#复查 中的斜杠属于前一个标签。
      if (LINK_BOUNDARY.test(part.value)) inLink = false
      inLink ||= hasLinkPrefix(part.value)
    } else if (part.tag && !inLink) {
      tags.push({ tag: part.tag, start, end: offset })
    }
  }
  return tags
}

/** 列表、预览和改写都以正文中可编辑的标签为准，避免把链接或过期的备份索引算进去。 */
export function collectTags(entries: readonly Entry[]): TagCount[] {
  const counts = new Map<string, number>()
  for (const entry of entries) {
    const unique = new Set(inlineTags(entry.text).map(({ tag }) => tag))
    for (const tag of unique) counts.set(tag, (counts.get(tag) ?? 0) + 1)
  }
  return [...counts]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
}

export function normalizeManagedTagQuery(query: string): string {
  return normalizeTag(query.trim().replace(/^[#＃]/u, ''))
}

export function filterManagedTags(tags: readonly TagCount[], query: string): TagCount[] {
  const normalizedQuery = normalizeManagedTagQuery(query)
  if (!normalizedQuery) return [...tags]
  return tags.filter(({ tag }) => normalizeTag(tag).includes(normalizedQuery))
}

export function validateTagName(raw: string): { tag: string } | { error: string } {
  const name = raw.replace(/^#/, '')
  if (!name) return { error: '请输入标签名' }
  if (TAG_STOP_CHARS.test(name)) return { error: '标签名不能含空白、# 或分隔标点' }
  return { tag: normalizeTag(name) }
}

/** 输入时复用列表计数，不必每敲一个字都重新扫描正文。 */
export function previewTagRename(
  tags: readonly TagCount[],
  sourceTag: string,
  targetTag: string,
): TagRenamePreview | { error: string } {
  const source = validateTagName(sourceTag)
  if ('error' in source) return source
  const target = validateTagName(targetTag)
  if ('error' in target) return target
  if (source.tag === target.tag) return { error: '新旧标签相同' }
  const affectedCount = tags.find(({ tag }) => tag === source.tag)?.count
  if (!affectedCount) return { error: '没有可修改的记录' }
  return {
    kind: tags.some(({ tag }) => tag === target.tag) ? 'merge' : 'rename',
    sourceTag: source.tag,
    targetTag: target.tag,
    affectedCount,
  }
}

/** 保存成功后仅迁移仍指向源标签的筛选，保留用户后来选择的其他筛选。 */
export function activeTagAfterRename(activeTag: string | null, plan: TagRenamePreview): string | null {
  if (activeTag === null) return null
  const tag = normalizeTag(activeTag).replace(/^#/, '')
  return tag === plan.sourceTag ? plan.targetTag : activeTag
}

const LINE_BREAK = /[\r\n\u2028\u2029]/u
const HORIZONTAL_SPACE = /[\t\p{Zs}]/u

function rewriteText(text: string, { sourceTag, targetTag }: TagRenamePreview): string {
  const tags = inlineTags(text)
  if (!tags.some(({ tag }) => tag === sourceTag)) return text

  let next = ''
  let cursor = 0
  let kept = false
  for (const { tag, start, end } of tags) {
    if (tag !== sourceTag && tag !== targetTag) continue
    next += text.slice(cursor, start)
    cursor = end
    while (HORIZONTAL_SPACE.test(text.charAt(cursor))) cursor++
    const atLineEnd = cursor === text.length || LINE_BREAK.test(text.charAt(cursor))

    if (!kept) {
      // 首次出现的位置保留一个规范化的目标标签，不跨行清理空白。
      if (/^[\t\p{Zs}]+$/u.test(next)) next = ''
      next += '#' + targetTag
      if (!atLineEnd) next += text.slice(end, cursor)
      kept = true
      continue
    }

    // 行首删标签时保留原缩进，整行只剩空白时只留下换行。
    let left = next.length
    while (HORIZONTAL_SPACE.test(next.charAt(left - 1))) left--
    if (left === next.length && cursor === end) continue
    if (!atLineEnd && LINE_BREAK.test(next.charAt(left - 1))) continue
    next = next.slice(0, left)
    if (!atLineEnd && !/[，。！？、；：,.!?;:)\]}]/u.test(text.charAt(cursor))) next += ' '
  }
  return next + text.slice(cursor)
}

function nextUpdatedAt(entry: Entry, now: number): number {
  return Math.max(now, entry.updatedAt + 1)
}

function removeInlineTagText(text: string, targetTag: string): string {
  const tags = inlineTags(text).filter(({ tag }) => tag === targetTag)
  if (tags.length === 0) return text

  let next = ''
  let cursor = 0
  for (const { start, end } of tags) {
    next += text.slice(cursor, start)
    cursor = end
    while (HORIZONTAL_SPACE.test(text.charAt(cursor))) cursor++

    let left = next.length
    while (HORIZONTAL_SPACE.test(next.charAt(left - 1))) left--
    const atLineEnd = cursor === text.length || LINE_BREAK.test(text.charAt(cursor))
    next = next.slice(0, left)
    if (atLineEnd || LINE_BREAK.test(next.charAt(left - 1))) continue
    if (next && !/[，。！？、；：,.!?;:)\]}]/u.test(text.charAt(cursor))) next += ' '
  }
  return next + text.slice(cursor)
}

export function addTagToEntry(entry: Entry, rawTag: string, now = Date.now()): Entry {
  const validated = validateTagName(rawTag)
  if ('error' in validated) throw new Error(validated.error)
  if (inlineTags(entry.text).some(({ tag }) => tag === validated.tag)) return entry

  const base = entry.text.trimEnd()
  const text = base ? `${base} #${validated.tag}` : `#${validated.tag}`
  return {
    ...entry,
    text,
    tags: parseTags(text),
    updatedAt: nextUpdatedAt(entry, now),
  }
}

export function removeTagFromEntry(entry: Entry, rawTag: string, now = Date.now()): Entry {
  const validated = validateTagName(rawTag)
  if ('error' in validated) throw new Error(validated.error)
  if (!inlineTags(entry.text).some(({ tag }) => tag === validated.tag)) return entry

  const text = removeInlineTagText(entry.text, validated.tag)
  return {
    ...entry,
    text,
    tags: parseTags(text),
    updatedAt: nextUpdatedAt(entry, now),
  }
}

export type BatchTagMode = 'add' | 'remove'

export interface BatchTagUpdateResult {
  entries: Entry[]
  changed: Entry[]
  updatedCount: number
  skippedCount: number
}

export function batchUpdateTagInEntries(
  entries: readonly Entry[],
  ids: readonly string[],
  mode: BatchTagMode,
  rawTag: string,
  now = Date.now(),
): BatchTagUpdateResult {
  const validated = validateTagName(rawTag)
  if ('error' in validated) throw new Error(validated.error)

  const selected = new Set(ids)
  const changed: Entry[] = []
  let selectedCount = 0
  const next = entries.map((entry) => {
    if (!selected.has(entry.id)) return entry
    selectedCount++
    const updated = mode === 'add'
      ? addTagToEntry(entry, validated.tag, now)
      : removeTagFromEntry(entry, validated.tag, now)
    if (updated !== entry) changed.push(updated)
    return updated
  })

  return {
    entries: next,
    changed,
    updatedCount: changed.length,
    skippedCount: selectedCount - changed.length,
  }
}

export function renameTagInEntries(
  entries: readonly Entry[],
  sourceTag: string,
  targetTag: string,
  now = Date.now(),
) {
  const preview = previewTagRename(collectTags(entries), sourceTag, targetTag)
  if ('error' in preview) throw new Error(preview.error)

  const changed: Entry[] = []
  const next = entries.map((entry) => {
    const text = rewriteText(entry.text, preview)
    if (text === entry.text) return entry
    const updated = {
      ...entry,
      text,
      tags: parseTags(text),
      updatedAt: Math.max(now, entry.updatedAt + 1),
    }
    changed.push(updated)
    return updated
  })
  return { entries: next, changed, preview }
}
