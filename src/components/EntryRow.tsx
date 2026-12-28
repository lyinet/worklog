import { useState } from 'react'
import { isEntryPinned } from '../domain/entries'
import type { Entry } from '../domain/types'
import { formatClock } from '../domain/time'
import { RichText } from './RichText'

interface EntryRowProps {
  entry: Entry
  onUpdate: (id: string, text: string) => Promise<void>
  onTogglePin: (id: string) => Promise<void>
  onDelete: (id: string) => Promise<void>
  onTagClick: (tag: string) => void
}

export function EntryRow({ entry, onUpdate, onTogglePin, onDelete, onTagClick }: EntryRowProps) {
  const [mode, setMode] = useState<'view' | 'edit' | 'delete'>('view')
  const [expanded, setExpanded] = useState(false)
  const [draft, setDraft] = useState(entry.text)
  const [busy, setBusy] = useState(false)
  const pinned = isEntryPinned(entry)
  const pinLabel = pinned ? '取消置顶' : '置顶'

  async function save() {
    setBusy(true)
    try {
      if (draft.trim() && draft.trim() !== entry.text) await onUpdate(entry.id, draft)
      setMode('view')
    } finally {
      setBusy(false)
    }
  }

  async function runAction(action: (id: string) => Promise<void>) {
    if (busy) return
    setBusy(true)
    try {
      await action(entry.id)
    } finally {
      setBusy(false)
    }
  }

  if (mode === 'edit') {
    return (
      <div className="rounded-2xl border border-[#3a3a40] bg-[#17171a] p-3">
        <textarea
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          rows={3}
          className="w-full resize-none bg-transparent text-[15px] leading-6 text-[#ededed] outline-none"
          onKeyDown={(e) => {
            if (e.key === 'Escape') setMode('view')
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void save()
          }}
        />
        <div className="mt-2 flex justify-end gap-2 text-[13px]">
          <button
            onClick={() => {
              setDraft(entry.text)
              setMode('view')
            }}
            className="rounded-lg px-3 py-1.5 text-[#8b8b90]"
          >
            取消
          </button>
          <button
            onClick={() => void save()}
            disabled={busy || !draft.trim()}
            className="rounded-lg bg-[#7ee2a8] px-3 py-1.5 font-medium text-[#0b0b0c] disabled:opacity-40"
          >
            保存
          </button>
        </div>
      </div>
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
          <RichText text={entry.text} onTagClick={onTagClick} />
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
              setDraft(entry.text)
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
