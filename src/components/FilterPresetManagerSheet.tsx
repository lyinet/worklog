import { useEffect, useRef, useState } from 'react'
import { handlePresetNameKeyDown, presetErrorMessage } from './SearchBar'
import type {
  DeletedFilterPreset,
  FilterPreset,
  FilterPresetMoveDirection,
  FilterPresetMutationResult,
} from '../domain/filterPresets'
import { filterFilterPresets, normalizeFilterPresetQuery } from '../domain/filterPresets'

export interface FilterPresetManagerSheetProps {
  presets: readonly FilterPreset[]
  onClose: () => void
  onRename: (id: string, name: string) => FilterPresetMutationResult
  onDelete: (id: string) => FilterPresetMutationResult
  onRestore: (deleted: DeletedFilterPreset) => FilterPresetMutationResult
  onMove: (id: string, direction: FilterPresetMoveDirection) => FilterPresetMutationResult
  initialRenamingId?: string
}

type RenameState = { id: string; name: string }

const secondary = 'rounded-xl bg-[#1b1b1f] py-3 text-[15px] text-[#c9c9ce] disabled:opacity-40'
const rowAction = 'min-h-11 rounded-lg bg-[#1b1b1f] active:bg-[#232326] disabled:opacity-40'

export function FilterPresetManagerSheet({
  presets,
  onClose,
  onRename,
  onDelete,
  onRestore,
  onMove,
  initialRenamingId,
}: FilterPresetManagerSheetProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const queryInput = useRef<HTMLInputElement>(null)
  const initialRename = presets.find((item) => item.id === initialRenamingId)
  const initialRenameState = initialRename ? { id: initialRename.id, name: initialRename.name } : null
  const renamingRef = useRef<RenameState | null>(initialRenameState)
  const [renaming, setRenaming] = useState<RenameState | null>(initialRenameState)
  const pendingUndo = useRef<DeletedFilterPreset | null>(null)
  const [deleted, setDeleted] = useState<DeletedFilterPreset | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const normalizedQuery = normalizeFilterPresetQuery(query)
  const visiblePresets = filterFilterPresets(presets, query)
  const hasQuery = presets.length > 0 && normalizedQuery !== ''

  useEffect(() => {
    const panel = dialog.current
    if (!panel) return
    if (!panel.open) panel.showModal()
    return () => {
      pendingUndo.current = null
      if (panel.open) panel.close()
    }
  }, [])

  function rememberDeletion(next: DeletedFilterPreset | null) {
    // 同步失效旧回调，避免下一次渲染前重复撤销。
    pendingUndo.current = next
    setDeleted(next)
  }

  function close() {
    rememberDeletion(null)
    onClose()
  }

  function cancelRename() {
    renamingRef.current = null
    setRenaming(null)
    setError(null)
  }

  function clearQuery() {
    setQuery('')
    queryInput.current?.focus()
  }

  function beginRename(preset: FilterPreset) {
    setError(null)
    const next = { id: preset.id, name: preset.name }
    renamingRef.current = next
    setRenaming(next)
  }

  function showResult(result: FilterPresetMutationResult) {
    // 重新读取存储后，另一页移除的行不能再保留编辑状态或拦截 Escape。
    const editing = renamingRef.current
    if (editing && !result.presets.some((item) => item.id === editing.id)) cancelRename()
    setError(result.ok ? null : presetErrorMessage(result.error))
  }

  function saveRename() {
    const current = renamingRef.current
    if (!current) return
    const result = onRename(current.id, current.name)
    if (result.ok) cancelRename()
    else showResult(result)
  }

  function remove(id: string) {
    const result = onDelete(id)
    showResult(result)
    if (result.ok && result.deleted) rememberDeletion(result.deleted)
  }

  function undo() {
    if (!deleted || pendingUndo.current !== deleted) return
    const result = onRestore(deleted)
    showResult(result)
    if (result.ok) rememberDeletion(null)
  }

  function move(id: string, direction: FilterPresetMoveDirection) {
    if (hasQuery) return
    showResult(onMove(id, direction))
  }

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
        if (renamingRef.current) cancelRename()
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
        <div className="mb-3 flex items-center justify-between px-1">
          <h2 id="filter-preset-manager-title" className="text-[15px] font-semibold text-[#f2f2f4]">常用筛选</h2>
          <span aria-live="polite" className="text-[13px] text-[#a1a1a8]">
            {hasQuery ? `匹配 ${visiblePresets.length} / ${presets.length} 个常用筛选` : `共 ${presets.length} 个`}
          </span>
        </div>

        {(deleted || error) && (
          <div className="sticky top-0 z-10 -mx-4 -mt-3 space-y-2 bg-[#131315] px-4 py-3">
            {deleted && (
              <div className="flex items-center gap-2 rounded-xl bg-[#14201a] px-3 py-1 text-[#7ee2a8]">
                <p role="status" className="min-w-0 flex-1 py-1 text-[13px] [overflow-wrap:anywhere]">
                  已删除筛选：{deleted.preset.name}
                </p>
                <button
                  type="button"
                  onClick={undo}
                  className="min-h-11 shrink-0 rounded-lg px-3 text-[15px] font-medium active:bg-[#213b2c]"
                >
                  撤销
                </button>
              </div>
            )}
            {error && <p role="alert" className="rounded-xl bg-[#1d1414] px-3 py-2 text-[13px] text-[#e8b4b4]">{error}</p>}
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
              const currentRename = renaming?.id === preset.id ? renaming : null
              return (
                <li key={preset.id} role="group" aria-label={`常用筛选：${preset.name}`} className="min-w-0 p-3">
                  {currentRename ? (
                    <div>
                      <input
                        type="text"
                        aria-label={`重命名常用筛选：${preset.name}`}
                        value={currentRename.name}
                        autoComplete="off"
                        autoFocus
                        onChange={(event) => {
                          if (!renamingRef.current) return
                          const next = { ...renamingRef.current, name: event.target.value }
                          renamingRef.current = next
                          setRenaming(next)
                        }}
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
                        <button type="button" onClick={cancelRename} className={secondary}>取消</button>
                        <button type="button" onClick={saveRename} className="rounded-xl bg-[#7ee2a8] py-3 text-[15px] font-medium text-[#0b0b0c]">保存</button>
                      </div>
                    </div>
                  ) : (
                    <div className="min-w-0">
                      <p className="truncate text-[15px] text-[#7ee2a8]">{preset.name}</p>
                      <div className="mt-2 grid grid-cols-4 gap-2 text-[13px] text-[#c9c9ce]">
                        <button
                          type="button"
                          disabled={hasQuery || presetIndex === 0}
                          aria-label={`上移常用筛选：${preset.name}`}
                          onClick={() => move(preset.id, 'up')}
                          className={rowAction}
                        >
                          上移
                        </button>
                        <button
                          type="button"
                          disabled={hasQuery || presetIndex === presets.length - 1}
                          aria-label={`下移常用筛选：${preset.name}`}
                          onClick={() => move(preset.id, 'down')}
                          className={rowAction}
                        >
                          下移
                        </button>
                        <button
                          type="button"
                          aria-label={`重命名常用筛选：${preset.name}`}
                          onClick={() => beginRename(preset)}
                          className={`${rowAction} text-[#7ee2a8]`}
                        >
                          重命名
                        </button>
                        <button
                          type="button"
                          aria-label={`删除常用筛选：${preset.name}`}
                          onClick={() => remove(preset.id)}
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
