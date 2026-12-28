import { useEffect, useRef, useState } from 'react'
import { isEntryPinned } from '../domain/entries'
import type { TagSuggestion } from '../domain/tagSuggest'
import type { Entry } from '../domain/types'
import { formatClock } from '../domain/time'
import {
  clearEditDraft,
  loadEditDraft,
  saveEditDraft,
  type EditDraftStorage,
} from '../storage/editDraft'
import { EntryEditor } from './EntryEditor'
import { EntryRowActions } from './EntryRowActions'
import { RichText } from './RichText'

interface EntryRowProps {
  entry: Entry
  rankedTags: readonly TagSuggestion[]
  onUpdate: (id: string, text: string) => Promise<boolean | void>
  onTogglePin: (id: string) => Promise<void>
  onDuplicate: (id: string) => Promise<void>
  onDelete: (id: string) => Promise<void>
  onTagClick: (tag: string) => void
  highlightQuery?: string
  selectionMode?: boolean
  selected?: boolean
  onToggleSelect?: (id: string) => void
  restoredEdit?: { entryId: string; text: string }
  onRestoredEdit?: (id: string) => void
}

// textarea 的 value 和 selectionStart 都按单个换行符计，导入的 CRLF 也要对齐。
function editorText(entry: Entry) {
  return entry.text.replace(/\r\n?/g, '\n')
}

export function persistEntryEditDraft(
  entry: Entry,
  text: string,
  storage?: EditDraftStorage,
): void {
  const current = loadEditDraft(storage)
  if (text !== editorText(entry)) saveEditDraft({ entryId: entry.id, text }, storage)
  else if (current?.entryId === entry.id) clearEditDraft(storage)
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

  function save(draft: string) {
    return runAction(async (id) => {
      const text = draft.trim()
      if (text && text !== editorText(entry).trim()) {
        const saved = await onUpdate(id, draft)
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
  onDuplicate,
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
  const [mode, setMode] = useState<'view' | 'edit' | 'delete'>(
    restoredForThisEntry ? 'edit' : 'view',
  )
  const [expanded, setExpanded] = useState(false)
  const [restoredNotice, setRestoredNotice] = useState(restoredForThisEntry)
  // 行在恢复决定之前就已挂载（首次渲染时 restoredEdit 还是 null），所以恢复要在 effect 里进入编辑，
  // 并把草稿文本存在行内，避免 App 清掉 restoredEdit 后编辑框退回已保存正文。
  const [restoredText, setRestoredText] = useState<string | null>(
    restoredForThisEntry && restoredEdit ? restoredEdit.text : null,
  )
  const restoreHandled = useRef(false)
  const clearDraftForEntry = () => {
    clearEditDraftForEntry(entry.id)
  }
  const persistDraft = (text: string) => {
    persistEntryEditDraft(entry, text)
  }
  const { busy, runAction, save } = useEntryActions(entry, onUpdate, () => {
    clearDraftForEntry()
    setRestoredNotice(false)
    setRestoredText(null)
    setMode('view')
  })
  const pinned = isEntryPinned(entry)

  useEffect(() => {
    if (!restoredForThisEntry || restoreHandled.current) return
    restoreHandled.current = true
    if (restoredEdit) setRestoredText(restoredEdit.text)
    setRestoredNotice(true)
    setMode('edit')
    onRestoredEdit?.(entry.id)
  }, [entry.id, onRestoredEdit, restoredEdit, restoredForThisEntry])

  useEffect(() => {
    if (selectionMode) {
      setMode('view')
      setExpanded(false)
      setRestoredNotice(false)
      setRestoredText(null)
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
        initialText={restoredText ?? editorText(entry)}
        rankedTags={rankedTags}
        busy={busy}
        onSave={save}
        onCancel={() => {
          clearDraftForEntry()
          setRestoredNotice(false)
          setRestoredText(null)
          setMode('view')
        }}
        onDraftChange={persistDraft}
        restored={restoredNotice}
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
          onTogglePin={() => void runAction(onTogglePin)}
          onEdit={() => {
            const current = loadEditDraft()
            if (current?.entryId !== entry.id) clearEditDraftForEntry(current?.entryId ?? '')
            setExpanded(false)
            setMode('edit')
          }}
          onCopy={() => {
            void navigator.clipboard?.writeText(entry.text)
            setExpanded(false)
          }}
          onDuplicate={() => void runAction(async (id) => {
            await onDuplicate(id)
            setExpanded(false)
          })}
          onDelete={() => {
            setExpanded(false)
            setMode('delete')
          }}
        />
      )}
    </div>
  )
}
