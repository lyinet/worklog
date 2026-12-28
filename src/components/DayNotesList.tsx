import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { filterDayNoteRows, getDayNoteRows } from '../domain/dayNotes'
import type { DayGroup, DayNote, Entry, ReviewOrder } from '../domain/types'

export interface DayNotesListOptions {
  dayNotes: readonly DayNote[]
  groups: readonly DayGroup<Entry>[]
  onSaveDayNote: (day: string, text: string) => string | null
  onCloseAll: () => void
  onJumpToDay: (dayKey: string) => void
}

interface NoteEdit {
  dayKey: string
  draft: string
  error: string | null
}

export function useDayNotesList({ dayNotes, groups, onSaveDayNote, onCloseAll, onJumpToDay }: DayNotesListOptions) {
  const [order, setOrder] = useState<ReviewOrder>('newest')
  const [query, setQuery] = useState('')
  const [expandedDay, setExpandedDay] = useState<string | null>(null)
  const [edit, setEdit] = useState<NoteEdit | null>(null)
  const editInput = useRef<HTMLTextAreaElement>(null)
  const allRows = useMemo(() => getDayNoteRows(dayNotes, groups, order), [dayNotes, groups, order])
  const rows = useMemo(() => filterDayNoteRows(allRows, query), [allRows, query])

  // 只在打开编辑时聚焦，查找让同一行重新出现时不抢焦点。
  useEffect(() => {
    editInput.current?.focus()
  }, [edit?.dayKey])

  function startEdit(row: (typeof rows)[number]) {
    setEdit({ dayKey: row.dayKey, draft: row.text, error: null })
  }

  function save(text: string) {
    if (!edit) return
    const error = onSaveDayNote(edit.dayKey, text)
    setEdit(error ? { ...edit, error } : null)
  }

  // 查找只隐藏行。即使草稿不可见，Escape 和原生取消也应先退出编辑。
  const editor = edit ? {
    ...edit,
    input: editInput,
    change: (draft: string) => setEdit({ ...edit, draft, error: null }),
    cancel: () => setEdit(null),
    save: () => save(edit.draft),
    clear: () => save(''),
  } : null

  function onKeyDown(event: KeyboardEvent<HTMLDialogElement>) {
    if (!editor || event.key !== 'Escape' || event.nativeEvent.isComposing) return
    event.preventDefault()
    editor.cancel()
  }

  function select(row: (typeof rows)[number]) {
    if (row.count === null) {
      setExpandedDay(row.dayKey)
      return
    }
    onCloseAll()
    // 等模态框卸载，日期标题才能接收焦点。
    requestAnimationFrame(() => onJumpToDay(row.dayKey))
  }

  return {
    order, setOrder, query, setQuery, rows, hasNotes: allRows.length > 0,
    expandedDay, select, startEdit, editor, onKeyDown,
  }
}

export function DayNotesList({
  order, setOrder, query, setQuery, rows, hasNotes, expandedDay, select, startEdit, editor,
}: ReturnType<typeof useDayNotesList>) {
  const input = useRef<HTMLInputElement>(null)
  const expandedRow = useRef<HTMLLIElement>(null)
  useEffect(() => {
    expandedRow.current?.scrollIntoView({ block: 'nearest' })
  }, [expandedDay])

  return (
    <>
      <div className="mb-2 flex min-w-0 shrink-0 items-center gap-1">
        <input
          ref={input}
          type="text"
          aria-label="查找备注"
          placeholder="查找备注"
          autoComplete="off"
          value={query}
          onChange={event => setQuery(event.currentTarget.value)}
          className="h-10 min-w-0 flex-1 rounded-lg border border-[#2f4a3c] bg-[#0b0b0c] px-2 text-[14px] text-[#e6e6e8] focus-visible:outline-2 focus-visible:outline-[#7ee2a8]"
        />
        {query && (
          <button
            type="button"
            aria-label="清空查找备注"
            onClick={() => {
              setQuery('')
              input.current?.focus()
            }}
            className="h-10 shrink-0 rounded-lg px-2 text-[13px] text-[#7ee2a8] focus-visible:outline-2 focus-visible:outline-[#7ee2a8]"
          >
            清空
          </button>
        )}
      </div>
      <div role="group" aria-label="备注排序" className="mb-2 grid min-w-0 shrink-0 grid-cols-2 gap-1">
        {(['newest', 'oldest'] as const).map(value => (
          <button
            key={value}
            type="button"
            aria-pressed={order === value}
            onClick={() => setOrder(value)}
            className="min-h-10 min-w-0 rounded-lg text-[13px] text-[#9a9aa2] focus-visible:outline-2 focus-visible:outline-[#7ee2a8] aria-pressed:bg-[#14201a] aria-pressed:text-[#7ee2a8] aria-pressed:inset-ring-1 aria-pressed:inset-ring-[#2f4a3c]"
          >
            {value === 'newest' ? '从新到旧' : '从早到晚'}
          </button>
        ))}
      </div>
      {!rows.length && (
        <p role="status" className="min-w-0 py-8 text-center text-[14px] break-all text-[#9a9aa2]">
          {hasNotes ? '没有匹配的备注' : '还没有每日备注'}
        </p>
      )}
      <ul className="min-h-0 min-w-0 divide-y divide-[#232326] overflow-y-auto overscroll-contain empty:hidden">
        {rows.map(row => {
          const expanded = row.count === null && row.dayKey === expandedDay
          return (
            <li key={row.dayKey} ref={expanded ? expandedRow : undefined} className="min-w-0">
              <div className="flex min-w-0 items-center gap-1">
                <button
                  type="button"
                  aria-expanded={row.count === null ? expanded : undefined}
                  onClick={() => select(row)}
                  className="block w-full min-w-0 flex-1 rounded-lg px-2 py-3 text-left active:bg-[#1b1b1f] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#7ee2a8]"
                >
                  <span className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2 text-[14px] tabular-nums">
                    {row.dayKey}
                    <span className="text-[12px] text-[#9a9aa2]">
                      {row.count === null ? '当前时间线无记录' : `${row.count} 条`}
                    </span>
                  </span>
                  <span className={`mt-1 block min-w-0 text-[14px] text-[#c9c9ce] ${expanded ? 'break-all' : 'truncate'}`}>
                    {row.preview}
                  </span>
                </button>
                {editor?.dayKey !== row.dayKey && (
                  <button
                    type="button"
                    aria-label={`编辑 ${row.dayKey} 的备注`}
                    onClick={() => startEdit(row)}
                    className="h-10 shrink-0 rounded-lg px-2 text-[13px] text-[#7ee2a8] active:bg-[#14201a]"
                  >
                    编辑
                  </button>
                )}
              </div>
              {expanded && (
                <p role="status" className="min-w-0 px-2 pb-3 text-[13px] break-all text-[#7ee2a8]">
                  这一天在当前时间线里没有记录
                </p>
              )}
              {editor?.dayKey === row.dayKey && (
                <div className="min-w-0 px-2 pb-3">
                  <textarea
                    ref={editor.input}
                    aria-label={`${row.dayKey} 的备注`}
                    rows={3}
                    value={editor.draft}
                    onChange={event => editor.change(event.currentTarget.value)}
                    className="block w-full min-w-0 resize-y rounded-lg border border-[#2f4a3c] bg-[#131315] p-2 text-[14px] break-all text-[#e6e6e8] focus:outline-[#7ee2a8]"
                  />
                  {editor.error && (
                    <p role="alert" className="mt-1 min-w-0 text-[13px] break-all text-[#e8b4b4]">{editor.error}</p>
                  )}
                  <div className="mt-1 flex min-w-0 flex-wrap items-center justify-end gap-2 text-[13px]">
                    <button type="button" onClick={editor.clear} className="mr-auto h-9 px-3 text-[#e8b4b4]">清除</button>
                    <button type="button" onClick={editor.cancel} className="h-9 px-3 text-[#a1a1a8]">取消</button>
                    <button type="button" onClick={editor.save} className="h-9 rounded-lg bg-[#14201a] px-3 text-[#7ee2a8]">保存</button>
                  </div>
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </>
  )
}
