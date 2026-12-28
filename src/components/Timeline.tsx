import { useEffect, useImperativeHandle, useMemo, type Ref } from 'react'
import { dayToMarkdown, dayToPlainText } from '../domain/summary'
import type { TagSuggestion } from '../domain/tagSuggest'
import type { DayGroup, Entry, ReviewOrder } from '../domain/types'
import type { EditDraft } from '../storage/editDraft'
import { useCopyFeedback } from './clipboard'
import { DayJumpBar } from './DayJumpBar'
import { createEntryJump, dayHeadingId, entryRowId } from './entryJump'
import { EntryRow } from './EntryRow'
import { PinnedStrip } from './PinnedStrip'

const copyButton = 'h-9 shrink-0 rounded-lg px-1.5 text-[12px] whitespace-nowrap text-[#7ee2a8] active:bg-[#14201a]'
const reviewOptions = [
  { order: 'newest', label: '从新到旧' },
  { order: 'oldest', label: '从早到晚' },
] as const

export interface TimelineHandle {
  jump: (id: string) => void
}

interface TimelineProps {
  ref?: Ref<TimelineHandle>
  groups: DayGroup<Entry>[]
  reviewOrder: ReviewOrder
  onReviewOrderChange: (order: ReviewOrder) => void
  rankedTags: readonly TagSuggestion[]
  onUpdate: (id: string, text: string, createdAt?: number) => Promise<boolean | void>
  onTogglePin: (id: string) => Promise<void>
  onDuplicate: (id: string) => Promise<void>
  onDelete: (id: string) => Promise<void>
  onTagClick: (tag: string) => void
  onTryRecord: () => void
  highlightQuery?: string
  selectionMode?: boolean
  selectedIds?: ReadonlySet<string>
  onToggleSelect?: (id: string) => void
  restoredEdit?: EditDraft
  onRestoredEdit?: (id: string) => void
}

export function useDayCopy(reviewOrder: ReviewOrder) {
  const { copy, feedback } = useCopyFeedback(1800)

  // 日报会稳定地按时间升序排列，先还原同一时刻记录的原始先后。
  function dayForCopy(group: DayGroup<Entry>) {
    return reviewOrder === 'oldest' ? { ...group, entries: [...group.entries].reverse() } : group
  }

  return {
    feedback,
    copyMarkdown: (group: DayGroup<Entry>) => void copy(dayToMarkdown(dayForCopy(group)), group.key),
    copyPlainText: (group: DayGroup<Entry>) => void copy(dayToPlainText(dayForCopy(group)), group.key + ':plain'),
  }
}

export function Timeline({
  ref,
  groups,
  reviewOrder,
  onReviewOrderChange,
  rankedTags,
  onUpdate,
  onTogglePin,
  onDuplicate,
  onDelete,
  onTagClick,
  onTryRecord,
  highlightQuery = '',
  selectionMode = false,
  selectedIds = new Set<string>(),
  onToggleSelect,
  restoredEdit,
  onRestoredEdit,
}: TimelineProps) {
  const { copyMarkdown, copyPlainText, feedback } = useDayCopy(reviewOrder)
  const { jump, jumpToDay, clear } = useMemo(createEntryJump, [])
  useImperativeHandle(ref, () => ({ jump }), [jump])
  useEffect(() => clear, [clear])

  if (groups.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center">
        <p className="text-[17px] font-medium text-[#c9c9ce]">还没有记录</p>
        <p className="mt-3 text-[13px] leading-6 text-[#6b6b72]">
          写一句就行，用 <span className="text-[#7ee2a8]">#标签</span> 归类
        </p>
        <p className="text-[13px] leading-6 text-[#6b6b72]">所有数据只存在这台手机上</p>
        <button
          onClick={onTryRecord}
          className="mt-5 rounded-xl border border-[#2f4a3c] bg-[#14201a] px-5 py-2.5 text-[14px] font-medium text-[#7ee2a8] transition active:scale-95"
        >
          试试记一条
        </button>
      </div>
    )
  }

  return (
    <div className="space-y-1">
      <div role="group" aria-label="回看顺序" className="mb-2 flex min-w-0 items-center gap-1">
        <span className="mr-auto min-w-0 truncate text-[13px] text-[#9a9aa2]">回看顺序</span>
        {reviewOptions.map(({ order, label }) => (
          <button
            key={order}
            type="button"
            aria-pressed={reviewOrder === order}
            onClick={() => onReviewOrderChange(order)}
            className="h-10 shrink-0 rounded-lg px-3 text-[13px] whitespace-nowrap text-[#9a9aa2] focus-visible:outline-2 focus-visible:outline-[#7ee2a8] aria-pressed:bg-[#14201a] aria-pressed:font-medium aria-pressed:text-[#7ee2a8] aria-pressed:inset-ring-1 aria-pressed:inset-ring-[#2f4a3c]"
          >
            {label}
          </button>
        ))}
      </div>
      <DayJumpBar groups={groups} onJump={jumpToDay} />
      {!selectionMode && (
        <PinnedStrip
          groups={groups}
          onJump={jump}
          onTogglePin={onTogglePin}
          highlightQuery={highlightQuery}
        />
      )}
      {groups.map((group) => (
        <section key={group.key}>
          <h2
            id={dayHeadingId(group.key)}
            tabIndex={-1}
            className="sticky top-0 z-10 -mx-4 flex items-center gap-1.5 bg-[#0b0b0c]/95 px-4 backdrop-blur focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#7ee2a8] data-[highlighted]:bg-[#14201a] data-[highlighted]:inset-ring-1 data-[highlighted]:inset-ring-[#7ee2a8]"
          >
            <span className="truncate text-[13px] font-medium text-[#c9c9ce]">
              {group.relative ?? group.label}
            </span>
            {group.relative && <span className="truncate text-[12px] text-[#4a4a50]">{group.label}</span>}
            <span className="ml-auto shrink-0 text-[12px] tabular-nums text-[#6b6b72]">
              {group.entries.length} 条
            </span>
            <button
              type="button"
              aria-label={`复制 ${group.label} 的记录`}
              onClick={() => copyMarkdown(group)}
              className={copyButton}
            >
              <span aria-live="polite">
                {feedback?.key !== group.key ? '复制' : feedback.ok ? '已复制' : (
                  <span className="text-[#e8b4b4]">复制失败</span>
                )}
              </span>
            </button>
            <button
              type="button"
              aria-label={`复制 ${group.label} 的记录为纯文本`}
              onClick={() => copyPlainText(group)}
              className={`${copyButton} -mr-1.5`}
            >
              <span aria-live="polite">
                {feedback?.key !== group.key + ':plain' ? '复制纯文本' : feedback.ok ? '已复制纯文本' : (
                  <span className="text-[#e8b4b4]">复制失败</span>
                )}
              </span>
            </button>
          </h2>
          <div className="divide-y divide-[#17171a]">
            {group.entries.map((entry) => (
              <div
                key={entry.id}
                id={entryRowId(entry.id)}
                tabIndex={-1}
                className="focus-visible:outline-2 focus-visible:outline-[#7ee2a8] data-[highlighted]:rounded-xl data-[highlighted]:bg-[#14201a] data-[highlighted]:ring-1 data-[highlighted]:ring-[#7ee2a8]"
              >
                <EntryRow
                  entry={entry}
                  rankedTags={rankedTags}
                  onUpdate={onUpdate}
                  onTogglePin={onTogglePin}
                  onDuplicate={onDuplicate}
                  onDelete={onDelete}
                  onTagClick={onTagClick}
                  highlightQuery={highlightQuery}
                  selectionMode={selectionMode}
                  selected={selectedIds.has(entry.id)}
                  onToggleSelect={onToggleSelect}
                  restoredEdit={restoredEdit}
                  onRestoredEdit={onRestoredEdit}
                />
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}
