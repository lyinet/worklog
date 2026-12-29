import { useEffect, useMemo, useRef, useState, type Ref } from 'react'
import {
  isPresetActive,
  presetToFilters,
  type DeletedFilterPreset,
  type FilterPreset,
  type FilterPresetMutationResult,
} from '../domain/filterPresets'
import { selectedSearchTags, toggleSearchTag, type SearchDateRange, type SearchFilters } from '../domain/search'
import { formatSearchResultsMarkdown, formatSearchResultsPlainText } from '../domain/summary'
import { isValidDayRange } from '../domain/time'
import type { DayNote, Entry, ReviewOrder } from '../domain/types'
import { useCopyFeedback, type CopyFeedback } from './clipboard'
import { NoteLineBreaks } from './NoteLineBreaks'

const DATE_RANGES = [
  ['all', '全部'],
  ['today', '今天'],
  ['yesterday', '昨天'],
  ['recent7', '最近 7 天'],
  ['lastWeek', '上周'],
  ['thisWeek', '本周'],
  ['thisMonth', '本月'],
  ['lastMonth', '上月'],
  ['thisYear', '今年'],
  ['lastYear', '去年'],
] as const

const CUSTOM_DATE_FIELDS = [
  ['start', '开始日期'],
  ['end', '结束日期'],
] as const

const TAG_MATCH_MODES = [
  ['any', '满足任意'],
  ['all', '满足全部'],
] as const

export function dateRangeChange(dateRange: SearchDateRange): Partial<SearchFilters> {
  return { dateRange, dayKey: undefined, customRange: undefined }
}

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

export function handlePresetNameKeyDown(
  event: { key: string; preventDefault: () => void; stopPropagation: () => void },
  onCancel: () => void,
): void {
  if (event.key !== 'Escape') return
  event.preventDefault()
  event.stopPropagation()
  onCancel()
}

export function searchCopyLabel(feedback: CopyFeedback | null, key: symbol): string {
  if (feedback?.key !== key) return '复制结果'
  return feedback.ok ? '已复制' : '复制失败'
}

export function plainSearchCopyLabel(feedback: CopyFeedback | null, key: symbol): string {
  if (feedback?.key !== key) return '复制纯文本'
  return feedback.ok ? '已复制纯文本' : '复制失败'
}

export function useSearchCopy(
  entries: readonly Entry[],
  filters: SearchFilters,
  reviewOrder: ReviewOrder,
  matchedNotes?: ReadonlyMap<string, DayNote>,
  preserveLineBreaks = false,
) {
  const { copy, feedback } = useCopyFeedback(1800)
  const options = { preserveLineBreaks }
  // 切回相同条件或顺序时也不复用之前的反馈，包括迟到的剪贴板写入结果。
  const [copyKey, plainCopyKey] = useMemo(
    () => [Symbol('markdown'), Symbol('plain')] as const,
    [entries, filters, reviewOrder, matchedNotes, preserveLineBreaks],
  )
  const copyLabel = searchCopyLabel(feedback, copyKey)
  const plainCopyLabel = plainSearchCopyLabel(feedback, plainCopyKey)
  const copyAnnouncement = feedback?.key === copyKey
    ? copyLabel
    : feedback?.key === plainCopyKey
      ? plainCopyLabel
      : ''
  return {
    copyLabel, plainCopyLabel, copyAnnouncement,
    copyMarkdown: () =>
      void copy(formatSearchResultsMarkdown(entries, filters, reviewOrder, matchedNotes, options), copyKey),
    copyPlainText: () =>
      void copy(formatSearchResultsPlainText(entries, filters, reviewOrder, undefined, matchedNotes, options), plainCopyKey),
  }
}

interface SearchBarProps {
  inputRef: Ref<HTMLInputElement>
  filters: SearchFilters
  onChange: (changes: Partial<SearchFilters>) => void
  tags: { tag: string; count: number }[]
  entries: readonly Entry[]
  matchedNotes?: ReadonlyMap<string, DayNote>
  reviewOrder: ReviewOrder
  totalCount: number
  hasActiveFilter: boolean
  onClearFilters: () => void
  presets?: readonly FilterPreset[]
  onApplyPreset?: (filter: SearchFilters) => void
  onSavePreset?: (name: string, filter: SearchFilters) => FilterPresetMutationResult
  onDeletePreset?: (id: string) => FilterPresetMutationResult
  onRestorePreset?: (deleted: DeletedFilterPreset) => FilterPresetMutationResult
  onManagePresets?: () => void
}

type PresetFeedback = {
  action: 'save' | 'delete' | 'restore'
  message: string
}

export function presetErrorMessage(error: FilterPresetMutationResult['error']): string {
  switch (error) {
    case 'empty-name': return '请输入名称'
    case 'empty-filter': return '请先设置筛选'
    case 'invalid-range': return '请选择有效日期'
    case 'limit-reached': return '最多保存 20 个'
    case 'duplicate-name': return '名称已存在'
    case 'duplicate-filter': return '筛选已保存'
    case 'unchanged-filter': return '筛选条件未变化'
    case 'update-conflict': return '这个筛选已变化，请取消后重新编辑'
    case 'undo-update-conflict': return '这个筛选已变化，无法撤销'
    case 'restore-limit-reached': return '最多保存 20 个常用筛选，无法恢复'
    case 'restore-duplicate': return '已有相同筛选，无法恢复'
    case 'storage-failed': return '保存失败'
    case 'not-found': return '常用筛选不存在'
    default: return '保存失败'
  }
}

export function SearchBar({
  inputRef,
  filters,
  onChange,
  tags,
  entries,
  matchedNotes,
  reviewOrder,
  totalCount,
  hasActiveFilter,
  onClearFilters,
  presets = [],
  onApplyPreset,
  onSavePreset,
  onDeletePreset,
  onRestorePreset,
  onManagePresets,
}: SearchBarProps) {
  const { query, dateRange = 'all', customRange, pinnedOnly = false, untaggedOnly = false } = filters
  const excludeQuery = filters.excludeQuery ?? ''
  const dayKey = customRange ? undefined : filters.dayKey
  const invalidCustomRange = customRange !== undefined && !isValidDayRange(customRange)
  const selectedTags = selectedSearchTags(filters)
  const allTags = !untaggedOnly && selectedTags.length === 0
  const lastSelectedTag = selectedTags.at(-1)
  const tagCounts = new Map(tags.map(({ tag, count }) => [tag, count]))
  // 删掉最后一条相关记录后，仍保留已选标签，方便单独取消。
  for (const tag of selectedTags) {
    if (!tagCounts.has(tag)) tagCounts.set(tag, 0)
  }
  const [preserveLineBreaks, setPreserveLineBreaks] = useState(false)
  if (!hasActiveFilter && preserveLineBreaks) setPreserveLineBreaks(false)
  const { copyLabel, plainCopyLabel, copyAnnouncement, copyMarkdown, copyPlainText } =
    useSearchCopy(entries, filters, reviewOrder, matchedNotes, preserveLineBreaks)
  const matchCount = entries.length
  const noteCount = matchedNotes?.size ?? 0
  const canCopy = matchCount > 0 || noteCount > 0
  const recordCount = <>找到 {matchCount} 条<span className="sr-only">，共 {totalCount} 条</span></>
  const [savingPreset, setSavingPreset] = useState(false)
  const [presetName, setPresetName] = useState('')
  const [presetFeedback, setPresetFeedback] = useState<PresetFeedback | null>(null)
  const [deletedPreset, setDeletedPreset] = useState<DeletedFilterPreset | null>(null)
  const pendingUndo = useRef<DeletedFilterPreset | null>(null)
  const hasPresetRow = presets.length > 0 || hasActiveFilter

  useEffect(() => () => {
    pendingUndo.current = null
  }, [])

  function rememberUndo(next: DeletedFilterPreset | null) {
    // 让旧按钮的回调在下一次渲染前就失效。
    pendingUndo.current = next
    setDeletedPreset(next)
  }

  function showPresetResult(action: PresetFeedback['action'], result: FilterPresetMutationResult) {
    setPresetFeedback(result.ok ? null : { action, message: presetErrorMessage(result.error) })
  }

  function applyPreset(preset: FilterPreset) {
    if (!onApplyPreset) return
    rememberUndo(null)
    setPresetFeedback(current => current?.action === 'save' ? current : null)
    onApplyPreset(presetToFilters(preset))
  }

  function beginSavingPreset() {
    setPresetName('')
    setPresetFeedback(null)
    setSavingPreset(true)
  }

  function cancelSavingPreset() {
    setSavingPreset(false)
    setPresetFeedback(null)
  }

  function savePreset() {
    if (!onSavePreset || invalidCustomRange) return
    const result = onSavePreset(presetName, filters)
    showPresetResult('save', result)
    if (result.ok) {
      setSavingPreset(false)
      rememberUndo(null)
    }
  }

  function deletePreset(id: string) {
    if (!onDeletePreset) return
    const result = onDeletePreset(id)
    // 其他页面已删除时只同步列表。本页实际删掉筛选后才替换上次撤销。
    if (result.error === 'not-found') {
      setPresetFeedback(null)
      return
    }
    showPresetResult('delete', result)
    if (result.ok && result.deleted) rememberUndo(result.deleted)
  }

  function undoDeletePreset() {
    if (!onRestorePreset || !deletedPreset || pendingUndo.current !== deletedPreset) return
    // 同一个回调只提交一次。失败时保留原筛选和位置，交给下一次渲染的按钮重试。
    pendingUndo.current = null
    const result = onRestorePreset(deletedPreset)
    showPresetResult('restore', result)
    rememberUndo(result.ok ? null : { ...deletedPreset })
  }

  return (
    <div className="px-4 pb-2">
      <div className="flex items-center gap-1 rounded-xl border border-[#232326] bg-[#131315] pr-1 pl-3 focus-within:border-[#3a3a40]">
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
            {noteCount === 0 && (
              <span role="status" className="shrink-0 whitespace-nowrap text-[12px] tabular-nums text-[#a1a1a8]">
                {recordCount}
              </span>
            )}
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
          disabled={!canCopy}
          onClick={copyMarkdown}
          className={`h-9 w-16 shrink-0 rounded-lg whitespace-nowrap text-[13px] active:bg-[#14201a] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#7ee2a8] disabled:opacity-40 ${
            copyLabel === '复制失败' ? 'text-[#e8b4b4]' : 'text-[#7ee2a8]'
          }`}
        >
          {copyLabel}
        </button>
        <button
          type="button"
          aria-label="复制结果为纯文本"
          disabled={!canCopy}
          onClick={copyPlainText}
          className={`h-9 min-w-[5.75rem] shrink-0 rounded-lg px-1.5 whitespace-nowrap text-[13px] active:bg-[#14201a] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#7ee2a8] disabled:opacity-40 ${
            plainCopyLabel === '复制失败' ? 'text-[#e8b4b4]' : 'text-[#7ee2a8]'
          }`}
        >
          {plainCopyLabel}
        </button>
        <span className="sr-only" aria-live="polite" aria-atomic="true">
          {copyAnnouncement === '复制结果' || copyAnnouncement === '复制纯文本' ? '' : copyAnnouncement}
        </span>
      </div>
      {hasActiveFilter && (
        <NoteLineBreaks scope="复制搜索结果" checked={preserveLineBreaks} onChange={setPreserveLineBreaks} />
      )}
      {noteCount > 0 && (
        <div role="status" className="mt-1 flex min-w-0 flex-wrap gap-x-3 text-[12px] tabular-nums text-[#a1a1a8]">
          <span>{recordCount}</span>
          <span>备注命中 {noteCount} 天</span>
        </div>
      )}
      <div className="mt-2 max-w-sm">
        <div
          role="group"
          aria-label="按时间筛选"
          className="grid grid-cols-3 gap-1.5 [&>button]:px-1.5"
        >
          {DATE_RANGES.map(([range, label]) => {
            const active = !customRange && dayKey === undefined && dateRange === range
            return (
              <button
                key={range}
                type="button"
                aria-pressed={active}
                onClick={() => onChange(dateRangeChange(range))}
                className={chipClass(active)}
              >
                {label}
              </button>
            )
          })}
          <button
            type="button"
            aria-pressed={customRange !== undefined}
            onClick={() => onChange(customRange ? dateRangeChange('all') : { customRange: { start: '', end: '' } })}
            className={chipClass(customRange !== undefined)}
          >
            自选日期
          </button>
        </div>
        {customRange && (
          <div className="mt-2 min-w-0 space-y-2">
            {CUSTOM_DATE_FIELDS.map(([field, label]) => (
              <label key={field} className="block min-w-0 text-[13px] text-[#8b8b90]">
                {label}
                <input
                  type="date"
                  value={customRange[field]}
                  min={field === 'end' ? customRange.start || undefined : undefined}
                  aria-invalid={invalidCustomRange}
                  onChange={(event) => onChange({ customRange: { ...customRange, [field]: event.target.value } })}
                  className="mt-1 block w-full min-w-0 rounded-xl border border-[#232326] bg-[#1b1b1f] px-3 py-3 text-[15px] text-[#e6e6e8] [color-scheme:dark]"
                />
              </label>
            ))}
            {invalidCustomRange && (
              <p role="status" className="text-[13px] text-[#e8b4b4]">
                请选择有效日期，结束日期不能早于开始日期。
              </p>
            )}
          </div>
        )}
        <div className="mt-1.5 flex w-full min-w-0 items-center gap-1.5">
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
          <div className="flex min-w-0 flex-1 items-center rounded-lg border border-[#232326] bg-[#131315] pl-2 focus-within:border-[#3a3a40]">
            <label className="flex min-w-0 flex-1 items-center gap-1.5">
              <span className="shrink-0 text-[12px] text-[#a1a1a8]">排除</span>
              <input
                type="text"
                enterKeyHint="search"
                value={excludeQuery}
                onChange={(event) => onChange({ excludeQuery: event.target.value })}
                aria-label="排除"
                placeholder="例如「周会」"
                autoComplete="off"
                className="h-8 w-full min-w-0 flex-1 text-[13px] text-[#ededed] outline-none placeholder:text-[#7a7a80]"
              />
            </label>
            {excludeQuery && (
              <button
                type="button"
                aria-label="清除排除"
                onClick={() => onChange({ excludeQuery: '' })}
                className="h-8 w-8 shrink-0 rounded-lg text-[#a1a1a8] focus-visible:outline-2 focus-visible:outline-[#7ee2a8]"
              >
                <span aria-hidden="true">×</span>
              </button>
            )}
          </div>
        </div>
      </div>
      {hasPresetRow && (
        <div className="no-scrollbar mt-2 flex min-w-0 items-center gap-1.5 overflow-x-auto pb-0.5" role="group" aria-label="常用筛选">
          <span className="shrink-0 whitespace-nowrap text-[12px] text-[#7a7a80]">常用筛选</span>
          {presets.length > 0 && onManagePresets && (
            <button
              type="button"
              aria-label="管理常用筛选"
              onClick={onManagePresets}
              className={chipClass(false)}
            >
              管理
            </button>
          )}
          {presets.map((preset) => {
            const active = isPresetActive(preset, filters)
            return (
              <span key={preset.id} className="inline-flex shrink-0 items-center gap-0.5">
                <button
                  type="button"
                  aria-pressed={active}
                  onClick={() => applyPreset(preset)}
                  className={chipClass(active)}
                >
                  {preset.name}
                </button>
                <button
                  type="button"
                  aria-label={`删除常用筛选 ${preset.name}`}
                  onClick={() => deletePreset(preset.id)}
                  className="px-1.5 py-1 text-[13px] text-[#7a7a80]"
                >
                  <span aria-hidden="true">×</span>
                </button>
              </span>
            )
          })}
          {hasActiveFilter && !savingPreset && (
            <button
              type="button"
              disabled={invalidCustomRange}
              onClick={beginSavingPreset}
              className={`${chipClass(false)} disabled:opacity-40`}
            >
              保存当前筛选
            </button>
          )}
          {savingPreset && (
            <span className="inline-flex shrink-0 items-center gap-1">
              <input
                type="text"
                value={presetName}
                onChange={(event) => setPresetName(event.target.value)}
                onKeyDown={(event) => {
                  handlePresetNameKeyDown(event, cancelSavingPreset)
                  if (event.key === 'Enter') savePreset()
                }}
                aria-label="常用筛选名称"
                placeholder="筛选名称"
                autoFocus
                className="w-24 rounded-lg border border-[#3a3a40] bg-[#131315] px-2 py-1 text-[12px] text-[#ededed] outline-none focus:border-[#7ee2a8]"
              />
              <button
                type="button"
                disabled={invalidCustomRange}
                onClick={savePreset}
                className={`${chipClass(true)} disabled:opacity-40`}
              >
                保存
              </button>
              <button type="button" onClick={cancelSavingPreset} className={chipClass(false)}>取消</button>
            </span>
          )}
        </div>
      )}
      {deletedPreset && onRestorePreset && (
        <div className="mt-2 flex min-w-0 items-center gap-2 rounded-xl bg-[#14201a] px-3 text-[#7ee2a8]">
          <p role="status" className="min-w-0 flex-1 py-1 text-[13px] [overflow-wrap:anywhere]">
            {`已删除筛选：${deletedPreset.preset.name}`}
          </p>
          <button
            type="button"
            onClick={undoDeletePreset}
            className="min-h-11 shrink-0 rounded-lg px-3 text-[15px] font-medium active:bg-[#213b2c]"
          >
            撤销
          </button>
        </div>
      )}
      {presetFeedback && (hasPresetRow || presetFeedback.action !== 'save') && (
        <p role="status" className="mt-1 text-[12px] text-[#e8b4b4]">
          {presetFeedback.message}
        </p>
      )}
      {(dayKey !== undefined || tagCounts.size > 0) && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 pb-0.5">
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
          {tagCounts.size > 0 && (
            <div className="flex min-w-0 grow flex-wrap gap-1.5">
              <div
                role="group"
                aria-label="按标签筛选"
                className="no-scrollbar flex w-40 grow gap-1.5 overflow-x-auto"
              >
                <button
                  ref={allTags ? revealTag : undefined}
                  type="button"
                  aria-pressed={allTags}
                  onClick={() => onChange({ tags: [], untaggedOnly: false })}
                  className={chipClass(allTags)}
                >
                  全部标签
                </button>
                {Array.from(tagCounts, ([tag, count]) => {
                  const active = selectedTags.includes(tag)
                  return (
                    <button
                      key={tag}
                      ref={tag === lastSelectedTag ? revealTag : undefined}
                      type="button"
                      aria-pressed={active}
                      onClick={() => onChange(toggleSearchTag(filters, tag))}
                      className={chipClass(active)}
                    >
                      #{tag}
                      <span className="ml-1 tabular-nums text-[#4a4a50]">{count}</span>
                    </button>
                  )
                })}
              </div>
              {selectedTags.length >= 2 && (
                <div role="group" aria-label="多标签匹配方式" className="flex shrink-0 gap-1">
                  {TAG_MATCH_MODES.map(([mode, label]) => {
                    const active = (filters.tagMatchMode ?? 'any') === mode
                    return (
                      <button
                        key={mode}
                        type="button"
                        aria-pressed={active}
                        onClick={() => onChange({ tagMatchMode: mode })}
                        className={chipClass(active)}
                      >
                        {label}
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
