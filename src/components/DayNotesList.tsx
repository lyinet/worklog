import { useEffect, useMemo, useRef, useState } from 'react'
import { getDayNoteRows } from '../domain/dayNotes'
import type { DayGroup, DayNote, Entry, ReviewOrder } from '../domain/types'

export interface DayNotesListOptions {
  dayNotes: readonly DayNote[]
  groups: readonly DayGroup<Entry>[]
  onCloseAll: () => void
  onJumpToDay: (dayKey: string) => void
}

export function useDayNotesList({ dayNotes, groups, onCloseAll, onJumpToDay }: DayNotesListOptions) {
  const [order, setOrder] = useState<ReviewOrder>('newest')
  const [expandedDay, setExpandedDay] = useState<string | null>(null)
  const rows = useMemo(() => getDayNoteRows(dayNotes, groups, order), [dayNotes, groups, order])

  function select(row: (typeof rows)[number]) {
    if (row.count === null) {
      setExpandedDay(row.dayKey)
      return
    }
    onCloseAll()
    // 等模态框卸载，日期标题才能接收焦点。
    requestAnimationFrame(() => onJumpToDay(row.dayKey))
  }

  return { order, setOrder, rows, expandedDay, select }
}

export function DayNotesList({ order, setOrder, rows, expandedDay, select }: ReturnType<typeof useDayNotesList>) {
  const expandedRow = useRef<HTMLLIElement>(null)
  useEffect(() => {
    expandedRow.current?.scrollIntoView({ block: 'nearest' })
  }, [expandedDay])

  if (!rows.length) {
    return <p role="status" className="py-8 text-center text-[14px] text-[#9a9aa2]">还没有每日备注</p>
  }

  return (
    <>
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
      <ul className="min-h-0 min-w-0 divide-y divide-[#232326] overflow-y-auto overscroll-contain">
        {rows.map(row => {
          const expanded = row.count === null && row.dayKey === expandedDay
          return (
            <li key={row.dayKey} ref={expanded ? expandedRow : undefined} className="min-w-0">
              <button
                type="button"
                aria-expanded={row.count === null ? expanded : undefined}
                onClick={() => select(row)}
                className="block w-full min-w-0 rounded-lg px-2 py-3 text-left active:bg-[#1b1b1f] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#7ee2a8]"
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
              {expanded && (
                <p role="status" className="min-w-0 px-2 pb-3 text-[13px] text-[#7ee2a8]">
                  这一天在当前时间线里没有记录
                </p>
              )}
            </li>
          )
        })}
      </ul>
    </>
  )
}
