export interface HighlightPart {
  text: string
  match: boolean
}

export interface HighlightRange {
  start: number
  end: number
}

function appendPart(parts: HighlightPart[], text: string, match: boolean) {
  if (!text) return
  const previous = parts.at(-1)
  if (previous?.match === match) previous.text += text
  else parts.push({ text, match })
}

/**
 * Map boundaries in the lower-cased text back to boundaries in the original
 * text. Boundaries inside a lower-case expansion stay unmapped, so callers
 * can safely avoid cutting an original character in half.
 */
function lowerBoundaries(text: string, lowerText: string): Map<number, number> | null {
  const boundaries = new Map<number, number>([[0, 0]])
  let originalIndex = 0

  for (const character of text) {
    originalIndex += character.length
    const lowerPrefix = text.slice(0, originalIndex).toLowerCase()
    if (lowerText.slice(0, lowerPrefix.length) !== lowerPrefix) return null
    boundaries.set(lowerPrefix.length, originalIndex)
  }

  return boundaries.get(lowerText.length) === text.length ? boundaries : null
}

/** Find merged, case-insensitive substring ranges in the original text. */
export function findHighlightRanges(text: string, query: string): HighlightRange[] {
  const normalizedQuery = query.trim().toLowerCase()
  if (!normalizedQuery) return []

  const lowerText = text.toLowerCase()
  const boundaries = lowerBoundaries(text, lowerText)
  if (!boundaries) return []

  const lowerRanges: HighlightRange[] = []
  let searchStart = 0
  while (searchStart <= lowerText.length - normalizedQuery.length) {
    const start = lowerText.indexOf(normalizedQuery, searchStart)
    if (start < 0) break
    const end = start + normalizedQuery.length
    const previous = lowerRanges.at(-1)
    if (previous && start <= previous.end) previous.end = Math.max(previous.end, end)
    else lowerRanges.push({ start, end })
    // Advance one code unit so overlapping occurrences such as `aa` in `aaa`
    // are included. The original-boundary check below prevents broken Unicode.
    searchStart = start + 1
  }

  const ranges: HighlightRange[] = []
  for (const range of lowerRanges) {
    const start = boundaries.get(range.start)
    const end = boundaries.get(range.end)
    if (start === undefined || end === undefined) return []
    ranges.push({ start, end })
  }
  return ranges
}

export function splitHighlightRanges(text: string, ranges: readonly HighlightRange[]): HighlightPart[] {
  const parts: HighlightPart[] = []
  let cursor = 0

  for (const range of ranges) {
    const start = Math.max(cursor, Math.min(text.length, range.start))
    const end = Math.max(start, Math.min(text.length, range.end))
    appendPart(parts, text.slice(cursor, start), false)
    appendPart(parts, text.slice(start, end), true)
    cursor = end
  }

  appendPart(parts, text.slice(cursor), false)
  return parts.length ? parts : [{ text, match: false }]
}

/** Split text into case-insensitive, merged substring matches. */
export function splitHighlight(text: string, query: string): HighlightPart[] {
  return splitHighlightRanges(text, findHighlightRanges(text, query))
}

/** Highlight the visible `#tag` text using the same tag fallback as search. */
export function splitTagHighlight(text: string, query: string): HighlightPart[] {
  const direct = splitHighlight(text, query)
  if (direct.some((part) => part.match)) return direct

  const normalizedQuery = query.trim()
  if (!normalizedQuery.startsWith('#')) return direct
  return splitHighlight(text, normalizedQuery.slice(1))
}
