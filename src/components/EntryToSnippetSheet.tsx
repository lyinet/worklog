import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import {
  MAX_SNIPPET_BODY_LENGTH, MAX_SNIPPET_LABEL_LENGTH,
  snippetBodyPreview, snippetLabel, snippetPreviewText, type SnippetDraft,
} from '../domain/snippets'
import type { UseEntries } from '../state/useEntries'
import type { UseSnippets } from '../state/useSnippets'
import { snippetErrorMessage } from './snippetError'

interface EntryToSnippetSheetProps {
  entryId: string
  trigger: HTMLButtonElement
  readSavedEntry: UseEntries['readSavedEntry']
  onAdd: UseSnippets['add']
  onSaved: () => void
  onClose: () => void
}

const field = 'mt-1 block w-full min-w-0 rounded-xl border border-[#2f2f34] bg-[#1b1b1f] px-3 py-2.5 text-[16px] text-[#f2f2f4] outline-none placeholder:text-[#8b8b90] focus:border-[#7ee2a8]'

export function EntryToSnippetSheet({
  entryId, trigger, readSavedEntry, onAdd, onSaved, onClose,
}: EntryToSnippetSheetProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const composing = useRef(false)
  const imeTimer = useRef<number | undefined>(undefined)
  const submitting = useRef(false)
  const [draft, setDraft] = useState<SnippetDraft | null>(null)
  const [error, setError] = useState<string | null>(null)

  useLayoutEffect(() => {
    const panel = dialog.current
    if (!panel) return
    if (!panel.open) panel.showModal()
    return () => {
      window.clearTimeout(imeTimer.current)
      imeTimer.current = undefined
      if (panel.open) panel.close()
      trigger.focus({ preventScroll: true })
    }
  }, [trigger])

  useEffect(() => {
    let closed = false
    async function load() {
      try {
        const entry = await readSavedEntry(entryId)
        if (closed) return
        if (!entry) {
          setError('这条记录已删除')
          return
        }
        setDraft({ label: snippetLabel(entry.text), body: entry.text })
      } catch {
        if (!closed) setError('读取记录失败，请重试')
      }
    }
    void load()
    return () => { closed = true }
  }, [entryId, readSavedEntry])

  // 部分键盘在 compositionend 或 229 之后，同一轮还会发出提交或取消事件。
  function guardIme() {
    window.clearTimeout(imeTimer.current)
    imeTimer.current = window.setTimeout(() => { imeTimer.current = undefined }, 0)
  }

  function isComposing() {
    return composing.current || imeTimer.current !== undefined
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!draft || isComposing() || submitting.current) return
    const { label, body } = draft
    const target = snippetPreviewText(snippetLabel(body, label), snippetBodyPreview(body)) || '新增片段'
    submitting.current = true
    try {
      const result = onAdd(draft)
      if (result.ok) {
        onSaved()
        return
      }
      setError(`${snippetErrorMessage(result.error)}：${target}`)
    } catch {
      setError(`${snippetErrorMessage('storage-failed')}：${target}`)
    }
    submitting.current = false
  }

  const showLabelHint = (draft?.label?.trim().length ?? 0) > MAX_SNIPPET_LABEL_LENGTH
  const length = draft?.body.trim().length ?? 0
  return (
    <dialog
      ref={dialog}
      role="dialog"
      aria-modal="true"
      aria-labelledby="entry-to-snippet-title"
      onCompositionStart={() => { composing.current = true }}
      onCompositionEnd={() => {
        composing.current = false
        guardIme()
      }}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.nativeEvent.isComposing || event.keyCode === 229) guardIme()
        if (event.key !== 'Escape' && event.key !== 'Enter') return
        if (isComposing() || event.repeat) event.preventDefault()
      }}
      onCancel={(event) => {
        event.preventDefault()
        if (!isComposing()) onClose()
      }}
      className="fixed inset-0 m-0 h-full max-h-none w-full max-w-none items-end bg-transparent text-[#e6e6e8] open:flex backdrop:bg-black/60 backdrop:backdrop-blur-sm"
    >
      <button
        type="button"
        tabIndex={-1}
        aria-label="关闭对话框"
        onClick={onClose}
        className="absolute inset-0"
      />
      <form
        onSubmit={save}
        className="safe-bottom relative max-h-[85dvh] w-full min-w-0 space-y-3 overflow-y-auto overscroll-contain rounded-t-3xl border-t border-[#232326] bg-[#131315] p-4"
      >
        <div className="mx-auto h-1 w-9 rounded-full bg-[#2f2f34]" />
        <h2 id="entry-to-snippet-title" className="text-[15px] font-semibold">存为常用片段</h2>
        {draft ? (
          <>
            <label className="block text-[13px] text-[#c9c9ce]">
              片段名称
              <input
                autoFocus
                aria-label="片段名称"
                aria-describedby={showLabelHint ? 'entry-to-snippet-label-hint' : undefined}
                autoComplete="off"
                value={draft.label}
                placeholder="留空使用首行"
                onChange={(event) => {
                  setDraft({ ...draft, label: event.target.value })
                  setError(null)
                }}
                className={field}
              />
            </label>
            {showLabelHint && (
              <p id="entry-to-snippet-label-hint" className="text-[13px] text-[#a1a1a8]">
                保存时名称会缩短到 {MAX_SNIPPET_LABEL_LENGTH} 字以内
              </p>
            )}
            <label className="block text-[13px] text-[#c9c9ce]">
              片段内容
              <textarea
                aria-label="片段内容"
                rows={5}
                value={draft.body}
                aria-describedby="entry-to-snippet-count"
                onChange={(event) => {
                  setDraft({ ...draft, body: event.target.value })
                  setError(null)
                }}
                className={`${field} resize-none leading-6`}
              />
            </label>
            <p id="entry-to-snippet-count" className={`text-right text-[13px] ${length > MAX_SNIPPET_BODY_LENGTH ? 'text-[#e8b4b4]' : 'text-[#a1a1a8]'}`}>
              {length} / {MAX_SNIPPET_BODY_LENGTH}
            </p>
          </>
        ) : !error && <p role="status" className="text-[13px] text-[#a1a1a8]">正在读取记录…</p>}
        {error && <p role="alert" className="min-w-0 rounded-xl bg-[#1d1414] px-3 py-2 text-[13px] text-[#e8b4b4] [overflow-wrap:anywhere]">{error}</p>}
        <div className="grid grid-cols-2 gap-2 text-[15px]">
          <button type="button" onClick={onClose} className="rounded-xl bg-[#1b1b1f] py-3 text-[#c9c9ce]">
            取消
          </button>
          <button type="submit" disabled={!draft} className="rounded-xl bg-[#7ee2a8] py-3 font-medium text-[#0b0b0c] disabled:opacity-40">
            保存
          </button>
        </div>
      </form>
    </dialog>
  )
}
