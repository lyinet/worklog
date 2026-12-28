import { useEffect, useRef } from 'react'
import { pendingIdSet, type PendingIds } from '../domain/removal'
import { dayKey, formatClock } from '../domain/time'
import type { Entry } from '../domain/types'

interface KeptEntriesSheetProps {
  keptEntryIds: readonly string[]
  entries: readonly Entry[]
  pendingId?: PendingIds
  onJump: (id: string) => void
  onClose: () => void
}

function preview(text: string) {
  const clean = text.trim().replace(/\s+/g, ' ') || '（空正文）'
  const chars = Array.from(clean)
  return chars.length > 60 ? chars.slice(0, 60).join('') + '…' : clean
}

export function KeptEntriesSheet({ keptEntryIds, entries, pendingId, onJump, onClose }: KeptEntriesSheetProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const panel = dialog.current
    if (!panel) return
    panel.showModal()
    return () => panel.close()
  }, [])

  const pending = pendingIdSet(pendingId ?? null)
  const available = new Map<string, Entry>()
  for (const entry of entries) {
    if (!pending.has(entry.id) && entry.deleteAfter === undefined) available.set(entry.id, entry)
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="kept-entries-title"
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      className="fixed inset-0 m-0 h-full max-h-none w-full max-w-none items-end bg-transparent text-[#e6e6e8] open:flex backdrop:bg-black/60 backdrop:backdrop-blur-sm"
    >
      <button type="button" tabIndex={-1} aria-label="关闭保留记录面板" onClick={onClose} className="absolute inset-0" />
      <div className="safe-bottom relative flex max-h-[75dvh] w-full flex-col rounded-t-3xl border-t border-[#232326] bg-[#131315] p-4">
        <div className="mx-auto mb-1 h-1 w-9 shrink-0 rounded-full bg-[#2f2f34]" />
        <div className="flex shrink-0 items-center justify-between px-1">
          <h2 id="kept-entries-title" className="text-[16px] font-semibold">保留的记录</h2>
          <button type="button" onClick={onClose} className="-mr-2 min-h-11 px-2 text-[14px] text-[#7ee2a8]">
            关闭
          </button>
        </div>
        {keptEntryIds.some((id) => available.has(id)) ? (
          <ul className="min-h-0 divide-y divide-[#232326] overflow-y-auto overscroll-contain">
            {keptEntryIds.map((id) => {
              const entry = available.get(id)
              return (
                <li key={id}>
                  <button
                    type="button"
                    disabled={!entry}
                    onClick={() => onJump(id)}
                    className="flex min-h-11 w-full items-center gap-3 rounded-xl px-1 py-3 text-left text-[14px] enabled:active:bg-[#14201a] disabled:text-[#8b8b90]"
                  >
                    {entry ? (
                      <>
                        <span className="min-w-0 flex-1">
                          <span className="block text-[12px] text-[#a1a1a8] tabular-nums">
                            {dayKey(entry.createdAt)} {formatClock(entry.createdAt)}
                          </span>
                          <span className="mt-1 line-clamp-2 break-words">{preview(entry.text)}</span>
                        </span>
                        <span className="shrink-0 text-[13px] text-[#7ee2a8]">跳转</span>
                      </>
                    ) : '已删除'}
                  </button>
                </li>
              )
            })}
          </ul>
        ) : (
          <p className="py-8 text-center text-[14px] text-[#a1a1a8]">保留的记录均已删除</p>
        )}
      </div>
    </dialog>
  )
}
