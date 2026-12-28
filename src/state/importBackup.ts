import { backupDiff, planBackup } from '../domain/backupDiff'
import { parseBackup, type ImportSummary, type ParsedBackup } from '../domain/import'
import { mergeSnippets } from '../domain/snippets'
import type { SnippetDiff } from '../domain/types'
import { saveSnippets, tryLoadSnippets, type SnippetStorage } from '../storage/snippets'
import type { EntryStore } from '../storage/types'

export interface BackupImportSummary extends ImportSummary {
  snippets?: (SnippetDiff & { status: 'saved' | 'unchanged' }) | { status: 'failed' }
}

function planSnippets(parsed: ParsedBackup, storage?: SnippetStorage) {
  if (!parsed.snippets) return
  const local = tryLoadSnippets(storage)
  if (!local) return { diff: null }
  const { merged, ...counts } = mergeSnippets(local, parsed.snippets)
  return { merged, diff: { ...counts, invalid: parsed.snippetsInvalid ?? 0 } }
}

/** 先校验，再只读全量记录（含墓碑）。保留解析结果，确认时无需再读文件。 */
export async function previewBackup(
  store: Pick<EntryStore, 'all'>,
  text: string,
  pendingId: string | null,
  snippetStorage?: SnippetStorage,
) {
  const parsed = parseBackup(text)
  const diff = backupDiff(await store.all(), parsed, pendingId)
  const snippets = planSnippets(parsed, snippetStorage)
  if (snippets) diff.snippets = snippets.diff
  return { parsed, diff }
}

/** 确认时重新读库，避免用预览时的结果覆盖期间发生的编辑或删除。 */
export async function applyParsedBackup(
  store: EntryStore,
  parsed: ParsedBackup,
  pendingId: string | null,
  snippetStorage?: SnippetStorage,
): Promise<BackupImportSummary> {
  const { writes, summary } = planBackup(await store.all(), parsed, pendingId)
  for (const entry of writes) await store.put(entry)

  const plan = planSnippets(parsed, snippetStorage)
  if (!plan) return summary
  const { merged, diff } = plan
  if (diff && !diff.added && !diff.updated) {
    return { ...summary, snippets: { ...diff, status: 'unchanged' } }
  }
  if (!diff || !saveSnippets(merged, snippetStorage)) {
    return { ...summary, snippets: { status: 'failed' } }
  }
  return { ...summary, snippets: { ...diff, status: 'saved' } }
}

export async function applyBackup(
  store: EntryStore,
  text: string,
  pendingId: string | null,
  snippetStorage?: SnippetStorage,
): Promise<BackupImportSummary> {
  return applyParsedBackup(store, parseBackup(text), pendingId, snippetStorage)
}
