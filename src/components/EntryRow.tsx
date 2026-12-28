import { useRef, useState } from 'react'
import { isEntryPinned } from '../domain/entries'
import type { TagSuggestion } from '../domain/tagSuggest'
import type { Entry } from '../domain/types'
import { formatClock } from '../domain/time'
import { EntryEditor } from './EntryEditor'
import { RichText } from './RichText'

interface EntryRowProps {
  entry: Entry
  rankedTags: readonly TagSuggestion[]
  onUpdate: (id: string, text: string) => Promise<void>
  onTogglePin: (id: string) => Promise<void>
  onDelete: (id: string) => Promise<void>
  onTagClick: (tag: string) => void
  highlightQuery?: string
}

// textarea 的 value 和 selectionStart 都按单个换行符计，导入的 CRLF 也要对齐。
function editorText(entry: Entry) {
  return entry.text.replace(/\r\n?/g, '\n')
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
      if (text && text !== editorText(entry).trim()) await onUpdate(id, draft)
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
  onDelete,
  onTagClick,
  highlightQuery = '',
}: EntryRowProps) {
  const [mode, setMode] = useState<'view' | 'edit' | 'delete'>('view')
  const [expanded, setExpanded] = useState(false)
  const { busy, runAction, save } = useEntryActions(entry, onUpdate, () => setMode('view'))
  const pinned = isEntryPinned(entry)
  const pinLabel = pinned ? '取消置顶' : '置顶'

  if (mode === 'edit') {
    return (
      <EntryEditor
        initialText={editorText(entry)}
        rankedTags={rankedTags}
        busy={busy}
        onSave={save}
        onCancel={() => setMode('view')}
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
        <div className="mb-2 flex flex-wrap gap-1.5 pl-[52px] text-[13px] *:disabled:opacity-40">
          <button
            type="button"
            aria-label={pinLabel}
            aria-pressed={pinned}
            disabled={busy}
            onClick={() => void runAction(onTogglePin)}
            className="min-h-11 min-w-18 rounded-lg border border-[#2a2a2e] px-2 text-[#9a9aa2] aria-pressed:border-[#2f4a3c] aria-pressed:bg-[#14201a] aria-pressed:text-[#7ee2a8]"
          >
            {pinLabel}
          </button>
          <button
            disabled={busy}
            onClick={() => {
              setExpanded(false)
              setMode('edit')
            }}
            className="rounded-lg border border-[#2a2a2e] px-2.5 py-1.5 text-[#9a9aa2]"
          >
            编辑
          </button>
          <button
            onClick={() => {
              void navigator.clipboard?.writeText(entry.text)
              setExpanded(false)
            }}
            className="rounded-lg border border-[#2a2a2e] px-2.5 py-1.5 text-[#9a9aa2]"
          >
            复制
          </button>
          <button
            disabled={busy}
            onClick={() => {
              setExpanded(false)
              setMode('delete')
            }}
            className="rounded-lg border border-[#3a2626] px-2.5 py-1.5 text-[#c98b8b]"
          >
            删除
          </button>
        </div>
      )}
    </div>
  )
}
