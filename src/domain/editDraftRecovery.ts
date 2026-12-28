import type { Entry } from './types'

export interface EditDraftCandidate {
  entryId: string
  text: string
  createdAt?: number
}

export type EditDraftRecovery =
  | { kind: 'none' }
  | { kind: 'drop' }
  | ({ kind: 'restore' } & EditDraftCandidate)

export function changedCreatedAt(entry: Entry, createdAt?: number): number | undefined {
  return Number.isFinite(createdAt) && createdAt !== entry.createdAt ? createdAt : undefined
}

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
  const createdAt = changedCreatedAt(entry, draft.createdAt)
  if (editorText(entry.text) === draft.text && createdAt === undefined) return { kind: 'drop' }
  if (shownEntryIds && !shownEntryIds.has(entry.id)) return { kind: 'none' }
  const restored: EditDraftCandidate = { entryId: entry.id, text: draft.text }
  if (createdAt !== undefined) restored.createdAt = createdAt
  return { kind: 'restore', ...restored }
}
