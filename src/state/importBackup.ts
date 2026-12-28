import { backupDiff, planBackup } from '../domain/backupDiff'
import { dayNoteFields, mergeDayNotes } from '../domain/dayNotes'
import { filterPresetFields, mergeFilterPresets } from '../domain/filterPresets'
import { parseBackup, type ImportSummary, type ParsedBackup } from '../domain/import'
import {
  planImportUndo,
  sameDayNotes,
  sameFilterPresets,
  sameSnippets,
  snapshotImport,
  type ImportUndoResult,
  type ImportUndoSnapshot,
} from '../domain/importUndo'
import type { PendingIds } from '../domain/removal'
import { mergeSnippets, snippetFields } from '../domain/snippets'
import type { DayNoteDiff, Entry, FilterPresetDiff, SnippetDiff } from '../domain/types'
import { saveDayNotes, tryLoadDayNotes, tryLoadRawDayNotes, type DayNoteStorage } from '../storage/dayNotes'
import {
  saveFilterPresets,
  tryLoadFilterPresets,
  tryLoadRawFilterPresets,
  type FilterPresetStorage,
} from '../storage/filterPresets'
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
  for (const pair of [snapshot.snippets, snapshot.dayNotes]) {
    if (!pair) continue
    for (const list of [pair.before, pair.after]) {
      list.forEach(Object.freeze)
      Object.freeze(list)
    }
    Object.freeze(pair)
  }
  if (snapshot.filterPresets) {
    for (const list of [snapshot.filterPresets.before, snapshot.filterPresets.after]) {
      for (const preset of list) {
        Object.freeze(preset.filter.tags)
        Object.freeze(preset.filter)
        Object.freeze(preset)
      }
      Object.freeze(list)
    }
    Object.freeze(snapshot.filterPresets)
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

type SaveResult<T> = (T & { status: 'saved' | 'unchanged' }) | { status: 'failed' }

export interface BackupImportSummary extends ImportSummary {
  snippets?: SaveResult<SnippetDiff>
  filterPresets?: SaveResult<FilterPresetDiff>
  dayNotes?: SaveResult<DayNoteDiff>
  undo?: ImportUndoToken
}

function planSnippets(parsed: ParsedBackup, storage?: SnippetStorage) {
  if (!parsed.snippets) return
  const local = tryLoadSnippets(storage)
  if (!local) return { diff: null }
  const { merged, ...counts } = mergeSnippets(local, parsed.snippets)
  return { local, merged, diff: { ...counts, invalid: parsed.snippetsInvalid ?? 0 } }
}

function planFilterPresets(parsed: ParsedBackup, storage?: FilterPresetStorage) {
  if (!parsed.filterPresets) return
  const local = tryLoadFilterPresets(storage)
  if (!local) return { diff: null }
  const { merged, ...counts } = mergeFilterPresets(local, parsed.filterPresets)
  return { local, merged, diff: { ...counts, invalid: parsed.filterPresetsInvalid ?? 0 } }
}

function planDayNotes(parsed: ParsedBackup, storage?: DayNoteStorage) {
  if (!parsed.dayNotes) return
  const local = tryLoadDayNotes(storage)
  if (!local) return { diff: null }
  const { merged, ...counts } = mergeDayNotes(local, parsed.dayNotes)
  return { local, merged, diff: { ...counts, invalid: parsed.dayNotesInvalid ?? 0 } }
}

/** 先校验，再只读全量记录（含墓碑）。保留解析结果，确认时无需再读文件。 */
export async function previewBackup(
  store: Pick<EntryStore, 'all'>,
  text: string,
  pendingIds: PendingIds,
  snippetStorage?: SnippetStorage,
  filterPresetStorage?: FilterPresetStorage,
  dayNoteStorage?: DayNoteStorage,
) {
  const parsed = parseBackup(text)
  const diff = backupDiff(await store.all(), parsed, pendingIds)
  const snippets = planSnippets(parsed, snippetStorage)
  if (snippets) diff.snippets = snippets.diff
  const filterPresets = planFilterPresets(parsed, filterPresetStorage)
  if (filterPresets) diff.filterPresets = filterPresets.diff
  const notes = planDayNotes(parsed, dayNoteStorage)
  if (notes) diff.dayNotes = notes.diff
  return { parsed, diff }
}

/** 确认时重新读库，避免用预览时的结果覆盖期间发生的编辑或删除。 */
export async function applyParsedBackup(
  store: EntryStore,
  parsed: ParsedBackup,
  pendingIds: PendingIds,
  snippetStorage?: SnippetStorage,
  filterPresetStorage?: FilterPresetStorage,
  dayNoteStorage?: DayNoteStorage,
): Promise<BackupImportSummary> {
  const { summary, snapshot } = await applyEntryChanges(store, (existing) => {
    const { writes, summary } = planBackup(existing, parsed, pendingIds)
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

  const presets = planFilterPresets(parsed, filterPresetStorage)
  if (presets) {
    const { local, merged, diff } = presets
    if (diff && !diff.added) {
      result.filterPresets = { ...diff, status: 'unchanged' }
    } else if (!diff || !saveFilterPresets(merged, filterPresetStorage)) {
      result.filterPresets = { status: 'failed' }
    } else {
      result.filterPresets = { ...diff, status: 'saved' }
      undo ??= { added: [], updated: [] }
      undo.filterPresets = {
        before: local.map(filterPresetFields),
        after: merged.map(filterPresetFields),
      }
    }
  }

  const notes = planDayNotes(parsed, dayNoteStorage)
  if (notes) {
    const { local, merged, diff } = notes
    if (diff && !diff.added && !diff.updated) {
      result.dayNotes = { ...diff, status: 'unchanged' }
    } else if (!diff || !saveDayNotes(merged, dayNoteStorage)) {
      result.dayNotes = { status: 'failed' }
    } else {
      result.dayNotes = { ...diff, status: 'saved' }
      undo ??= { added: [], updated: [] }
      undo.dayNotes = { before: local.map(dayNoteFields), after: merged.map(dayNoteFields) }
    }
  }

  if (undo) result.undo = issueImportUndo(store, undo)
  return result
}

/** 在第一次 await 前消耗令牌，旧令牌、重复点击、已过期都不访问存储。 */
export async function undoBackup(
  store: EntryStore,
  undo: ImportUndoToken | undefined,
  pendingIds: PendingIds = null,
  snippetStorage?: SnippetStorage,
  filterPresetStorage?: FilterPresetStorage,
  dayNoteStorage?: DayNoteStorage,
): Promise<ImportUndoResult | null> {
  if (!undo) return null
  const id = tokenIds.get(undo)
  if (!id || latestImport.get(store) !== id) return null
  expireImportUndo(undo)
  latestImport.delete(store)
  if (Date.now() >= undo.deadline) return null

  const result: ImportUndoResult = { removed: 0, restored: 0, skippedModified: 0, keptEntryIds: [] }
  if (undo.added.length || undo.updated.length) {
    const plan = await applyEntryChanges(store, (current) => planImportUndo(current, undo, pendingIds))
    result.removed = plan.deletes.length
    result.restored = plan.writes.length
    result.skippedModified = plan.skippedModified
    result.keptEntryIds = plan.keptEntryIds
  }

  // 记录落库期间本机数据也可能被编辑，紧挨着写回再同步读取和比较。
  if (undo.snippets) {
    const current = tryLoadRawSnippets(snippetStorage)
    if (!current) result.snippets = 'failed'
    else if (!sameSnippets(current, undo.snippets.after)) result.snippets = 'skipped'
    else result.snippets = saveSnippets(undo.snippets.before, snippetStorage) ? 'restored' : 'failed'
  }
  if (undo.filterPresets) {
    const current = tryLoadRawFilterPresets(filterPresetStorage)
    if (!current) result.filterPresets = 'failed'
    else if (!sameFilterPresets(current, undo.filterPresets.after)) result.filterPresets = 'skipped'
    else result.filterPresets = saveFilterPresets(undo.filterPresets.before, filterPresetStorage) ? 'restored' : 'failed'
  }
  if (undo.dayNotes) {
    const current = tryLoadRawDayNotes(dayNoteStorage)
    if (!current) result.dayNotes = 'failed'
    else if (!sameDayNotes(current, undo.dayNotes.after)) result.dayNotes = 'skipped'
    else result.dayNotes = saveDayNotes(undo.dayNotes.before, dayNoteStorage) ? 'restored' : 'failed'
  }
  return result
}

export async function applyBackup(
  store: EntryStore,
  text: string,
  pendingIds: PendingIds,
  snippetStorage?: SnippetStorage,
  filterPresetStorage?: FilterPresetStorage,
  dayNoteStorage?: DayNoteStorage,
): Promise<BackupImportSummary> {
  return applyParsedBackup(store, parseBackup(text), pendingIds, snippetStorage, filterPresetStorage, dayNoteStorage)
}
