import type { Ref } from 'react'
import type { TagCount } from '../domain/stats'
import type { BatchDateDraft } from './batchDate'

interface BatchTagBarProps {
  selectedIds: readonly string[]
  hiddenCount: number
  deleteSelection: readonly string[] | null
  dateDraft: BatchDateDraft | null
  visibleCount: number
  tags: readonly TagCount[]
  tagInput: string
  inputRef?: Ref<HTMLInputElement>
  busy?: boolean
  feedback?: string | null
  feedbackError?: boolean
  onTagInputChange: (value: string) => void
  onTagSelect: (tag: string) => void
  onSelectAll: () => void
  onClear: () => void
  onAdd: () => void
  onRemove: () => void
  onPin: () => void
  onUnpin: () => void
  onCopySelected: () => void
  onCopySelectedPlainText: () => void
  onDateInputChange: (value: string | null) => void
  onConfirmDate: () => void
  onRequestDelete: () => void
  onDeleteSelected: () => void
  onDone: () => void
}

const chip = 'shrink-0 rounded-full border border-[#2a2a2e] px-2.5 py-1 text-[12px] text-[#c9c9ce] active:bg-[#232326]'
const baseAction = 'min-h-10 rounded-xl font-medium disabled:opacity-35'
const action = `${baseAction} px-3 text-[13px]`
const selectionButton = `${baseAction} flex-auto border px-1 text-[12px] whitespace-nowrap`
const selectionAction = `${selectionButton} border-[#2a2a2e] bg-[#17171a] text-[#c9c9ce] active:bg-[#232326]`

export function formatBatchPinFeedback(pinned: boolean, updatedCount: number, skippedCount: number): string {
  if (updatedCount === 0 && skippedCount === 0) return '没有可操作的记录'
  const message = updatedCount > 0
    ? `已${pinned ? '置顶' : '取消置顶'} ${updatedCount} 条记录`
    : pinned ? '所选记录已全部置顶' : '所选记录均未置顶'
  return skippedCount > 0 ? `${message}，跳过 ${skippedCount} 条` : message
}

export function BatchTagBar({
  selectedIds,
  hiddenCount,
  deleteSelection,
  dateDraft,
  visibleCount,
  tags,
  tagInput,
  inputRef,
  busy = false,
  feedback = null,
  feedbackError = false,
  onTagInputChange,
  onTagSelect,
  onSelectAll,
  onClear,
  onAdd,
  onRemove,
  onPin,
  onUnpin,
  onCopySelected,
  onCopySelectedPlainText,
  onDateInputChange,
  onConfirmDate,
  onRequestDelete,
  onDeleteSelected,
  onDone,
}: BatchTagBarProps) {
  const selectedCount = selectedIds.length
  const selectionDisabled = selectedCount === 0 || busy
  // App 每次更改选择都会创建新数组。即使条数相同，换选后也要重新确认。
  const confirmingDelete = !selectionDisabled && deleteSelection === selectedIds
  const deleteLabel = confirmingDelete ? `确认删除 ${selectedCount} 条` : '删除所选'
  const confirmingDate = !selectionDisabled && dateDraft?.confirmedIds === selectedIds
  return (
    <div className="safe-bottom border-t border-[#232326] bg-[#0e0e10]/98 px-3 pt-2.5 pb-2 backdrop-blur">
      <div className="flex flex-wrap items-center gap-2 text-[13px]">
        <span className="shrink-0 text-[#c9c9ce]">已选 {selectedCount} 条</span>
        <button type="button" onClick={onSelectAll} disabled={visibleCount === 0 || busy} className={`${action} text-[#7ee2a8]`}>
          全选当前
        </button>
        <button type="button" onClick={onClear} disabled={selectionDisabled} className={`${action} text-[#9a9aa2]`}>
          清空
        </button>
        <button type="button" onClick={onDone} disabled={busy} className={`${action} ml-auto text-[#9a9aa2]`}>
          完成
        </button>
      </div>
      {hiddenCount > 0 && (
        <p className="text-[12px] text-[#c9c9ce]">所选记录中有 {hiddenCount} 条不在当前筛选内</p>
      )}
      <div className="mt-1 flex flex-wrap gap-1">
        <button type="button" onClick={onPin} disabled={selectionDisabled} className={selectionAction}>
          置顶
        </button>
        <button type="button" onClick={onUnpin} disabled={selectionDisabled} className={selectionAction}>
          取消置顶
        </button>
        <button type="button" onClick={onCopySelected} disabled={selectionDisabled} className={selectionAction}>
          复制所选
        </button>
        <button type="button" onClick={onCopySelectedPlainText} disabled={selectionDisabled} className={selectionAction}>
          复制纯文本
        </button>
        <button
          type="button"
          aria-expanded={dateDraft !== null}
          onClick={() => onDateInputChange(dateDraft ? null : '')}
          disabled={selectionDisabled}
          className={selectionAction}
        >
          改日期
        </button>
        <button
          type="button"
          onClick={confirmingDelete ? onDeleteSelected : onRequestDelete}
          disabled={selectionDisabled}
          aria-label={confirmingDelete ? deleteLabel : '删除所选记录'}
          className={`${selectionButton} border-[#3a2626] text-[#c98b8b] active:bg-[#3a2626] ${confirmingDelete ? 'bg-[#3a2626]' : ''}`}
        >
          {deleteLabel}
        </button>
      </div>
      {dateDraft && (
        <div role="group" aria-label="批量改日期" className="mt-2 flex flex-wrap items-center gap-2">
          <input
            type="date"
            aria-label="目标日期"
            value={dateDraft.targetDate}
            onChange={(event) => onDateInputChange(event.target.value)}
            disabled={busy}
            className="min-h-10 min-w-0 max-w-full grow basis-36 rounded-xl border border-[#2a2a2e] bg-[#17171a] px-2 text-[14px] text-[#f2f2f4] [color-scheme:dark]"
          />
          <div className="ml-auto flex max-w-full flex-wrap justify-end gap-2">
            <button
              type="button"
              onClick={onConfirmDate}
              disabled={selectionDisabled}
              className={`${action} min-w-0 max-w-full bg-[#7ee2a8] text-[#0b0b0c]`}
            >
              {confirmingDate ? `确认把 ${selectedCount} 条改到 ${dateDraft.targetDate}` : '确认改日期'}
            </button>
            <button
              type="button"
              onClick={() => onDateInputChange(null)}
              disabled={busy}
              className={`${action} shrink-0 text-[#c9c9ce]`}
            >
              取消
            </button>
          </div>
        </div>
      )}
      <div className="mt-2 rounded-xl border border-[#2a2a2e] bg-[#17171a] px-3 focus-within:border-[#7ee2a8]">
        <input
          ref={inputRef}
          type="text"
          value={tagInput}
          onChange={(event) => onTagInputChange(event.target.value)}
          aria-label="批量标签"
          placeholder="输入标签，# 可省略"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          className="block w-full py-2.5 text-[14px] text-[#f2f2f4] outline-none placeholder:text-[#5d5d64]"
        />
        <div className="flex gap-2 border-t border-[#232326] py-1.5">
          <button
            type="button"
            onClick={onAdd}
            disabled={selectionDisabled || !tagInput.trim()}
            className={`${action} min-w-0 flex-1 bg-[#7ee2a8] text-[#0b0b0c]`}
          >
            批量添加标签
          </button>
          <button
            type="button"
            onClick={onRemove}
            disabled={selectionDisabled || !tagInput.trim()}
            className={`${action} min-w-0 flex-1 border border-[#3a2626] text-[#c98b8b]`}
          >
            批量移除标签
          </button>
        </div>
      </div>
      {tags.length > 0 && (
        <div role="group" aria-label="现有标签" className="no-scrollbar mt-2 flex gap-1.5 overflow-x-auto">
          {tags.map(({ tag, count }) => (
            <button key={tag} type="button" onClick={() => onTagSelect(tag)} disabled={busy} className={chip}>
              #{tag}<span className="ml-1 text-[#5d5d64]">{count}</span>
            </button>
          ))}
        </div>
      )}
      {feedback && (
        <p role="status" aria-live="polite" className={`mt-1.5 text-[12px] ${feedbackError ? 'text-[#e8b4b4]' : 'text-[#7ee2a8]'}`}>
          {feedback}
        </p>
      )}
    </div>
  )
}
