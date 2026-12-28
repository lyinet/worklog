interface NoteLineBreaksProps {
  scope: string
  checked: boolean
  onChange: (checked: boolean) => void
}

export function NoteLineBreaks({ scope, checked, onChange }: NoteLineBreaksProps) {
  return (
    <label className="flex min-h-11 min-w-0 flex-wrap items-center gap-x-2 text-[14px] text-[#e6e6e8]">
      <span className="mr-auto min-w-0 break-all text-[13px] text-[#9a9aa2]">{scope}</span>
      <input
        type="checkbox"
        checked={checked}
        onChange={event => onChange(event.currentTarget.checked)}
        className="size-4 shrink-0 accent-[#7ee2a8] focus-visible:outline-2 focus-visible:outline-[#7ee2a8]"
      />
      保留换行
    </label>
  )
}
