import { sortNewestFirst } from './entries'
import { storedDayNote } from './dayNotes'
import { storedFilterPreset, type FilterPreset } from './filterPresets'
import { storedSnippet, type Snippet } from './snippets'
import type { DayNote, Entry } from './types'

/**
 * JSON 备份恢复。全是纯函数：不碰 DOM、不碰存储，外部 JSON 一律先当 unknown
 * 再逐字段收窄，绝不把解析结果直接当成 Entry 用。
 */

export interface ParsedBackup {
  /** 校验通过的条目，不含本机的待删除标记。 */
  entries: Entry[]
  /** 字段不合法、被跳过的条目数。 */
  invalid: number
  /** 仅备份带片段数组时提供，空数组也保留。 */
  snippets?: Snippet[]
  snippetsInvalid?: number
  filterPresets?: FilterPreset[]
  filterPresetsInvalid?: number
  dayNotes?: DayNote[]
  dayNotesInvalid?: number
}

export interface MergeResult {
  /** 合并后的完整列表，按 createdAt 从新到旧。 */
  merged: Entry[]
  /** 新增的 id 数。 */
  added: number
  /** 被备份里较新的版本替换掉的 id 数。 */
  updated: number
  /** 没能应用的备份条目数：同 id 不比现有新，或备份内部重复时落败的那些。 */
  skipped: number
  /** 备份中胜出的 id → true 表示原本就存在（updated），false 表示新增。 */
  winners: ReadonlyMap<string, boolean>
}

/** 给 UI 看的一句话结果，skipped 含坏条目、没赢过现有记录的条目、被排除的 id。 */
export interface ImportSummary {
  added: number
  updated: number
  skipped: number
}

/** 2000-01-01T00:00:00Z。更早的 epoch ms 多半是秒级时间戳或脏数据。 */
const MIN_TIMESTAMP = 946684800000
/** 换机 / 时钟不准时，容忍备份里有一天以内的未来时间。 */
const CLOCK_SKEW_MS = 24 * 60 * 60 * 1000

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function brief(value: unknown): string {
  if (value === undefined) return '缺少'
  if (value === null) return 'null'
  if (Array.isArray(value)) return '数组'
  if (typeof value === 'object') return '对象'
  return JSON.stringify(value) ?? String(value)
}

function isTimestamp(value: unknown, now: number): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    Number.isInteger(value) &&
    value >= MIN_TIMESTAMP &&
    value <= now + CLOCK_SKEW_MS
  )
}

function toEntry(raw: unknown, now: number): Entry | null {
  if (!isObject(raw)) return null
  const { id, text, tags, createdAt, updatedAt } = raw
  if (typeof id !== 'string' || id.trim() === '') return null
  if (typeof text !== 'string') return null
  if (!Array.isArray(tags)) return null
  const tagList: string[] = []
  for (const tag of tags) {
    if (typeof tag !== 'string') return null
    tagList.push(tag)
  }
  if (!isTimestamp(createdAt, now) || !isTimestamp(updatedAt, now)) return null
  if (updatedAt < createdAt) return null
  // 逐字段恢复，避免把 deleteAfter 等本机状态带回来。
  const entry: Entry = { id, text, tags: tagList, createdAt, updatedAt }
  if (raw.pinned === true) entry.pinned = true
  return entry
}

/** 解析并校验 `{ version: 1, entries: [...] }`；坏条目跳过，整体结构不对则抛错。 */
export function parseBackup(json: string, now = Date.now()): ParsedBackup {
  let data: unknown
  try {
    data = JSON.parse(json) as unknown
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : String(cause)
    throw new Error(`JSON 解析失败：${detail}`)
  }
  if (!isObject(data)) throw new Error('备份格式不对：顶层应该是一个对象')
  if (data.version !== 1) {
    throw new Error(`备份格式不对：version 必须是 1（文件里是 ${brief(data.version)}）`)
  }
  if (!Array.isArray(data.entries)) {
    throw new Error(`备份格式不对：entries 应该是数组（文件里是 ${brief(data.entries)}）`)
  }

  const entries: Entry[] = []
  let invalid = 0
  for (const raw of data.entries as unknown[]) {
    const entry = toEntry(raw, now)
    if (entry) entries.push(entry)
    else invalid++
  }
  // 保留全部有效项，重复和容量限制留到合并时按本机数据判断。
  const parsed: ParsedBackup = { entries, invalid }
  if (Array.isArray(data.snippets)) {
    parsed.snippets = data.snippets.map(storedSnippet).filter((item) => item !== null)
    parsed.snippetsInvalid = data.snippets.length - parsed.snippets.length
  }
  if (Array.isArray(data.filterPresets)) {
    parsed.filterPresets = data.filterPresets.map(storedFilterPreset).filter((item) => item !== null)
    parsed.filterPresetsInvalid = data.filterPresets.length - parsed.filterPresets.length
  }
  if (Array.isArray(data.dayNotes)) {
    parsed.dayNotes = data.dayNotes.map(storedDayNote).filter((item) => item !== null)
    parsed.dayNotesInvalid = data.dayNotes.length - parsed.dayNotes.length
  }
  return parsed
}

/** 同一 id 取更新时间最晚的版本。时间相同时保留先出现的条目。 */
export function latestEntriesById(entries: readonly Entry[]): Map<string, Entry> {
  const byId = new Map<string, Entry>()
  for (const entry of entries) {
    const prev = byId.get(entry.id)
    if (!prev || entry.updatedAt > prev.updatedAt) byId.set(entry.id, entry)
  }
  return byId
}

/**
 * 按 id 去重合并；同 id 保留 updatedAt 较新的那条（相等时保留现有，避免无谓写库）。
 * 胜出的现有条目保持原对象引用，调用方可以据此只写回真正变化的记录。
 */
export function mergeEntries(existing: readonly Entry[], incoming: readonly Entry[]): MergeResult {
  const byId = latestEntriesById(existing)
  const existingIds = new Set(byId.keys())

  // 恒等式：added + updated + skipped === incoming.length。
  // 每个 id 只记一次新增或更新；同一 id 的其余备份行都算 skipped，
  // 但它们仍然参与比较——同一次导入里后出现的新版本应该胜出。
  const counted = new Set<string>()
  const winners = new Map<string, boolean>()
  let added = 0
  let updated = 0
  let skipped = 0
  for (const entry of incoming) {
    const prev = byId.get(entry.id)
    if (prev && entry.updatedAt <= prev.updatedAt) {
      skipped++
      continue
    }
    byId.set(entry.id, entry)
    if (counted.has(entry.id)) {
      skipped++
      continue
    }
    counted.add(entry.id)
    const existed = existingIds.has(entry.id)
    winners.set(entry.id, existed)
    if (existed) updated++
    else added++
  }
  return { merged: sortNewestFirst([...byId.values()]), added, updated, skipped, winners }
}

/**
 * 把解析和合并的两组计数合成 UI 要的三个数。
 * `ignored` 是调用方合并之后主动排除的 id（例如正在撤销的删除记录）：
 * 它们没写进库，要从 added/updated 挪到 skipped，别让用户以为恢复成功了。
 */
export function importSummary(
  parsed: ParsedBackup,
  merged: MergeResult,
  ignored: ReadonlySet<string> = new Set<string>(),
): ImportSummary {
  let added = merged.added
  let updated = merged.updated
  let skipped = merged.skipped + parsed.invalid
  for (const [id, existed] of merged.winners) {
    if (ignored.has(id)) {
      if (existed) updated--
      else added--
      skipped++
    }
  }
  return { added, updated, skipped }
}
