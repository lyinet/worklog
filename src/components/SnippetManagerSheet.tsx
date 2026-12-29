import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import {
  filterSnippets, normalizeSnippetQuery, snippetBodyPreview, snippetFields, snippetLabel, snippetPreviewText,
} from '../domain/snippets'
import type {
  DeletedSnippet, EditedSnippet, Snippet, SnippetCopyResult, SnippetDraft, SnippetMoveDirection, SnippetMutationResult,
} from '../domain/snippets'
import { snippetErrorMessage } from './snippetError'

export interface SnippetManagerSheetProps {
  snippets: readonly Snippet[]
  onClose: () => void
  readCopyDraft?: (id: string) => SnippetCopyResult
  onAdd: (draft: SnippetDraft) => SnippetMutationResult
  onUpdate: (id: string, draft: SnippetDraft, original: Snippet) => SnippetMutationResult
  onUndoEdit?: (edited: EditedSnippet) => SnippetMutationResult
  onDelete: (id: string) => SnippetMutationResult
  onRestore: (deleted: DeletedSnippet) => SnippetMutationResult
  onMove: (id: string, direction: SnippetMoveDirection) => SnippetMutationResult
}

type EditState = {
  original: Snippet
  draft: SnippetDraft
  confirmingReplace?: boolean
  conflicted?: boolean
}

type UndoAction =
  | { kind: 'delete'; deleted: DeletedSnippet }
  | { kind: 'edit'; edited: EditedSnippet }

const primary = 'rounded-xl bg-[#7ee2a8] py-3 text-[15px] font-medium text-[#0b0b0c] disabled:opacity-40'
const secondary = 'rounded-xl bg-[#1b1b1f] py-3 text-[15px] text-[#c9c9ce] disabled:opacity-40'
const rowAction = 'min-h-11 rounded-lg bg-[#1b1b1f] active:bg-[#232326] disabled:opacity-40'

function draftOf(snippet: Snippet): SnippetDraft {
  return { label: snippet.label, body: snippet.body }
}

function failureText(reason: string, target?: string) {
  return target === undefined ? reason : `${reason}：${target}`
}

export function SnippetManagerSheet({
  snippets,
  onClose,
  readCopyDraft,
  onAdd,
  onUpdate,
  onUndoEdit,
  onDelete,
  onRestore,
  onMove,
}: SnippetManagerSheetProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const queryInput = useRef<HTMLInputElement>(null)
  const newBody = useRef<HTMLTextAreaElement>(null)
  const editPanel = useRef<HTMLDivElement>(null)
  const focusCopy = useRef(false)
  const [query, setQuery] = useState('')
  const [newDraft, setNewDraft] = useState<SnippetDraft>({ label: '', body: '' })
  const [editing, setEditing] = useState<EditState | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [undoAction, setUndoAction] = useState<UndoAction | null>(null)
  const pendingUndo = useRef<UndoAction | null>(null)
  const [busy, setBusy] = useState(false)
  const visibleSnippets = filterSnippets(snippets, query)
  const hasQuery = snippets.length > 0 && normalizeSnippetQuery(query) !== ''
  const editTarget = editing ? snippetTarget(editing.original) : undefined
  const alert = error ?? (editing?.conflicted ? failureText(snippetErrorMessage('edit-conflict'), editTarget) : null)

  useEffect(() => {
    const panel = dialog.current
    if (!panel) return
    if (!panel.open) panel.showModal()
    return () => {
      pendingUndo.current = null
      if (panel.open) panel.close()
    }
  }, [])

  // 冲突后表单可能从列表末尾移到查找框下方。
  useLayoutEffect(() => {
    if (editing?.conflicted) editPanel.current?.scrollIntoView?.({ block: 'center' })
  }, [editing?.conflicted])

  // 等受控输入框显示新正文后再移动光标，普通输入不改变选区。
  useLayoutEffect(() => {
    if (!focusCopy.current) return
    focusCopy.current = false
    const body = newBody.current
    if (!body) return
    body.form?.scrollIntoView?.({ block: 'center' })
    body.focus({ preventScroll: true })
    body.setSelectionRange(body.value.length, body.value.length)
  }, [newDraft])

  function cancelReplace() {
    if (editing?.confirmingReplace) setEditing({ ...editing, confirmingReplace: false })
  }

  function changeQuery(value: string) {
    cancelReplace()
    setQuery(value)
  }

  function clearQuery() {
    changeQuery('')
    queryInput.current?.focus()
  }

  function changeNewDraft(field: keyof SnippetDraft, value: string) {
    cancelReplace()
    setNewDraft((current) => ({ ...current, [field]: value }))
  }

  function changeEditDraft(field: keyof SnippetDraft, value: string) {
    setEditing((current) => current && {
      ...current,
      confirmingReplace: false,
      draft: { ...current.draft, [field]: value },
    })
  }

  function copyToNewDraft() {
    if (!editing || !readCopyDraft || busy) return
    // 确认期间只记住来源，点击「替换」时再读取一次最新保存的版本。
    let result: SnippetCopyResult
    try {
      result = readCopyDraft(editing.original.id)
    } catch {
      result = { ok: false, error: 'storage-read-failed' }
    }
    if (!result.ok) {
      cancelReplace()
      showFailure(snippetErrorMessage(result.error), editTarget)
      return
    }
    setError(null)
    setMessage(null)
    if (!editing.confirmingReplace && (newDraft.label || newDraft.body)) {
      setEditing({ ...editing, confirmingReplace: true })
      return
    }
    focusCopy.current = true
    setNewDraft(result.draft)
    // 列表可能已刷新，是否有未保存的修改只和打开编辑时的内容比较。
    const { original, draft } = editing
    if (!editing.conflicted && draft.label === original.label && draft.body === original.body) setEditing(null)
    else cancelReplace()
  }

  function showFailure(reason: string, target?: string) {
    setError(failureText(reason, target))
    setMessage(null)
  }

  function showResult(result: SnippetMutationResult, successMessage: string | null, failureTarget?: string): boolean {
    if (!result.ok) {
      showFailure(snippetErrorMessage(result.error), failureTarget)
      return false
    }
    setError(null)
    setMessage(successMessage)
    return true
  }

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    cancelReplace()
    const { label, body } = newDraft
    const target = snippetTarget({ label: snippetLabel(body, label), body }) || '新增片段'
    setBusy(true)
    try {
      if (showResult(onAdd(newDraft), '已添加片段', target)) {
        setNewDraft({ label: '', body: '' })
      }
    } catch {
      showFailure('保存失败，请重试', target)
    } finally {
      setBusy(false)
    }
  }

  function saveEdit() {
    if (!editing || editing.conflicted || busy) return
    setBusy(true)
    try {
      const result = onUpdate(editing.original.id, editing.draft, editing.original)
      if (!showResult(result, null, editTarget)) {
        if (result.error === 'edit-conflict') setEditing({ ...editing, conflicted: true })
        return
      }
      if (result.edited) rememberUndo({ kind: 'edit', edited: result.edited })
      setEditing(null)
    } catch {
      showFailure('保存失败，请重试', editTarget)
    } finally {
      setBusy(false)
    }
  }

  function cancelEdit() {
    setEditing(null)
    setError(null)
  }

  function rememberUndo(action: UndoAction | null) {
    // 同步记录当前操作，拦住旧按钮的回调和重新渲染前的重复点击。
    pendingUndo.current = action
    setUndoAction(action)
  }

  function close() {
    if (busy) return
    rememberUndo(null)
    onClose()
  }

  function remove(id: string, target: string) {
    if (busy) return
    cancelReplace()
    try {
      const result = onDelete(id)
      if (showResult(result, null, target) && result.deleted) rememberUndo({ kind: 'delete', deleted: result.deleted })
    } catch {
      showFailure('删除失败，请重试', target)
    }
  }

  function snippetTarget({ label, body }: { label: string; body: string }) {
    return snippetPreviewText(label, snippetBodyPreview(body))
  }

  const undoTarget = undoAction
    ? snippetTarget(undoAction.kind === 'edit' ? undoAction.edited.after : undoAction.deleted.snippet)
    : undefined

  function undo() {
    if (busy || !undoAction || pendingUndo.current !== undoAction) return
    cancelReplace()
    try {
      const result = undoAction.kind === 'edit' ? onUndoEdit?.(undoAction.edited) : onRestore(undoAction.deleted)
      const successMessage = undoAction.kind === 'edit'
        ? `已撤销修改：${snippetTarget(undoAction.edited.before)}`
        : `已恢复片段：${snippetTarget(undoAction.deleted.snippet)}`
      if (result && showResult(result, successMessage, undoTarget)) {
        rememberUndo(null)
      }
    } catch {
      showFailure('恢复失败，请重试', undoTarget)
    }
  }

  function move(id: string, direction: SnippetMoveDirection, target: string) {
    if (busy || hasQuery) return
    cancelReplace()
    try {
      showResult(onMove(id, direction), '已调整顺序', target)
    } catch {
      showFailure('调整顺序失败，请重试', target)
    }
  }

  const editForm = editing && (
    <div ref={editPanel}>
      <input
        aria-label={`编辑片段名称：${editTarget}`}
        value={editing.draft.label ?? ''}
        autoComplete="off"
        onChange={(event) => changeEditDraft('label', event.target.value)}
        className="mb-2 w-full rounded-xl border border-[#2f2f34] bg-[#1b1b1f] px-3 py-2.5 text-[15px] text-[#f2f2f4] outline-none focus:border-[#7ee2a8]"
      />
      <textarea
        aria-label={`编辑片段内容：${editTarget}`}
        rows={2}
        value={editing.draft.body}
        onChange={(event) => changeEditDraft('body', event.target.value)}
        className="w-full resize-none rounded-xl border border-[#2f2f34] bg-[#1b1b1f] px-3 py-2.5 text-[15px] leading-6 text-[#f2f2f4] outline-none focus:border-[#7ee2a8]"
      />
      <div className="mt-2 grid grid-cols-2 gap-2">
        {editing.confirmingReplace ? (
          <>
            <p role="status" className="col-span-2 text-[15px]">替换新增片段中的内容？</p>
            <button type="button" disabled={busy} onClick={cancelReplace} className={secondary}>取消</button>
            <button type="button" disabled={busy} onClick={copyToNewDraft} className={primary}>替换</button>
          </>
        ) : (
          <>
            <button type="button" disabled={busy} onClick={cancelEdit} className={secondary}>取消</button>
            <button type="button" disabled={busy || editing.conflicted} onClick={saveEdit} className={primary}>保存</button>
            {readCopyDraft && (
              <button
                type="button"
                disabled={busy}
                onClick={copyToNewDraft}
                className={`col-span-2 ${secondary}`}
              >
                复制为新片段
              </button>
            )}
          </>
        )}
      </div>
    </div>
  )

  return (
    <dialog
      ref={dialog}
      role="dialog"
      aria-modal="true"
      aria-labelledby="snippet-manager-title"
      aria-busy={busy}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && event.repeat) event.preventDefault()
      }}
      onCancel={(event) => {
        event.preventDefault()
        close()
      }}
      className="fixed inset-0 m-0 h-full max-h-none w-full max-w-none items-end bg-transparent text-[#e6e6e8] open:flex backdrop:bg-black/60 backdrop:backdrop-blur-sm"
    >
      <button
        type="button"
        tabIndex={-1}
        aria-label="关闭常用片段"
        disabled={busy}
        onClick={close}
        className="absolute inset-0"
      />
      <div className="safe-bottom relative max-h-[85dvh] w-full min-w-0 overflow-y-auto overscroll-contain rounded-t-3xl border-t border-[#232326] bg-[#131315] px-4 pb-4">
        {/* 顶部留白随拖动条滚走，吸顶提示才能贴住面板上沿。 */}
        <div className="mx-auto mt-4 mb-3 h-1 w-9 rounded-full bg-[#2f2f34]" />
        <div className="mb-3 flex items-center justify-between px-1">
          <h2 id="snippet-manager-title" className="text-[15px] font-semibold text-[#f2f2f4]">常用片段</h2>
          <span aria-live="polite" className="text-[13px] text-[#a1a1a8]">
            {hasQuery ? `匹配 ${visibleSnippets.length} / ${snippets.length} 个片段` : `共 ${snippets.length} 个`}
          </span>
        </div>

        {(undoAction || alert) && (
          <div className="sticky top-0 z-10 -mx-4 -mt-3 space-y-2 bg-[#131315] px-4 py-3">
            {undoAction && (
              <div className="flex items-center gap-2 rounded-xl bg-[#14201a] px-3 py-1 text-[#7ee2a8]">
                <p role="status" className="min-w-0 flex-1 py-1 text-[13px] [overflow-wrap:anywhere]">
                  {`${undoAction.kind === 'edit' ? '已修改片段' : '已删除片段'}：${undoTarget}`}
                </p>
                <button
                  type="button"
                  disabled={busy || (undoAction.kind === 'edit' && !onUndoEdit)}
                  onClick={undo}
                  className="min-h-11 shrink-0 rounded-lg px-3 text-[15px] font-medium active:bg-[#213b2c]"
                >
                  {undoAction.kind === 'edit' ? '撤销修改' : '撤销'}
                </button>
              </div>
            )}
            {alert && <p role="alert" className="min-w-0 rounded-xl bg-[#1d1414] px-3 py-2 text-[13px] text-[#e8b4b4] [overflow-wrap:anywhere]">{alert}</p>}
          </div>
        )}
        {/* 保留状态区域，让读屏软件能监听后续的成功提示。 */}
        <p
          role="status"
          className={message ? 'mb-3 rounded-xl bg-[#14201a] px-3 py-2 text-[13px] text-[#7ee2a8] [overflow-wrap:anywhere]' : 'sr-only'}
        >{message}</p>

        <form aria-label="新增常用片段" onSubmit={add} className="rounded-xl border border-[#232326] p-3">
          <p className="mb-2 text-[13px] text-[#c9c9ce]">新增片段</p>
          <input
            autoFocus
            aria-label="片段名称"
            value={newDraft.label ?? ''}
            placeholder="名称，可选"
            autoComplete="off"
            onChange={(event) => changeNewDraft('label', event.target.value)}
            className="mb-2 w-full rounded-xl border border-[#2f2f34] bg-[#1b1b1f] px-3 py-2.5 text-[15px] text-[#f2f2f4] outline-none placeholder:text-[#8b8b90] focus:border-[#7ee2a8]"
          />
          <textarea
            ref={newBody}
            aria-label="片段内容"
            rows={2}
            value={newDraft.body}
            placeholder="例如：今天完成了… #项目"
            onChange={(event) => changeNewDraft('body', event.target.value)}
            className="w-full resize-none rounded-xl border border-[#2f2f34] bg-[#1b1b1f] px-3 py-2.5 text-[15px] leading-6 text-[#f2f2f4] outline-none placeholder:text-[#8b8b90] focus:border-[#7ee2a8]"
          />
          <button type="submit" disabled={busy} className={`mt-2 w-full ${primary}`}>添加片段</button>
        </form>

        {(snippets.length > 0 || query !== '') && (
          <div className="relative mt-3">
            <input
              ref={queryInput}
              type="text"
              aria-label="查找片段"
              value={query}
              placeholder="查找片段"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              onChange={(event) => changeQuery(event.target.value)}
              className="w-full rounded-xl border border-[#2f2f34] bg-[#1b1b1f] py-2.5 pr-16 pl-3 text-[16px] text-[#f2f2f4] outline-none placeholder:text-[#8b8b90] focus:border-[#7ee2a8]"
            />
            {query && (
              <button
                type="button"
                aria-label="清除查找"
                onClick={clearQuery}
                className="absolute inset-y-0 right-1 px-2 text-[13px] text-[#c9c9ce]"
              >
                清除
              </button>
            )}
          </div>
        )}
        {hasQuery && (
          <p className="mt-2 px-1 text-[13px] text-[#a1a1a8]">查找时不能调整顺序，清除查找后可上移或下移</p>
        )}

        {/* 刷新后目标可能已删除或不再匹配，单独保留草稿，不计入查找结果。 */}
        {editing && !visibleSnippets.some(item => item.id === editing.original.id) && (
          <div className="mt-3 rounded-xl border border-[#232326] p-3">{editForm}</div>
        )}

        {snippets.length === 0 ? (
          <div className="py-10 text-center">
            <p className="text-[15px]">还没有常用片段</p>
            <p className="mt-1 text-[13px] text-[#a1a1a8]">保存一句常用话，之后点一下就能插入</p>
          </div>
        ) : visibleSnippets.length === 0 ? (
          <div className="mt-3 rounded-xl border border-[#232326] py-10 text-center">
            <p className="text-[15px]">没有匹配的片段</p>
            <button
              type="button"
              onClick={clearQuery}
              className="mt-3 rounded-lg bg-[#1b1b1f] px-3 py-2 text-[13px] text-[#c9c9ce]"
            >
              清除查找
            </button>
          </div>
        ) : (
          <ul className="mt-3 divide-y divide-[#232326] rounded-xl border border-[#232326]">
            {visibleSnippets.map((snippet, index) => {
              const isEditing = editing?.original.id === snippet.id
              const actionTarget = snippetTarget(snippet)
              return (
                <li key={snippet.id} role="group" aria-label={`片段：${actionTarget}`} className="p-3">
                  {isEditing ? editForm : (
                    <div>
                      <p className="truncate text-[15px] text-[#7ee2a8]">{snippet.label}</p>
                      <p className="mt-1 whitespace-pre-wrap break-words text-[13px] leading-5 text-[#c9c9ce]">{snippet.body}</p>
                      <div className="mt-2 grid grid-cols-4 gap-2 text-[13px] text-[#c9c9ce]">
                        <button
                          type="button"
                          disabled={busy || hasQuery || index === 0}
                          aria-label={`上移片段：${actionTarget}`}
                          onClick={() => move(snippet.id, 'up', actionTarget)}
                          className={rowAction}
                        >
                          上移
                        </button>
                        <button
                          type="button"
                          disabled={busy || hasQuery || index === snippets.length - 1}
                          aria-label={`下移片段：${actionTarget}`}
                          onClick={() => move(snippet.id, 'down', actionTarget)}
                          className={rowAction}
                        >
                          下移
                        </button>
                        <button
                          type="button"
                          disabled={busy || editing?.conflicted}
                          aria-label={`编辑片段：${actionTarget}`}
                          onClick={() => {
                            setError(null)
                            setEditing({ original: snippetFields(snippet), draft: draftOf(snippet) })
                          }}
                          className={`${rowAction} text-[#7ee2a8]`}
                        >
                          编辑
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          aria-label={`删除片段：${actionTarget}`}
                          onClick={() => remove(snippet.id, actionTarget)}
                          className={`${rowAction} text-[#c98b8b]`}
                        >
                          删除
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}

        <button type="button" disabled={busy} onClick={close} className={`mt-3 w-full ${secondary}`}>返回菜单</button>
      </div>
    </dialog>
  )
}
