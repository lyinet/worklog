import type { SearchFilters } from '../domain/search'
import { isLocalDay } from '../domain/time'
import type { Entry } from '../domain/types'

export interface BatchDateDraft {
  targetDate: string
  confirmedIds?: readonly string[]
}

/** 换选后必须重新确认。提交时返回的下一份草稿只在写入成功后生效。 */
export function batchDateStep(draft: BatchDateDraft, selectedIds: readonly string[]) {
  const { targetDate, confirmedIds } = draft
  if (!isLocalDay(targetDate)) return { kind: 'invalid', message: '请选择有效日期。' } as const
  if (confirmedIds !== selectedIds) {
    return { kind: 'confirm', draft: { targetDate, confirmedIds: selectedIds } } as const
  }
  return { kind: 'submit', targetDate, draft: null } as const
}

export function formatBatchDateFeedback(targetDate: string, updatedCount: number, skippedCount: number) {
  if (updatedCount === 0) return skippedCount ? `所选记录已在 ${targetDate}` : '没有可操作的记录'
  const message = `已把 ${updatedCount} 条改到 ${targetDate}`
  return skippedCount ? `${message}，${skippedCount} 条已在该日` : message
}

export interface MovedSelection {
  filters: SearchFilters
  versions: ReadonlyMap<string, number>
}

/** 只保留本次移动后仍在筛选外的原版本。重新可见、后续编辑或切换筛选即失效。 */
export function reconcileBatchSelection(
  selectedIds: string[],
  visibleIds: ReadonlySet<string>,
  entries: readonly Entry[],
  filters: SearchFilters,
  moved: MovedSelection | null,
) {
  const versions = new Map<string, number>()
  if (moved?.filters === filters && selectedIds.length) {
    const selected = new Set(selectedIds)
    for (const entry of entries) {
      if (selected.has(entry.id) && !visibleIds.has(entry.id) && moved.versions.get(entry.id) === entry.updatedAt) {
        versions.set(entry.id, entry.updatedAt)
      }
    }
  }
  const next = selectedIds.filter(id => visibleIds.has(id) || versions.has(id))
  return {
    selectedIds: next.length === selectedIds.length ? selectedIds : next,
    moved: versions.size ? { filters, versions } : null,
  }
}
