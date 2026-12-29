import { useCallback, useEffect, useRef, useState } from 'react'
import {
  createFilterPreset,
  deleteFilterPreset,
  moveFilterPreset,
  renameFilterPreset,
  restoreFilterPreset,
  syncFilterPresetsOnTagRename,
  undoFilterPresetRename,
  undoFilterPresetUpdate,
  updateFilterPreset,
  type DeletedFilterPreset,
  type FilterPreset,
  type FilterPresetError,
  type FilterPresetMutationResult,
  type FilterPresetMoveDirection,
  type UpdatedFilterPreset,
} from '../domain/filterPresets'
import type { SearchFilters } from '../domain/search'
import {
  FILTER_PRESETS_STORAGE_KEY,
  loadFilterPresets,
  saveFilterPresets,
  tryLoadFilterPresets,
  tryLoadFilterPresetsForUpdate,
  type FilterPresetStorage,
} from '../storage/filterPresets'

export interface UseFilterPresets {
  presets: FilterPreset[]
  reload: () => void
  create: (name: string, filter: SearchFilters) => FilterPresetMutationResult
  save: (name: string, filter: SearchFilters) => FilterPresetMutationResult
  rename: (id: string, name: string, original?: FilterPreset) => FilterPresetMutationResult
  undoRename: (renamed: UpdatedFilterPreset) => FilterPresetMutationResult
  update: (original: FilterPreset, filter: SearchFilters) => FilterPresetMutationResult
  undoUpdate: (updated: UpdatedFilterPreset) => FilterPresetMutationResult
  remove: (id: string) => FilterPresetMutationResult
  removeWithUndo: (id: string) => FilterPresetMutationResult
  restore: (deleted: DeletedFilterPreset) => FilterPresetMutationResult
  move: (id: string, direction: FilterPresetMoveDirection) => FilterPresetMutationResult
  syncOnTagRename: (
    oldTag: string,
    newTag: string,
  ) => FilterPresetMutationResult
}

export function useFilterPresets(storage?: FilterPresetStorage): UseFilterPresets {
  const storageRef = useRef(storage)
  const [presets, setPresets] = useState<FilterPreset[]>(() => loadFilterPresets(storageRef.current))
  const state = useRef(presets)

  const sync = useCallback((current: FilterPreset[]) => {
    state.current = current
    setPresets(current)
  }, [])

  const reload = useCallback(() => {
    const current = tryLoadFilterPresets(storageRef.current)
    if (current) sync(current)
  }, [sync])

  // 同步其他页面的修改。事件可能延迟，写入前仍需重读。
  useEffect(() => {
    if (storageRef.current || typeof window === 'undefined') return
    function onStorage(event: StorageEvent) {
      if (event.key !== null && event.key !== FILTER_PRESETS_STORAGE_KEY) return
      // 同源内嵌页面的 sessionStorage 也会触发 storage，包括 key 为 null 的清空事件。
      try {
        if (event.storageArea && event.storageArea !== localStorage) return
      } catch {
        return
      }
      const current = tryLoadFilterPresetsForUpdate()
      if (current) sync(current)
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [sync])

  const publish = useCallback((result: FilterPresetMutationResult): FilterPresetMutationResult => {
    if (!result.ok) return result
    const current = state.current
    const unchanged = result.presets.length === current.length && result.presets.every(
      (preset, index) => preset === current[index],
    )
    if (unchanged) return { ...result, presets: [...current] }
    if (!saveFilterPresets(result.presets, storageRef.current)) {
      return {
        ok: false,
        presets: [...current],
        error: 'storage-failed',
      }
    }
    sync(result.presets)
    return result
  }, [sync])

  const mutateLatest = useCallback((
    mutate: (current: FilterPreset[]) => FilterPresetMutationResult,
  ): FilterPresetMutationResult => {
    const current = tryLoadFilterPresetsForUpdate(storageRef.current)
    if (!current) return { ok: false, presets: [...state.current], error: 'storage-failed' }
    // 先同步写入前的列表，目标已消失、恢复冲突或写入失败时也能看到其他页面的修改。
    sync(current)
    return publish(mutate(current))
  }, [publish, sync])

  const create = useCallback(
    (name: string, filter: SearchFilters) => mutateLatest((current) => createFilterPreset(current, name, filter)),
    [mutateLatest],
  )
  const rename = useCallback(
    (id: string, name: string, original?: FilterPreset) =>
      mutateLatest((current) => renameFilterPreset(current, id, name, original)),
    [mutateLatest],
  )
  const undoRename = useCallback(
    (renamed: UpdatedFilterPreset) => mutateLatest((current) => undoFilterPresetRename(current, renamed)),
    [mutateLatest],
  )
  const update = useCallback(
    (original: FilterPreset, filter: SearchFilters) =>
      mutateLatest((current) => updateFilterPreset(current, original, filter)),
    [mutateLatest],
  )
  const undoUpdate = useCallback(
    (updated: UpdatedFilterPreset) => mutateLatest((current) => undoFilterPresetUpdate(current, updated)),
    [mutateLatest],
  )
  const remove = useCallback(
    (id: string) => mutateLatest((current) => deleteFilterPreset(current, id)),
    [mutateLatest],
  )
  const removeWithUndo = useCallback((id: string) => mutateLatest((current) => {
    const index = current.findIndex((item) => item.id === id)
    const preset = current[index]
    if (!preset) return { ok: false, presets: current, error: 'not-found' }
    return { ...deleteFilterPreset(current, id), deleted: { preset, index } }
  }), [mutateLatest])
  const restore = useCallback(
    (deleted: DeletedFilterPreset) => mutateLatest((current) => restoreFilterPreset(current, deleted)),
    [mutateLatest],
  )
  const move = useCallback(
    (id: string, direction: FilterPresetMoveDirection) => mutateLatest((current) => ({
      ok: true, presets: moveFilterPreset(current, id, direction),
    })),
    [mutateLatest],
  )
  const syncOnTagRename = useCallback((oldTag: string, newTag: string) => {
    const current = state.current
    const next = syncFilterPresetsOnTagRename(current, oldTag, newTag)
    return publish({ ok: true, presets: next })
  }, [publish])

  return {
    presets, reload, create, save: create, rename, undoRename, update, undoUpdate,
    remove, removeWithUndo, restore, move, syncOnTagRename,
  }
}

export type { FilterPresetError }
