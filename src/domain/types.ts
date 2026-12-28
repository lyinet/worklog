/** A single piece of work, captured in one line and stored forever. */
export interface Entry {
  id: string
  /** Raw text as typed, including inline `#tags`. */
  text: string
  /** Lower-cased tags derived from `text` at write time. */
  tags: string[]
  /** Epoch milliseconds, local wall-clock moment of capture. */
  createdAt: number
  /** Epoch milliseconds, last edit or pin change. */
  updatedAt: number
  /** 仅 true 表示置顶，旧记录默认未置顶。 */
  pinned?: boolean
  /**
   * 待删除标记的到期时间。存在时记录仍在库里、只是从列表隐藏；
   * 撤销时去掉这个字段，到点才真正 delete。见 domain/removal.ts。
   */
  deleteAfter?: number
}

/** Input for creating an entry; storage fills in id/timestamps/tags. */
export interface EntryDraft {
  text: string
  createdAt?: number
}

export interface DayNote {
  day: string
  text: string
  updatedAt: number
}

export type DayNoteLineFilter = 'all' | 'single' | 'multi'

export interface DayNoteDiff {
  added: number
  updated: number
  unchanged: number
  duplicates: number
  invalid: number
}

export interface SnippetDiff {
  added: number
  updated: number
  unchanged: number
  /** 备份内重复 id、正文冲突或超过容量的片段数。 */
  skipped: number
  invalid: number
}

export interface FilterPresetDiff {
  added: number
  unchanged: number
  skipped: number
  invalid: number
}

/** 预览按 id 计数，坏条目和同 id 多出的备份行另计。 */
export interface BackupDiff {
  /** 本机没有，导入时新增。 */
  added: number
  /** 备份的 updatedAt 严格更晚，覆盖本机版本。 */
  updated: number
  /** 备份不比本机新（含时间相等），保留本机版本。 */
  unchanged: number
  /** 未出现在有效备份里的本机可见记录，导入不影响它们。 */
  localOnly: number
  /** 备份中命中墓碑或待撤销删除的 id，无论新旧都不会恢复。 */
  blocked: number
  invalid: number
  duplicates: number
  /** 与导入结果一致，等于 unchanged + blocked + invalid + duplicates。 */
  skipped: number
  addedSamples: Entry[]
  updatedSamples: { local: Entry; incoming: Entry }[]
  /** 缺省表示备份没有片段数组，null 表示本机片段读取失败。 */
  snippets?: SnippetDiff | null
  /** 缺省表示备份没有常用筛选数组，null 表示本机常用筛选读取失败。 */
  filterPresets?: FilterPresetDiff | null
  /** 缺省表示备份没有每日备注数组，null 表示本机备注读取失败。 */
  dayNotes?: DayNoteDiff | null
}

/** 本地日历日 YYYY-MM-DD，包含起止两天。 */
export interface DayRange {
  start: string
  end: string
}

export type ReviewOrder = 'newest' | 'oldest'

export type DayGroup<T> = {
  /** Local calendar day, `YYYY-MM-DD`. */
  key: string
  /** Human label, e.g. `10月8日 周三`. */
  label: string
  /** Relative label when applicable: 今天 / 昨天. */
  relative: string | null
  entries: T[]
}
