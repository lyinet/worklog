import { tokenizeTags } from '../domain/tags'
import {
  findHighlightRanges,
  splitHighlight,
  splitHighlightRanges,
  type HighlightPart,
  type HighlightRange,
} from '../domain/highlight'

interface RichTextProps {
  text: string
  onTagClick?: (tag: string) => void
  highlightQuery?: string
}

const markStyle = 'rounded-[2px] bg-[#f4bd63] px-0.5 text-[#211706] [font:inherit] [line-height:inherit]'

function sliceParts(parts: readonly HighlightPart[], start: number, end: number): HighlightPart[] {
  const result: HighlightPart[] = []
  let partStart = 0
  for (const part of parts) {
    const partEnd = partStart + part.text.length
    const overlapStart = Math.max(start, partStart)
    const overlapEnd = Math.min(end, partEnd)
    if (overlapStart < overlapEnd) {
      const text = part.text.slice(overlapStart - partStart, overlapEnd - partStart)
      const previous = result.at(-1)
      if (previous?.match === part.match) previous.text += text
      else result.push({ text, match: part.match })
    }
    partStart = partEnd
  }
  return result
}

/** Prose with inline `#tags` highlighted where the user typed them. */
export function RichText({ text, onTagClick, highlightQuery = '' }: RichTextProps) {
  const segments = tokenizeTags(text)
  let fullParts = splitHighlight(text, highlightQuery)
  if (!fullParts.some((part) => part.match)) {
    const normalizedQuery = highlightQuery.trim()
    if (normalizedQuery.startsWith('#')) {
      const fallbackRanges: HighlightRange[] = []
      let offset = 0
      for (const segment of segments) {
        if (segment.kind === 'tag') {
          for (const range of findHighlightRanges(segment.value, normalizedQuery.slice(1))) {
            fallbackRanges.push({ start: offset + range.start, end: offset + range.end })
          }
        }
        offset += segment.value.length
      }
      fullParts = splitHighlightRanges(text, fallbackRanges)
    }
  }

  return (
    <p className="whitespace-pre-wrap break-words text-[15px] leading-6 text-[#e6e6e8]">
      {(() => {
        let offset = 0
        return segments.map((segment, index) => {
          const segmentStart = offset
          offset += segment.value.length
          const parts = sliceParts(fullParts, segmentStart, offset)
          const content = parts.map((part, partIndex) =>
            part.match ? <mark key={partIndex} className={markStyle}>{part.text}</mark> : part.text,
          )
          return segment.kind === 'tag' && segment.tag ? (
          <button
            key={index}
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              onTagClick?.(segment.tag as string)
            }}
            className="rounded-[5px] bg-[#182720] px-1 text-[#7ee2a8]"
          >
            {content}
          </button>
          ) : (
            <span key={index}>{content}</span>
          )
        })
      })()}
    </p>
  )
}
