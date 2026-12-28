import type { Entry } from './types'

export interface EditDraftCandidate {
  entryId: string
  text: string
}

export type EditDraftRecovery =
  | { kind: 'none' }
  | { kind: 'drop' }
  | { kind: 'restore'; entryId: string; text: string }

function editorText(text: string): string {
  return text.replace(/\r\n?/g, '\n')
}

export function decideEditDraftRecovery(
  draft: EditDraftCandidate | null,
  entries: readonly Entry[],
  shownEntryIds?: ReadonlySet<string>,
): EditDraftRecovery {
  if (!draft) return { kind: 'none' }
  const entry = entries.find((item) => item.id === draft.entryId)
  if (!entry || entry.deleteAfter !== undefined) return { kind: 'drop' }
  if (editorText(entry.text) === draft.text) return { kind: 'drop' }
  if (shownEntryIds && !shownEntryIds.has(entry.id)) return { kind: 'none' }
  return { kind: 'restore', entryId: entry.id, text: draft.text }
}
