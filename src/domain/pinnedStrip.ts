import { isEntryPinned } from './entries'
import type { Entry } from './types'

const COLLAPSED_COUNT = 3

export function getPinnedEntries(entries: readonly Entry[]): Entry[] {
  return entries.filter(isEntryPinned).sort((a, b) => {
    if (a.createdAt !== b.createdAt) return b.createdAt - a.createdAt
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  })
}

export function pinnedStripView(pinned: readonly Entry[], expanded = false) {
  const canExpand = pinned.length > COLLAPSED_COUNT
  const visible = canExpand && !expanded ? pinned.slice(0, COLLAPSED_COUNT) : pinned
  return { visible, hiddenCount: pinned.length - visible.length, canExpand }
}

export function pinnedSummary(text: string): string {
  return text.trimStart().split(/[\r\n]/, 1)[0]?.trimEnd() || '空记录'
}
