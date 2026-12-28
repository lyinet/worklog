import { useEffect, useRef } from 'react'
import type { TagSuggestion } from '../domain/tagSuggest'

interface TagSuggestBarProps {
  id: string
  suggestions: readonly TagSuggestion[]
  /** 补全时高亮的下标，常用标签没有键盘选中项。 */
  activeIndex: number | null
  onPick: (tag: string) => void
}

/** 按下时保留输入焦点，横向滑动交给浏览器。只在 click 时选中，避免滚动时误选。 */
export function tagOptionHandlers(tag: string, onPick: TagSuggestBarProps['onPick']) {
  return {
    onPointerDown(e: Pick<PointerEvent, 'pointerType' | 'preventDefault'>) {
      if (e.pointerType === 'touch' || e.pointerType === 'pen') e.preventDefault()
    },
    onMouseDown(e: Pick<MouseEvent, 'preventDefault'>) {
      e.preventDefault()
    },
    onClick: () => onPick(tag),
  }
}

export function TagSuggestBar({ id, suggestions, activeIndex, onPick }: TagSuggestBarProps) {
  const activeButton = useRef<HTMLButtonElement>(null)
  const completing = activeIndex !== null
  const activeTag = completing ? suggestions[activeIndex]?.tag : undefined

  useEffect(() => {
    activeButton.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [activeIndex, activeTag])

  if (!suggestions.length) return null

  return (
    <div className="mb-2 flex min-w-0 max-w-full items-center gap-2 pl-1">
      <span aria-hidden="true" className="shrink-0 text-[12px] text-[#929299]">
        {completing ? '补全' : '常用'}
      </span>
      <div
        key={completing ? 'completion' : 'quick'}
        id={id}
        role={completing ? 'listbox' : 'group'}
        aria-label={completing ? '标签补全' : '常用标签'}
        className="no-scrollbar flex min-w-0 gap-1.5 overflow-x-auto"
      >
        {suggestions.map(({ tag, count }, index) => (
          <button
            key={tag}
            id={`${id}-${index}`}
            ref={index === activeIndex ? activeButton : undefined}
            type="button"
            role={completing ? 'option' : undefined}
            aria-selected={completing ? index === activeIndex : undefined}
            tabIndex={completing ? -1 : undefined}
            {...tagOptionHandlers(tag, onPick)}
            className={[
              'flex h-8 max-w-full shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-[13px] transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#7ee2a8]',
              index === activeIndex
                ? 'border-[#7ee2a8]/60 bg-[#7ee2a8]/10 text-[#7ee2a8]'
                : 'border-[#232326] bg-[#131315] text-[#c9c9ce] hover:bg-[#1b1b1f] active:bg-[#232326]',
            ].join(' ')}
          >
            <span className="min-w-0 truncate">#{tag}</span>
            {completing && (
              <span className="text-[11px] tabular-nums opacity-70">{count}</span>
            )}
          </button>
        ))}
      </div>
    </div>
  )
}
