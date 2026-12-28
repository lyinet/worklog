import { useEffect, useRef } from 'react'
import { DayNotesList, useDayNotesList, type DayNotesListOptions } from './DayNotesList'

interface DayNotesSheetProps extends DayNotesListOptions {
  dayNotesUnsaved: boolean
  onClose: () => void
}

export function DayNotesSheet({ onClose, dayNotesUnsaved, ...options }: DayNotesSheetProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const list = useDayNotesList(options)

  useEffect(() => {
    const panel = dialog.current
    if (!panel) return
    if (!panel.open) panel.showModal()
    return () => {
      if (panel.open) panel.close()
    }
  }, [])

  return (
    <dialog
      ref={dialog}
      role="dialog"
      aria-modal="true"
      aria-labelledby="day-notes-title"
      onKeyDown={list.onKeyDown}
      onCancel={event => {
        event.preventDefault()
        if (list.editor) list.editor.cancel()
        else onClose()
      }}
      className="fixed inset-0 m-0 h-full max-h-none w-full min-w-0 max-w-none items-end bg-transparent text-[#e6e6e8] open:flex backdrop:bg-black/60 backdrop:backdrop-blur-sm"
    >
      <button
        type="button"
        tabIndex={-1}
        aria-label="关闭每日备注"
        onClick={onClose}
        className="absolute inset-0"
      />
      <div className="safe-bottom relative flex max-h-[85dvh] w-full min-w-0 flex-col overflow-y-auto overscroll-contain rounded-t-3xl border-t border-[#232326] bg-[#131315] p-4">
        <div className="mx-auto mb-3 h-1 w-9 shrink-0 rounded-full bg-[#2f2f34]" />
        <h2 id="day-notes-title" className="mb-3 px-1 text-[15px] font-semibold text-[#f2f2f4]">每日备注</h2>
        {dayNotesUnsaved && (
          <p role="alert" className="mb-2 min-w-0 shrink-0 px-1 text-[13px] break-all text-[#e8b4b4]">
            每日备注写入失败，改动仅在本次会话有效。
          </p>
        )}
        <DayNotesList {...list} />
        <button
          type="button"
          onClick={onClose}
          className="mt-3 w-full shrink-0 rounded-xl bg-[#1b1b1f] py-3 text-[15px] text-[#c9c9ce]"
        >
          返回菜单
        </button>
      </div>
    </dialog>
  )
}
