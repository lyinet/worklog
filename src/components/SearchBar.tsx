import type { SearchDateRange } from '../domain/search'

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

interface SearchBarProps {
  query: string
  onQueryChange: (value: string) => void
  tags: { tag: string; count: number }[]
  activeTag: string | null
  onTagChange: (tag: string | null) => void
  dateRange: SearchDateRange
  onDateRangeChange: (range: SearchDateRange) => void
  pinnedOnly: boolean
  onPinnedOnlyChange: (value: boolean) => void
  matchCount: number
  totalCount: number
  hasActiveFilter: boolean
  onClearFilters: () => void
}

export function SearchBar({
  query,
  onQueryChange,
  tags,
  activeTag,
  onTagChange,
  dateRange,
  onDateRangeChange,
  pinnedOnly,
  onPinnedOnlyChange,
  matchCount,
  totalCount,
  hasActiveFilter,
  onClearFilters,
}: SearchBarProps) {
  return (
    <div className="px-4 pb-2">
      <div className="flex items-center gap-2 rounded-xl border border-[#232326] bg-[#131315] pr-1 pl-3 focus-within:border-[#3a3a40]">
        <input
          type="text"
          enterKeyHint="search"
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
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
              className="shrink-0 px-2 py-2 text-[13px] text-[#7ee2a8]"
            >
              清空
            </button>
          </>
        )}
      </div>
      <div className="mt-2 flex max-w-sm gap-1.5">
        <div role="group" aria-label="按时间筛选" className="grid flex-1 grid-cols-4 gap-1.5">
          {DATE_RANGES.map(([range, label]) => (
            <button
              key={range}
              type="button"
              aria-pressed={dateRange === range}
              onClick={() => onDateRangeChange(range)}
              className={chipClass(dateRange === range)}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          aria-pressed={pinnedOnly}
          onClick={() => onPinnedOnlyChange(!pinnedOnly)}
          className={chipClass(pinnedOnly)}
        >
          仅看置顶
        </button>
      </div>
      {tags.length > 0 && (
        <div
          role="group"
          aria-label="按标签筛选"
          className="no-scrollbar mt-2 flex gap-1.5 overflow-x-auto pb-0.5"
        >
          <button
            type="button"
            aria-pressed={activeTag === null}
            onClick={() => onTagChange(null)}
            className={chipClass(activeTag === null)}
          >
            全部标签
          </button>
          {tags.map(({ tag, count }) => (
            <button
              key={tag}
              type="button"
              aria-pressed={activeTag === tag}
              onClick={() => onTagChange(activeTag === tag ? null : tag)}
              className={chipClass(activeTag === tag)}
            >
              #{tag}
              <span className="ml-1 tabular-nums text-[#4a4a50]">{count}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
