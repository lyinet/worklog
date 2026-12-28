import { useEffect, useRef, useState, type ReactNode } from 'react'
import { singleLineNote } from '../domain/dayNotes'
import { splitHighlight } from '../domain/highlight'
import type { DayGroup, DayNote, Entry } from '../domain/types'
import { dayHeadingId } from './entryJump'

interface DayHeadingProps {
  group: DayGroup<Entry>
  note?: DayNote
  highlightQuery?: string
  onSave?: (day: string, text: string) => string | null
  children?: ReactNode
}

export function DayHeading({ group, note, highlightQuery = '', onSave, children }: DayHeadingProps) {
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const editor = useRef<HTMLDivElement>(null)
  const editing = !!onSave && draft !== null

  useEffect(() => {
    // 从吸顶标题打开时，编辑框可能已在视口上方。只滚动，不改变焦点。
    if (editing) editor.current?.scrollIntoView({ block: 'nearest' })
  }, [editing])

  function cancel() {
    setDraft(null)
    setError(null)
  }

  function save() {
    if (!onSave || draft === null) return
    const message = onSave(group.key, draft)
    if (message) setError(message)
    else cancel()
  }

  return (
    <>
      <h2
        id={dayHeadingId(group.key)}
        tabIndex={-1}
        className="sticky top-0 z-10 -mx-4 flex min-w-0 items-center gap-1.5 bg-[#0b0b0c]/95 px-4 backdrop-blur focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#7ee2a8] data-[highlighted]:bg-[#14201a] data-[highlighted]:inset-ring-1 data-[highlighted]:inset-ring-[#7ee2a8]"
      >
        <span className="truncate text-[13px] font-medium text-[#c9c9ce]">
          {group.relative ?? group.label}
        </span>
        {group.relative && <span className="truncate text-[12px] text-[#4a4a50]">{group.label}</span>}
        <span className="ml-auto shrink-0 text-[12px] tabular-nums text-[#6b6b72]">
          {group.entries.length} 条
        </span>
        {onSave && !editing && (
          <button
            type="button"
            aria-label={`${note ? '编辑' : '添加'} ${group.key} 的备注`}
            onClick={() => setDraft(note?.text ?? '')}
            className="h-9 shrink-0 rounded-lg px-1.5 text-[12px] whitespace-nowrap text-[#7ee2a8] active:bg-[#14201a]"
          >
            {note ? '编辑' : '备注'}
          </button>
        )}
        {children}
      </h2>
      {editing ? (
        <div ref={editor} className="min-w-0 scroll-mt-10 pb-2">
          <textarea
            aria-label={`${group.key} 的备注`}
            rows={2}
            value={draft}
            onChange={event => {
              setDraft(event.currentTarget.value)
              setError(null)
            }}
            onKeyDown={event => {
              if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
              event.preventDefault()
              cancel()
            }}
            className="block w-full min-w-0 resize-y rounded-lg border border-[#2f4a3c] bg-[#131315] p-2 text-[14px] break-all text-[#e6e6e8] focus:outline-[#7ee2a8]"
          />
          {error && <p role="alert" className="mt-1 text-[13px] text-[#e8b4b4]">{error}</p>}
          <div className="mt-1 flex flex-wrap items-center justify-end gap-2 text-[13px]">
            <button type="button" onClick={cancel} className="h-9 px-3 text-[#a1a1a8]">取消</button>
            <button type="button" onClick={save} className="h-9 rounded-lg bg-[#14201a] px-3 text-[#7ee2a8]">保存</button>
          </div>
        </div>
      ) : note && (
        <p className="min-w-0 pb-2 text-[13px] leading-5 break-all text-[#a1a1a8]">
          {splitHighlight(singleLineNote(note), highlightQuery).map((part, index) =>
            part.match ? (
              <mark key={index} className="rounded-[2px] bg-[#f4bd63] px-0.5 text-[#211706] [font:inherit] [line-height:inherit]">
                {part.text}
              </mark>
            ) : part.text,
          )}
        </p>
      )}
    </>
  )
}
