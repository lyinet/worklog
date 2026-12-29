import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { DayNote, Entry } from '../domain/types'
import {
  batchSetDateInEntries, batchSetPinnedInEntries, createEntry, duplicateEntry, editEntry,
  snapshotEdit, sortNewestFirst, toggleEntryPin, trackEditWrites, undoDateInEntries, undoEditInEntries,
  type EditChange,
} from '../domain/entries'
import type { ParsedBackup } from '../domain/import'
import {
  batchUpdateTagInEntries,
  renameTagInEntries,
  type BatchTagMode,
  type TagRenamePreview,
} from '../domain/tagManage'
import {
  commitRemoval,
  hideRemovals,
  isExpired,
  reconcileRemovals,
  tombstonesFrom,
  undoRemoval,
  visibleEntriesOf,
  type RemovalState,
  type RemovalTransition,
  type RemovalWindow,
} from '../domain/removal'
import { applyEntryChanges, type EntryStore } from '../storage/types'
import {
  applyParsedBackup, IMPORT_UNDO_WINDOW_MS, previewBackup as readBackupPreview, undoBackup, type ImportUndoToken,
} from './importBackup'
import { applyTransition, RemovalWriter } from './removalEffects'
import { saveNotificationEntry, type NotificationEntrySource } from './notificationEntries'
import { useDayNotes } from './useDayNotes'

export type LoadStatus = 'loading' | 'ready' | 'error'

export const CLEAR_UNDO_WINDOW_MS = IMPORT_UNDO_WINDOW_MS
export const EDIT_UNDO_CONFLICT = '这条记录已变化，无法撤销'

export interface ClearUndoWindow {
  readonly count: number
  readonly noteCount?: number
  readonly deadline: number
}

export interface DateUndoWindow extends ClearUndoWindow {
  readonly targetDate: string
}

export interface EditUndoWindow {
  readonly entryId: string
  readonly deadline: number
}

type RestorePlan = (all: Entry[]) => { next: Entry[]; writes: Entry[] }

interface BatchCounts {
  updatedCount: number
  skippedCount: number
}

export interface UseEntries {
  entries: Entry[]
  dayNotes: readonly DayNote[]
  dayNotesUnsaved: boolean
  saveDayNote: ReturnType<typeof useDayNotes>['actions']['save']
  clearDayNote: ReturnType<typeof useDayNotes>['actions']['clear']
  undoClearDayNote: ReturnType<typeof useDayNotes>['actions']['undoClear']
  readDayNoteCopySource: ReturnType<typeof useDayNotes>['actions']['readCopySource']
  copyDayNote: ReturnType<typeof useDayNotes>['actions']['copy']
  status: LoadStatus
  error: string | null
  add: (text: string, source?: NotificationEntrySource) => Promise<Entry | null>
  readSavedEntry: (id: string) => Promise<Entry | null>
  duplicate: (id: string) => Promise<Entry | null>
  update: (id: string, text: string, createdAt?: number) => Promise<boolean>
  pendingEdit: EditUndoWindow | null
  undoEdit: () => Promise<void>
  togglePin: (id: string) => Promise<void>
  renameTag: (sourceTag: string, targetTag: string) => Promise<TagRenamePreview>
  batchUpdateTag: (ids: readonly string[], mode: BatchTagMode, rawTag: string) => Promise<BatchCounts>
  batchSetPinned: (ids: readonly string[], pinned: boolean) => Promise<BatchCounts>
  batchSetDate: (ids: readonly string[], targetDate: string) =>
    Promise<BatchCounts & { movedVersions: ReadonlyMap<string, number> }>
  pendingDateChange: DateUndoWindow | null
  undoDateChange: () => Promise<void>
  /** 删除：先隐藏 + 写墓碑，5 秒内可撤销，不立刻落库删除。 */
  remove: (id: string) => Promise<number>
  /** 返回实际隐藏的记录数，未命中或写入失败时返回 0。 */
  removeMany: (ids: readonly string[]) => Promise<number>
  /** 撤销当前窗口内的全部记录，原样恢复。 */
  undoRemove: () => Promise<void>
  /** 当前可撤销的窗口，null 表示没有。 */
  pendingRemoval: RemovalWindow | null
  clearAll: () => Promise<boolean>
  pendingClear: ClearUndoWindow | null
  undoClear: () => Promise<void>
  /** 只读预览，解析或结构错误交给菜单显示。 */
  previewBackup: (text: string) => ReturnType<typeof readBackupPreview>
  /** 确认后合并已校验的备份，写入成功后刷新列表。 */
  importBackup: (parsed: ParsedBackup) => ReturnType<typeof applyParsedBackup>
  undoImport: (token: ImportUndoToken) => ReturnType<typeof undoBackup>
  reload: () => Promise<void>
}

function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

/** 清空、改日期和编辑各持有一个独立窗口，只有同类操作会替换快照。 */
function useUndoWindow<W extends { deadline: number }, S = RestorePlan>(
  writer: RemovalWriter,
  restore: (data: S) => Promise<boolean>,
) {
  const [pending, setPending] = useState<W | null>(null)
  const snapshot = useRef<{
    window: W
    data: S
    running?: Promise<void>
    afterRestore?: () => void
    timer: ReturnType<typeof setTimeout>
  } | null>(null)

  const discard = useCallback(() => {
    if (!snapshot.current) return
    clearTimeout(snapshot.current.timer)
    snapshot.current = null
    setPending(null)
  }, [])

  useEffect(() => () => {
    if (snapshot.current) clearTimeout(snapshot.current.timer)
    snapshot.current = null
  }, [])

  const open = useCallback((window: W, data: S, afterRestore?: () => void) => {
    if (snapshot.current) clearTimeout(snapshot.current.timer)
    const timer = setTimeout(() => {
      if (snapshot.current?.window === window) discard()
    }, CLEAR_UNDO_WINDOW_MS)
    snapshot.current = { window, data, afterRestore, timer }
    setPending(window)
  }, [discard])

  const revise = useCallback((change: (data: S) => S) => {
    if (snapshot.current) snapshot.current.data = change(snapshot.current.data)
  }, [])

  const undo = useCallback(() => {
    // 绑定点击时的窗口，到队首再核对，避免重复撤销或误撤销下一批。
    const requested = snapshot.current
    if (!requested) return Promise.resolve()
    if (requested.running) return requested.running
    requested.running = writer.run(async () => {
      if (requested !== snapshot.current) return
      if (Date.now() >= requested.window.deadline) {
        discard()
        return
      }
      const restored = await restore(requested.data)
      delete requested.running
      if (restored) requested.afterRestore?.()
      if (restored || Date.now() >= requested.window.deadline) discard()
    })
    return requested.running
  }, [writer, restore, discard])

  return { pending, open, revise, undo }
}

export function useEntries(store: EntryStore): UseEntries {
  const [entries, setEntries] = useState<Entry[]>([])
  const { notes: dayNotes, unsaved: dayNotesUnsaved, actions: noteActions } = useDayNotes()
  const [status, setStatus] = useState<LoadStatus>('loading')
  const [error, setError] = useState<string | null>(null)
  const [pendingRemoval, setPendingRemoval] = useState<RemovalWindow | null>(null)

  // 状态机镜像在 ref 里：纯函数要读「当前状态」，但不能让每次渲染都重建回调。
  const state = useRef<RemovalState>({ entries: [], pending: null })
  const writer = useMemo(() => new RemovalWriter(), [])
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  function publish(next: RemovalState) {
    state.current = next
    if (!mounted.current) return
    setEntries(next.entries)
    setPendingRemoval(next.pending)
  }

  function fail(cause: unknown) {
    if (mounted.current) setError(messageOf(cause))
  }

  const restoreBatch = useCallback(async (plan: RestorePlan) => {
    try {
      // 共享库在同一事务内核对版本和墓碑，再写回允许恢复的记录。
      const result = store.applyChanges ? await store.applyChanges(plan) : plan(await store.all())
      if (!store.applyChanges && result.writes.length) await store.putMany(result.writes)
      publish({ ...state.current, entries: visibleEntriesOf(result.next) })
      if (mounted.current) setError(null)
      return true
    } catch (cause) {
      // 未写回时保留现有列表，窗口内可重试。
      fail(cause)
      return false
    }
  }, [store])

  const { pending: pendingClear, open: openClearUndo, undo: undoClear } =
    useUndoWindow<ClearUndoWindow>(writer, restoreBatch)
  const { pending: pendingDateChange, open: openDateUndo, undo: undoDateChange } =
    useUndoWindow<DateUndoWindow>(writer, restoreBatch)

  const restoreEdit = useCallback(async (change: EditChange | null) => {
    try {
      const result = await applyEntryChanges(store, all => undoEditInEntries(all, change))
      publish({ ...state.current, entries: visibleEntriesOf(result.next) })
      if (mounted.current) setError(result.writes.length ? null : EDIT_UNDO_CONFLICT)
      return true
    } catch (cause) {
      fail(cause)
      return false
    }
  }, [store])

  const { pending: pendingEdit, open: openEditUndo, revise: reviseEdit, undo: undoEdit } =
    useUndoWindow<EditUndoWindow, EditChange | null>(writer, restoreEdit)

  const recordWrites = useCallback((writes: readonly Entry[], pinSources?: readonly Entry[]) => {
    reviseEdit(change => change && trackEditWrites(change, writes, pinSources))
  }, [reviseEdit])

  /** 在当前写任务中重读并发布，避免后续改写读到导入前的记录。 */
  const refreshFromStore = useCallback(async () => {
    try {
      const all = await store.all()
      const transition = reconcileRemovals(all, tombstonesFrom(all), Date.now())
      await applyTransition(store, transition)
      publish(transition.state)
      if (mounted.current) {
        setStatus('ready')
        setError(null)
      }
    } catch (cause) {
      fail(cause)
      if (mounted.current) setStatus('error')
    }
  }, [store])

  const reload = useCallback(() => writer.run(refreshFromStore), [writer, refreshFromStore])

  useEffect(() => {
    void reload()
  }, [reload])

  // 删除、撤销和到期提交共用写队列。出错时在当前任务内重读，后续写入才能看到真实状态。
  const runRemoval = useCallback(
    (change: (current: RemovalState) => RemovalTransition | null) =>
      writer.run(async () => {
        const transition = change(state.current)
        if (!transition || transition.state === state.current) return 0
        try {
          await applyTransition(store, transition)
          recordWrites(transition.effects.markEntries)
          publish(transition.state)
          if (mounted.current) setError(null)
          return transition.effects.markEntries.length
        } catch (cause) {
          await refreshFromStore()
          fail(cause)
          return 0
        }
      }),
    [writer, store, refreshFromStore, recordWrites],
  )

  // 排到队首时再核对窗口，避免旧定时器提交新一批。
  useEffect(() => {
    if (!pendingRemoval) return
    const delay = Math.max(0, pendingRemoval.deadline - Date.now())
    const timer = window.setTimeout(() => {
      void runRemoval(current => {
        if (current.pending !== pendingRemoval || !isExpired(pendingRemoval, Date.now())) return null
        return commitRemoval(current)
      })
    }, delay)
    return () => window.clearTimeout(timer)
  }, [pendingRemoval, runRemoval])

  // 读取源记录、快照和乐观更新都排队，避免与其他写入互相覆盖。
  const insert = useCallback(
    (prepare: (entries: readonly Entry[]) => Entry | null) =>
      writer.run(async () => {
        const current = state.current
        const entry = prepare(current.entries)
        if (!entry) return null
        publish({ ...current, entries: sortNewestFirst([entry, ...current.entries]) })
        try {
          await store.put(entry)
          if (mounted.current) setError(null)
          return entry
        } catch (cause) {
          publish(current)
          fail(cause)
          return null
        }
      }),
    [store, writer],
  )

  const add = useCallback(
    async (text: string, source?: NotificationEntrySource): Promise<Entry | null> => {
      if (source) {
        try {
          return await writer.run(async () => {
            const entry = await saveNotificationEntry(store, text, source, () => {
              if (mounted.current) setError(null)
            })
            if (entry && !state.current.entries.some((current) => current.id === entry.id)
              && entry.deleteAfter === undefined) {
              publish({ ...state.current, entries: sortNewestFirst([entry, ...state.current.entries]) })
            }
            return entry
          })
        } catch (cause) {
          fail(cause)
          return null
        }
      }
      if (!text.trim()) return null
      const entry = createEntry({ text })
      return insert(() => entry)
    },
    [insert, store, writer],
  )

  // 等待本页排队中的写入，再从共享库读已保存版本。撤销期内的墓碑也算已删除。
  const readSavedEntry = useCallback((id: string) => writer.run(async () => {
    const all = await store.all()
    return all.find((entry) => entry.id === id && entry.deleteAfter === undefined) ?? null
  }), [store, writer])

  const duplicate = useCallback(
    (id: string) =>
      insert((entries) => {
        const source = entries.find((entry) => entry.id === id)
        return source ? duplicateEntry(source) : null
      }),
    [insert],
  )

  const update = useCallback(
    (id: string, text: string, createdAt?: number) =>
      writer.run(async () => {
        const current = state.current
        const entry = current.entries.find((e) => e.id === id)
        if (!entry) return false
        const next = editEntry(entry, text, Date.now(), createdAt)
        const edit = snapshotEdit(entry, next)
        if (!edit) return true
        const timeChanged = next.createdAt !== entry.createdAt
        const entries = current.entries.map((e) => (e.id === id ? next : e))
        // 跨天移动会卸载编辑框。改时间时等写入成功再排序，失败可原地重试。
        if (!timeChanged) publish({ ...current, entries })
        try {
          await store.put(next)
          if (timeChanged) publish({ ...current, entries: sortNewestFirst(entries) })
          if (mounted.current) {
            openEditUndo({ entryId: id, deadline: Date.now() + CLEAR_UNDO_WINDOW_MS }, edit)
            setError(null)
          }
          return true
        } catch (cause) {
          if (!timeChanged) publish(current)
          fail(cause)
          return false
        }
      }),
    [store, writer, openEditUndo],
  )

  // 从库中实际版本置顶，避免用本页旧正文覆盖其他页的修改，再误把它当作可撤销版本。
  const changePins = useCallback(
    (ids: readonly string[], pinned?: boolean) =>
      writer.run(async () => {
        const plan = (all: Entry[]) => {
          const sources = visibleEntriesOf(all)
          if (pinned === undefined) {
            const source = sources.find(entry => entry.id === ids[0])
            if (!source) return { sources, next: sources, writes: [], updatedCount: 0, skippedCount: 0 }
            const updated = toggleEntryPin(source)
            const next = sources.map(entry => entry === source ? updated : entry)
            return { sources, next, writes: [updated], updatedCount: 1, skippedCount: 0 }
          }
          const { next, changed, updatedCount, skippedCount } = batchSetPinnedInEntries(sources, ids, pinned)
          return { sources, next, writes: changed, updatedCount, skippedCount }
        }
        try {
          const result = store.applyChanges ? await store.applyChanges(plan) : plan(await store.all())
          if (!store.applyChanges && result.writes.length) {
            if (pinned === undefined) await store.put(result.writes[0]!)
            else await store.putMany(result.writes)
          }
          recordWrites(result.writes, result.sources)
          publish({ ...state.current, entries: result.next })
          if (mounted.current) setError(null)
          return { updatedCount: result.updatedCount, skippedCount: result.skippedCount }
        } catch (cause) {
          fail(cause)
          throw cause
        }
      }),
    [store, writer, recordWrites],
  )

  const togglePin = useCallback(
    async (id: string) => { await changePins([id]) },
    [changePins],
  )

  const batchSetPinned = useCallback(
    (ids: readonly string[], pinned: boolean) => changePins(ids, pinned),
    [changePins],
  )

  const renameTag = useCallback(
    (sourceTag: string, targetTag: string) =>
      writer.run(async () => {
        const current = state.current
        const result = renameTagInEntries(current.entries, sourceTag, targetTag)
        publish({ ...current, entries: result.entries })
        try {
          await store.putMany(result.changed)
          recordWrites(result.changed)
          if (mounted.current) setError(null)
          return result.preview
        } catch (cause) {
          publish(current)
          fail(cause)
          throw cause
        }
      }),
    [store, writer, recordWrites],
  )

  const batchUpdateTag = useCallback(
    (ids: readonly string[], mode: BatchTagMode, rawTag: string) =>
      writer.run(async () => {
        const current = state.current
        const { entries: next, changed, updatedCount, skippedCount } =
          batchUpdateTagInEntries(current.entries, ids, mode, rawTag)
        if (changed.length > 0) {
          publish({ ...current, entries: next })
          try {
            await store.putMany(changed)
            recordWrites(changed)
          } catch (cause) {
            publish(current)
            fail(cause)
            throw cause
          }
        }
        if (mounted.current) setError(null)
        return { updatedCount, skippedCount }
      }),
    [store, writer, recordWrites],
  )

  const batchSetDate = useCallback(
    (ids: readonly string[], targetDate: string) =>
      writer.run(async () => {
        const current = state.current
        const { next, changed, updatedCount, skippedCount, undo } =
          batchSetDateInEntries(current.entries, ids, targetDate)
        if (updatedCount > 0) {
          // 和单条改时间一样，整批写成功才移动分组。失败时原列表和上次撤销窗口都不动。
          try {
            await store.putMany(changed)
          } catch (cause) {
            fail(cause)
            throw cause
          }
          publish({ ...current, entries: sortNewestFirst(next) })
          recordWrites(changed)
          if (mounted.current) {
            openDateUndo(
              { count: updatedCount, targetDate, deadline: Date.now() + CLEAR_UNDO_WINDOW_MS },
              all => undoDateInEntries(all, undo),
            )
          }
        }
        if (mounted.current) setError(null)
        const movedVersions = new Map(changed.map(entry => [entry.id, entry.updatedAt]))
        return { updatedCount, skippedCount, movedVersions }
      }),
    [store, writer, openDateUndo, recordWrites],
  )

  const removeMany = useCallback(
    (ids: readonly string[]) => runRemoval(current => hideRemovals(current, ids, Date.now())),
    [runRemoval],
  )

  const remove = useCallback(async (id: string) => {
    return removeMany([id])
  }, [removeMany])

  const undoRemove = useCallback(async () => {
    await runRemoval(current => undoRemoval(current, Date.now()))
  }, [runRemoval])

  const clearAll = useCallback(
    () => writer.run(async () => {
      const current = state.current
      const notes = noteActions.read()
      if (!current.entries.length && !notes.length) return false
      // 只复制可见记录。成功清空会连同待删除窗口里的墓碑一起永久删除。
      const snapshot = current.entries.map(entry => ({ ...entry, tags: [...entry.tags] }))
      publish({ entries: [], pending: null })
      try {
        await store.clear()
      } catch (cause) {
        publish(current)
        fail(cause)
        return false
      }
      if (notes.length) noteActions.write([])
      if (!mounted.current) return true
      reviseEdit(() => null)
      const window: ClearUndoWindow = {
        count: snapshot.length,
        ...(notes.length ? { noteCount: notes.length } : {}),
        deadline: Date.now() + CLEAR_UNDO_WINDOW_MS,
      }
      openClearUndo(window, all => {
        // 库中已有的 id（包括清空后产生的墓碑）都不能覆盖。
        const existing = new Set(all.map(entry => entry.id))
        const writes = snapshot.filter(entry => !existing.has(entry.id))
        return { next: [...all, ...writes], writes }
      }, notes.length ? () => noteActions.restore(notes) : undefined)
      setError(null)
      return true
    }),
    [store, writer, openClearUndo, noteActions, reviseEdit],
  )

  // 菜单里的 entries 不含墓碑。预览也排在先前的写任务之后，读取最新的撤销窗口。
  function pendingIds() {
    return state.current.pending?.entries.map(entry => entry.id) ?? null
  }

  const previewBackup = useCallback(
    (text: string) =>
      writer.run(() => readBackupPreview(store, text, pendingIds(), undefined, undefined, noteActions.backupStorage)),
    [store, writer, noteActions],
  )

  const importBackup = useCallback(
    (parsed: ParsedBackup) =>
      writer.run(async () => {
        const summary = await applyParsedBackup(store, parsed, pendingIds(), undefined, undefined, noteActions.backupStorage)
        if (summary.undo) {
          recordWrites(summary.undo.added)
          recordWrites(summary.undo.updated.map(pair => pair.after))
        }
        if (summary.dayNotes && summary.dayNotes.status !== 'failed') {
          noteActions.syncAfterBackup(summary.undo?.dayNotes?.after)
        }
        await refreshFromStore()
        return summary
      }),
    [store, writer, refreshFromStore, noteActions, recordWrites],
  )

  const undoImport = useCallback(
    (token: ImportUndoToken) =>
      writer.run(async () => {
        const result = await undoBackup(store, token, pendingIds(), undefined, undefined, noteActions.backupStorage)
        if (result?.dayNotes && result.dayNotes !== 'failed') {
          noteActions.syncAfterBackup(result.dayNotes === 'restored' ? token.dayNotes?.before : undefined)
        }
        if (result) await refreshFromStore()
        return result
      }),
    [store, writer, refreshFromStore, noteActions],
  )

  return useMemo(
    () => ({
      entries,
      dayNotes,
      dayNotesUnsaved,
      saveDayNote: noteActions.save,
      clearDayNote: noteActions.clear,
      undoClearDayNote: noteActions.undoClear,
      readDayNoteCopySource: noteActions.readCopySource,
      copyDayNote: noteActions.copy,
      status,
      error,
      add,
      readSavedEntry,
      duplicate,
      update,
      pendingEdit,
      undoEdit,
      togglePin,
      renameTag,
      batchUpdateTag,
      batchSetPinned,
      batchSetDate,
      pendingDateChange,
      undoDateChange,
      remove,
      removeMany,
      undoRemove,
      pendingRemoval,
      clearAll,
      pendingClear,
      undoClear,
      previewBackup,
      importBackup,
      undoImport,
      reload,
    }),
    [
      entries,
      dayNotes,
      dayNotesUnsaved,
      noteActions,
      status,
      error,
      add,
      readSavedEntry,
      duplicate,
      update,
      pendingEdit,
      undoEdit,
      togglePin,
      renameTag,
      batchUpdateTag,
      batchSetPinned,
      batchSetDate,
      pendingDateChange,
      undoDateChange,
      remove,
      removeMany,
      undoRemove,
      pendingRemoval,
      clearAll,
      pendingClear,
      undoClear,
      previewBackup,
      importBackup,
      undoImport,
      reload,
    ],
  )
}
