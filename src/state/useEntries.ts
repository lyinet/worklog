import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Entry } from '../domain/types'
import {
  batchSetPinnedInEntries, createEntry, duplicateEntry, editEntry, sortNewestFirst, toggleEntryPin,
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
  hideRemoval,
  isExpired,
  reconcileRemovals,
  tombstonesFrom,
  undoRemoval,
  type PendingRemoval,
  type RemovalState,
} from '../domain/removal'
import type { EntryStore } from '../storage/types'
import { applyParsedBackup, previewBackup as readBackupPreview, undoBackup, type ImportUndoToken } from './importBackup'
import { applyTransition, RemovalWriter } from './removalEffects'
import { saveNotificationEntry, type NotificationEntrySource } from './notificationEntries'

export type LoadStatus = 'loading' | 'ready' | 'error'

interface BatchCounts {
  updatedCount: number
  skippedCount: number
}

export interface UseEntries {
  entries: Entry[]
  status: LoadStatus
  error: string | null
  add: (text: string, source?: NotificationEntrySource) => Promise<Entry | null>
  duplicate: (id: string) => Promise<Entry | null>
  update: (id: string, text: string) => Promise<void>
  togglePin: (id: string) => Promise<void>
  renameTag: (sourceTag: string, targetTag: string) => Promise<TagRenamePreview>
  batchUpdateTag: (ids: readonly string[], mode: BatchTagMode, rawTag: string) => Promise<BatchCounts>
  batchSetPinned: (ids: readonly string[], pinned: boolean) => Promise<BatchCounts>
  /** 删除：先隐藏 + 写墓碑，5 秒内可撤销，不立刻落库删除。 */
  remove: (id: string) => Promise<void>
  /** 撤销上一条待删除记录，原样恢复。 */
  undoRemove: () => Promise<void>
  /** 当前可撤销的窗口，null 表示没有。 */
  pendingRemoval: PendingRemoval | null
  clearAll: () => Promise<void>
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

export function useEntries(store: EntryStore): UseEntries {
  const [entries, setEntries] = useState<Entry[]>([])
  const [status, setStatus] = useState<LoadStatus>('loading')
  const [error, setError] = useState<string | null>(null)
  const [pendingRemoval, setPendingRemoval] = useState<PendingRemoval | null>(null)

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

  /** 倒计时到点：把当前窗口真正从 IndexedDB 删掉。 */
  const commitExpired = useCallback(
    async (expectedId: string) => {
      try {
        await writer.run(async () => {
          const current = state.current
          if (!current.pending || current.pending.entry.id !== expectedId) return
          if (!isExpired(current.pending, Date.now())) return
          const transition = commitRemoval(current)
          await applyTransition(store, transition)
          publish(transition.state)
        })
      } catch (cause) {
        // 删除失败时窗口保留，用户还能再点撤销；错误会显示出来。
        fail(cause)
      }
    },
    [store, writer],
  )

  // 每个窗口配一个定时器；窗口变化或卸载时立刻作废，避免旧定时器误提交新窗口。
  useEffect(() => {
    if (!pendingRemoval) return
    let active = true
    const delay = Math.max(0, pendingRemoval.deadline - Date.now())
    const timer = window.setTimeout(() => {
      if (active) void commitExpired(pendingRemoval.entry.id)
    }, delay)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [pendingRemoval, commitExpired])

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
            const entry = await saveNotificationEntry(store, text, source)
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

  const duplicate = useCallback(
    (id: string) =>
      insert((entries) => {
        const source = entries.find((entry) => entry.id === id)
        return source ? duplicateEntry(source) : null
      }),
    [insert],
  )

  // 编辑和置顶都不改变 createdAt，原位替换即可。回滚时保留期间新增的其他记录。
  function replaceEntry(entry: Entry) {
    const entries = state.current.entries.map((e) => (e.id === entry.id ? entry : e))
    publish({ ...state.current, entries })
  }

  const changeEntry = useCallback(
    (id: string, change: (entry: Entry) => Entry) =>
      writer.run(async () => {
        const current = state.current.entries.find((e) => e.id === id)
        if (!current) return
        const next = change(current)
        replaceEntry(next)
        try {
          await store.put(next)
          if (mounted.current) setError(null)
        } catch (cause) {
          replaceEntry(current)
          fail(cause)
        }
      }),
    [store, writer],
  )

  const update = useCallback(
    (id: string, text: string) => changeEntry(id, (entry) => editEntry(entry, text)),
    [changeEntry],
  )

  const togglePin = useCallback(
    (id: string) => changeEntry(id, toggleEntryPin),
    [changeEntry],
  )

  const renameTag = useCallback(
    (sourceTag: string, targetTag: string) =>
      writer.run(async () => {
        const current = state.current
        const result = renameTagInEntries(current.entries, sourceTag, targetTag)
        publish({ ...current, entries: result.entries })
        try {
          await store.putMany(result.changed)
          if (mounted.current) setError(null)
          return result.preview
        } catch (cause) {
          publish(current)
          fail(cause)
          throw cause
        }
      }),
    [store, writer],
  )

  const changeBatch = useCallback(
    (change: (entries: readonly Entry[]) => BatchCounts & { next: Entry[]; changed: Entry[] }) =>
      writer.run(async () => {
        const current = state.current
        const { next, changed, updatedCount, skippedCount } = change(current.entries)
        if (changed.length > 0) {
          publish({ ...current, entries: next })
          try {
            await store.putMany(changed)
          } catch (cause) {
            publish(current)
            fail(cause)
            throw cause
          }
        }
        if (mounted.current) setError(null)
        return { updatedCount, skippedCount }
      }),
    [store, writer],
  )

  const batchUpdateTag = useCallback(
    (ids: readonly string[], mode: BatchTagMode, rawTag: string) =>
      changeBatch((entries) => {
        const { entries: next, ...result } = batchUpdateTagInEntries(entries, ids, mode, rawTag)
        return { next, ...result }
      }),
    [changeBatch],
  )

  const batchSetPinned = useCallback(
    (ids: readonly string[], pinned: boolean) =>
      changeBatch((entries) => batchSetPinnedInEntries(entries, ids, pinned)),
    [changeBatch],
  )

  const remove = useCallback(
    async (id: string) => {
      try {
        await writer.run(async () => {
          const transition = hideRemoval(state.current, id, Date.now())
          // 二次删除：上一条在这里真正落库删除；新的一条写墓碑。
          await applyTransition(store, transition)
          publish(transition.state)
        })
      } catch (cause) {
        fail(cause)
        await reload()
      }
    },
    [store, writer, reload],
  )

  const undoRemove = useCallback(async () => {
    try {
      await writer.run(async () => {
        const transition = undoRemoval(state.current, Date.now())
        await applyTransition(store, transition)
        publish(transition.state)
      })
    } catch (cause) {
      fail(cause)
    }
  }, [store, writer])

  const clearAll = useCallback(
    () => writer.run(async () => {
      const current = state.current
      publish({ entries: [], pending: null })
      try {
        await store.clear()
      } catch (cause) {
        publish(current)
        fail(cause)
      }
    }),
    [store, writer],
  )

  // 菜单里的 entries 不含墓碑。预览也排在先前的写任务之后，读取最新的撤销窗口。
  const previewBackup = useCallback(
    (text: string) =>
      writer.run(() => readBackupPreview(store, text, state.current.pending?.entry.id ?? null)),
    [store, writer],
  )

  const importBackup = useCallback(
    (parsed: ParsedBackup) =>
      writer.run(async () => {
        const summary = await applyParsedBackup(store, parsed, state.current.pending?.entry.id ?? null)
        await refreshFromStore()
        return summary
      }),
    [store, writer, refreshFromStore],
  )

  const undoImport = useCallback(
    (token: ImportUndoToken) =>
      writer.run(async () => {
        const result = await undoBackup(store, token, state.current.pending?.entry.id ?? null)
        if (result) await refreshFromStore()
        return result
      }),
    [store, writer, refreshFromStore],
  )

  return useMemo(
    () => ({
      entries,
      status,
      error,
      add,
      duplicate,
      update,
      togglePin,
      renameTag,
      batchUpdateTag,
      batchSetPinned,
      remove,
      undoRemove,
      pendingRemoval,
      clearAll,
      previewBackup,
      importBackup,
      undoImport,
      reload,
    }),
    [
      entries,
      status,
      error,
      add,
      duplicate,
      update,
      togglePin,
      renameTag,
      batchUpdateTag,
      batchSetPinned,
      remove,
      undoRemove,
      pendingRemoval,
      clearAll,
      previewBackup,
      importBackup,
      undoImport,
      reload,
    ],
  )
}
