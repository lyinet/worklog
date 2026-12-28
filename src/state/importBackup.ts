import { backupDiff, planBackup } from '../domain/backupDiff'
import { parseBackup, type ImportSummary, type ParsedBackup } from '../domain/import'
import type { EntryStore } from '../storage/types'

/** 先校验，再只读全量记录（含墓碑）。保留解析结果，确认时无需再读文件。 */
export async function previewBackup(
  store: Pick<EntryStore, 'all'>,
  text: string,
  pendingId: string | null,
) {
  const parsed = parseBackup(text)
  const diff = backupDiff(await store.all(), parsed, pendingId)
  return { parsed, diff }
}

/** 确认时重新读库，避免用预览时的结果覆盖期间发生的编辑或删除。 */
export async function applyParsedBackup(
  store: EntryStore,
  parsed: ParsedBackup,
  pendingId: string | null,
): Promise<ImportSummary> {
  const { writes, summary } = planBackup(await store.all(), parsed, pendingId)
  for (const entry of writes) await store.put(entry)
  return summary
}

export async function applyBackup(
  store: EntryStore,
  text: string,
  pendingId: string | null,
): Promise<ImportSummary> {
  return applyParsedBackup(store, parseBackup(text), pendingId)
}
