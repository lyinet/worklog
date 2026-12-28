interface AddDayNoteFormProps {
  sourceDay?: string
  dayKey: string
  draft: string
  error: string | null
  existing: string | null
  changeDate: (day: string) => void
  changeDraft: (draft: string) => void
  cancel: () => void
  save: () => void
  replace: () => void
}

export function AddDayNoteForm({
  sourceDay, dayKey, draft, error, existing, changeDate, changeDraft, cancel, save, replace,
}: AddDayNoteFormProps) {
  return (
    <form
      aria-label={sourceDay ? '复制到其他日期' : '新增备注'}
      noValidate
      onSubmit={event => {
        event.preventDefault()
        save()
      }}
      className="mb-2 grid min-w-0 shrink-0 grid-cols-1 gap-2 rounded-xl border border-[#2f4a3c] p-2 text-[13px]"
    >
      {sourceDay && <p className="min-w-0 break-all text-[#c9c9ce]">来自 {sourceDay} 的备注</p>}
      <label className="min-w-0 text-[#9a9aa2]">
        {sourceDay ? '目标日期' : '备注日期'}
        <input
          type="date"
          autoFocus={!!sourceDay}
          value={dayKey}
          onChange={event => changeDate(event.currentTarget.value)}
          className="mt-1 block h-10 w-full min-w-0 rounded-lg border border-[#2f4a3c] bg-[#0b0b0c] px-2 text-[14px] text-[#e6e6e8] [color-scheme:dark] focus-visible:outline-2 focus-visible:outline-[#7ee2a8]"
        />
      </label>
      <textarea
        aria-label={sourceDay ? '副本内容' : '备注内容'}
        placeholder="备注内容"
        rows={3}
        value={draft}
        onChange={event => changeDraft(event.currentTarget.value)}
        className="block w-full min-w-0 resize-y rounded-lg border border-[#2f4a3c] bg-[#0b0b0c] p-2 text-[14px] break-all text-[#e6e6e8] focus:outline-[#7ee2a8]"
      />
      {error && (
        <p role="alert" className="min-w-0 break-all text-[#e8b4b4]">{error}</p>
      )}
      {existing && (
        <div role="alert" className="min-w-0 rounded-lg bg-[#1b1b1f] p-2 break-all">
          <p className="text-[#e8b4b4]">这一天已有备注</p>
          <p className="mt-1 max-h-32 min-w-0 overflow-y-auto break-all whitespace-pre-wrap text-[#c9c9ce]">
            {existing}
          </p>
        </div>
      )}
      <div className="flex min-w-0 flex-wrap justify-end gap-2">
        <button type="button" onClick={cancel} className="h-10 min-w-0 px-3 text-[#c9c9ce]">取消</button>
        {existing ? (
          <button type="button" onClick={replace} className="h-10 min-w-0 rounded-lg bg-[#e8b4b4] px-4 text-[#0b0b0c]">
            替换
          </button>
        ) : (
          <button type="submit" className="h-10 min-w-0 rounded-lg bg-[#7ee2a8] px-4 text-[#0b0b0c]">
            保存
          </button>
        )}
      </div>
    </form>
  )
}
