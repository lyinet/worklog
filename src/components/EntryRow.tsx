import type { PinFailures, RowPinFailure } from './usePinFailures'
import { useEffect, useRef, useState } from 'react'
import { changedCreatedAt } from '../domain/editDraftRecovery'
import { isEntryPinned } from '../domain/entries'
import type { TagSuggestion } from '../domain/tagSuggest'
import type { Entry } from '../domain/types'
import { formatClock } from '../domain/time'
import {
  clearEditDraft,
  loadEditDraft,
  saveEditDraft,
  type EditDraft,
  type EditDraftStorage,
} from '../storage/editDraft'
import { useCopyFeedback } from './clipboard'
import { EntryEditor } from './EntryEditor'
import { entryHash } from './entryJump'
import { EntryRowActions, type EntryCopyKind } from './EntryRowActions'
import { RichText } from './RichText'

interface EntryRowProps {
  entry: Entry
  rankedTags: readonly TagSuggestion[]
  onUpdate: (id: string, text: string, createdAt?: number) => Promise<boolean | void>
  onTogglePin: (id: string) => Promise<void>
  pinFailures?: PinFailures
  onDuplicate: (id: string) => Promise<void>
  onSaveAsSnippet: (id: string, trigger: HTMLButtonElement) => void
  onDelete: (id: string) => Promise<void>
  onTagClick: (tag: string) => void
  highlightQuery?: string
  selectionMode?: boolean
  selected?: boolean
  onToggleSelect?: (id: string) => void
  restoredEdit?: EditDraft
  onRestoredEdit?: (id: string) => void
}

export function entryCopyContent(entry: Entry, kind: EntryCopyKind) {
  if (kind === 'location') return { text: entryHash(entry.id), message: '已复制定位' }
  return { text: entry.text, message: kind === 'plain' ? '已复制纯文本' : '已复制' }
}

// textarea 的 value 和 selectionStart 都按单个换行符计，导入的 CRLF 也要对齐。
function editorText(entry: Entry) {
  return entry.text.replace(/\r\n?/g, '\n')
}

export function persistEntryEditDraft(
  entry: Entry,
  text: string,
  storage?: EditDraftStorage,
  createdAt?: number,
): void {
  const time = changedCreatedAt(entry, createdAt)
  if (text !== editorText(entry) || time !== undefined) {
    saveEditDraft({ entryId: entry.id, text, createdAt: time }, storage)
  } else {
    clearEditDraftForEntry(entry.id, storage)
  }
}

export function clearEditDraftForEntry(entryId: string, storage?: EditDraftStorage): boolean {
  if (loadEditDraft(storage)?.entryId !== entryId) return false
  return clearEditDraft(storage)
}

export function useEntryActions(entry: Entry, onUpdate: EntryRowProps['onUpdate'], onSaved: () => void) {
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)

  async function runAction(action: (id: string) => Promise<void>) {
    // busy 要到下次渲染才生效，同一轮的快捷键和按钮也只能写入一次。
    if (pending.current) return
    pending.current = true
    setBusy(true)
    try {
      await action(entry.id)
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  function save(draft: string, createdAt?: number) {
    return runAction(async (id) => {
      const text = draft.trim()
      const time = changedCreatedAt(entry, createdAt)
      if (text && (text !== editorText(entry).trim() || time !== undefined)) {
        const saved = time === undefined ? await onUpdate(id, draft) : await onUpdate(id, draft, time)
        if (saved === false) return
      }
      onSaved()
    })
  }

  return { busy, runAction, save }
}

export function EntryRow({
  entry,
  rankedTags,
  onUpdate,
  onTogglePin,
  pinFailures,
  onDuplicate,
  onSaveAsSnippet,
  onDelete,
  onTagClick,
  highlightQuery = '',
  selectionMode = false,
  selected = false,
  onToggleSelect,
  restoredEdit,
  onRestoredEdit,
}: EntryRowProps) {
  const restoredForThisEntry = restoredEdit?.entryId === entry.id
  const [mode, setLocalMode] = useState<'view' | 'edit' | 'delete'>(
    restoredForThisEntry ? 'edit' : 'view',
  )
  const [expanded, setExpanded] = useState(false)
  const { copy, feedback } = useCopyFeedback(1800)
  // 行可能先于恢复决定挂载。App 清掉 restoredEdit 后，行内仍保留草稿正文和时间。
  const [restoredDraft, setRestoredDraft] = useState<EditDraft | null>(
    restoredForThisEntry ? restoredEdit : null,
  )
  const restoreHandled = useRef(false)
  // 恢复草稿也通过这里进入编辑，退出时保留原来的置顶失败提示。
  function setMode(next: Parameters<typeof setLocalMode>[0]) {
    if (!pinFailures) return setLocalMode(next)
    const value = typeof next === 'function' ? next(mode) : next
    setLocalMode(value)
    const hidden = value === 'edit' || value === 'delete'
    if (hidden || mode === 'edit' || mode === 'delete') {
      pinFailures.setRowHidden(entry.id, hidden)
    }
  }

  const finishEdit = () => {
    clearEditDraftForEntry(entry.id)
    setRestoredDraft(null)
    setMode('view')
  }
  const { busy, runAction, save } = useEntryActions(entry, onUpdate, finishEdit)
  const pinned = isEntryPinned(entry)
  const [localFailure, setLocalFailure] = useState<RowPinFailure | null>(null)
  const pinFailure = pinFailures ? pinFailures.rows.find(row => row.id === entry.id) : localFailure
  const showPinFailure = pinFailure?.id === entry.id && pinFailure.pinned === pinned
  // 其他入口改变置顶状态后，即使再切回原状态，也不应恢复旧提示。
  if (!pinFailures && localFailure && !showPinFailure) setLocalFailure(null)

  function setPinFailure(failure: RowPinFailure | null) {
    if (pinFailures) pinFailures.setRow(entry.id, failure)
    else setLocalFailure(failure)
  }

  function handleTogglePin() {
    void runAction(async (id) => {
      setPinFailure(null)
      try {
        await onTogglePin(id)
      } catch {
        setPinFailure({ id, pinned })
      }
    })
  }

  useEffect(() => {
    if (!restoredForThisEntry || restoreHandled.current) return
    restoreHandled.current = true
    setRestoredDraft(restoredEdit)
    setMode('edit')
    onRestoredEdit?.(entry.id)
  }, [entry.id, onRestoredEdit, restoredEdit, restoredForThisEntry])

  useEffect(() => {
    if (selectionMode) {
      setMode('view')
      setExpanded(false)
      setRestoredDraft(null)
    }
  }, [selectionMode])

  if (selectionMode) {
    const toggle = () => onToggleSelect?.(entry.id)
    return (
      <div
        className={`flex min-h-16 items-center gap-2 rounded-xl px-1 ${selected ? 'bg-[#14201a]' : ''}`}
        onClick={toggle}
      >
        <input
          type="checkbox"
          checked={selected}
          aria-label={`选择记录 ${formatClock(entry.createdAt)}`}
          onClick={(event) => event.stopPropagation()}
          onChange={toggle}
          className="ml-1 size-5 shrink-0 accent-[#7ee2a8]"
        />
        <div className="flex min-h-12 w-11 shrink-0 flex-col items-start justify-center gap-0.5">
          <time className="font-mono text-[12px] tabular-nums text-[#53535a]">
            {formatClock(entry.createdAt)}
          </time>
          {pinned && <span className="rounded bg-[#14201a] px-1.5 text-[11px] leading-4 text-[#7ee2a8]">置顶</span>}
        </div>
        <div className="min-w-0 flex-1 py-3">
          <RichText
            text={entry.text}
            onTagClick={toggle}
            highlightQuery={highlightQuery}
          />
        </div>
      </div>
    )
  }

  if (mode === 'edit') {
    return (
      <EntryEditor
        initialText={restoredDraft?.text ?? editorText(entry)}
        createdAt={entry.createdAt}
        restoredCreatedAt={restoredDraft?.createdAt}
        rankedTags={rankedTags}
        busy={busy}
        onSave={save}
        onCancel={finishEdit}
        onDraftChange={(text, time) => persistEntryEditDraft(entry, text, undefined, time)}
        restored={restoredDraft !== null}
      />
    )
  }

  if (mode === 'delete') {
    return (
      <div className="rounded-2xl border border-[#4a2626] bg-[#1a1212] p-3">
        <p className="text-[14px] text-[#e8b4b4]">删除这条记录？</p>
        <p className="mt-1 line-clamp-2 text-[13px] text-[#8b8b90]">{entry.text}</p>
        <div className="mt-2 flex justify-end gap-2 text-[13px]">
          <button onClick={() => setMode('view')} className="rounded-lg px-3 py-1.5 text-[#8b8b90]">
            取消
          </button>
          <button
            onClick={() => void runAction(onDelete)}
            disabled={busy}
            className="rounded-lg bg-[#e06c6c] px-3 py-1.5 font-medium text-[#150808] disabled:opacity-40"
          >
            删除
          </button>
        </div>
      </div>
    )
  }

  return (
    <div>
      <div className="flex items-start gap-2">
        <div className="flex min-h-12 w-11 shrink-0 flex-col items-start justify-center gap-0.5">
          <time className="font-mono text-[12px] tabular-nums text-[#53535a]">
            {formatClock(entry.createdAt)}
          </time>
          {pinned && (
            <span className="rounded bg-[#14201a] px-1.5 text-[11px] leading-4 text-[#7ee2a8]">
              置顶
            </span>
          )}
        </div>
        <div className="min-w-0 flex-1 py-3" onClick={() => setExpanded((v) => !v)}>
          <RichText text={entry.text} onTagClick={onTagClick} highlightQuery={highlightQuery} />
        </div>
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-label="操作"
          aria-expanded={expanded}
          className="-mr-2 h-12 w-11 shrink-0 text-[14px] leading-none text-[#6b6b72] active:text-[#8b8b90]"
        >
          ⋯
        </button>
      </div>

      {expanded && (
        <EntryRowActions
          pinned={pinned}
          busy={busy}
          onTogglePin={handleTogglePin}
          onEdit={() => {
            const current = loadEditDraft()
            if (current?.entryId !== entry.id) clearEditDraftForEntry(current?.entryId ?? '')
            setExpanded(false)
            setMode('edit')
          }}
          onCopy={(kind) => {
            const { text, message } = entryCopyContent(entry, kind)
            void copy(text, message)
            setExpanded(false)
          }}
          onDuplicate={() => void runAction(async (id) => {
            await onDuplicate(id)
            setExpanded(false)
          })}
          onSaveAsSnippet={(trigger) => onSaveAsSnippet(entry.id, trigger)}
          onDelete={() => {
            setExpanded(false)
            setMode('delete')
          }}
        />
      )}
      {showPinFailure && (
        <p role="alert" className="pb-2 text-[12px] text-[#e8b4b4]">
          {pinned ? '取消置顶失败，请重试' : '置顶失败，请重试'}
        </p>
      )}
      {feedback && (
        <p role="status" className={`mb-2 text-[13px] ${feedback.ok ? 'text-[#7ee2a8]' : 'text-[#e8b4b4]'}`}>
          {feedback.ok ? String(feedback.key) : '复制失败，请重试'}
        </p>
      )}
    </div>
  )
}
