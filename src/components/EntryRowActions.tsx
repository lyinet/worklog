export type EntryCopyKind = 'original' | 'plain' | 'location'

interface EntryRowActionsProps {
  pinned: boolean
  busy: boolean
  onTogglePin: () => void
  onEdit: () => void
  onCopy: (kind: EntryCopyKind) => void
  onDuplicate: () => void
  onSaveAsSnippet: (trigger: HTMLButtonElement) => void
  onDelete: () => void
}

export function EntryRowActions({
  pinned, busy, onTogglePin, onEdit, onCopy, onDuplicate, onSaveAsSnippet, onDelete,
}: EntryRowActionsProps) {
  const pinLabel = pinned ? '取消置顶' : '置顶'
  const button = 'rounded-lg border border-[#2a2a2e] px-2 text-[#9a9aa2]'

  return (
    <div className="mb-2 flex flex-wrap gap-1.5 text-[13px] min-[420px]:pl-[52px] *:min-h-11 *:disabled:opacity-40">
      <button
        type="button"
        aria-label={pinLabel}
        aria-pressed={pinned}
        disabled={busy}
        onClick={onTogglePin}
        className={`${button} min-w-18 aria-pressed:border-[#2f4a3c] aria-pressed:bg-[#14201a] aria-pressed:text-[#7ee2a8]`}
      >
        {pinLabel}
      </button>
      <button type="button" disabled={busy} onClick={onEdit} className={button}>
        编辑
      </button>
      <button type="button" onClick={() => onCopy('original')} className={button}>
        复制
      </button>
      <button type="button" onClick={() => onCopy('plain')} className={button}>
        复制纯文本
      </button>
      <button type="button" onClick={() => onCopy('location')} className={button}>
        复制定位
      </button>
      <button
        type="button"
        aria-label="复制为新记录"
        disabled={busy}
        onClick={onDuplicate}
        className={button}
      >
        复制为新记录
      </button>
      <button
        type="button"
        aria-haspopup="dialog"
        disabled={busy}
        onClick={(event) => onSaveAsSnippet(event.currentTarget)}
        className={button}
      >
        存为常用片段
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={onDelete}
        className="rounded-lg border border-[#3a2626] px-2 text-[#c98b8b]"
      >
        删除
      </button>
    </div>
  )
}
