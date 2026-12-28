import { useRef } from 'react'
import type { TagSuggestion } from '../domain/tagSuggest'
import { TagSuggestBar } from './TagSuggestBar'
import { useTagSuggest } from './useTagSuggest'

interface EntryEditorProps {
  initialText: string
  rankedTags: readonly TagSuggestion[]
  busy: boolean
  onSave: (text: string) => void
  onCancel: () => void
  onDraftChange?: (text: string) => void
  restored?: boolean
}

export function EntryEditor({
  initialText, rankedTags, busy, onSave, onCancel, onDraftChange, restored = false,
}: EntryEditorProps) {
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const { text, inputProps, listProps, onBlur } = useTagSuggest({
    mode: 'edit', initialText, rankedTags, inputRef, onDraftChange, onSave, onCancel,
  })

  return (
    <div
      className="min-w-0 rounded-2xl border border-[#3a3a40] bg-[#17171a] p-3"
      onBlur={(e) => {
        // 点击保存或取消时保留布局，避免按钮在 click 之前移位。
        if (!e.currentTarget.contains(e.relatedTarget)) onBlur(e)
      }}
    >
      {restored && <p className="mb-2 text-[12px] text-[#7ee2a8]">已恢复未保存的修改</p>}
      <textarea
        ref={inputRef}
        {...inputProps}
        autoFocus
        aria-label="编辑记录"
        rows={3}
        className="w-full resize-none bg-transparent text-[15px] leading-6 text-[#ededed] outline-none"
      />
      <TagSuggestBar {...listProps} />
      <div className="mt-2 flex justify-end gap-2 text-[13px]">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg px-3 py-1.5 text-[#8b8b90]"
        >
          取消
        </button>
        <button
          type="button"
          onClick={() => onSave(text)}
          disabled={busy || !text.trim()}
          className="rounded-lg bg-[#7ee2a8] px-3 py-1.5 font-medium text-[#0b0b0c] disabled:opacity-40"
        >
          保存
        </button>
      </div>
    </div>
  )
}
