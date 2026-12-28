import { useCallback, useRef, useState } from 'react'
import {
  createFilterPreset,
  deleteFilterPreset,
  moveFilterPreset,
  renameFilterPreset,
  syncFilterPresetsOnTagRename,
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
  type FilterPresetStorage,
} from '../storage/filterPresets'

export interface UseFilterPresets {
  presets: FilterPreset[]
  reload: () => void
  create: (name: string, filter: SearchFilters) => FilterPresetMutationResult
  save: (name: string, filter: SearchFilters) => FilterPresetMutationResult
  rename: (id: string, name: string) => FilterPresetMutationResult
  remove: (id: string) => FilterPresetMutationResult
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

  const reload = useCallback(() => {
    const current = tryLoadFilterPresets(storageRef.current)
    if (!current) return
    state.current = current
    setPresets(current)
  }, [])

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
    state.current = result.presets
    setPresets(result.presets)
    return result
  }, [])

  const create = useCallback(
    (name: string, filter: SearchFilters) => publish(createFilterPreset(state.current, name, filter)),
    [publish],
  )
  const rename = useCallback(
    (id: string, name: string) => publish(renameFilterPreset(state.current, id, name)),
    [publish],
  )
  const remove = useCallback(
    (id: string) => publish(deleteFilterPreset(state.current, id)),
    [publish],
  )
  const move = useCallback((id: string, direction: FilterPresetMoveDirection) => {
    const current = state.current
    const next = moveFilterPreset(current, id, direction)
    const result: FilterPresetMutationResult = { ok: true, presets: next }
    return publish(result)
  }, [publish])
  const syncOnTagRename = useCallback((oldTag: string, newTag: string) => {
    const current = state.current
    const next = syncFilterPresetsOnTagRename(current, oldTag, newTag)
    return publish({ ok: true, presets: next })
  }, [publish])

  return { presets, reload, create, save: create, rename, remove, move, syncOnTagRename }
}

export type { FilterPresetError }
