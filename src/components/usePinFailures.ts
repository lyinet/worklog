import { useMemo, useState } from 'react'
import { getPinnedEntries, pinnedStripView } from '../domain/pinnedStrip'
import type { DayGroup, Entry } from '../domain/types'

type Groups = readonly DayGroup<Entry>[]
export type RowPinFailure = { id: string; pinned: boolean }

function hasEntry(groups: Groups, id: string) {
  return groups.some(group => group.entries.some(entry => entry.id === id))
}

export function usePinnedView(groups: Groups, unmounted = false) {
  const [expanded, setExpanded] = useState(false)
  const [failedId, setFailedId] = useState<string | null>(null)
  const pinned = useMemo(() => getPinnedEntries(groups.flatMap(group => group.entries)), [groups])
  const view = pinnedStripView(pinned, expanded)

  // 置顶区卸载时重置。筛选或折叠只隐藏失败行，确认已取消置顶时才清除。
  if (expanded && (unmounted || !view.canExpand)) setExpanded(false)
  const unpinned = failedId !== null &&
    !pinned.some(entry => entry.id === failedId) && hasEntry(groups, failedId)
  if (failedId !== null && (unmounted || unpinned)) setFailedId(null)

  return { ...view, pinned, expanded, setExpanded, failedId, setFailedId }
}

export function usePinFailures(groups: Groups, selectionMode: boolean) {
  const strip = usePinnedView(groups, selectionMode || groups.length === 0)
  const [rows, setRows] = useState<RowPinFailure[]>([])
  const [hiddenRows, setHiddenRows] = useState<string[]>([])

  // 行卸载或置顶状态改变后丢弃旧提示。多选只隐藏行内提示。
  const currentRows = rows.filter(({ id, pinned }) =>
    hasEntry(groups, id) && strip.pinned.some(entry => entry.id === id) === pinned,
  )
  if (currentRows.length !== rows.length) setRows(currentRows)

  // 编辑和删除确认会替换整行，即使写入稍后才失败，也应由全局提示播报。
  // 进入多选会把行模式重置为普通浏览。
  const hidden = selectionMode ? [] : hiddenRows.filter(id => hasEntry(groups, id))
  if (hidden.length !== hiddenRows.length) setHiddenRows(hidden)

  function setRowHidden(id: string, hide: boolean) {
    setHiddenRows(previous => {
      if (previous.includes(id) === hide) return previous
      return hide ? [...previous, id] : previous.filter(item => item !== id)
    })
  }

  function setRow(id: string, failure: RowPinFailure | null) {
    setRows(previous => {
      const others = previous.filter(row => row.id !== id)
      if (failure) return [...others, failure]
      return others.length === previous.length ? previous : others
    })
  }

  const visible = !selectionMode && (
    currentRows.some(row => !hidden.includes(row.id)) || strip.visible.some(entry => entry.id === strip.failedId)
  )
  return { strip, rows: currentRows, setRow, setRowHidden, visible }
}

export type PinFailures = ReturnType<typeof usePinFailures>
