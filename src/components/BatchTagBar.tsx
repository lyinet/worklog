import type { Ref } from 'react'
import type { TagCount } from '../domain/stats'

interface BatchTagBarProps {
  selectedCount: number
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
  onDone: () => void
}

const chip = 'shrink-0 rounded-full border border-[#2a2a2e] px-2.5 py-1 text-[12px] text-[#c9c9ce] active:bg-[#232326]'
const action = 'min-h-10 rounded-xl px-3 text-[13px] font-medium disabled:opacity-35'

export function BatchTagBar({
  selectedCount,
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
  onDone,
}: BatchTagBarProps) {
  return (
    <div className="safe-bottom border-t border-[#232326] bg-[#0e0e10]/98 px-3 pt-2.5 pb-2 backdrop-blur">
      <div className="flex items-center gap-2 text-[13px]">
        <span className="shrink-0 text-[#c9c9ce]">已选 {selectedCount} 条</span>
        <button type="button" onClick={onSelectAll} disabled={visibleCount === 0 || busy} className={`${action} text-[#7ee2a8]`}>
          全选当前
        </button>
        <button type="button" onClick={onClear} disabled={selectedCount === 0 || busy} className={`${action} text-[#9a9aa2]`}>
          清空
        </button>
        <button type="button" onClick={onDone} disabled={busy} className={`${action} ml-auto text-[#9a9aa2]`}>
          完成
        </button>
      </div>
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
            disabled={!selectedCount || !tagInput.trim() || busy}
            className={`${action} min-w-0 flex-1 bg-[#7ee2a8] text-[#0b0b0c]`}
          >
            批量添加标签
          </button>
          <button
            type="button"
            onClick={onRemove}
            disabled={!selectedCount || !tagInput.trim() || busy}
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
