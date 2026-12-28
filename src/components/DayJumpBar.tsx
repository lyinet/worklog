import { useEffect, useMemo, useState } from 'react'
import { getAvailableDays, resolveNearestDayKey } from '../domain/dateJump'
import type { DayGroup, Entry } from '../domain/types'

interface DayJumpBarProps {
  groups: readonly DayGroup<Entry>[]
  onJump: (dayKey: string) => void
}

const controlStyle = 'h-10 w-full min-w-0 rounded-lg border border-[#2f4a3c] bg-[#0b0b0c] px-1.5 text-[13px] tabular-nums [color-scheme:dark] focus-visible:outline-2 focus-visible:outline-[#7ee2a8]'

export function scheduleDayJumpDismiss(dismiss: () => void) {
  const timer = setTimeout(dismiss, 2500)
  return () => clearTimeout(timer)
}

export function useDayJumpBar({ groups, onJump }: DayJumpBarProps) {
  const days = useMemo(() => getAvailableDays(groups), [groups])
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
    setFallback(match.exact ? null : { dayKey: match.dayKey, days })
    onJump(match.dayKey)
  }

  // 筛选结果变化后，即使原目标仍在列表里，旧提示也不再适用。
  const message = fallback?.days === days ? `该日无记录，已跳至最近：${fallback.dayKey}` : ''
  return { days, select, message }
}

export function DayJumpBar(props: DayJumpBarProps) {
  const { days, select, message } = useDayJumpBar(props)
  if (days.length < 2) return null

  return (
    <>
      {/* 受控值保持为空，允许连续选择同一天。 */}
      <div className="mb-2 grid grid-cols-2 gap-1.5">
        <select
          aria-label="跳到某天"
          value=""
          onChange={(event) => select(event.currentTarget.value)}
          className={`${controlStyle} text-[#7ee2a8]`}
        >
          <option value="" disabled>跳到某天</option>
          {days.map(({ dayKey, count }) => (
            <option key={dayKey} value={dayKey}>{dayKey} · {count} 条</option>
          ))}
        </select>
        <input
          type="date"
          aria-label="按日期跳转"
          value=""
          onChange={(event) => select(event.currentTarget.value)}
          className={`${controlStyle} text-[#c9c9ce]`}
        />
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
