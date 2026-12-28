import type { ImportFeedback } from '../state/useImportUndo'

interface BackupImportResultProps {
  feedback: ImportFeedback
  onUndo: () => void
  onViewKept: (ids: string[]) => void
  onDismiss: () => void
  compact?: boolean
}

export function BackupImportResult({
  feedback, onUndo, onViewKept, onDismiss, compact = false,
}: BackupImportResultProps) {
  const summary = feedback.kind === 'imported' ? feedback.summary : null
  const busy = feedback.kind === 'imported' && feedback.busy
  if (compact && summary && !summary.undo) return null

  return (
    <div
      role="status"
      data-testid="import-result"
      className={compact
        ? 'animate-undo-in pointer-events-auto flex w-full max-w-[420px] items-center gap-3 rounded-2xl border border-[#303036] bg-[#1b1b1f] px-3 py-2.5 text-[13px] text-[#e6e6e8] shadow-xl'
        : 'mt-2 rounded-lg bg-[#14201a] px-3 py-2 text-[13px] text-[#7ee2a8]'}
    >
      {feedback.kind === 'result' ? (
        <p className="min-w-0 flex-1 break-words leading-5">{feedback.message}</p>
      ) : compact ? (
        <p className="flex-1">备份已导入</p>
      ) : (
        <p>
          导入完成 · 新增 {feedback.summary.added} 条 · 更新 {feedback.summary.updated} 条 · 跳过{' '}
          {feedback.summary.skipped} 条
          {feedback.summary.snippets?.status === 'failed' ? (
            <span className="block text-[#e8b4b4]">常用片段保存失败，本机片段未变</span>
          ) : feedback.summary.snippets && (
            <span className="block">
              片段新增 {feedback.summary.snippets.added} 条 · 更新 {feedback.summary.snippets.updated} 条
            </span>
          )}
          {feedback.summary.filterPresets?.status === 'failed' ? (
            <span className="block text-[#e8b4b4]">常用筛选保存失败，本机筛选未变</span>
          ) : feedback.summary.filterPresets && (
            <span className="block">
              常用筛选新增 {feedback.summary.filterPresets.added} 个
            </span>
          )}
          {feedback.summary.dayNotes?.status === 'failed' ? (
            <span className="block text-[#e8b4b4]">每日备注读写失败，本机备注未变</span>
          ) : feedback.summary.dayNotes && (
            <span className="block">
              每日备注新增 {feedback.summary.dayNotes.added} 条 · 更新 {feedback.summary.dayNotes.updated} 条
            </span>
          )}
        </p>
      )}
      {feedback.kind === 'result' && feedback.keptEntryIds.length > 0 && (
        <div className={`flex shrink-0 items-center gap-1 ${compact ? '-mr-2' : 'mt-2'}`}>
          <button
            type="button"
            onClick={() => onViewKept(feedback.keptEntryIds)}
            className="rounded-xl bg-[#7ee2a8] px-3 py-2.5 font-semibold text-[#0b0b0c]"
          >
            查看保留
          </button>
          <button
            type="button"
            aria-label="关闭撤回结果"
            onClick={onDismiss}
            className="size-10 rounded-xl text-xl text-[#a1a1a8] active:bg-white/10"
          >
            ×
          </button>
        </div>
      )}
      {summary?.undo && (
        <button
          type="button"
          disabled={busy}
          onClick={onUndo}
          className={`shrink-0 rounded-xl bg-[#7ee2a8] px-4 py-2.5 font-semibold text-[#0b0b0c] disabled:opacity-50 ${compact ? '' : 'mt-2'}`}
        >
          {busy ? '撤回中…' : '撤回本次导入'}
        </button>
      )}
    </div>
  )
}
