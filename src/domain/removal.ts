import { sortNewestFirst } from './entries'
import type { Entry } from './types'

/** 删除后还能撤销的窗口长度。 */
export const REMOVAL_WINDOW_MS = 5000

export interface PendingRemoval {
  /** 原样保留整条记录：撤销时 id、时间戳、标签都不重新生成。 */
  entry: Entry
  /** 窗口截止的绝对时间（epoch ms）。 */
  deadline: number
}

/** 一个窗口内的记录共用截止时间，entry 保留首条供原单条接口使用。 */
export interface RemovalWindow extends PendingRemoval {
  entries: readonly Entry[]
}

/** 导入与撤回也接受旧的单个待删除 id。 */
export type PendingIds = string | readonly string[] | null

export function pendingIdSet(ids: PendingIds): Set<string> {
  return new Set(typeof ids === 'string' ? [ids] : ids)
}

export interface RemovalState {
  /** 当前可见条目，不含待删除记录。 */
  entries: Entry[]
  pending: RemovalWindow | null
}

/** 需要对持久层执行的操作。纯逻辑只产出指令，由 useEntries 落地。 */
export interface RemovalEffects {
  /** 真正从 IndexedDB 删掉的 id。 */
  commitIds: string[]
  /** 撤销时写回（put）的原始条目。 */
  restoreEntries: Entry[]
  /** 窗口期内写进库里的「删除意图」副本，关掉网页也不丢。 */
  markEntries: Entry[]
}

export interface RemovalTransition {
  state: RemovalState
  effects: RemovalEffects
  /** 已确认删除、但 store.delete 尚未落盘的写前日志，重开时补删。 */
  committedTombstones: PendingRemoval[]
}

/** 每个提交的 id 都有一条过期墓碑，重开时可补删。 */
function transition(state: RemovalState, committed: readonly Entry[] = []): RemovalTransition {
  return {
    state,
    effects: { commitIds: committed.map(e => e.id), restoreEntries: [], markEntries: [] },
    committedTombstones: committed.map(entry => ({ entry, deadline: 0 })),
  }
}

export function initialRemovalState(entries: readonly Entry[]): RemovalState {
  return { entries: sortNewestFirst(entries), pending: null }
}

/**
 * 从库里读回墓碑。删除意图直接写在条目副本的 `deleteAfter` 字段上，
 * 和记录本身共用一个 IndexedDB store，不另开 localStorage：
 * 关掉网页时数据和删除意图一起落盘，不会只剩一半。
 */
export function tombstonesFrom(all: readonly Entry[]): PendingRemoval[] {
  return all
    .filter((e): e is Entry & { deleteAfter: number } => e.deleteAfter !== undefined)
    .map((e) => ({ entry: e, deadline: e.deleteAfter }))
    .sort((a, b) => a.deadline - b.deadline)
}

/** 可见列表：库里全部记录，去掉所有带删除标记的副本。 */
export function visibleEntriesOf(all: readonly Entry[]): Entry[] {
  return sortNewestFirst(all.filter((e) => e.deleteAfter === undefined))
}

/** 库里的条目还带着删除标记 → 去掉标记，恢复成普通记录。 */
export function unmark(entry: Entry): Entry {
  if (entry.deleteAfter === undefined) return entry // 普通条目保持原对象引用
  const { deleteAfter: _ignored, ...plain } = entry
  return plain
}

export function remainingMs(pending: PendingRemoval, now: number): number {
  return Math.max(0, pending.deadline - now)
}

export function isExpired(pending: PendingRemoval, now: number): boolean {
  return now >= pending.deadline
}

export function hideRemoval(state: RemovalState, id: string, now: number): RemovalTransition {
  return hideRemovals(state, [id], now)
}

/** 只隐藏命中的可见记录。空操作保留上一窗口的撤销机会。 */
export function hideRemovals(state: RemovalState, ids: readonly string[], now: number): RemovalTransition {
  const selected = new Set(ids)
  const entries = state.entries.filter(e => selected.has(e.id))
  const first = entries[0]
  if (!first) return transition(state)

  const deadline = now + REMOVAL_WINDOW_MS
  const next = transition({
    entries: state.entries.filter(e => !selected.has(e.id)),
    pending: { entry: first, entries, deadline },
  }, state.pending?.entries)
  next.effects.markEntries = entries.map(entry => ({ ...entry, deleteAfter: deadline }))
  return next
}

/** 窗口内整批原样恢复，超时则整批提交。 */
export function undoRemoval(state: RemovalState, now: number): RemovalTransition {
  const pending = state.pending
  if (!pending || isExpired(pending, now)) return commitRemoval(state)

  const restored = pending.entries.map(unmark)
  const next = transition({ entries: sortNewestFirst([...state.entries, ...restored]), pending: null })
  next.effects.restoreEntries = restored
  return next
}

export function commitRemoval(state: RemovalState): RemovalTransition {
  if (!state.pending) return transition(state)
  return transition({ ...state, pending: null }, state.pending.entries)
}

/** 同一批的墓碑共享 deadline。只保留最晚的未过期窗口，其他记录全部补删。 */
export function reconcileRemovals(
  all: readonly Entry[],
  tombstones: readonly PendingRemoval[],
  now: number,
): RemovalTransition {
  let deadline = now
  for (const t of tombstones) deadline = Math.max(deadline, t.deadline)

  const kept: Entry[] = []
  const committed: Entry[] = []
  for (const t of tombstones) {
    if (deadline > now && t.deadline === deadline) kept.push(t.entry)
    else committed.push(t.entry)
  }
  const pending = kept[0] ? { entry: kept[0], entries: kept, deadline } : null
  return transition({ entries: visibleEntriesOf(all), pending }, committed)
}
