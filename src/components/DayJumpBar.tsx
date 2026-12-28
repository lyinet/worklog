import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { flushSync } from 'react-dom'
import { getAvailableDays, getDayJumpRows, resolveNearestDayKey } from '../domain/dateJump'
import { canExpandDayNote } from '../domain/dayNotes'
import type { DayGroup, DayNote, Entry } from '../domain/types'
import { DayJumpList } from './DayJumpList'

interface DayJumpBarProps {
  groups: readonly DayGroup<Entry>[]
  dayNotes?: ReadonlyMap<string, DayNote>
  onJump: (dayKey: string) => void
}

interface ListState {
  query: string
  expandedDay: string | null
}

const controlStyle = 'h-10 w-full min-w-0 rounded-lg border border-[#2f4a3c] bg-[#0b0b0c] px-1.5 text-[13px] tabular-nums [color-scheme:dark] focus-visible:outline-2 focus-visible:outline-[#7ee2a8]'

export function scheduleDayJumpDismiss(dismiss: () => void) {
  const timer = setTimeout(dismiss, 2500)
  return () => clearTimeout(timer)
}

export function useDayJumpBar({ groups, dayNotes, onJump }: DayJumpBarProps) {
  const days = useMemo(() => getAvailableDays(groups), [groups])
  const buttonRef = useRef<HTMLButtonElement>(null)
  // 关闭列表时一起丢弃查找内容和展开的日期。
  const [listState, setListState] = useState<ListState | null>(null)
  const [fallback, setFallback] = useState<{ dayKey: string; days: typeof days } | null>(null)

  useEffect(() => {
    if (!fallback) return
    if (fallback.days !== days) {
      setFallback(null)
      return
    }
    return scheduleDayJumpDismiss(() => setFallback(null))
  }, [fallback, days])

  function select(value: string) {
    const match = resolveNearestDayKey(value, days.map((day) => day.dayKey))
    if (!match) return
    // jumpToDay 会立即滚动到标题，先让收起后的布局生效。
    if (listState) flushSync(() => setListState(null))
    setFallback(match.exact ? null : { dayKey: match.dayKey, days })
    onJump(match.dayKey)
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!listState || event.key !== 'Escape' || event.nativeEvent.isComposing || event.keyCode === 229) return
    // 让全局快捷键跳过这次 Escape，保留时间线搜索和多选状态。
    event.preventDefault()
    setListState(null)
    buttonRef.current?.focus()
  }

  function toggleFullText(dayKey: string) {
    setListState(current => current && {
      ...current,
      expandedDay: current.expandedDay === dayKey ? null : dayKey,
    })
  }

  const toggle = () => setListState(current => current ? null : { query: '', expandedDay: null })
  const list = listState && {
    query: listState.query,
    onQueryChange: (query: string) => {
      setListState(current => current && current.query !== query ? { query, expandedDay: null } : current)
    },
    items: getDayJumpRows(days, dayNotes, listState.query).map(row => {
      const text = dayNotes?.get(row.dayKey)?.text ?? ''
      const expandable = !!text && canExpandDayNote(text)
      return {
        ...row,
        text,
        expanded: expandable && listState.expandedDay === row.dayKey,
        toggleFullText: expandable ? () => toggleFullText(row.dayKey) : null,
        jump: () => select(row.dayKey),
      }
    }),
  }

  if (days.length < 2 && listState) {
    setListState(null)
  } else if (listState?.expandedDay && !list?.items.some(item => item.expanded)) {
    // 日期移出结果或备注不再可展开时，丢弃旧选择，避免恢复后自动展开。
    setListState({ ...listState, expandedDay: null })
  }

  // 筛选结果变化后，即使原目标仍在列表里，旧提示也不再适用。
  const message = fallback?.days === days ? `该日无记录，已跳至最近：${fallback.dayKey}` : ''
  return { days, select, message, buttonRef, toggle, onKeyDown, list }
}

export function DayJumpBar(props: DayJumpBarProps) {
  const { days, select, message, buttonRef, toggle, onKeyDown, list } = useDayJumpBar(props)
  const listId = useId()
  if (days.length < 2) return null

  return (
    <>
      <div className="mb-2 grid min-w-0 grid-cols-2 gap-1.5" onKeyDown={onKeyDown}>
        <button
          ref={buttonRef}
          type="button"
          aria-label="跳到某天"
          aria-expanded={list !== null}
          aria-controls={list ? listId : undefined}
          onClick={toggle}
          className={`${controlStyle} text-[#7ee2a8]`}
        >
          跳到某天
        </button>
        {/* 受控值保持为空，允许连续选择同一天。 */}
        <input
          type="date"
          aria-label="按日期跳转"
          value=""
          onChange={(event) => select(event.currentTarget.value)}
          className={`${controlStyle} text-[#c9c9ce]`}
        />
        {list && <DayJumpList id={listId} {...list} />}
      </div>
      {/* 从实际位置下移一个标题高度，短列表未滚动时也让开首个标题和复制按钮。 */}
      <div role="status" className="pointer-events-none sticky top-0 z-[5] flex h-0 translate-y-10 justify-center">
        {message && (
          <span className="h-fit whitespace-nowrap rounded-lg border border-[#2f4a3c] bg-[#14201a] px-3 py-2 text-[12px] text-[#7ee2a8]">
            {message}
          </span>
        )}
      </div>
    </>
  )
}
