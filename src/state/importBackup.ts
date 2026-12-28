import { backupDiff, planBackup } from '../domain/backupDiff'
import { parseBackup, type ImportSummary, type ParsedBackup } from '../domain/import'
import {
  planImportUndo,
  sameSnippets,
  snapshotImport,
  type ImportUndoResult,
  type ImportUndoSnapshot,
} from '../domain/importUndo'
import { mergeSnippets, snippetFields } from '../domain/snippets'
import type { Entry, SnippetDiff } from '../domain/types'
import { saveSnippets, tryLoadRawSnippets, tryLoadSnippets, type SnippetStorage } from '../storage/snippets'
import { applyEntryChanges, type EntryStore } from '../storage/types'

export const IMPORT_UNDO_WINDOW_MS = 12_000

export interface ImportUndoToken extends ImportUndoSnapshot {
  readonly deadline: number
}

// 每个库只认最近一次有改动的导入。凭据与原令牌绑定，复制对象不能续期或替换快照。
const latestImport = new WeakMap<EntryStore, symbol>()
const tokenIds = new WeakMap<ImportUndoToken, symbol>()

function issueImportUndo(store: EntryStore, snapshot: ImportUndoSnapshot): ImportUndoToken {
  // 只冻结快照副本。菜单拿到令牌后也不能改写比较依据或恢复目标。
  function freezeEntry(entry: Entry) {
    Object.freeze(entry.tags)
    Object.freeze(entry)
  }
  snapshot.added.forEach(freezeEntry)
  Object.freeze(snapshot.added)
  for (const pair of snapshot.updated) {
    freezeEntry(pair.before)
    freezeEntry(pair.after)
    Object.freeze(pair)
  }
  Object.freeze(snapshot.updated)
  if (snapshot.snippets) {
    for (const list of [snapshot.snippets.before, snapshot.snippets.after]) {
      list.forEach(Object.freeze)
      Object.freeze(list)
    }
    Object.freeze(snapshot.snippets)
  }
  const token = Object.freeze({ ...snapshot, deadline: Date.now() + IMPORT_UNDO_WINDOW_MS })
  const id = Symbol()
  tokenIds.set(token, id)
  latestImport.set(store, id)
  return token
}

export function expireImportUndo(token: ImportUndoToken): void {
  tokenIds.delete(token)
}

export interface BackupImportSummary extends ImportSummary {
  snippets?: (SnippetDiff & { status: 'saved' | 'unchanged' }) | { status: 'failed' }
  undo?: ImportUndoToken
}

function planSnippets(parsed: ParsedBackup, storage?: SnippetStorage) {
  if (!parsed.snippets) return
  const local = tryLoadSnippets(storage)
  if (!local) return { diff: null }
  const { merged, ...counts } = mergeSnippets(local, parsed.snippets)
  return { local, merged, diff: { ...counts, invalid: parsed.snippetsInvalid ?? 0 } }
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
  const { summary, snapshot } = await applyEntryChanges(store, (existing) => {
    const { writes, summary } = planBackup(existing, parsed, pendingId)
    return { writes, summary, snapshot: writes.length ? snapshotImport(existing, writes) : undefined }
  })
  const result: BackupImportSummary = { ...summary }
  let undo = snapshot

  const plan = planSnippets(parsed, snippetStorage)
  if (plan) {
    const { local, merged, diff } = plan
    if (diff && !diff.added && !diff.updated) {
      result.snippets = { ...diff, status: 'unchanged' }
    } else if (!diff || !saveSnippets(merged, snippetStorage)) {
      result.snippets = { status: 'failed' }
    } else {
      result.snippets = { ...diff, status: 'saved' }
      undo ??= { added: [], updated: [] }
      undo.snippets = {
        before: local.map(snippetFields),
        after: merged.map(snippetFields),
      }
    }
  }

  if (undo) result.undo = issueImportUndo(store, undo)
  return result
}

/** 在第一次 await 前消耗令牌，旧令牌、重复点击、已过期都不访问存储。 */
export async function undoBackup(
  store: EntryStore,
  undo: ImportUndoToken | undefined,
  pendingId: string | null = null,
  snippetStorage?: SnippetStorage,
): Promise<ImportUndoResult | null> {
  if (!undo) return null
  const id = tokenIds.get(undo)
  if (!id || latestImport.get(store) !== id) return null
  expireImportUndo(undo)
  latestImport.delete(store)
  if (Date.now() >= undo.deadline) return null

  const result: ImportUndoResult = { removed: 0, restored: 0, skippedModified: 0, keptEntryIds: [] }
  if (undo.added.length || undo.updated.length) {
    const plan = await applyEntryChanges(store, (current) => planImportUndo(current, undo, pendingId))
    result.removed = plan.deletes.length
    result.restored = plan.writes.length
    result.skippedModified = plan.skippedModified
    result.keptEntryIds = plan.keptEntryIds
  }

  // 记录落库期间片段也可能被编辑，紧挨着写回再同步读取和比较。
  if (undo.snippets) {
    const current = tryLoadRawSnippets(snippetStorage)
    if (!current) result.snippets = 'failed'
    else if (!sameSnippets(current, undo.snippets.after)) result.snippets = 'skipped'
    else result.snippets = saveSnippets(undo.snippets.before, snippetStorage) ? 'restored' : 'failed'
  }
  return result
}

export async function applyBackup(
  store: EntryStore,
  text: string,
  pendingId: string | null,
  snippetStorage?: SnippetStorage,
): Promise<BackupImportSummary> {
  return applyParsedBackup(store, parseBackup(text), pendingId, snippetStorage)
}
