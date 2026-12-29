import {
  filterPresetFields,
  parseFilterPresetList,
  serializeFilterPresets,
  tryParseFilterPresets,
  type FilterPreset,
} from '../domain/filterPresets'

export const FILTER_PRESETS_STORAGE_KEY = 'worklog.filterPresets.v1'

export interface FilterPresetStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

function browserStorage(): FilterPresetStorage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage
  } catch {
    return undefined
  }
}

function readFilterPresets<T>(
  parse: (raw: string | null) => T | null,
  storage: FilterPresetStorage | undefined = browserStorage(),
): T | null {
  if (!storage) return null
  try {
    return parse(storage.getItem(FILTER_PRESETS_STORAGE_KEY))
  } catch {
    return null
  }
}

export function tryLoadFilterPresets(storage?: FilterPresetStorage): FilterPreset[] | null {
  return readFilterPresets(tryParseFilterPresets, storage)
}

/** 撤回前保留原始字段和顺序，避免规范化、去重或过滤坏项掩盖后续修改。 */
export function tryLoadRawFilterPresets(storage?: FilterPresetStorage): unknown[] | null {
  return readFilterPresets((raw) => {
    if (raw === null) return []
    const list: unknown = JSON.parse(raw)
    return Array.isArray(list) ? list : null
  }, storage)
}

/** 旧数据可以补齐默认字段，原有字段值、数组长度和顺序都必须保留。 */
function preservesStoredFields(raw: unknown, saved: unknown): boolean {
  if (raw === saved) return true
  if (Array.isArray(raw)) {
    return Array.isArray(saved) && raw.length === saved.length &&
      raw.every((item, index) => preservesStoredFields(item, saved[index]))
  }
  if (!raw || typeof raw !== 'object' || !saved || typeof saved !== 'object' || Array.isArray(saved)) return false
  return Object.entries(raw).every(([key, value]) => Object.hasOwn(saved, key) &&
    preservesStoredFields(value, (saved as Record<string, unknown>)[key]))
}

export function tryLoadFilterPresetsForUpdate(storage?: FilterPresetStorage): FilterPreset[] | null {
  const raw = tryLoadRawFilterPresets(storage)
  if (!raw) return null
  const presets = parseFilterPresetList(raw)
  return preservesStoredFields(raw, presets.map(filterPresetFields)) ? presets : null
}

export function loadFilterPresets(storage?: FilterPresetStorage): FilterPreset[] {
  return tryLoadFilterPresets(storage) ?? []
}

export function saveFilterPresets(
  presets: readonly FilterPreset[],
  storage: FilterPresetStorage | undefined = browserStorage(),
): boolean {
  if (!storage) return false
  try {
    storage.setItem(FILTER_PRESETS_STORAGE_KEY, serializeFilterPresets(presets))
    return true
  } catch {
    return false
  }
}
