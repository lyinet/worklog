import { appendTag, normalizeTag, parseTags, TAG_STOP_CHARS } from './tags'
import type { Entry } from './types'

interface ActiveTagToken {
  start: number
  end: number
  prefix: string
}

export interface TagSuggestion {
  tag: string
  count: number
  lastUsedAt: number
}

interface SuggestionOptions {
  prefix?: string
  exclude?: readonly string[]
  limit?: number
}

/** 前缀只取到光标，替换范围 [start, end) 则包含光标右侧的标签余文。 */
export function detectActiveTagToken(text: string, cursor: number): ActiveTagToken | null {
  if (!Number.isInteger(cursor) || cursor < 1 || cursor > text.length) return null
  const start = text.lastIndexOf('#', cursor - 1)
  if (start < 0) return null
  // parseTags 也收录行内紧贴正文的 #。补全只在开头或分隔符后触发，避开单词和 URL。
  const before = text.charAt(start - 1)
  if (before && !/\s/u.test(before)) {
    if (before === '#' || !TAG_STOP_CHARS.test(before)) return null
    // URL 内的问号等标点也是标签分隔符，不能只看 # 的前一个字符。
    if (/(?:\/\/|www\.)[^\s，。！？、；：“”‘’<>]*$/iu.test(text.slice(0, start))) return null
  }
  const prefix = text.slice(start + 1, cursor)
  if (TAG_STOP_CHARS.test(prefix)) return null
  let end = cursor
  while (end < text.length && !TAG_STOP_CHARS.test(text.charAt(end))) end++
  return { start, end, prefix: normalizeTag(prefix) }
}

/** 判重只跳过当前词元。先移除再解析，才能保留草稿中别处的同名标签。 */
export function tagsOutsideToken(text: string, token: ActiveTagToken): string[] {
  return parseTags(text.slice(0, token.start) + ' ' + text.slice(token.end))
}

/** 按记录里的标签计数，最近使用看创建时间，编辑旧记录不改变顺序。 */
export function rankTagSuggestions(
  entries: readonly Entry[],
  options: SuggestionOptions = {},
): TagSuggestion[] {
  if (options.limit !== undefined && options.limit <= 0) return []
  const totals = new Map<string, TagSuggestion>()
  for (const { tags, createdAt } of entries) {
    // 导入记录的 tags 可能重复，按归一化后的标签每条记录只计一次。
    for (const tag of new Set(tags.map(normalizeTag))) {
      if (!tag || TAG_STOP_CHARS.test(tag)) continue
      const item = totals.get(tag)
      if (item) {
        item.count++
        item.lastUsedAt = Math.max(item.lastUsedAt, createdAt)
      } else {
        totals.set(tag, { tag, count: 1, lastUsedAt: createdAt })
      }
    }
  }
  const ranked = [...totals.values()].sort(
    (a, b) => b.count - a.count || b.lastUsedAt - a.lastUsedAt || a.tag.localeCompare(b.tag),
  )
  return filterTagSuggestions(ranked, options)
}

/** 按前缀匹配并排除草稿已有标签，再截取前 limit 个。 */
export function filterTagSuggestions(
  ranked: readonly TagSuggestion[],
  { prefix = '', exclude = [], limit = 6 }: SuggestionOptions = {},
): TagSuggestion[] {
  const max = Math.floor(limit)
  if (max <= 0) return []
  const query = normalizeTag(prefix)
  const excluded = new Set(exclude.map(normalizeTag))
  const result: TagSuggestion[] = []
  for (const item of ranked) {
    if (excluded.has(item.tag) || !item.tag.startsWith(query)) continue
    result.push(item)
    if (result.length >= max) break
  }
  return result
}

/** 沿用标签后的第一个空白，光标落在这个空白之后。 */
export function applyTagSuggestion(text: string, cursor: number, tag: string) {
  const token = detectActiveTagToken(text, cursor)
  const clean = normalizeTag(tag).replace(/^#/, '')
  if (!token || !clean || TAG_STOP_CHARS.test(clean)) return { text, cursor }
  const head = text.slice(0, token.start) + '#' + clean
  const tail = text.slice(token.end)
  return { text: head + (/^\s/u.test(tail) ? '' : ' ') + tail, cursor: head.length + 1 }
}

/** 快捷点选沿用 appendTag 的去重规则，追加成功才留空格让人继续写。 */
export function appendQuickTag(text: string, tag: string): string {
  const next = appendTag(text, tag)
  return next === text ? text : next + ' '
}
