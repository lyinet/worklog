import { useEffect, useMemo, useRef, useState } from 'react'
import type { DayNote, Entry } from '../domain/types'
import {
  collectSummaryTags,
  clearSummaryTags,
  createSummary,
  isSummaryRangeValid,
  reconcileSummaryTags,
  selectedSummaryTags,
  summaryRange,
  summaryStatsLine,
  summaryToMarkdown,
  summaryToPlainText,
  toggleSummaryTag,
} from '../domain/summary'
import type { SummaryPreset, SummaryRange, SummaryTagMatchMode } from '../domain/summary'
import { useCopyFeedback } from './clipboard'
import { NoteLineBreaks } from './NoteLineBreaks'

export type SummaryDownloadFormat = 'markdown' | 'plain'

interface SummarySheetProps {
  entries: readonly Entry[]
  dayNotes: readonly DayNote[]
  onClose: () => void
  onDownload: (content: string, format: SummaryDownloadFormat) => void
  initialSelectedTags?: readonly string[]
  initialTagMatchMode?: SummaryTagMatchMode
  initialPreviewOpen?: boolean
}

const PRESETS: { value: SummaryPreset; label: string }[] = [
  { value: 'thisWeek', label: '本周' },
  { value: 'lastWeek', label: '上周' },
  { value: 'recent7', label: '最近 7 天' },
  { value: 'thisMonth', label: '本月' },
  { value: 'lastMonth', label: '上月' },
  { value: 'thisYear', label: '今年' },
  { value: 'lastYear', label: '去年' },
]

const DOWNLOAD_BUTTON_CLASS = 'rounded-xl border border-[#2f4a3c] bg-[#14201a] py-3 text-[14px] font-medium text-[#7ee2a8] disabled:opacity-40'

export function SummarySheet({
  entries,
  dayNotes,
  onClose,
  onDownload,
  initialSelectedTags = [],
  initialTagMatchMode = 'any',
  initialPreviewOpen = false,
}: SummarySheetProps) {
  const [preset, setPreset] = useState<SummaryPreset | 'custom'>('thisWeek')
  const [range, setRange] = useState<SummaryRange>(() => summaryRange('thisWeek'))
  const [selectedTags, setSelectedTags] = useState<string[]>(() => selectedSummaryTags({ tags: initialSelectedTags }))
  const [tagMatchMode, setTagMatchMode] = useState<SummaryTagMatchMode>(initialTagMatchMode)
  const [previewOpen, setPreviewOpen] = useState(initialPreviewOpen)
  const [preserveLineBreaks, setPreserveLineBreaks] = useState(false)
  const activeButton = useRef<HTMLButtonElement>(null)
  const { copy, feedback } = useCopyFeedback(2000)

  const tags = useMemo(() => collectSummaryTags(entries, range), [entries, range])
  const filterTags = useMemo(() => reconcileSummaryTags(selectedTags, tags), [selectedTags, tags])
  const effectiveTagMatchMode: SummaryTagMatchMode = filterTags.length >= 2 ? tagMatchMode : 'any'
  useEffect(() => {
    if (selectedTags !== filterTags) setSelectedTags(filterTags)
    if (filterTags.length < 2 && tagMatchMode !== 'any') setTagMatchMode('any')
    activeButton.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [filterTags, selectedTags, tagMatchMode])

  const summary = useMemo(
    () => isSummaryRangeValid(range)
      ? createSummary(entries, range, { tags: filterTags, tagMatchMode: effectiveTagMatchMode })
      : null,
    [entries, range, filterTags, effectiveTagMatchMode],
  )
  const markdown = useMemo(
    () => summary ? summaryToMarkdown(summary, dayNotes, { preserveLineBreaks }) : '',
    [summary, dayNotes, preserveLineBreaks],
  )
  const plainText = useMemo(
    () => summary ? summaryToPlainText(summary, dayNotes, { preserveLineBreaks }) : '',
    [summary, dayNotes, preserveLineBreaks],
  )
  const markdownCopied = feedback?.key === markdown ? feedback.ok : null
  const plainCopied = feedback?.key === plainText ? feedback.ok : null
  const showPreview = previewOpen && !!summary

  return (
    <div
      className="fixed inset-0 z-50 flex items-end"
      role="dialog"
      aria-modal="true"
      aria-labelledby="summary-title"
    >
      <button
        type="button"
        aria-label="关闭周报"
        onClick={onClose}
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
      />
      <div className="safe-bottom relative max-h-[85vh] w-full overflow-y-auto rounded-t-3xl border-t border-[#232326] bg-[#131315] p-4">
        <div className="mx-auto mb-3 h-1 w-9 rounded-full bg-[#2f2f34]" />
        <h2 id="summary-title" className="mb-3 px-1 text-[15px] font-semibold text-[#f2f2f4]">导出周报</h2>

        <label className="block text-[13px] text-[#8b8b90]">
          时间范围
          <select
            autoFocus
            value={preset}
            onChange={(event) => {
              const value = event.target.value as SummaryPreset | 'custom'
              setPreset(value)
              if (value !== 'custom') setRange(summaryRange(value))
            }}
            className="mt-2 w-full rounded-xl border border-[#232326] bg-[#1b1b1f] px-3 py-3 text-[15px] text-[#e6e6e8]"
          >
            {PRESETS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            <option value="custom">自选日期</option>
          </select>
        </label>

        {preset === 'custom' && (
          <div className="mt-3 space-y-3">
            <label className="block text-[13px] text-[#8b8b90]">
              开始日期
              <input
                type="date"
                value={range.start}
                onChange={(event) => setRange({ ...range, start: event.target.value })}
                className="mt-1 w-full min-w-0 rounded-xl border border-[#232326] bg-[#1b1b1f] px-3 py-3 text-[15px] text-[#e6e6e8] [color-scheme:dark]"
              />
            </label>
            <label className="block text-[13px] text-[#8b8b90]">
              结束日期
              <input
                type="date"
                value={range.end}
                min={range.start}
                onChange={(event) => setRange({ ...range, end: event.target.value })}
                className="mt-1 w-full min-w-0 rounded-xl border border-[#232326] bg-[#1b1b1f] px-3 py-3 text-[15px] text-[#e6e6e8] [color-scheme:dark]"
              />
            </label>
          </div>
        )}

        {tags.length > 0 && (
          <div role="group" aria-label="按标签筛选" className="no-scrollbar mt-3 flex gap-1.5 overflow-x-auto">
            {[{ tag: null, count: 0 }, ...tags].map(({ tag, count }) => (
              <button
                key={tag ?? ''}
                ref={tag === null
                  ? filterTags.length === 0 ? activeButton : undefined
                  : tag === filterTags.at(-1) ? activeButton : undefined}
                type="button"
                aria-pressed={tag === null ? filterTags.length === 0 : filterTags.includes(tag)}
                onClick={() => {
                  if (tag === null) {
                    setSelectedTags(clearSummaryTags())
                    setTagMatchMode('any')
                    return
                  }
                  const nextTags = toggleSummaryTag(selectedTags, tag)
                  setSelectedTags(nextTags)
                  if (nextTags.length < 2) setTagMatchMode('any')
                }}
                className="flex h-9 max-w-full shrink-0 items-center gap-1 rounded-full border border-[#2a2a2e] px-3 text-[13px] text-[#c9c9ce] aria-pressed:border-[#2f4a3c] aria-pressed:bg-[#14201a] aria-pressed:text-[#7ee2a8]"
              >
                <span className="truncate">{tag === null ? '全部' : '#' + tag}</span>
                {tag !== null && <span className="text-[12px] tabular-nums opacity-75">({count})</span>}
              </button>
            ))}
          </div>
        )}

        {filterTags.length >= 2 && (
          <div role="group" aria-label="多标签匹配方式" className="mt-2 flex gap-1.5">
            {([
              ['any', '满足任意'],
              ['all', '满足全部'],
            ] as const).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                aria-pressed={effectiveTagMatchMode === mode}
                onClick={() => setTagMatchMode(mode)}
                className="shrink-0 whitespace-nowrap rounded-full border border-[#2a2a2e] px-2.5 py-1 text-[12px] text-[#7a7a80] aria-pressed:border-[#2f4a3c] aria-pressed:bg-[#14201a] aria-pressed:text-[#7ee2a8]"
              >
                {label}
              </button>
            ))}
          </div>
        )}

        <div aria-live="polite" className="mt-3 rounded-xl border border-[#232326] bg-[#1b1b1f] px-3 py-3 text-[13px] leading-6 text-[#8b8b90]">
          {summary ? (
            <>
              <p className="break-words tabular-nums text-[#c9c9ce]">{summary.rangeLabel}</p>
              <p className="break-words">{summaryStatsLine(summary)}</p>
              <p>{summary.total === 0 ? '这段时间没有记录，仍可导出空周报。' : '多标签记录会出现在各组，时间线只列一次。'}</p>
            </>
          ) : <p className="text-[#e8b4b4]">请选择有效日期，结束日期不能早于开始日期。</p>}
        </div>

        <NoteLineBreaks scope="周报备注" checked={preserveLineBreaks} onChange={setPreserveLineBreaks} />
        <div className="grid grid-cols-2 gap-2 whitespace-nowrap">
          <button
            type="button"
            disabled={!summary}
            aria-live="polite"
            onClick={() => void copy(markdown)}
            className={`rounded-xl py-3 text-[14px] font-medium text-[#0b0b0c] disabled:opacity-40 ${
              markdownCopied === false ? 'bg-[#e8b4b4]' : 'bg-[#7ee2a8]'
            }`}
          >
            {markdownCopied === null ? '复制 Markdown' : markdownCopied ? '已复制' : '复制失败，请重试'}
          </button>
          <button
            type="button"
            disabled={!summary}
            aria-live="polite"
            onClick={() => void copy(plainText)}
            className={`rounded-xl py-3 text-[14px] font-medium text-[#0b0b0c] disabled:opacity-40 ${
              plainCopied === false ? 'bg-[#e8b4b4]' : 'bg-[#7ee2a8]'
            }`}
          >
            {plainCopied === null ? '复制纯文本' : plainCopied ? '已复制纯文本' : '复制失败，请重试'}
          </button>
          <button
            type="button"
            disabled={!summary}
            onClick={() => onDownload(markdown, 'markdown')}
            className={DOWNLOAD_BUTTON_CLASS}
          >
            下载 Markdown
          </button>
          <button
            type="button"
            disabled={!summary}
            onClick={() => onDownload(plainText, 'plain')}
            className={DOWNLOAD_BUTTON_CLASS}
          >
            下载纯文本
          </button>
        </div>

        <button
          type="button"
          disabled={!summary}
          aria-expanded={showPreview}
          aria-controls="summary-preview"
          onClick={() => setPreviewOpen(!previewOpen)}
          className="my-1 flex w-full items-center justify-between px-1 py-3 text-[14px] text-[#c9c9ce] disabled:opacity-40"
        >
          {showPreview ? '收起预览' : '预览 Markdown'}
          <span aria-hidden="true" className="mr-1 size-2 rotate-45 border-r border-b border-[#8b8b90] in-aria-expanded:rotate-225" />
        </button>
        <pre
          key={`${summary?.rangeLabel}-${summary?.filterTags.join(',') ?? ''}-${summary?.tagMatchMode ?? ''}`}
          id="summary-preview"
          hidden={!showPreview}
          className="mb-3 max-h-56 overflow-auto rounded-xl border border-[#232326] bg-[#0b0b0c] p-3 font-mono text-[12px] leading-5 whitespace-pre-wrap break-words text-[#c9c9ce]"
        >{showPreview && markdown}</pre>
        <button type="button" onClick={onClose} className="w-full rounded-xl bg-[#1b1b1f] py-3 text-[15px] text-[#8b8b90]">
          返回菜单
        </button>
      </div>
    </div>
  )
}
