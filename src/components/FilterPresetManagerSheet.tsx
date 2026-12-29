import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { handlePresetNameKeyDown, presetErrorMessage } from './SearchBar'
import type {
  DeletedFilterPreset,
  FilterPreset,
  FilterPresetMoveDirection,
  FilterPresetMutationResult,
  UpdatedFilterPreset,
} from '../domain/filterPresets'
import {
  filterFilterPresets, matchesFilterPresetSnapshot, normalizeFilterPresetQuery, snapshotFilterPreset, snapshotSearchFilter,
} from '../domain/filterPresets'
import type { SearchFilters } from '../domain/search'
import { describeSearchConditions } from '../domain/summary'

export interface FilterPresetManagerSheetProps {
  presets: readonly FilterPreset[]
  filters?: SearchFilters
  onClose: () => void
  onRename: (id: string, name: string, original: FilterPreset) => FilterPresetMutationResult
  onUndoRename?: (renamed: UpdatedFilterPreset) => FilterPresetMutationResult
  onUpdate?: (original: FilterPreset, filter: SearchFilters) => FilterPresetMutationResult
  onUndoUpdate?: (updated: UpdatedFilterPreset) => FilterPresetMutationResult
  onDelete: (id: string) => FilterPresetMutationResult
  onRestore: (deleted: DeletedFilterPreset) => FilterPresetMutationResult
  onMove: (id: string, direction: FilterPresetMoveDirection) => FilterPresetMutationResult
  initialRenamingId?: string
}

type RenameState = {
  original: FilterPreset
  name: string
  conflicted?: boolean
  preview?: { original: FilterPreset; filter: SearchFilters }
}

type UndoAction =
  | { kind: 'delete'; deleted: DeletedFilterPreset }
  | { kind: 'rename'; renamed: UpdatedFilterPreset }
  | { kind: 'update'; updated: UpdatedFilterPreset }

const primary = 'min-h-11 rounded-xl bg-[#7ee2a8] py-3 text-[15px] font-medium text-[#0b0b0c] disabled:opacity-40'
const secondary = 'min-h-11 rounded-xl bg-[#1b1b1f] py-3 text-[15px] text-[#c9c9ce] disabled:opacity-40'
const rowAction = 'min-h-11 rounded-lg bg-[#1b1b1f] active:bg-[#232326] disabled:opacity-40'
const alertStyle = 'min-w-0 rounded-xl bg-[#1d1414] px-3 py-2 text-[13px] text-[#e8b4b4] [overflow-wrap:anywhere]'

function renameDraft(preset: FilterPreset): RenameState {
  return { original: snapshotFilterPreset(preset), name: preset.name }
}

function presetConditions(preset: FilterPreset): string {
  return describeSearchConditions(preset.filter) ?? '无筛选条件'
}

function presetLabel(preset: FilterPreset, conditions = presetConditions(preset)): string {
  return `${preset.name}（${conditions}）`
}

function presetFailureMessage(error: FilterPresetMutationResult['error'], preset: FilterPreset): string {
  return `${presetErrorMessage(error)}：${presetLabel(preset)}`
}

const undoVerbs = { rename: '重命名', update: '更新', delete: '删除' }

function undoPreset(action: UndoAction): FilterPreset {
  switch (action.kind) {
    case 'rename': return action.renamed.after
    case 'update': return action.updated.after
    case 'delete': return action.deleted.preset
  }
}

function undoMessage(action: UndoAction): string {
  return `已${undoVerbs[action.kind]}筛选：${presetLabel(undoPreset(action))}`
}

function undoButtonLabel(action: UndoAction): string {
  return `撤销${undoVerbs[action.kind]}：${presetLabel(undoPreset(action))}`
}

export function FilterPresetManagerSheet({
  presets,
  filters,
  onClose,
  onRename,
  onUndoRename,
  onUpdate,
  onUndoUpdate,
  onDelete,
  onRestore,
  onMove,
  initialRenamingId,
}: FilterPresetManagerSheetProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const queryInput = useRef<HTMLInputElement>(null)
  const editPanel = useRef<HTMLDivElement>(null)
  const [renaming, setRenaming] = useState<RenameState | null>(() => {
    const initial = presets.find((item) => item.id === initialRenamingId)
    return initial ? renameDraft(initial) : null
  })
  const renamingRef = useRef(renaming)
  const pendingUndo = useRef<UndoAction | null>(null)
  const [undoAction, setUndoAction] = useState<UndoAction | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const normalizedQuery = normalizeFilterPresetQuery(query)
  const visiblePresets = filterFilterPresets(presets, query)
  const hasQuery = presets.length > 0 && normalizedQuery !== ''
  const original = renaming?.original
  const editingPreset = original && presets.find((item) => item.id === original.id)
  const missingTarget = !!original && !editingPreset
  const conflicted = !!renaming && (
    renaming.conflicted || !matchesFilterPresetSnapshot(editingPreset, renaming.original)
  )
  const preview = editingPreset && renaming?.preview

  useEffect(() => {
    const panel = dialog.current
    if (!panel) return
    if (!panel.open) panel.showModal()
    return () => {
      pendingUndo.current = null
      if (panel.open) panel.close()
    }
  }, [])

  // 跨页同步也可能先于保存发现冲突。即使目标后来恢复，仍需取消后重新编辑。
  useLayoutEffect(() => {
    const current = renamingRef.current
    if (!conflicted || !current || current.original !== original) return
    if (!current.conflicted || (missingTarget && current.preview)) {
      // 只锁定当前草稿，保留最新输入和其他行的操作错误。目标消失时退出预览。
      syncDraft({ ...current, conflicted: true, preview: missingTarget ? undefined : current.preview })
    }
    editPanel.current?.scrollIntoView?.({ block: 'center' })
  }, [conflicted, original, missingTarget])

  function rememberUndo(next: UndoAction | null) {
    // 同步失效旧回调，避免下一次渲染前重复撤销。
    pendingUndo.current = next
    setUndoAction(next)
  }

  function close() {
    rememberUndo(null)
    edit(null)
    onClose()
  }

  function syncDraft(next: RenameState | null) {
    renamingRef.current = next
    setRenaming(next)
  }

  function edit(next: RenameState | null) {
    syncDraft(next)
    setError(null)
  }

  function cancelRename() {
    if (currentDraft()) edit(null)
  }

  function clearQuery() {
    setQuery('')
    queryInput.current?.focus()
  }

  function beginRename(preset: FilterPreset) {
    if (!conflicted && !renamingRef.current?.conflicted) edit(renameDraft(preset))
  }

  // 每次进入编辑都会新建快照，即使重新编辑同一项，也能识别已失效的回调。
  function currentDraft() {
    const current = renamingRef.current
    return current && current.original === original && !current.preview ? current : null
  }

  function changeName(name: string) {
    const current = currentDraft()
    if (current) edit({ ...current, name })
  }

  function previewUpdate() {
    const current = currentDraft()
    if (!filters || !editingPreset || !current || current.conflicted || conflicted) return
    edit({
      ...current,
      preview: { original: snapshotFilterPreset(editingPreset), filter: snapshotSearchFilter(filters) },
    })
  }

  function cancelPreview() {
    const current = renamingRef.current
    if (!current?.preview || current.preview !== preview) return
    const name = editingPreset && current.name === current.preview.original.name ? editingPreset.name : current.name
    edit({ ...current, name, preview: undefined })
  }

  function showResult(result: FilterPresetMutationResult, preset: FilterPreset) {
    setError(result.ok ? null : presetFailureMessage(result.error, preset))
  }

  function showEditFailure(current: RenameState, result: FilterPresetMutationResult) {
    if (result.error === 'update-conflict' || result.error === 'not-found') {
      edit({ ...current, conflicted: true, preview: result.error === 'not-found' ? undefined : current.preview })
    } else {
      showResult(result, current.preview?.original ?? current.original)
    }
  }

  function saveRename() {
    const current = currentDraft()
    if (!current || current.conflicted || conflicted) return
    const result = onRename(current.original.id, current.name, current.original)
    if (!result.ok) {
      showEditFailure(current, result)
      return
    }
    if (result.renamed) rememberUndo({ kind: 'rename', renamed: result.renamed })
    cancelRename()
  }

  function saveUpdate() {
    const current = renamingRef.current
    if (!onUpdate || !preview || !current || current.preview !== preview || current.conflicted || conflicted) return
    const result = onUpdate(preview.original, preview.filter)
    if (!result.ok) {
      showEditFailure(current, result)
      return
    }
    if (result.updated) rememberUndo({ kind: 'update', updated: result.updated })
    edit(null)
  }

  function remove(preset: FilterPreset) {
    const result = onDelete(preset.id)
    showResult(result, preset)
    if (result.ok && result.deleted) rememberUndo({ kind: 'delete', deleted: result.deleted })
  }

  function undo() {
    if (!undoAction || pendingUndo.current !== undoAction) return
    let result: FilterPresetMutationResult | undefined
    if (undoAction.kind === 'rename') result = onUndoRename?.(undoAction.renamed)
    else if (undoAction.kind === 'update') result = onUndoUpdate?.(undoAction.updated)
    else result = onRestore(undoAction.deleted)
    if (!result) return
    showResult(result, undoPreset(undoAction))
    if (result.ok) rememberUndo(null)
  }

  function move(preset: FilterPreset, direction: FilterPresetMoveDirection) {
    if (hasQuery) return
    showResult(onMove(preset.id, direction), preset)
  }

  const conflictMessage = conflicted && renaming &&
    presetFailureMessage('update-conflict', preview?.original ?? renaming.original)
  const renameLabel = renaming && presetLabel(renaming.original)
  const previewConditions = preview && (describeSearchConditions(preview.filter) ?? '无筛选条件')
  const updateLabel = preview && presetLabel(preview.original, `更新为：${previewConditions}`)
  const editor = renaming && (preview && editingPreset ? (
    <div ref={editPanel} className="min-w-0 text-[15px] [overflow-wrap:anywhere]">
      <p className="text-[#7ee2a8]">{preview.original.name}</p>
      {editingPreset.name !== preview.original.name && (
        <p className="text-[13px] text-[#a1a1a8]">现名：{editingPreset.name}</p>
      )}
      <dl className="mt-2 rounded-xl bg-[#1b1b1f] p-3">
        {/* 跨页或标签同步后，当前条件与查找都用最新数据，提交仍校验原快照。 */}
        <dt className="text-[13px] text-[#a1a1a8]">当前条件</dt>
        <dd className="mt-1 whitespace-pre-wrap">{describeSearchConditions(editingPreset.filter) ?? '无筛选条件'}</dd>
        <dt className="mt-3 text-[13px] text-[#7ee2a8]">更新为</dt>
        <dd className="mt-1 whitespace-pre-wrap">{previewConditions}</dd>
      </dl>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <button
          type="button"
          aria-label={`取消更新：${updateLabel}`}
          autoFocus
          onClick={cancelPreview}
          className={`${secondary} border border-[#52525b]`}
        >
          取消
        </button>
        <button
          type="button"
          aria-label={`更新常用筛选：${updateLabel}`}
          disabled={conflicted}
          onClick={saveUpdate}
          className={primary}
        >
          更新
        </button>
      </div>
    </div>
  ) : (
    <div ref={editPanel} className="min-w-0 [overflow-wrap:anywhere]">
      {editingPreset && editingPreset.name !== renaming.original.name && (
        <p className="mb-2 text-[13px] text-[#a1a1a8]">现名：{editingPreset.name}</p>
      )}
      <input
        type="text"
        aria-label={`重命名常用筛选：${editingPreset?.name ?? renaming.original.name}（${presetConditions(renaming.original)}）`}
        value={renaming.name}
        autoComplete="off"
        autoFocus
        onChange={(event) => changeName(event.target.value)}
        onKeyDown={(event) => {
          handlePresetNameKeyDown(event, cancelRename)
          if (event.key === 'Enter') {
            event.preventDefault()
            saveRename()
          }
        }}
        className="w-full min-w-0 rounded-xl border border-[#2f2f34] bg-[#1b1b1f] px-3 py-2.5 text-[15px] text-[#f2f2f4] outline-none focus:border-[#7ee2a8]"
      />
      <div className="mt-2 grid grid-cols-2 gap-2">
        <button type="button" aria-label={`取消重命名：${renameLabel}`} onClick={cancelRename} className={secondary}>
          取消
        </button>
        <button
          type="button"
          aria-label={`保存重命名：${renameLabel}`}
          disabled={conflicted}
          onClick={saveRename}
          className={primary}
        >
          保存
        </button>
        {filters && onUpdate && !conflicted && (
          <button
            type="button"
            aria-label={`用当前搜索更新：${renameLabel}`}
            onClick={previewUpdate}
            className={`col-span-2 ${secondary}`}
          >
            用当前搜索更新
          </button>
        )}
      </div>
    </div>
  ))

  return (
    <dialog
      ref={dialog}
      role="dialog"
      aria-modal="true"
      aria-labelledby="filter-preset-manager-title"
      onKeyDown={(event) => {
        if (event.key === 'Enter' && event.repeat) event.preventDefault()
      }}
      onCancel={(event) => {
        event.preventDefault()
        if (renamingRef.current?.preview) cancelPreview()
        else if (renamingRef.current) cancelRename()
        else close()
      }}
      className="fixed inset-0 m-0 h-full max-h-none w-full max-w-none items-end bg-transparent text-[#e6e6e8] open:flex backdrop:bg-black/60 backdrop:backdrop-blur-sm"
    >
      <button
        type="button"
        tabIndex={-1}
        aria-label="关闭常用筛选管理"
        onClick={close}
        className="absolute inset-0"
      />
      <div className="safe-bottom relative max-h-[85dvh] w-full min-w-0 overflow-y-auto overscroll-contain rounded-t-3xl border-t border-[#232326] bg-[#131315] px-4 pb-4">
        <div className="mx-auto mt-4 mb-3 h-1 w-9 rounded-full bg-[#2f2f34]" />
        <div className="mb-3 flex items-center gap-2 pl-1">
          <h2 id="filter-preset-manager-title" className="text-[15px] font-semibold text-[#f2f2f4]">常用筛选</h2>
          <span aria-live="polite" className="min-w-0 flex-1 text-[13px] text-[#a1a1a8]">
            {hasQuery ? `匹配 ${visiblePresets.length} / ${presets.length} 个常用筛选` : `共 ${presets.length} 个`}
          </span>
          <button
            type="button"
            onClick={close}
            className="min-h-11 shrink-0 rounded-lg px-3 text-[15px] text-[#c9c9ce] active:bg-[#232326]"
          >
            关闭
          </button>
        </div>

        {(undoAction || conflicted || error) && (
          <div className="sticky top-0 z-10 -mx-4 -mt-3 space-y-2 bg-[#131315] px-4 py-3">
            {undoAction && (
              <div className="flex items-center gap-2 rounded-xl bg-[#14201a] px-3 py-1 text-[#7ee2a8]">
                <p role="status" className="min-w-0 flex-1 py-1 text-[13px] [overflow-wrap:anywhere]">
                  {undoMessage(undoAction)}
                </p>
                <button
                  type="button"
                  aria-label={undoButtonLabel(undoAction)}
                  disabled={
                    (undoAction.kind === 'rename' && !onUndoRename) ||
                    (undoAction.kind === 'update' && !onUndoUpdate)
                  }
                  onClick={undo}
                  className="min-h-11 shrink-0 rounded-lg px-3 text-[15px] font-medium active:bg-[#213b2c]"
                >
                  撤销
                </button>
              </div>
            )}
            {conflictMessage && <p role="alert" className={alertStyle}>{conflictMessage}</p>}
            {error && <p role="alert" className={alertStyle}>{error}</p>}
          </div>
        )}

        {(presets.length > 0 || query !== '') && (
          <div className="relative mt-3">
            <input
              ref={queryInput}
              type="text"
              aria-label="查找筛选"
              value={query}
              placeholder="查找筛选"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              onChange={(event) => setQuery(event.target.value)}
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

        {/* 目标被删除或不再匹配查找时，单独保留草稿，不计入匹配数。 */}
        {renaming && !visiblePresets.some((item) => item.id === renaming.original.id) && (
          <div className="mt-3 min-w-0 rounded-xl border border-[#232326] p-3">{editor}</div>
        )}

        {presets.length === 0 ? (
          <div className="py-10 text-center">
            <p className="text-[15px]">还没有常用筛选</p>
            <p className="mt-1 text-[13px] text-[#a1a1a8]">保存当前筛选后，可以在这里调整顺序</p>
          </div>
        ) : visiblePresets.length === 0 ? (
          <div className="mt-3 rounded-xl border border-[#232326] py-10 text-center">
            <p className="text-[15px]">没有匹配的常用筛选</p>
            <button
              type="button"
              onClick={clearQuery}
              className="mt-3 rounded-lg bg-[#1b1b1f] px-3 py-2 text-[13px] text-[#c9c9ce]"
            >
              清除查找
            </button>
          </div>
        ) : (
          <ul className="divide-y divide-[#232326] rounded-xl border border-[#232326]">
            {visiblePresets.map((preset) => {
              const presetIndex = presets.findIndex((item) => item.id === preset.id)
              const conditions = presetConditions(preset)
              const rowLabel = `常用筛选：${presetLabel(preset, conditions)}`
              return (
                <li key={preset.id} role="group" aria-label={rowLabel} className="min-w-0 p-3">
                  {renaming?.original.id === preset.id ? editor : (
                    <div className="min-w-0">
                      <p className="text-[15px] text-[#7ee2a8] [overflow-wrap:anywhere]">{preset.name}</p>
                      <p className="mt-1 min-w-0 whitespace-pre-wrap text-[13px] text-[#a1a1a8] [overflow-wrap:anywhere]">
                        {conditions}
                      </p>
                      <div className="mt-2 grid grid-cols-4 gap-2 text-[13px] text-[#c9c9ce]">
                        <button
                          type="button"
                          disabled={hasQuery || presetIndex === 0}
                          aria-label={`上移${rowLabel}`}
                          onClick={() => move(preset, 'up')}
                          className={rowAction}
                        >
                          上移
                        </button>
                        <button
                          type="button"
                          disabled={hasQuery || presetIndex === presets.length - 1}
                          aria-label={`下移${rowLabel}`}
                          onClick={() => move(preset, 'down')}
                          className={rowAction}
                        >
                          下移
                        </button>
                        <button
                          type="button"
                          disabled={conflicted}
                          aria-label={`重命名${rowLabel}`}
                          onClick={() => beginRename(preset)}
                          className={`${rowAction} text-[#7ee2a8]`}
                        >
                          重命名
                        </button>
                        <button
                          type="button"
                          aria-label={`删除${rowLabel}`}
                          onClick={() => remove(preset)}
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

        <button type="button" onClick={close} className={`mt-3 w-full ${secondary}`}>返回</button>
      </div>
    </dialog>
  )
}
