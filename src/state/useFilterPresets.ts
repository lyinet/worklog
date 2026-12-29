import { useCallback, useRef, useState } from 'react'
import {
  createFilterPreset,
  deleteFilterPreset,
  moveFilterPreset,
  renameFilterPreset,
  restoreFilterPreset,
  syncFilterPresetsOnTagRename,
  type DeletedFilterPreset,
  type FilterPreset,
  type FilterPresetError,
  type FilterPresetMutationResult,
  type FilterPresetMoveDirection,
} from '../domain/filterPresets'
import type { SearchFilters } from '../domain/search'
import {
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
  rename: (id: string, name: string) => FilterPresetMutationResult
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
    (name: string, filter: SearchFilters) => publish(createFilterPreset(state.current, name, filter)),
    [publish],
  )
  const rename = useCallback(
    (id: string, name: string) => mutateLatest((current) => renameFilterPreset(current, id, name)),
    [mutateLatest],
  )
  const remove = useCallback(
    (id: string) => publish(deleteFilterPreset(state.current, id)),
    [publish],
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

  return { presets, reload, create, save: create, rename, remove, removeWithUndo, restore, move, syncOnTagRename }
}

export type { FilterPresetError }
