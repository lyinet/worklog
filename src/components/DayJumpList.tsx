import { useRef } from 'react'

interface DayJumpItem {
  dayKey: string
  count: number
  preview: string
  text: string
  expanded: boolean
  toggleFullText: (() => void) | null
  jump: () => void
}

interface DayJumpListProps {
  id: string
  query: string
  onQueryChange: (query: string) => void
  items: readonly DayJumpItem[]
}

function renderRow(listId: string, item: DayJumpItem) {
  const { dayKey, count, preview, text, expanded, toggleFullText, jump } = item
  const textId = toggleFullText ? `jump-note-${listId}-${dayKey}` : undefined
  const action = expanded ? '收起' : '展开'
  const width = toggleFullText ? 'min-w-0 flex-1' : 'w-full min-w-0'
  return (
    <li key={dayKey} className={toggleFullText ? 'flex min-w-0 items-start gap-1.5' : undefined}>
      <button
        type="button"
        onClick={jump}
        className={`block min-h-11 ${width} rounded-lg px-2 py-2 text-left text-[13px] text-[#e6e6e8] tabular-nums active:bg-[#1c3026] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#7ee2a8]`}
      >
        {dayKey} · {count} 条
        {preview && (
          <span
            id={textId}
            className={expanded ? 'block whitespace-pre-wrap break-all text-[#9a9aa2]' : 'block truncate text-[#9a9aa2]'}
          >
            {expanded ? text : preview}
          </span>
        )}
      </button>
      {toggleFullText && (
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={textId}
          aria-label={`${action} ${dayKey} 备注全文`}
          onClick={toggleFullText}
          className="h-9 shrink-0 rounded-lg px-1.5 text-[12px] leading-5 whitespace-nowrap text-[#7ee2a8] active:bg-[#14201a] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#7ee2a8]"
        >
          {action}
        </button>
      )}
    </li>
  )
}

export function DayJumpList({ id, query, onQueryChange, items }: DayJumpListProps) {
  const input = useRef<HTMLInputElement>(null)

  return (
    <div id={id} className="col-span-2 min-w-0 rounded-xl border border-[#23382e] bg-[#0f1713] p-2">
      <div className="flex min-w-0 items-center gap-1">
        <input
          ref={input}
          type="text"
          aria-label="查找备注"
          placeholder="查找备注"
          autoComplete="off"
          value={query}
          onChange={event => onQueryChange(event.currentTarget.value)}
          className="h-10 min-w-0 flex-1 rounded-lg border border-[#2f4a3c] bg-[#0b0b0c] px-2 text-[14px] text-[#e6e6e8] focus-visible:outline-2 focus-visible:outline-[#7ee2a8]"
        />
        {query && (
          <button
            type="button"
            aria-label="清空查找备注"
            onClick={() => {
              onQueryChange('')
              input.current?.focus()
            }}
            className="h-10 shrink-0 rounded-lg px-2 text-[13px] text-[#7ee2a8] focus-visible:outline-2 focus-visible:outline-[#7ee2a8]"
          >
            清空
          </button>
        )}
      </div>
      {items.length === 0 ? (
        <p role="status" className="py-3 text-center text-[13px] text-[#9a9aa2]">没有匹配的备注</p>
      ) : (
        <ul className="mt-1 max-h-64 min-w-0 divide-y divide-[#23382e] overflow-y-auto">
          {items.map(item => renderRow(id, item))}
        </ul>
      )}
    </div>
  )
}
