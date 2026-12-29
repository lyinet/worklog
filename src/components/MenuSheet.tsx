import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import type { DayGroup, DayNote, Entry } from '../domain/types'
import type { FilterPreset } from '../domain/filterPresets'
import type { Snippet } from '../domain/snippets'
import { EMPTY_FILTERS, hasActiveFilters, matchingDayNotes, type SearchFilters } from '../domain/search'
import {
  toFilteredMarkdown,
  toFilteredMarkdownByTag,
  toFilteredPlainText,
  toFilteredPlainTextByTag,
  toJSON,
  toMarkdown,
  toMarkdownByTag,
  toPlainText,
  toPlainTextByTag,
  type FilteredExportOptions,
} from '../domain/export'
import type { BackupImportSummary } from '../state/importBackup'
import { CLEAR_UNDO_WINDOW_MS, type UseEntries } from '../state/useEntries'
import type { ImportFeedback } from '../state/useImportUndo'
import { BackupImportPreview } from './BackupImportPreview'
import { BackupImportResult } from './BackupImportResult'
import { CaptureNotificationSetting } from './CaptureNotificationSetting'
import type { DayNotesDownloadFormat } from './DayNotesList'
import { DayNotesSheet } from './DayNotesSheet'
import { NoteLineBreaks } from './NoteLineBreaks'
import { SummarySheet, type SummaryDownloadFormat } from './SummarySheet'
import { SnippetManagerSheet, type SnippetManagerSheetProps } from './SnippetManagerSheet'
import { TagManagerSheet, type TagManagerSheetProps } from './TagManagerSheet'

export interface MenuSheetHandle {
  closeTopmost: () => void
}

interface MenuSheetProps extends Pick<FilteredExportOptions, 'matchedNotes'> {
  ref?: Ref<MenuSheetHandle>
  open: boolean
  entries: readonly Entry[]
  filtered?: readonly Entry[]
  filters?: SearchFilters
  snippets: SnippetManagerSheetProps['snippets']
  filterPresets?: readonly FilterPreset[]
  dayNotes?: readonly DayNote[]
  dayNotesUnsaved: boolean
  onSaveDayNote: UseEntries['saveDayNote']
  onClearDayNote: UseEntries['clearDayNote']
  onUndoClearDayNote: UseEntries['undoClearDayNote']
  readDayNoteCopySource: UseEntries['readDayNoteCopySource']
  onCopyDayNote: UseEntries['copyDayNote']
  groups: readonly DayGroup<Entry>[]
  onJumpToDay: (dayKey: string) => void
  onClose: () => void
  onClearAll: () => Promise<void>
  onOpenStats: () => void
  onPreviewBackup: UseEntries['previewBackup']
  onImportBackup: UseEntries['importBackup']
  importFeedback: ImportFeedback | null
  onUndoImport: () => void
  onViewKept: (ids: string[]) => void
  onDismissImportResult: () => void
  onRenameTag: TagManagerSheetProps['onRenameTag']
  readSnippetCopyDraft?: SnippetManagerSheetProps['readCopyDraft']
  onAddSnippet: SnippetManagerSheetProps['onAdd']
  onUpdateSnippet: SnippetManagerSheetProps['onUpdate']
  onUndoSnippetEdit?: SnippetManagerSheetProps['onUndoEdit']
  onDeleteSnippet: SnippetManagerSheetProps['onDelete']
  onRestoreSnippet: SnippetManagerSheetProps['onRestore']
  onMoveSnippet: SnippetManagerSheetProps['onMove']
}

type ImportResult =
  | { kind: 'preview'; preview: Awaited<ReturnType<UseEntries['previewBackup']>> }
  | { kind: 'ok'; summary: BackupImportSummary }
  | { kind: 'error'; message: string }

type ImportAction = Pick<File, 'text'> | 'cancel' | 'confirm'

/** 文件只用于预览，确认只能提交当前预览中已校验的内容。 */
export async function nextImportResult(
  current: ImportResult | null,
  action: ImportAction,
  { onPreviewBackup, onImportBackup }: Pick<MenuSheetProps, 'onPreviewBackup' | 'onImportBackup'>,
): Promise<ImportResult | null> {
  if (action === 'cancel') return null
  try {
    if (action === 'confirm') {
      if (current?.kind !== 'preview') return current
      return { kind: 'ok', summary: await onImportBackup(current.preview.parsed) }
    }
    return { kind: 'preview', preview: await onPreviewBackup(await action.text()) }
  } catch (cause) {
    return { kind: 'error', message: cause instanceof Error ? cause.message : String(cause) }
  }
}

function downloadFile(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: `${mime};charset=utf-8` })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** 文件名精确到分钟（本地时区），连续导出也不会互相覆盖。 */
export function minuteStamp(date = new Date()): string {
  const d = date
  const pad = (n: number) => (n < 10 ? `0${n}` : String(n))
  return (
    `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}` +
    `-${pad(d.getHours())}${pad(d.getMinutes())}`
  )
}

export function markdownFilename(filtered: boolean, date = new Date()): string {
  return `工作记录-${filtered ? '筛选-' : ''}${minuteStamp(date)}.md`
}

export function jsonBackupFilename(filtered: boolean, date = new Date()): string {
  return `worklog-${filtered ? '筛选-' : ''}${minuteStamp(date)}.json`
}

export function plainTextFilename(filtered: boolean, date = new Date()): string {
  return `worklog-${filtered ? '筛选-' : ''}${minuteStamp(date)}.txt`
}

export function dayNotesDownload(format: DayNotesDownloadFormat, content: string, date = new Date()) {
  const markdown = format === 'markdown'
  return {
    filename: `每日备注-${minuteStamp(date)}.${markdown ? 'md' : 'txt'}`,
    content,
    mime: markdown ? 'text/markdown' : 'text/plain',
  }
}

export function summaryDownload(format: SummaryDownloadFormat, content: string, date = new Date()) {
  const markdown = format === 'markdown'
  return {
    filename: `工作周报-${minuteStamp(date)}.${markdown ? 'md' : 'txt'}`,
    content,
    mime: markdown ? 'text/markdown' : 'text/plain',
  }
}

const groupingLabels = { day: '按天', tag: '按标签' }
type ExportGrouping = keyof typeof groupingLabels

interface TextDownloadOptions extends FilteredExportOptions {
  entries: readonly Entry[]
  filtered: readonly Entry[]
  filters: SearchFilters
  dayNotes?: readonly DayNote[]
  grouping?: ExportGrouping
  date?: Date
}

export function markdownDownload(
  filteredOnly: boolean,
  { entries, filtered, filters, dayNotes, grouping = 'day', date = new Date(), ...options }: TextDownloadOptions,
): { filename: string; content: string } {
  const format: typeof toMarkdown = grouping === 'tag' ? toMarkdownByTag : toMarkdown
  const formatFiltered: typeof toFilteredMarkdown = grouping === 'tag' ? toFilteredMarkdownByTag : toFilteredMarkdown
  return {
    filename: markdownFilename(filteredOnly, date),
    content: filteredOnly ? formatFiltered(filtered, filters, dayNotes, options) : format(entries, dayNotes, options),
  }
}

export function plainTextDownload(
  filteredOnly: boolean,
  { entries, filtered, filters, dayNotes, grouping = 'day', date = new Date(), ...options }: TextDownloadOptions,
): { filename: string; content: string } {
  const format: typeof toPlainText = grouping === 'tag' ? toPlainTextByTag : toPlainText
  const formatFiltered: typeof toFilteredPlainText = grouping === 'tag' ? toFilteredPlainTextByTag : toFilteredPlainText
  return {
    filename: plainTextFilename(filteredOnly, date),
    content: filteredOnly ? formatFiltered(filtered, filters, dayNotes, options) : format(entries, dayNotes, options),
  }
}

interface JSONBackupDownloadOptions {
  entries: readonly Entry[]
  filtered: readonly Entry[]
  snippets: readonly Snippet[]
  filterPresets: readonly FilterPreset[]
  dayNotes?: readonly DayNote[]
  date?: Date
}

export function jsonBackupDownload(
  filteredOnly: boolean,
  { entries, filtered, snippets, filterPresets, dayNotes = [], date = new Date() }: JSONBackupDownloadOptions,
): { filename: string; content: string } {
  return {
    filename: jsonBackupFilename(filteredOnly, date),
    content: filteredOnly
      ? toJSON(filtered)
      : toJSON(entries, snippets, filterPresets, dayNotes),
  }
}

export function clearConfirmationText(count: number, noteCount = 0): string {
  const items: string[] = []
  if (count || !noteCount) items.push(`${count} 条记录`)
  if (noteCount) items.push(`${noteCount} 条每日备注`)
  return `清空全部 ${items.join(' 和 ')}？清空后 ${CLEAR_UNDO_WINDOW_MS / 1000} 秒内可撤销。`
}

export function MenuSheet({
  ref,
  open,
  entries,
  filtered = entries,
  filters = EMPTY_FILTERS,
  snippets,
  filterPresets = [],
  dayNotes = [],
  dayNotesUnsaved,
  onSaveDayNote,
  onClearDayNote,
  onUndoClearDayNote,
  readDayNoteCopySource,
  onCopyDayNote,
  matchedNotes,
  groups,
  onJumpToDay,
  onClose,
  onClearAll,
  onOpenStats,
  onPreviewBackup,
  onImportBackup,
  importFeedback,
  onUndoImport,
  onViewKept,
  onDismissImportResult,
  onRenameTag,
  readSnippetCopyDraft,
  onAddSnippet,
  onUpdateSnippet,
  onUndoSnippetEdit,
  onDeleteSnippet,
  onRestoreSnippet,
  onMoveSnippet,
}: MenuSheetProps) {
  const [importResult, setImportResult] = useState<ImportResult | null>(null)
  const [importing, setImporting] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const importButton = useRef<HTMLButtonElement>(null)
  const importSection = useRef<HTMLDivElement>(null)
  const triggers = {
    tags: useRef<HTMLButtonElement>(null),
    snippets: useRef<HTMLButtonElement>(null),
    dayNotes: useRef<HTMLButtonElement>(null),
    summary: useRef<HTMLButtonElement>(null),
    'confirm-clear': useRef<HTMLButtonElement>(null),
  }
  const [sheet, setSheet] = useState<keyof typeof triggers | null>(null)
  const [grouping, setGrouping] = useState<ExportGrouping>('day')
  const [preserveLineBreaks, setPreserveLineBreaks] = useState(false)

  // 清空确认和导出选项只在本次打开菜单时有效。
  useEffect(() => {
    if (!open) {
      setSheet(null)
      setPreserveLineBreaks(false)
    }
    setGrouping('day')
  }, [open])

  function closeSheet() {
    if (!sheet) return
    const trigger = triggers[sheet]
    setSheet(null)
    // 菜单随子面板切换而重新挂载，原生 dialog 无法自动还原到旧按钮。
    requestAnimationFrame(() => trigger.current?.focus())
  }

  useImperativeHandle(ref, () => ({ closeTopmost: sheet ? closeSheet : onClose }))

  if (!open) return null

  if (sheet === 'tags') {
    return (
      <TagManagerSheet
        entries={entries}
        onClose={closeSheet}
        onRenameTag={onRenameTag}
      />
    )
  }

  if (sheet === 'dayNotes') {
    return (
      <DayNotesSheet
        dayNotes={dayNotes}
        dayNotesUnsaved={dayNotesUnsaved}
        onSaveDayNote={onSaveDayNote}
        onClearDayNote={onClearDayNote}
        onUndoClearDayNote={onUndoClearDayNote}
        readDayNoteCopySource={readDayNoteCopySource}
        onCopyDayNote={onCopyDayNote}
        onDownload={(content, format) => {
          const file = dayNotesDownload(format, content)
          downloadFile(file.filename, file.content, file.mime)
        }}
        groups={groups}
        onClose={closeSheet}
        onCloseAll={() => {
          setSheet(null)
          onClose()
        }}
        onJumpToDay={onJumpToDay}
      />
    )
  }

  if (sheet === 'summary') {
    return (
      <SummarySheet
        entries={entries}
        dayNotes={dayNotes}
        onClose={closeSheet}
        onDownload={(content, format) => {
          const file = summaryDownload(format, content)
          downloadFile(file.filename, file.content, file.mime)
          setSheet(null)
          onClose()
        }}
      />
    )
  }

  if (sheet === 'snippets') {
    return (
      <SnippetManagerSheet
        snippets={snippets}
        onClose={closeSheet}
        readCopyDraft={readSnippetCopyDraft}
        onAdd={onAddSnippet}
        onUpdate={onUpdateSnippet}
        onUndoEdit={onUndoSnippetEdit}
        onDelete={onDeleteSnippet}
        onRestore={onRestoreSnippet}
        onMove={onMoveSnippet}
      />
    )
  }

  const noteHits = matchedNotes ?? matchingDayNotes(dayNotes, filters)
  const textOptions = { entries, filtered, filters, grouping, dayNotes, matchedNotes: noteHits, preserveLineBreaks }
  const noteCount = grouping === 'day' ? noteHits.size : 0
  const canExportText = filtered.length > 0 || noteCount > 0
  const textCount = `${filtered.length} 条` + (noteCount ? `，备注命中 ${noteCount} 天` : '')
  const canClear = entries.length > 0 || dayNotes.length > 0
  const groupingHint = <span className="text-[12px] text-[#5d5d64]">{groupingLabels[grouping]}分组</span>
  const exportButtonClass = 'flex w-full flex-wrap items-center justify-between gap-2 rounded-xl border border-[#232326] px-3 py-3 text-[15px] text-[#e6e6e8] disabled:cursor-not-allowed disabled:opacity-40'

  function downloadMarkdown(filteredOnly: boolean) {
    const { filename, content } = markdownDownload(filteredOnly, textOptions)
    downloadFile(filename, content, 'text/markdown')
    onClose()
  }

  function downloadPlainText(filteredOnly: boolean) {
    const { filename, content } = plainTextDownload(filteredOnly, textOptions)
    downloadFile(filename, content, 'text/plain')
    onClose()
  }

  function downloadJSON(filteredOnly: boolean) {
    const { filename, content } = jsonBackupDownload(filteredOnly, {
      entries,
      filtered,
      snippets,
      filterPresets,
      dayNotes,
    })
    downloadFile(filename, content, 'application/json')
    onClose()
  }

  const hasFilter = hasActiveFilters(filters)

  async function handleImport(action: ImportAction) {
    if (importing) return
    const input = fileRef.current
    if (typeof action !== 'string') {
      onDismissImportResult()
      setSheet(null)
      setImportResult(null)
    }
    setImporting(true)
    const result = await nextImportResult(importResult, action, { onPreviewBackup, onImportBackup })
    // 读文件期间可能已关闭菜单或切到其他面板，不在下次打开时弹出旧预览。
    if (fileRef.current === input) {
      // 成功结果由 App 与底部提示条共用，菜单不额外持有可能过期的快照。
      setImportResult(result?.kind === 'ok' ? null : result)
      // 读取期间按钮被禁用，原生对话框无法自动把焦点还给它。
      if (result?.kind !== 'preview') {
        requestAnimationFrame(() => {
          importButton.current?.focus()
          if (result?.kind === 'ok') importSection.current?.scrollIntoView({ block: 'nearest' })
        })
      }
    }
    setImporting(false)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end" role="dialog" aria-modal="true">
      <button
        aria-label="关闭"
        onClick={onClose}
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
      />
      <div className="safe-bottom relative max-h-[85vh] w-full overflow-y-auto rounded-t-3xl border-t border-[#232326] bg-[#131315] p-4">
        <div className="mx-auto mb-3 h-1 w-9 rounded-full bg-[#2f2f34]" />
        <p className="mb-3 px-1 text-[13px] text-[#5d5d64]">共 {entries.length} 条记录</p>

        <div className="space-y-2">
          <CaptureNotificationSetting open={open} />

          <button
            onClick={() => {
              onClose()
              onOpenStats()
            }}
            className="flex w-full items-center justify-between rounded-xl border border-[#232326] px-3 py-3 text-[15px] text-[#e6e6e8]"
          >
            统计
            <span className="text-[12px] text-[#5d5d64]">连续天数 · 周对比 · 标签</span>
          </button>

          <button
            type="button"
            ref={triggers.tags}
            onClick={() => setSheet('tags')}
            className="flex w-full items-center justify-between rounded-xl border border-[#232326] px-3 py-3 text-[15px] text-[#e6e6e8]"
          >
            标签管理
            <span className="text-[12px] text-[#5d5d64]">重命名 · 合并</span>
          </button>

          <button
            type="button"
            ref={triggers.snippets}
            onClick={() => setSheet('snippets')}
            className="flex w-full items-center justify-between rounded-xl border border-[#232326] px-3 py-3 text-[15px] text-[#e6e6e8]"
          >
            常用片段
            <span className="text-[12px] text-[#5d5d64]">每日站会 · 常用标签</span>
          </button>

          <button
            type="button"
            ref={triggers.dayNotes}
            aria-haspopup="dialog"
            onClick={() => setSheet('dayNotes')}
            className="flex w-full min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-[#232326] px-3 py-3 text-[15px] text-[#e6e6e8]"
          >
            每日备注
            <span className="text-[12px] text-[#8b8b90]">查看全部日期</span>
          </button>

          <div role="group" aria-label="导出分组" className="flex flex-wrap items-center justify-between gap-2 px-1 pt-1">
            <span className="text-[13px] text-[#a1a1a8]">导出分组</span>
            <div className="flex flex-wrap gap-2">
              {(['day', 'tag'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={grouping === mode}
                  onClick={() => setGrouping(mode)}
                  className="h-9 whitespace-nowrap rounded-full border border-[#2a2a2e] px-3 text-[13px] text-[#c9c9ce] aria-pressed:border-[#2f4a3c] aria-pressed:bg-[#14201a] aria-pressed:text-[#7ee2a8]"
                >
                  {groupingLabels[mode]}
                </button>
              ))}
            </div>
          </div>

          {grouping === 'day' && (
            <NoteLineBreaks scope="导出备注" checked={preserveLineBreaks} onChange={setPreserveLineBreaks} />
          )}

          {hasFilter ? (
            <>
              <button
                type="button"
                disabled={!canExportText}
                aria-label={canExportText
                  ? `导出当前筛选结果，共 ${textCount}`
                  : '当前筛选没有匹配记录，无法导出'}
                onClick={() => downloadMarkdown(true)}
                className={exportButtonClass}
              >
                当前筛选结果（{textCount}）
                {groupingHint}
              </button>
              <button
                type="button"
                onClick={() => downloadMarkdown(false)}
                className={exportButtonClass}
              >
                全部记录
                {groupingHint}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => downloadMarkdown(false)}
                className={exportButtonClass}
              >
                导出 Markdown
                {groupingHint}
              </button>
              <button
                type="button"
                onClick={() => downloadPlainText(false)}
                className={exportButtonClass}
              >
                导出纯文本
                {groupingHint}
              </button>
            </>
          )}

          {hasFilter && (
            <>
              <p className="px-1 pt-1 text-[13px] text-[#a1a1a8]">导出纯文本</p>
              <button
                type="button"
                disabled={!canExportText}
                aria-label={canExportText
                  ? `导出当前筛选结果的纯文本，共 ${textCount}`
                  : '当前筛选没有匹配记录，无法导出纯文本'}
                onClick={() => downloadPlainText(true)}
                className={exportButtonClass}
              >
                当前筛选结果（{textCount}）
                {groupingHint}
              </button>
              <button
                type="button"
                aria-label="导出全部记录的纯文本"
                onClick={() => downloadPlainText(false)}
                className={exportButtonClass}
              >
                全部记录
                {groupingHint}
              </button>
            </>
          )}

          <button
            ref={triggers.summary}
            onClick={() => setSheet('summary')}
            className="flex w-full items-center justify-between rounded-xl border border-[#232326] px-3 py-3 text-[15px] text-[#e6e6e8]"
          >
            导出周报
            <span className="text-[12px] text-[#5d5d64]">选范围 · 按标签汇总</span>
          </button>

          {hasFilter ? (
            <>
              <p className="px-1 pt-1 text-[13px] text-[#a1a1a8]">导出 JSON 备份</p>
              <button
                type="button"
                disabled={!filtered.length}
                aria-label={filtered.length
                  ? `导出当前筛选结果的 JSON 备份，共 ${filtered.length} 条`
                  : '当前筛选没有匹配记录，无法导出 JSON 备份'}
                onClick={() => downloadJSON(true)}
                className={exportButtonClass}
              >
                当前筛选结果（{filtered.length} 条）
                <span className="text-[12px] text-[#5d5d64]">仅记录，不含常用片段、筛选和每日备注</span>
              </button>
              <button
                type="button"
                aria-label="导出全部记录的 JSON 备份"
                onClick={() => downloadJSON(false)}
                className={exportButtonClass}
              >
                全部记录
                <span className="text-[12px] text-[#5d5d64]">记录 · 常用片段 · 常用筛选 · 每日备注</span>
              </button>
            </>
          ) : (
            <button
              onClick={() => downloadJSON(false)}
              className={exportButtonClass}
            >
              导出 JSON 备份
              <span className="text-[12px] text-[#5d5d64]">记录 · 常用片段 · 常用筛选 · 每日备注</span>
            </button>
          )}

          <div ref={importSection} className="rounded-xl border border-[#232326] p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[15px] text-[#e6e6e8]">从 JSON 备份恢复</span>
              <button
                ref={importButton}
                disabled={importing || (importFeedback?.kind === 'imported' && importFeedback.busy)}
                onClick={() => fileRef.current?.click()}
                className="shrink-0 rounded-lg border border-[#2f4a3c] bg-[#14201a] px-3 py-2 text-[13px] font-medium text-[#7ee2a8] disabled:opacity-40"
              >
                {importing ? '读取中…' : '选择文件'}
              </button>
            </div>
            <p className="mt-1.5 text-[12px] leading-5 text-[#8b8b90]">
              先预览差异，确认后合并。同一条记录保留较新版本，现有记录不会被清空。
            </p>
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json"
              aria-label="选择 JSON 备份文件"
              className="hidden"
              onChange={(event) => {
                const file = event.currentTarget.files?.[0]
                event.currentTarget.value = ''
                if (file) void handleImport(file)
              }}
            />
            {importResult?.kind === 'preview' && (
              <BackupImportPreview
                diff={importResult.preview.diff}
                busy={importing}
                onCancel={() => void handleImport('cancel')}
                onConfirm={() => void handleImport('confirm')}
              />
            )}
            {!importResult && !importing && importFeedback && (
              <BackupImportResult
                feedback={importFeedback}
                onUndo={onUndoImport}
                onViewKept={onViewKept}
                onDismiss={onDismissImportResult}
              />
            )}
            {importResult?.kind === 'error' && (
              <p role="alert" data-testid="import-result" className="mt-2 break-words rounded-lg bg-[#1d1414] px-3 py-2 text-[13px] text-[#e8b4b4]">
                导入失败：{importResult.message}
              </p>
            )}
          </div>

          {sheet === 'confirm-clear' ? (
            <div className="rounded-xl border border-[#5a2a2a] bg-[#1d1414] p-3">
              <p className="text-[14px] text-[#e8b4b4]">
                {clearConfirmationText(entries.length, dayNotes.length)}
              </p>
              <div className="mt-2 flex justify-end gap-2 text-[13px]">
                <button
                  onClick={closeSheet}
                  className="rounded-lg px-3 py-1.5 text-[#8b8b90]"
                >
                  取消
                </button>
                <button
                  disabled={!canClear}
                  onClick={() => {
                    void onClearAll()
                    setSheet(null)
                    onClose()
                  }}
                  className="rounded-lg bg-[#e06c6c] px-3 py-1.5 font-medium text-[#150808] disabled:opacity-40"
                >
                  全部清空
                </button>
              </div>
            </div>
          ) : (
            <button
              ref={triggers['confirm-clear']}
              disabled={!canClear}
              onClick={() => setSheet('confirm-clear')}
              className="w-full rounded-xl border border-[#232326] px-3 py-3 text-left text-[15px] text-[#c98b8b] disabled:opacity-40"
            >
              清空全部数据
            </button>
          )}
        </div>

        <div className="mt-4 px-1 text-[12px] leading-5 text-[#8b8b90]">
          <p className="mb-1 text-[#a1a1a8]">桌面快捷键</p>
          <p>/ 或 Ctrl/Cmd + K 搜索</p>
          <p>n 新建记录</p>
          <p>Esc 关闭面板或搜索</p>
        </div>

        <button
          onClick={onClose}
          className="mt-3 w-full rounded-xl bg-[#1b1b1f] py-3 text-[15px] text-[#8b8b90]"
        >
          关闭
        </button>
      </div>
    </div>
  )
}
