import {
  EMPTY_FILTERS,
  hasActiveFilters,
  searchFiltersAfterRename,
  selectedSearchTags,
  type SearchFilters,
} from './search'
import { sameStoredValue } from './storedValue'
import { describeSearchConditions } from './summary'
import type { TagRenamePreview } from './tagManage'
import { isValidDayRange } from './time'

export interface FilterPreset {
  id: string
  name: string
  filter: SearchFilters
}

export interface DeletedFilterPreset {
  preset: FilterPreset
  index: number
}

export interface UpdatedFilterPreset {
  before: FilterPreset
  after: FilterPreset
}

export type FilterPresetMoveDirection = 'up' | 'down'

export type FilterPresetError =
  | 'empty-name'
  | 'empty-filter'
  | 'invalid-range'
  | 'limit-reached'
  | 'duplicate-name'
  | 'duplicate-filter'
  | 'unchanged-filter'
  | 'update-conflict'
  | 'undo-update-conflict'
  | 'restore-limit-reached'
  | 'restore-duplicate'
  | 'not-found'
  | 'storage-failed'

export interface FilterPresetMutationResult {
  ok: boolean
  presets: FilterPreset[]
  preset?: FilterPreset
  deleted?: DeletedFilterPreset
  renamed?: UpdatedFilterPreset
  updated?: UpdatedFilterPreset
  error?: FilterPresetError
}

export interface FilterPresetMutationOptions {
  makeId?: () => string
}

export const MAX_FILTER_PRESETS = 20
export const MAX_FILTER_PRESET_NAME_LENGTH = 24

export function normalizeFilterPresetQuery(query: string): string {
  return query.trim().toLowerCase()
}

export function filterFilterPresets(presets: readonly FilterPreset[], query: string): FilterPreset[] {
  const normalizedQuery = normalizeFilterPresetQuery(query)
  if (!normalizedQuery) return [...presets]
  return presets.filter(({ name, filter }) =>
    name.toLowerCase().includes(normalizedQuery) ||
    (describeSearchConditions(filter) ?? '无筛选条件').toLowerCase().includes(normalizedQuery),
  )
}

const DATE_RANGES = new Set<SearchFilters['dateRange']>([
  'all', 'today', 'yesterday', 'recent7', 'lastWeek', 'thisWeek', 'thisMonth', 'lastMonth', 'thisYear', 'lastYear',
])

function defaultId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

function failure(presets: readonly FilterPreset[], error: FilterPresetError): FilterPresetMutationResult {
  return { ok: false, presets: [...presets], error }
}

function truncateName(name: string): string {
  if (name.length <= MAX_FILTER_PRESET_NAME_LENGTH) return name
  return `${name.slice(0, MAX_FILTER_PRESET_NAME_LENGTH - 1)}…`
}

function normalizePresetName(name: string): string {
  return typeof name === 'string' ? truncateName(name.trim()) : ''
}

function hasPresetName(presets: readonly FilterPreset[], normalizedName: string, exceptIndex?: number): boolean {
  return presets.some((preset, index) => index !== exceptIndex && normalizePresetName(preset.name) === normalizedName)
}

function normalizedTags(filter: Partial<SearchFilters>): string[] {
  const rawTags = Array.isArray(filter.tags)
    ? filter.tags
    : filter.tag == null
      ? []
      : [filter.tag]
  const cleaned = rawTags
    .filter((tag): tag is string => typeof tag === 'string')
    .map((tag) => tag.trim())
  return selectedSearchTags({ tags: cleaned })
}

/** 将搜索筛选转换成可保存、可比较的稳定形状。 */
export function normalizeSearchFilter(filter: Partial<SearchFilters> | undefined): SearchFilters {
  const source = filter ?? {}
  const tags = source.untaggedOnly === true ? [] : normalizedTags(source)
  const dateRange = DATE_RANGES.has(source.dateRange) ? source.dateRange : 'all'
  const normalized: SearchFilters = {
    ...EMPTY_FILTERS,
    query: typeof source.query === 'string' ? source.query.trim() : '',
    excludeQuery: typeof source.excludeQuery === 'string' ? source.excludeQuery.trim() : '',
    tags,
    tag: tags[0] ?? null,
    tagMatchMode: tags.length >= 2 && source.tagMatchMode === 'all' ? 'all' : 'any',
    dateRange,
  }
  if (isValidDayRange(source.customRange)) {
    const { start, end } = source.customRange
    normalized.customRange = { start, end }
    normalized.dateRange = 'all'
  } else if (typeof source.dayKey === 'string') {
    normalized.dayKey = source.dayKey
  }
  if (source.pinnedOnly === true) normalized.pinnedOnly = true
  if (source.untaggedOnly === true) normalized.untaggedOnly = true

  // 不保存 EMPTY_FILTERS 里的未启用可选字段。
  if (!normalized.excludeQuery) delete normalized.excludeQuery
  if (!normalized.pinnedOnly) delete normalized.pinnedOnly
  if (!normalized.untaggedOnly) delete normalized.untaggedOnly
  return normalized
}

export function normalizeFilterPreset(preset: FilterPreset): FilterPreset {
  return {
    id: preset.id,
    name: normalizePresetName(preset.name),
    filter: normalizeSearchFilter(preset.filter),
  }
}

/** 应用预设时返回完整规范化筛选，避免沿用当前筛选的可选字段。 */
export function presetToFilters(preset: FilterPreset): SearchFilters {
  return normalizeSearchFilter(preset.filter)
}

function effectiveTags(filter: SearchFilters): string[] {
  return [...new Set(normalizedTags(filter))]
}

export function areSearchFiltersEqual(left: SearchFilters, right: SearchFilters): boolean {
  // 尚未填完的区间也属于自选日期，不能高亮只含其他条件的预设。
  if (left.customRange?.start !== right.customRange?.start || left.customRange?.end !== right.customRange?.end) {
    return false
  }
  const a = normalizeSearchFilter(left)
  const b = normalizeSearchFilter(right)
  const aTags = effectiveTags(a)
  const bTags = effectiveTags(b)
  if (a.query !== b.query || a.excludeQuery !== b.excludeQuery) return false
  if (a.dateRange !== b.dateRange || a.dayKey !== b.dayKey) return false
  if (a.pinnedOnly === true !== (b.pinnedOnly === true)) return false
  if (a.untaggedOnly === true !== (b.untaggedOnly === true)) return false
  if (aTags.length !== bTags.length || aTags.some((tag) => !bTags.includes(tag))) return false
  const aMode = aTags.length >= 2 ? a.tagMatchMode : 'any'
  const bMode = bTags.length >= 2 ? b.tagMatchMode : 'any'
  return aMode === bMode
}

function hasSamePreset(presets: readonly FilterPreset[], filter: SearchFilters, exceptId?: string): boolean {
  return presets.some((preset) => preset.id !== exceptId && areSearchFiltersEqual(preset.filter, filter))
}

function filterForSave(filter: SearchFilters): SearchFilters | 'invalid-range' | 'empty-filter' {
  const normalized = normalizeSearchFilter(filter)
  if (filter.customRange !== undefined && !normalized.customRange) return 'invalid-range'
  return hasActiveFilters(normalized) ? normalized : 'empty-filter'
}

/** 预览和撤销保留原字段，包括填写中的日期和旧筛选省略的可选项。 */
export function snapshotSearchFilter(filter: SearchFilters): SearchFilters {
  const copy = { ...filter }
  if (filter.tags) copy.tags = [...filter.tags]
  if (filter.customRange) copy.customRange = { ...filter.customRange }
  return copy
}

export function snapshotFilterPreset({ id, name, filter }: FilterPreset): FilterPreset {
  return { id, name, filter: snapshotSearchFilter(filter) }
}

/** 比较单项完整的存储版本，包含标签顺序，但与它在列表中的位置无关。 */
export function matchesFilterPresetSnapshot(current: FilterPreset | undefined, original: FilterPreset): boolean {
  return !!current && serializeFilterPresets([current]) === serializeFilterPresets([original])
}

export function createFilterPreset(
  presets: readonly FilterPreset[],
  name: string,
  filter: SearchFilters,
  options: FilterPresetMutationOptions = {},
): FilterPresetMutationResult {
  const normalizedName = normalizePresetName(name)
  if (!normalizedName) return failure(presets, 'empty-name')
  const normalizedFilter = filterForSave(filter)
  if (typeof normalizedFilter === 'string') return failure(presets, normalizedFilter)
  if (presets.length >= MAX_FILTER_PRESETS) return failure(presets, 'limit-reached')
  if (hasPresetName(presets, normalizedName)) return failure(presets, 'duplicate-name')
  if (hasSamePreset(presets, normalizedFilter)) return failure(presets, 'duplicate-filter')

  const preset: FilterPreset = {
    id: (options.makeId ?? defaultId)(),
    name: normalizedName,
    filter: normalizedFilter,
  }
  return { ok: true, presets: [...presets, preset], preset }
}

function replacePresetFilter(
  presets: readonly FilterPreset[],
  expected: FilterPreset,
  filter: SearchFilters,
  action: 'update' | 'undo',
): FilterPresetMutationResult {
  const index = presets.findIndex((item) => item.id === expected.id)
  const current = presets[index]
  if (!current) return failure(presets, 'not-found')
  if (!matchesFilterPresetSnapshot(current, expected)) {
    return failure(presets, action === 'update' ? 'update-conflict' : 'undo-update-conflict')
  }

  const normalized = filterForSave(filter)
  if (typeof normalized === 'string') return failure(presets, normalized)
  if (areSearchFiltersEqual(current.filter, normalized)) return failure(presets, 'unchanged-filter')
  if (hasSamePreset(presets, normalized, current.id)) {
    return failure(presets, action === 'update' ? 'duplicate-filter' : 'restore-duplicate')
  }

  const preset = { ...current, filter: action === 'undo' ? snapshotSearchFilter(filter) : normalized }
  const next = [...presets]
  next[index] = preset
  if (action === 'undo') return { ok: true, presets: next, preset }
  const updated = { before: snapshotFilterPreset(current), after: snapshotFilterPreset(preset) }
  return { ok: true, presets: next, preset, updated }
}

export function updateFilterPreset(
  presets: readonly FilterPreset[],
  original: FilterPreset,
  filter: SearchFilters,
): FilterPresetMutationResult {
  return replacePresetFilter(presets, original, filter, 'update')
}

export function undoFilterPresetUpdate(
  presets: readonly FilterPreset[],
  { before, after }: UpdatedFilterPreset,
): FilterPresetMutationResult {
  if (before.id !== after.id || before.name !== after.name) return failure(presets, 'undo-update-conflict')
  return replacePresetFilter(presets, after, before.filter, 'undo')
}

export function renameFilterPreset(
  presets: readonly FilterPreset[],
  id: string,
  name: string,
  original?: FilterPreset,
): FilterPresetMutationResult {
  const index = presets.findIndex((preset) => preset.id === id)
  const current = presets[index]
  if (original && !matchesFilterPresetSnapshot(current, original)) return failure(presets, 'update-conflict')
  if (!current) return failure(presets, 'not-found')
  const normalizedName = normalizePresetName(name)
  if (!normalizedName) return failure(presets, 'empty-name')
  if (hasPresetName(presets, normalizedName, index)) return failure(presets, 'duplicate-name')
  if (current.name === normalizedName) return { ok: true, presets: [...presets], preset: current }
  const preset = { ...current, name: normalizedName }
  const next = [...presets]
  next[index] = preset
  const renamed = { before: snapshotFilterPreset(current), after: snapshotFilterPreset(preset) }
  return { ok: true, presets: next, preset, renamed }
}

export function undoFilterPresetRename(
  presets: readonly FilterPreset[],
  { before, after }: UpdatedFilterPreset,
): FilterPresetMutationResult {
  const name = normalizePresetName(before.name)
  const index = presets.findIndex((item) => item.id === after.id)
  const current = presets[index]
  // 改名不改变条件。直接核对原始字段，避免规范化补齐或丢弃字段后误判为相同。
  if (!current || !name || name === normalizePresetName(after.name) ||
    !sameStoredValue(before, { ...after, name: before.name }) || !sameStoredValue(current, after)) {
    return failure(presets, 'undo-update-conflict')
  }
  if (hasPresetName(presets, name, index)) return failure(presets, 'restore-duplicate')

  const preset = { ...current, name }
  const next = [...presets]
  next[index] = preset
  return { ok: true, presets: next, preset }
}

export function deleteFilterPreset(
  presets: readonly FilterPreset[],
  id: string,
): FilterPresetMutationResult {
  if (!presets.some((preset) => preset.id === id)) return { ok: true, presets: [...presets] }
  return { ok: true, presets: presets.filter((preset) => preset.id !== id) }
}

/** 在最新列表中插回删除时的版本，保留其他筛选的内容和相对顺序。 */
export function restoreFilterPreset(
  presets: readonly FilterPreset[],
  { preset, index }: DeletedFilterPreset,
): FilterPresetMutationResult {
  if (presets.length >= MAX_FILTER_PRESETS) return failure(presets, 'restore-limit-reached')
  const name = preset.name.trim()
  if (presets.some((item) => item.id === preset.id || item.name.trim() === name) ||
    hasSamePreset(presets, preset.filter)) {
    return failure(presets, 'restore-duplicate')
  }

  const next = [...presets]
  next.splice(Math.max(0, Math.min(index, next.length)), 0, preset)
  return { ok: true, presets: next, preset }
}

export function moveFilterPreset(
  presets: readonly FilterPreset[],
  id: string,
  direction: FilterPresetMoveDirection,
): FilterPreset[] {
  const index = presets.findIndex((preset) => preset.id === id)
  const target = index + (direction === 'up' ? -1 : 1)
  const current = presets[index]
  const neighbor = presets[target]
  if ((direction !== 'up' && direction !== 'down') || !current || !neighbor) return presets as FilterPreset[]

  const next = [...presets]
  next[index] = neighbor
  next[target] = current
  return next
}

function renamePlan(oldTag: string, newTag: string): TagRenamePreview {
  return { kind: oldTag === newTag ? 'rename' : 'merge', sourceTag: oldTag, targetTag: newTag, affectedCount: 1 }
}

function syncWithPlan(presets: readonly FilterPreset[], plan: TagRenamePreview | { error: string }): FilterPreset[] {
  if ('error' in plan || plan.affectedCount === 0) return presets as FilterPreset[]

  let changed = false
  const updated = presets.map((preset) => {
    const filter = searchFiltersAfterRename(preset.filter, plan)
    if (filter === preset.filter) return preset
    changed = true
    return normalizeFilterPreset({ ...preset, filter })
  })
  if (!changed) return presets as FilterPreset[]

  const result: FilterPreset[] = []
  for (const preset of updated) {
    if (result.some((existing) => areSearchFiltersEqual(existing.filter, preset.filter))) continue
    result.push(preset)
  }
  return result
}

export function syncFilterPresetsOnTagRename(
  presets: readonly FilterPreset[],
  oldTag: string,
  newTag: string,
): FilterPreset[]
export function syncFilterPresetsOnTagRename(
  presets: readonly FilterPreset[],
  plan: TagRenamePreview | { error: string },
): FilterPreset[]
export function syncFilterPresetsOnTagRename(
  presets: readonly FilterPreset[],
  oldTagOrPlan: string | TagRenamePreview | { error: string },
  newTag?: string,
): FilterPreset[] {
  const plan = typeof oldTagOrPlan === 'string'
    ? renamePlan(oldTagOrPlan, newTag ?? oldTagOrPlan)
    : oldTagOrPlan
  return syncWithPlan(presets, plan)
}

export const syncFilterPresetsAfterTagRename = syncFilterPresetsOnTagRename

export function isPresetActive(preset: FilterPreset, currentFilter: SearchFilters): boolean {
  return areSearchFiltersEqual(preset.filter, currentFilter)
}

export function storedFilterPreset(value: unknown): FilterPreset | null {
  if (!value || typeof value !== 'object') return null
  const item = value as Partial<FilterPreset>
  if (typeof item.id !== 'string' || !item.id || typeof item.name !== 'string') return null
  if (!item.filter || typeof item.filter !== 'object') return null
  const preset = normalizeFilterPreset({ id: item.id, name: item.name, filter: item.filter })
  if (!preset.name || !hasActiveFilters(preset.filter)) return null
  return preset
}

export function parseFilterPresetList(value: readonly unknown[]): FilterPreset[] {
  const result: FilterPreset[] = []
  const ids = new Set<string>()
  for (const item of value) {
    const preset = storedFilterPreset(item)
    if (!preset || ids.has(preset.id)) continue
    result.push(preset)
    ids.add(preset.id)
    if (result.length >= MAX_FILTER_PRESETS) break
  }
  return result
}

/** 缺少存储值表示还没有预设，已有值损坏时返回 null。 */
export function tryParseFilterPresets(raw: string | null | undefined): FilterPreset[] | null {
  if (raw == null) return []
  try {
    const value: unknown = JSON.parse(raw)
    return Array.isArray(value) ? parseFilterPresetList(value) : null
  } catch {
    return null
  }
}

export function parseFilterPresets(raw: string | null | undefined): FilterPreset[] {
  return tryParseFilterPresets(raw) ?? []
}

export function filterPresetFields({ id, name, filter }: FilterPreset): FilterPreset {
  return { id, name, filter: normalizeSearchFilter(filter) }
}

export function serializeFilterPresets(presets: readonly FilterPreset[]): string {
  return JSON.stringify(presets.map(filterPresetFields))
}

/** 两边均已规范化。本机顺序不变，按备份顺序追加，冲突或已满时跳过。 */
export function mergeFilterPresets(existing: readonly FilterPreset[], incoming: readonly FilterPreset[]) {
  const merged = [...existing]
  // 同 id 只处理备份中的第一条有效项，即使它与本机冲突。
  const seen = new Set<string>()
  let unchanged = 0
  for (const preset of incoming) {
    if (merged.length >= MAX_FILTER_PRESETS) break
    if (seen.has(preset.id)) continue
    seen.add(preset.id)

    const local = existing.find((item) => item.id === preset.id)
    if (local) {
      if (local.name === preset.name && areSearchFiltersEqual(local.filter, preset.filter)) unchanged++
      continue
    }
    if (merged.some((item) => item.name === preset.name)) continue
    if (hasSamePreset(merged, preset.filter)) continue
    merged.push(preset)
  }
  const added = merged.length - existing.length
  return { merged, added, unchanged, skipped: incoming.length - added - unchanged }
}
