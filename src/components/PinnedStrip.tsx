import { useMemo, useRef, useState } from 'react'
import { splitHighlight } from '../domain/highlight'
import { getPinnedEntries, pinnedStripView, pinnedSummary } from '../domain/pinnedStrip'
import type { DayGroup, Entry } from '../domain/types'

interface PinnedStripProps {
  groups: readonly DayGroup<Entry>[]
  onJump: (id: string) => void
  onTogglePin: (id: string) => Promise<void>
  highlightQuery?: string
}

const buttonStyle = 'min-h-11 rounded-lg active:bg-[#1c3026] focus-visible:outline-2 focus-visible:outline-[#7ee2a8]'

export function usePinnedStrip({ groups, onJump, onTogglePin }: PinnedStripProps) {
  const [expanded, setExpanded] = useState(false)
  const pending = useRef(new Set<string>())
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set())
  const [failedId, setFailedId] = useState<string | null>(null)
  const pinned = useMemo(() => getPinnedEntries(groups.flatMap((group) => group.entries)), [groups])
  const { visible, hiddenCount, canExpand } = pinnedStripView(pinned, expanded)

  // 缩到无需折叠时重置，之后恢复更多结果仍从前三条开始。
  if (expanded && !canExpand) setExpanded(false)
  // 筛选可能暂时隐藏失败行，只有在分组中确认已取消置顶时才清除提示。
  if (
    failedId !== null &&
    !pinned.some((entry) => entry.id === failedId) &&
    groups.some((group) => group.entries.some((entry) => entry.id === failedId))
  ) {
    setFailedId(null)
  }

  async function unpin(id: string) {
    // 同一轮点击可能早于 disabled 生效，不能把两次切换都排进写入队列。
    const ids = pending.current
    if (ids.has(id)) return
    ids.add(id)
    setBusy(new Set(ids))
    setFailedId(null)
    try {
      await onTogglePin(id)
    } catch {
      // 存储失败由 useEntries 回滚并提示，回调本身拒绝时也允许重试。
      setFailedId(id)
    } finally {
      ids.delete(id)
      setBusy(new Set(ids))
    }
  }

  return {
    count: pinned.length, expanded, canExpand, hiddenCount,
    toggleExpanded: () => setExpanded((value) => !value),
    items: visible.map(({ id, text }) => ({
      id, summary: pinnedSummary(text), busy: busy.has(id), failed: failedId === id,
      jump: () => onJump(id),
      unpin: () => unpin(id),
    })),
  }
}

export function PinnedStrip({ highlightQuery = '', ...props }: PinnedStripProps) {
  const { count, expanded, canExpand, hiddenCount, toggleExpanded, items } = usePinnedStrip(props)
  if (!count) return null

  return (
    <section aria-label="置顶" className="mb-3 rounded-2xl border border-[#23382e] bg-[#0f1713] px-3">
      <div className="flex min-h-9 items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-[13px] font-medium text-[#7ee2a8]">
          置顶
          <span className="text-[12px] font-normal tabular-nums text-[#9a9aa2]">{count} 条</span>
        </h2>
        {canExpand && (
          <button
            type="button"
            aria-expanded={expanded}
            onClick={toggleExpanded}
            className={`${buttonStyle} -mr-2 px-2 text-[13px] text-[#7ee2a8]`}
          >
            {hiddenCount > 0 && <span className="mr-2 text-[12px] text-[#9a9aa2]">还有 {hiddenCount} 条</span>}
            {expanded ? '收起' : '展开全部'}
          </button>
        )}
      </div>
      <ul>
        {items.map(({ id, summary, jump, unpin, busy, failed }) => (
          <li key={id} className="border-t border-[#1e2a23]">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={jump}
                className={`${buttonStyle} min-w-0 flex-1 text-left text-[14px] text-[#e6e6e8]`}
              >
                <span className="sr-only">跳转到记录：</span>
                <span className="block truncate">
                  {splitHighlight(summary, highlightQuery).map((part, index) =>
                    part.match ? (
                      <mark
                        key={index}
                        className="rounded-[2px] bg-[#f4bd63] px-0.5 text-[#211706] [font:inherit] [line-height:inherit]"
                      >
                        {part.text}
                      </mark>
                    ) : (
                      part.text
                    ),
                  )}
                </span>
              </button>
              <button
                type="button"
                aria-label={`取消置顶：${summary}`}
                disabled={busy}
                onClick={unpin}
                className={`${buttonStyle} -mr-2 shrink-0 whitespace-nowrap px-2 text-[12px] text-[#9a9aa2] disabled:opacity-40`}
              >
                取消置顶
              </button>
            </div>
            {failed && <p role="alert" className="pb-2 text-[12px] text-[#e8b4b4]">取消置顶失败，请重试</p>}
          </li>
        ))}
      </ul>
    </section>
  )
}
