import { useEffect, useRef, useState } from 'react'
import type { ParsedBackup } from '../domain/import'
import { formatImportUndoResult } from '../domain/importUndo'
import { expireImportUndo, type BackupImportSummary, type ImportUndoToken } from './importBackup'
import type { UseEntries } from './useEntries'

export type ImportFeedback =
  | { kind: 'imported'; summary: BackupImportSummary; busy: boolean }
  | { kind: 'result'; message: string; keptEntryIds: string[] }

/** 到期直接作废凭据，即使之后系统时钟回拨，也不能用旧引用撤回。 */
export function scheduleImportExpiry(token: ImportUndoToken, onExpire: () => void) {
  const timer = setTimeout(() => {
    expireImportUndo(token)
    onExpire()
  }, Math.max(0, token.deadline - Date.now()))
  return () => clearTimeout(timer)
}

export function scheduleUndoResultExpiry(keptEntryIds: readonly string[], onExpire: () => void) {
  if (keptEntryIds.length) return
  const timer = setTimeout(onExpire, 6000)
  return () => clearTimeout(timer)
}

/** 菜单和时间线共用一次确认结果、一个倒计时。关闭菜单不影响撤回。 */
export function useImportUndo(
  importBackup: UseEntries['importBackup'],
  undoImport: UseEntries['undoImport'],
  reloadSnippets: () => void,
  reloadFilterPresets: () => void = () => {},
) {
  const [feedback, setFeedback] = useState<ImportFeedback | null>(null)
  const undoing = useRef(false)

  useEffect(() => {
    if (!feedback) return
    if (feedback.kind === 'result') {
      return scheduleUndoResultExpiry(feedback.keptEntryIds, () => {
        setFeedback((current) => current === feedback ? null : current)
      })
    }
    if (feedback.busy || !feedback.summary.undo) return
    const { undo, ...summary } = feedback.summary
    return scheduleImportExpiry(undo, () => {
      // 到期仅保留菜单里的统计，释放快照。旧定时器不能清掉下一次导入。
      setFeedback((current) => current === feedback ? { ...feedback, summary } : current)
    })
  }, [feedback])

  async function confirm(parsed: ParsedBackup) {
    const summary = await importBackup(parsed)
    // 预览后本机可能已被其他页面编辑，即使这次无需写入，也要同步最新内容。
    if (summary.snippets && summary.snippets.status !== 'failed') reloadSnippets()
    if (summary.filterPresets && summary.filterPresets.status !== 'failed') reloadFilterPresets()
    setFeedback({ kind: 'imported', summary, busy: false })
    return summary
  }

  async function undo() {
    if (feedback?.kind !== 'imported' || !feedback.summary.undo || undoing.current) return
    undoing.current = true
    const busy = { ...feedback, busy: true }
    setFeedback(busy)
    let message: string
    let keptEntryIds: string[] = []
    try {
      const result = await undoImport(feedback.summary.undo)
      if (result?.snippets === 'restored') reloadSnippets()
      if (result?.filterPresets === 'restored') reloadFilterPresets()
      message = formatImportUndoResult(result)
      keptEntryIds = result?.keptEntryIds ?? []
    } catch (cause) {
      message = `撤回导入失败：${cause instanceof Error ? cause.message : String(cause)}`
    } finally {
      undoing.current = false
    }
    setFeedback((current) => current === busy ? { kind: 'result', message, keptEntryIds } : current)
  }

  function dismissResult() {
    setFeedback((current) => current?.kind === 'result' ? null : current)
  }

  return { feedback, confirm, undo, dismissResult }
}
