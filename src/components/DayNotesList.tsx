import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type SyntheticEvent } from 'react'
import {
  canExpandDayNote, dayNoteLineCount, dayNotePresetRange, dayNoteRowPlainText, dayNotesMarkdown, dayNotesPlainText,
  filterDayNoteRows, getDayNoteRows, parseDayNoteCopyInput, parseDayNoteInput,
} from '../domain/dayNotes'
import { dayKey, isValidDayRange } from '../domain/time'
import type { DayGroup, DayNote, DayNoteLineFilter, DayRange, Entry, ReviewOrder } from '../domain/types'
import type { UseEntries } from '../state/useEntries'
import { AddDayNoteForm } from './AddDayNoteForm'
import { useCopyFeedback } from './clipboard'

const rangeOptions = [
  ['all', '全部'],
  ['thisMonth', '本月'],
  ['lastMonth', '上月'],
  ['thisYear', '今年'],
  ['lastYear', '去年'],
  ['custom', '自选日期'],
] as const
type RangeOption = (typeof rangeOptions)[number][0]
const dateFields = [['start', '开始日期'], ['end', '结束日期']] as const
const lineOptions = [['all', '全部行数'], ['single', '单行'], ['multi', '多行']] as const

const exportFormats = [
  { format: 'markdown', copyLabel: '复制 Markdown', downloadLabel: '下载 Markdown', toText: dayNotesMarkdown },
  { format: 'plain', copyLabel: '复制纯文本', downloadLabel: '下载纯文本', toText: dayNotesPlainText },
] as const
export type DayNotesDownloadFormat = (typeof exportFormats)[number]['format']

const optionButtonClass = 'min-h-10 min-w-0 rounded-lg text-[13px] text-[#9a9aa2] focus-visible:outline-2 focus-visible:outline-[#7ee2a8] aria-pressed:bg-[#14201a] aria-pressed:text-[#7ee2a8] aria-pressed:inset-ring-1 aria-pressed:inset-ring-[#2f4a3c]'
const exportOptionClass = 'flex min-h-9 min-w-0 items-center gap-2 text-[14px] text-[#e6e6e8] has-disabled:opacity-50'
const exportCheckboxClass = 'size-4 shrink-0 accent-[#7ee2a8] focus-visible:outline-2 focus-visible:outline-[#7ee2a8]'
const exportButtonClass = 'min-h-10 min-w-0 rounded-xl px-2 py-2 text-[14px] font-medium whitespace-nowrap max-[360px]:whitespace-normal max-[360px]:break-all focus-visible:outline-2 focus-visible:outline-[#7ee2a8] disabled:cursor-not-allowed disabled:opacity-40'
const rowActionClass = 'h-10 shrink-0 rounded-lg px-2 text-[13px] whitespace-nowrap text-[#7ee2a8] active:bg-[#14201a] focus-visible:outline-2 focus-visible:outline-[#7ee2a8]'

export interface DayNotesListOptions {
  dayNotes: readonly DayNote[]
  dayNotesUnsaved?: boolean
  groups: readonly DayGroup<Entry>[]
  onSaveDayNote: UseEntries['saveDayNote']
  onClearDayNote: UseEntries['clearDayNote']
  onUndoClearDayNote: UseEntries['undoClearDayNote']
  readDayNoteCopySource: UseEntries['readDayNoteCopySource']
  onCopyDayNote: UseEntries['copyDayNote']
  onDownload: (content: string, format: DayNotesDownloadFormat) => void
  onClose: () => void
  onCloseAll: () => void
  onJumpToDay: (dayKey: string) => void
}

type NoteDraft = {
  dayKey: string
  draft: string
  error: string | null
}
type InlineEdit = NoteDraft & { kind: 'inline' }
type NoteEdit = InlineEdit
  | (NoteDraft & { kind: 'add'; existing: string | null })
  | (NoteDraft & { kind: 'copy'; source: InlineEdit; existing: DayNote | null })

function useDayNoteRange(onChange: () => void) {
  const [range, setRange] = useState<{
    selected: RangeOption
    custom: DayRange | null
    applied: DayRange | null
  }>({ selected: 'all', custom: null, applied: null })

  function select(value: RangeOption) {
    onChange()
    if (value === 'custom') {
      setRange(current => current.custom ? current : {
        ...current, selected: value, custom: { start: '', end: '' },
      })
    } else {
      setRange({ selected: value, custom: null, applied: dayNotePresetRange(value, Date.now()) })
    }
  }

  function changeDate(field: keyof DayRange, value: string) {
    onChange()
    setRange(current => {
      if (!current.custom) return current
      const custom = { ...current.custom, [field]: value }
      // 输入无效时只更新草稿，列表和导出沿用最近一次有效范围。
      return { ...current, custom, applied: isValidDayRange(custom) ? custom : current.applied }
    })
  }

  const invalid = range.custom !== null && !isValidDayRange(range.custom)
  return { ...range, select, changeDate, invalid }
}

export function useDayNotesList({
  dayNotes, dayNotesUnsaved, groups, onSaveDayNote, onClearDayNote, onUndoClearDayNote,
  readDayNoteCopySource, onCopyDayNote,
  onDownload, onClose, onCloseAll, onJumpToDay,
}: DayNotesListOptions) {
  const [order, setOrder] = useState<ReviewOrder>('newest')
  const [query, changeQuery] = useState('')
  const [lineFilter, changeLineFilter] = useState<DayNoteLineFilter>('all')
  const [savedNote, setSavedNote] = useState<Pick<DayNote, 'day' | 'text'> | null>(null)
  const [clearNotice, setClearNotice] = useState<{ message: string; undo?: () => void } | null>(null)
  const pendingClear = useRef<DayNote | null>(null)
  const range = useDayNoteRange(() => setSavedNote(null))
  const [hintDay, setHintDay] = useState<string | null>(null)
  const [fullTextDay, setFullTextDay] = useState<string | null>(null)
  const [active, setActive] = useState<NoteEdit | null>(null)
  const edit = active?.kind === 'inline' ? active : null
  const adding = active?.kind === 'add' ? active : null
  const copying = active?.kind === 'copy' ? active : null
  const editInput = useRef<HTMLTextAreaElement>(null)
  const allRows = useMemo(() => getDayNoteRows(dayNotes, groups, order), [dayNotes, groups, order])
  const rows = useMemo(
    () => filterDayNoteRows(allRows, query, range.applied, lineFilter),
    [allRows, query, range.applied, lineFilter],
  )
  // 只在展开的行实际消失时收起，排序和仍能匹配的筛选保留全文。
  if (fullTextDay !== null && !rows.some(row => row.dayKey === fullTextDay)) {
    setFullTextDay(null)
  }
  // 提示只跟随这次成功写入的原文，另一页改写同一天后不能沿用旧提示。
  const savedHidden = savedNote !== null && !dayNotesUnsaved &&
    !rows.some(row => row.dayKey === savedNote.day) &&
    allRows.some(row => row.dayKey === savedNote.day && row.text === savedNote.text)
  if (savedNote && !savedHidden) setSavedNote(null)
  const [preserveLineBreaks, setPreserveLineBreaks] = useState(false)
  const [separateByNote, setSeparateByNote] = useState(false)
  const { copy, feedback } = useCopyFeedback(2000)
  // 列表或导出选项改变后，不再显示上次导出的复制结果。
  const copyKeys = useMemo(() => ({ markdown: Symbol(), plain: Symbol() }), [rows, preserveLineBreaks, separateByNote])
  const exportActions = exportFormats.map(({ format, copyLabel, downloadLabel, toText }) => {
    const key = copyKeys[format]
    const copied = feedback?.key === key ? feedback.ok : null
    const content = () => toText(rows, { range: range.applied, query, lineFilter, preserveLineBreaks, separateByNote })
    return {
      format, downloadLabel,
      copyLabel: copied === null ? copyLabel : copied ? '已复制' : '复制失败，请重试',
      copyFailed: copied === false,
      copy: () => copy(content(), key),
      download: () => onDownload(content(), format),
    }
  })

  // 单条复制按日期反馈，和列表导出各自计时。
  const { copy: copyNote, feedback: rowFeedback } = useCopyFeedback(2000)
  const [copyTarget, setCopyTarget] = useState<(typeof rows)[number] | null>(null)
  // 从点击起跟踪原文。进入编辑、隐藏或替换后，迟到的结果也不能重新显示。
  if (copyTarget && (edit?.dayKey === copyTarget.dayKey ||
    !rows.some(row => row.dayKey === copyTarget.dayKey && row.text === copyTarget.text))) {
    setCopyTarget(null)
  }

  function copyRow(row: (typeof rows)[number]) {
    setCopyTarget(row)
    return copyNote(dayNoteRowPlainText(row), row.dayKey)
  }

  // 只在打开编辑时聚焦，查找让同一行重新出现时不抢焦点。
  useEffect(() => {
    editInput.current?.focus()
  }, [edit?.dayKey])

  function setQuery(value: string) {
    setSavedNote(null)
    changeQuery(value)
  }

  function setLineFilter(value: DayNoteLineFilter) {
    setSavedNote(null)
    changeLineFilter(value)
  }

  function toggleFullText(day: string) {
    setFullTextDay(current => current === day ? null : day)
  }

  function startEdit(row: (typeof rows)[number]) {
    setSavedNote(null)
    if (fullTextDay === row.dayKey) setFullTextDay(null)
    setActive({ kind: 'inline', dayKey: row.dayKey, draft: row.text, error: null })
  }

  function clear(day: string) {
    const cleared = onClearDayNote(day)
    setActive(null)
    setSavedNote(null)
    if (!cleared) return
    pendingClear.current = cleared
    setClearNotice({
      message: `已清除 ${cleared.day} 的备注`,
      undo() {
        // 先消费当前快照，重复点击和被替换的旧按钮都不能再次恢复。
        if (pendingClear.current !== cleared) return
        pendingClear.current = null
        const error = onUndoClearDayNote(cleared)
        setClearNotice(error ? { message: error } : null)
        setSavedNote(error ? null : cleared)
      },
    })
  }

  function save(text: string) {
    if (!edit) return
    if (!text.trim()) return clear(edit.dayKey)
    const error = onSaveDayNote(edit.dayKey, text)
    if (!error && lineFilter !== 'all') setSavedNote({ day: edit.dayKey, text: text.trim() })
    setActive(error ? { ...edit, error } : null)
  }

  function toggleAdd() {
    setSavedNote(null)
    setActive(adding ? null : {
      kind: 'add', dayKey: dayKey(Date.now()), draft: '', error: null, existing: null,
    })
  }

  function startCopy() {
    if (!edit) return
    const draft = readDayNoteCopySource(edit.dayKey)
    if (draft === undefined) {
      setActive({ ...edit, error: '来源备注已删除，无法复制。' })
      return
    }
    setActive({
      kind: 'copy', source: edit, dayKey: dayKey(Date.now()), draft, error: null, existing: null,
    })
  }

  function finishSave(day: string, text: string) {
    if (fullTextDay === day) setFullTextDay(null)
    setSavedNote({ day, text })
    setActive(null)
  }

  function saveAddition(confirmed: string | null) {
    if (!adding) return
    const input = parseDayNoteInput(adding.dayKey, adding.draft, 'add')
    if ('error' in input) {
      setActive({ ...adding, error: input.error, existing: null })
      return
    }
    // allRows 已按会话取最新非空备注。替换前再次核对，避免覆盖确认后变化的原文。
    const existing = allRows.find(row => row.dayKey === adding.dayKey)?.text
    if (existing && existing !== confirmed) {
      setActive({ ...adding, existing, error: null })
      return
    }
    const result = onSaveDayNote(adding.dayKey, input.text, confirmed)
    if (result) {
      setActive(typeof result === 'string'
        ? { ...adding, error: result, existing: null }
        : { ...adding, error: null, existing: result.existing })
      return
    }
    finishSave(adding.dayKey, input.text)
  }

  function saveCopy(confirmed: DayNote | null) {
    // 确认期间即使目标已被另一页删除，表单的默认提交也不能代替「替换」。
    if (!copying || (copying.existing && !confirmed)) return
    const { source, dayKey: day, draft } = copying
    const input = parseDayNoteCopyInput(source.dayKey, day, draft)
    if ('error' in input) {
      setActive({ ...copying, error: input.error, existing: null })
      return
    }
    const result = onCopyDayNote(source.dayKey, day, input.text, confirmed)
    if (result) {
      setActive(typeof result === 'string'
        ? { ...copying, error: result, existing: null }
        : { ...copying, error: confirmed ? '目标备注已更新，请重新确认。' : null, existing: result.existing })
      return
    }
    finishSave(day, input.text)
  }

  function cancel() {
    if (active && active.kind !== 'inline' && active.existing) {
      setActive({ ...active, existing: null, error: null })
    } else {
      setActive(copying?.source ?? null)
    }
  }

  const editor = edit ? {
    ...edit,
    input: editInput,
    change: (draft: string) => setActive({ ...edit, draft, error: null }),
    startCopy,
    cancel,
    save: () => save(edit.draft),
    clear: () => save(''),
  } : null

  const form = adding ?? copying
  const fields = form ? {
    dayKey: form.dayKey,
    draft: form.draft,
    error: form.error,
    existing: form.kind === 'copy' ? form.existing?.text ?? null : form.existing,
    changeDate: (dayKey: string) => setActive({ ...form, dayKey, existing: null, error: null }),
    changeDraft: (draft: string) => setActive({ ...form, draft, existing: null, error: null }),
    cancel,
    save: () => copying ? saveCopy(null) : saveAddition(null),
    replace: () => {
      if (copying?.existing) saveCopy(copying.existing)
      if (adding?.existing) saveAddition(adding.existing)
    },
  } : null
  const addForm = adding ? fields : null
  const copyForm = copying && fields ? { ...fields, sourceDay: copying.source.dayKey } : null

  // 筛选只隐藏行。即使草稿不可见，Escape 和原生取消也应先退出编辑。
  function onCancel(event: SyntheticEvent<HTMLDialogElement>) {
    event.preventDefault()
    if (active) cancel()
    else onClose()
  }

  function onKeyDown(event: KeyboardEvent<HTMLDialogElement>) {
    if (!active || event.key !== 'Escape' || event.nativeEvent.isComposing) return
    onCancel(event)
  }

  function select(row: (typeof rows)[number]) {
    if (row.count === null) {
      setHintDay(row.dayKey)
      return
    }
    onCloseAll()
    // 等模态框卸载，日期标题才能接收焦点。
    requestAnimationFrame(() => onJumpToDay(row.dayKey))
  }

  return {
    order, setOrder, query, setQuery, range, lineFilter, setLineFilter, rows, hasNotes: allRows.length > 0,
    hintDay, select, fullTextDay, toggleFullText, startEdit, editor, toggleAdd, addForm, copyForm, savedHidden, clearNotice,
    onKeyDown, onCancel, preserveLineBreaks, setPreserveLineBreaks, separateByNote, setSeparateByNote,
    exportActions, copyRow, rowFeedback: copyTarget && rowFeedback,
  }
}

export function DayNotesList({
  order, setOrder, query, setQuery, range, lineFilter, setLineFilter, rows, hasNotes,
  hintDay, select, fullTextDay, toggleFullText,
  startEdit, editor, toggleAdd, addForm, copyForm, savedHidden, clearNotice, preserveLineBreaks, setPreserveLineBreaks,
  separateByNote, setSeparateByNote, exportActions, copyRow, rowFeedback,
}: ReturnType<typeof useDayNotesList>) {
  const { custom } = range
  const showCount = lineFilter !== 'all' || (hasNotes && (range.applied !== null || query.trim() !== ''))
  const input = useRef<HTMLInputElement>(null)
  const hintRow = useRef<HTMLLIElement>(null)
  const fullText = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    hintRow.current?.scrollIntoView({ block: 'nearest' })
  }, [hintDay])
  useEffect(() => {
    fullText.current?.scrollIntoView({ block: 'nearest' })
  }, [fullTextDay])

  const clearStatus = clearNotice && (
    <div role="status" className="mb-2 flex min-w-0 shrink-0 items-center gap-2 px-1 text-[13px]">
      <span className={`min-w-0 flex-1 break-all ${clearNotice.undo ? 'text-[#7ee2a8]' : 'text-[#e8b4b4]'}`}>
        {clearNotice.message}
      </span>
      {clearNotice.undo && (
        <button type="button" onClick={clearNotice.undo} className={rowActionClass}>撤销</button>
      )}
    </div>
  )

  if (copyForm) return <>{clearStatus}<AddDayNoteForm {...copyForm} /></>

  return (
    <>
      {clearStatus}
      <div className="mb-2 flex min-w-0 shrink-0 items-center gap-1">
        <input
          ref={input}
          type="text"
          aria-label="查找备注"
          placeholder="查找备注"
          autoComplete="off"
          value={query}
          onChange={event => setQuery(event.currentTarget.value)}
          className="h-10 min-w-0 flex-1 rounded-lg border border-[#2f4a3c] bg-[#0b0b0c] px-2 text-[14px] text-[#e6e6e8] focus-visible:outline-2 focus-visible:outline-[#7ee2a8]"
        />
        {query && (
          <button
            type="button"
            aria-label="清空查找备注"
            onClick={() => {
              setQuery('')
              input.current?.focus()
            }}
            className="h-10 shrink-0 rounded-lg px-2 text-[13px] text-[#7ee2a8] focus-visible:outline-2 focus-visible:outline-[#7ee2a8]"
          >
            清空
          </button>
        )}
        <button
          type="button"
          aria-expanded={!!addForm}
          onClick={toggleAdd}
          className="min-h-10 min-w-0 rounded-lg bg-[#14201a] px-3 text-[14px] break-all text-[#7ee2a8] focus-visible:outline-2 focus-visible:outline-[#7ee2a8]"
        >
          新增备注
        </button>
      </div>
      {addForm && <AddDayNoteForm {...addForm} />}
      {savedHidden && (
        <p role="status" className="mb-2 min-w-0 shrink-0 px-1 text-[13px] break-all text-[#7ee2a8]">
          备注已保存，但被当前筛选隐藏。
        </p>
      )}
      <div role="group" aria-label="备注日期范围" className="mb-2 grid min-w-0 shrink-0 grid-cols-3 gap-1">
        {rangeOptions.map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={range.selected === value}
            onClick={() => range.select(value)}
            className={optionButtonClass}
          >
            {label}
          </button>
        ))}
      </div>
      {custom && (
        <div className="mb-2 grid min-w-0 shrink-0 grid-cols-2 gap-2">
          {dateFields.map(([field, label]) => (
            <label key={field} className="min-w-0 text-[13px] text-[#9a9aa2]">
              {label}
              <input
                type="date"
                value={custom[field]}
                min={field === 'end' ? custom.start || undefined : undefined}
                aria-invalid={range.invalid}
                onChange={event => range.changeDate(field, event.currentTarget.value)}
                className="mt-1 block h-10 w-full min-w-0 rounded-lg border border-[#2f4a3c] bg-[#0b0b0c] px-2 text-[14px] text-[#e6e6e8] [color-scheme:dark] focus-visible:outline-2 focus-visible:outline-[#7ee2a8]"
              />
            </label>
          ))}
          {range.invalid && (
            <p role="status" className="col-span-2 min-w-0 text-[13px] break-all text-[#e8b4b4]">
              请选择有效日期，结束日期不能早于开始日期。
            </p>
          )}
        </div>
      )}
      <div role="group" aria-label="备注行数" className="mb-2 grid min-w-0 shrink-0 grid-cols-3 gap-1">
        {lineOptions.map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={lineFilter === value}
            onClick={() => setLineFilter(value)}
            className={optionButtonClass}
          >
            {label}
          </button>
        ))}
      </div>
      <div role="group" aria-label="备注排序" className="mb-2 grid min-w-0 shrink-0 grid-cols-2 gap-1">
        {(['newest', 'oldest'] as const).map(value => (
          <button
            key={value}
            type="button"
            aria-pressed={order === value}
            onClick={() => setOrder(value)}
            className={optionButtonClass}
          >
            {value === 'newest' ? '从新到旧' : '从早到晚'}
          </button>
        ))}
      </div>
      {showCount && (
        <p role="status" className="mb-2 min-w-0 shrink-0 px-1 text-[13px] break-all text-[#9a9aa2]">
          显示 {rows.length} 条备注
        </p>
      )}
      {!rows.length && (
        <p role="status" className="min-w-0 py-8 text-center text-[14px] break-all text-[#9a9aa2]">
          {hasNotes ? '没有匹配的备注' : '还没有每日备注'}
        </p>
      )}
      <ul className="min-h-0 min-w-0 divide-y divide-[#232326] overflow-y-auto overscroll-contain empty:hidden">
        {rows.map(row => {
          const showHint = row.count === null && row.dayKey === hintDay
          const copied = rowFeedback?.key === row.dayKey ? rowFeedback.ok : null
          const canExpand = editor?.dayKey !== row.dayKey && canExpandDayNote(row.text)
          const expanded = canExpand && row.dayKey === fullTextDay
          const lineCount = dayNoteLineCount(row.text)
          const toggleLabel = expanded ? '收起' : '展开'
          return (
            <li key={row.dayKey} ref={showHint ? hintRow : undefined} className="min-w-0">
              <div className="flex min-w-0 items-center gap-1">
                <button
                  type="button"
                  aria-expanded={row.count === null ? showHint : undefined}
                  onClick={() => select(row)}
                  className="block w-full min-w-0 flex-1 rounded-lg px-2 py-3 text-left active:bg-[#1b1b1f] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#7ee2a8]"
                >
                  <span className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2 text-[14px] tabular-nums">
                    {row.dayKey}
                    <span className="text-[12px] text-[#9a9aa2]">
                      {row.count === null ? '当前时间线无记录' : `${row.count} 条`}
                    </span>
                  </span>
                  {!expanded && (lineCount > 1 ? (
                    <span className="mt-1 flex min-w-0 items-baseline gap-2">
                      <span className="min-w-0 truncate text-[14px] text-[#c9c9ce]">{row.preview}</span>
                      <span className="shrink-0 text-[12px] whitespace-nowrap text-[#9a9aa2]">{lineCount} 行</span>
                    </span>
                  ) : (
                    <span className="mt-1 block min-w-0 truncate text-[14px] text-[#c9c9ce]">
                      {row.preview}
                    </span>
                  ))}
                </button>
                {canExpand && (
                  <button
                    type="button"
                    aria-label={`${toggleLabel} ${row.dayKey} 的备注`}
                    aria-expanded={expanded}
                    onClick={() => toggleFullText(row.dayKey)}
                    className={rowActionClass}
                  >
                    {toggleLabel}
                  </button>
                )}
                {editor?.dayKey !== row.dayKey && (
                  <button
                    type="button"
                    aria-label={`编辑 ${row.dayKey} 的备注`}
                    onClick={() => startEdit(row)}
                    className={rowActionClass}
                  >
                    编辑
                  </button>
                )}
              </div>
              {expanded && (
                <p ref={fullText} className="min-w-0 px-2 pb-3 text-[14px] break-all whitespace-pre-wrap text-[#c9c9ce]">
                  {row.text}
                </p>
              )}
              {showHint && (
                <p role="status" className="min-w-0 px-2 pb-3 text-[13px] break-all text-[#7ee2a8]">
                  这一天在当前时间线里没有记录
                </p>
              )}
              {editor?.dayKey === row.dayKey ? (
                <div className="min-w-0 px-2 pb-3">
                  <textarea
                    ref={editor.input}
                    aria-label={`${row.dayKey} 的备注`}
                    rows={3}
                    value={editor.draft}
                    onChange={event => editor.change(event.currentTarget.value)}
                    className="block w-full min-w-0 resize-y rounded-lg border border-[#2f4a3c] bg-[#131315] p-2 text-[14px] break-all text-[#e6e6e8] focus:outline-[#7ee2a8]"
                  />
                  {editor.error && (
                    <p role="alert" className="mt-1 min-w-0 text-[13px] break-all text-[#e8b4b4]">{editor.error}</p>
                  )}
                  <div className="mt-1 flex min-w-0 flex-wrap items-center justify-end gap-2 text-[13px]">
                    <button type="button" onClick={editor.clear} className="mr-auto h-9 px-3 text-[#e8b4b4]">清除</button>
                    <button type="button" onClick={editor.startCopy} className={rowActionClass}>复制到其他日期</button>
                    <button type="button" onClick={editor.cancel} className="h-9 px-3 text-[#a1a1a8]">取消</button>
                    <button type="button" onClick={editor.save} className="h-9 rounded-lg bg-[#14201a] px-3 text-[#7ee2a8]">保存</button>
                  </div>
                </div>
              ) : (
                <div className="flex min-w-0 flex-wrap items-center justify-end gap-x-2 pb-1 pl-2">
                  <span
                    role="status"
                    className={`min-w-0 text-[13px] break-all ${copied === false ? 'text-[#e8b4b4]' : 'text-[#7ee2a8]'}`}
                  >
                    {copied === null ? null : copied ? '已复制' : '复制失败，请重试'}
                  </span>
                  <button
                    type="button"
                    aria-label={`复制这条备注（${row.dayKey}）`}
                    onClick={() => void copyRow(row)}
                    className={rowActionClass}
                  >
                    复制这条
                  </button>
                </div>
              )}
            </li>
          )
        })}
      </ul>
      <div role="group" aria-label="复制或下载当前显示的备注" className="mt-3 grid min-w-0 shrink-0 grid-cols-2 gap-2">
        <label className={exportOptionClass}>
          <input
            type="checkbox"
            checked={preserveLineBreaks}
            disabled={separateByNote}
            onChange={event => setPreserveLineBreaks(event.currentTarget.checked)}
            className={exportCheckboxClass}
          />
          保留换行
        </label>
        <label className={exportOptionClass}>
          <input
            type="checkbox"
            checked={separateByNote}
            onChange={event => setSeparateByNote(event.currentTarget.checked)}
            className={exportCheckboxClass}
          />
          按备注分段
        </label>
        {exportActions.map(action => (
          <button
            key={action.format}
            type="button"
            disabled={!rows.length}
            aria-live="polite"
            onClick={() => void action.copy()}
            className={`${exportButtonClass} text-[#0b0b0c] ${action.copyFailed ? 'bg-[#e8b4b4]' : 'bg-[#7ee2a8]'}`}
          >
            {action.copyLabel}
          </button>
        ))}
        {exportActions.map(action => (
          <button
            key={action.format}
            type="button"
            disabled={!rows.length}
            onClick={action.download}
            className={`${exportButtonClass} border border-[#2f4a3c] bg-[#14201a] text-[#7ee2a8]`}
          >
            {action.downloadLabel}
          </button>
        ))}
      </div>
    </>
  )
}
