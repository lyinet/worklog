/** 按快照逐层核对原始 JSON，数组顺序和额外字段都算变动。 */
export function sameStoredValue(current: unknown, saved: unknown): boolean {
  if (current === saved) return true
  if (!current || typeof current !== 'object' || !saved || typeof saved !== 'object') return false
  if (Array.isArray(saved)) {
    return Array.isArray(current) && current.length === saved.length &&
      saved.every((item, i) => sameStoredValue(current[i], item))
  }
  const fields = Object.entries(saved)
  return !Array.isArray(current) && Object.keys(current).length === fields.length &&
    fields.every(([key, value]) => Object.hasOwn(current, key) &&
      sameStoredValue((current as Record<string, unknown>)[key], value))
}
