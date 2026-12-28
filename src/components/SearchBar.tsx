import { useMemo, type Ref } from 'react'
import type { SearchFilters } from '../domain/search'
import { formatSearchResultsMarkdown } from '../domain/summary'
import type { Entry } from '../domain/types'
import { useCopyFeedback, type CopyFeedback } from './clipboard'

const DATE_RANGES = [
  ['all', '全部'],
  ['today', '今天'],
  ['thisWeek', '本周'],
  ['thisMonth', '本月'],
] as const

function chipClass(active: boolean): string {
  return `shrink-0 whitespace-nowrap rounded-full border px-2.5 py-1 text-[12px] ${
    active
      ? 'border-[#2f4a3c] bg-[#14201a] text-[#7ee2a8]'
      : 'border-[#232326] text-[#7a7a80]'
  }`
}

function revealTag(button: HTMLButtonElement | null) {
  button?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}

export function searchCopyLabel(feedback: CopyFeedback | null, key: symbol): string {
  if (feedback?.key !== key) return '复制结果'
  return feedback.ok ? '已复制' : '复制失败'
}

interface SearchBarProps {
  inputRef: Ref<HTMLInputElement>
  filters: SearchFilters
  onChange: (changes: Partial<SearchFilters>) => void
  tags: { tag: string; count: number }[]
  entries: readonly Entry[]
  totalCount: number
  hasActiveFilter: boolean
  onClearFilters: () => void
}

export function SearchBar({
  inputRef,
  filters,
  onChange,
  tags,
  entries,
  totalCount,
  hasActiveFilter,
  onClearFilters,
}: SearchBarProps) {
  const { query, dateRange = 'all', dayKey, pinnedOnly = false, untaggedOnly = false } = filters
  // null 对应「全部标签」，无标签模式下这一组按钮都不选中。
  const activeTag = untaggedOnly ? undefined : filters.tag
  const { copy, feedback } = useCopyFeedback(1800)
  // 切回相同条件也不复用之前的反馈，包括迟到的剪贴板写入结果。
  const copyKey = useMemo(() => Symbol(), [entries, filters])
  const copyLabel = searchCopyLabel(feedback, copyKey)
  const matchCount = entries.length
  return (
    <div className="px-4 pb-2">
      <div className="flex items-center gap-2 rounded-xl border border-[#232326] bg-[#131315] pr-1 pl-3 focus-within:border-[#3a3a40]">
        <input
          ref={inputRef}
          type="text"
          enterKeyHint="search"
          value={query}
          onChange={(e) => onChange({ query: e.target.value })}
          aria-label="搜索记录或标签"
          placeholder="搜索记录或标签"
          autoComplete="off"
          className="min-w-0 flex-1 py-2 text-[14px] text-[#ededed] outline-none placeholder:text-[#4a4a50]"
        />
        {hasActiveFilter && (
          <>
            <span role="status" className="shrink-0 whitespace-nowrap text-[12px] tabular-nums text-[#a1a1a8]">
              找到 {matchCount} 条<span className="sr-only">，共 {totalCount} 条</span>
            </span>
            <button
              type="button"
              aria-label="清空全部筛选"
              onClick={onClearFilters}
              className="shrink-0 whitespace-nowrap px-2 py-2 text-[13px] text-[#7ee2a8]"
            >
              清空
            </button>
          </>
        )}
        <button
          type="button"
          aria-label="复制结果为 Markdown"
          disabled={matchCount === 0}
          onClick={() => void copy(formatSearchResultsMarkdown(entries, filters), copyKey)}
          className={`h-9 w-16 shrink-0 rounded-lg whitespace-nowrap text-[13px] active:bg-[#14201a] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#7ee2a8] disabled:opacity-40 ${
            copyLabel === '复制失败' ? 'text-[#e8b4b4]' : 'text-[#7ee2a8]'
          }`}
        >
          {copyLabel}
        </button>
        <span className="sr-only" aria-live="polite" aria-atomic="true">
          {copyLabel === '复制结果' ? '' : copyLabel}
        </span>
      </div>
      <div className="no-scrollbar mt-2 flex max-w-sm gap-1.5 overflow-x-auto">
        <div role="group" aria-label="按时间筛选" className="grid min-w-max flex-1 grid-cols-4 gap-1.5">
          {DATE_RANGES.map(([range, label]) => {
            const active = dayKey === undefined && dateRange === range
            return (
              <button
                key={range}
                type="button"
                aria-pressed={active}
                onClick={() => onChange({ dateRange: range, dayKey: undefined })}
                className={chipClass(active)}
              >
                {label}
              </button>
            )
          })}
        </div>
        <button
          type="button"
          aria-pressed={pinnedOnly}
          onClick={() => onChange({ pinnedOnly: !pinnedOnly })}
          className={chipClass(pinnedOnly)}
        >
          仅看置顶
        </button>
        <button
          type="button"
          aria-pressed={untaggedOnly}
          onClick={() => onChange({ untaggedOnly: !untaggedOnly })}
          className={chipClass(untaggedOnly)}
        >
          无标签
        </button>
      </div>
      {(dayKey !== undefined || tags.length > 0) && (
        <div className="mt-2 flex items-center gap-1.5 pb-0.5">
          {dayKey !== undefined && (
            <button
              type="button"
              aria-label={`清除日期筛选 ${dayKey}`}
              onClick={() => onChange({ dayKey: undefined })}
              className={chipClass(true)}
            >
              {dayKey} <span aria-hidden="true">×</span>
            </button>
          )}
          {tags.length > 0 && (
            <div
              role="group"
              aria-label="按标签筛选"
              className="no-scrollbar flex min-w-0 gap-1.5 overflow-x-auto"
            >
              <button
                ref={activeTag === null ? revealTag : undefined}
                type="button"
                aria-pressed={activeTag === null}
                onClick={() => onChange({ tag: null })}
                className={chipClass(activeTag === null)}
              >
                全部标签
              </button>
              {tags.map(({ tag, count }) => (
                <button
                  key={tag}
                  ref={activeTag === tag ? revealTag : undefined}
                  type="button"
                  aria-pressed={activeTag === tag}
                  onClick={() => onChange({ tag: activeTag === tag ? null : tag })}
                  className={chipClass(activeTag === tag)}
                >
                  #{tag}
                  <span className="ml-1 tabular-nums text-[#4a4a50]">{count}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
