import { useRef, useState } from 'react'
import type { TagSuggestion } from '../domain/tagSuggest'
import { formatLocalDateTime, parseLocalDateTime } from '../domain/time'
import { TagSuggestBar } from './TagSuggestBar'
import { useTagSuggest } from './useTagSuggest'

interface EntryEditorProps {
  initialText: string
  createdAt: number
  restoredCreatedAt?: number
  rankedTags: readonly TagSuggestion[]
  busy: boolean
  onSave: (text: string, createdAt?: number) => void
  onCancel: () => void
  onDraftChange?: (text: string, createdAt?: number) => void
  restored?: boolean
}

export function EntryEditor({
  initialText, createdAt, restoredCreatedAt, rankedTags, busy, onSave, onCancel, onDraftChange, restored = false,
}: EntryEditorProps) {
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const [timeOpen, setTimeOpen] = useState(restoredCreatedAt !== undefined)
  const [time, setTime] = useState<{ createdAt?: number; invalidInput?: string }>({ createdAt: restoredCreatedAt })
  const invalid = time.invalidInput !== undefined
  const original = formatLocalDateTime(createdAt)

  function save(draft: string) {
    // 空白时按钮禁用，快捷键仍交给行组件结束编辑并清除草稿。
    if (!busy && !invalid) onSave(draft, time.createdAt)
  }

  const { text, inputProps, listProps, onBlur } = useTagSuggest({
    mode: 'edit', initialText, rankedTags, inputRef, onSave: save, onCancel,
    onDraftChange: (draft) => onDraftChange?.(draft, time.createdAt),
  })

  function changeTime(value: string) {
    const ms = parseLocalDateTime(value)
    if (ms === null) {
      // 输入未完成时，草稿仍保留上一次有效的时间。
      setTime({ ...time, invalidInput: value })
      return
    }
    // 改回原分钟等同于没改时间，保留原始秒和毫秒。
    const next = value === original ? undefined : ms
    setTime({ createdAt: next })
    onDraftChange?.(text, next)
  }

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
      {timeOpen && (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-[13px]">
          <input
            type="datetime-local"
            aria-label="记录时间"
            aria-invalid={invalid}
            disabled={busy}
            value={time.invalidInput ?? formatLocalDateTime(time.createdAt ?? createdAt)}
            onChange={(event) => changeTime(event.currentTarget.value)}
            className="min-w-0 max-w-full flex-auto rounded-lg border border-[#3a3a40] bg-[#0b0b0c] px-2 py-1.5 text-[#ededed] [color-scheme:dark]"
          />
          {(time.createdAt !== undefined || invalid) && (
            <button
              type="button"
              disabled={busy}
              onClick={() => changeTime(original)}
              className="py-1.5 text-[#7ee2a8]"
            >
              重置为原时间
            </button>
          )}
        </div>
      )}
      {invalid && <p role="alert" className="mt-1 text-[12px] text-[#e8b4b4]">请输入有效的记录时间</p>}
      <div className="mt-2 flex items-center gap-2 text-[13px]">
        <button
          type="button"
          aria-expanded={timeOpen}
          onClick={() => setTimeOpen(!timeOpen)}
          className="mr-auto py-1.5 text-[#c9c9ce]"
        >
          记录时间{!timeOpen && time.createdAt !== undefined && ' · 已改'}
          <span aria-hidden="true" className="ml-1">{timeOpen ? '▴' : '▾'}</span>
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg px-3 py-1.5 text-[#8b8b90]"
        >
          取消
        </button>
        <button
          type="button"
          onClick={() => save(text)}
          disabled={busy || invalid || !text.trim()}
          className="rounded-lg bg-[#7ee2a8] px-3 py-1.5 font-medium text-[#0b0b0c] disabled:opacity-40"
        >
          保存
        </button>
      </div>
    </div>
  )
}
