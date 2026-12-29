import { useCallback, useRef, useState } from 'react'
import {
  addSnippet as addSnippetValue,
  deleteSnippet as deleteSnippetValue,
  moveSnippet,
  restoreSnippet,
  updateSnippet as updateSnippetValue,
  type DeletedSnippet,
  type Snippet,
  type SnippetDraft,
  type SnippetMoveDirection,
  type SnippetMutationResult,
} from '../domain/snippets'
import {
  loadSnippets, saveSnippets, tryLoadSnippets, tryLoadSnippetsForAppend, type SnippetStorage,
} from '../storage/snippets'

export interface UseSnippets {
  snippets: Snippet[]
  reload: () => void
  add: (draft: SnippetDraft) => SnippetMutationResult
  update: (id: string, draft: SnippetDraft) => SnippetMutationResult
  remove: (id: string) => SnippetMutationResult
  restore: (deleted: DeletedSnippet) => SnippetMutationResult
  move: (id: string, direction: SnippetMoveDirection) => SnippetMutationResult
}

export function useSnippets(storage?: SnippetStorage): UseSnippets {
  const storageRef = useRef(storage)
  const [snippets, setSnippets] = useState<Snippet[]>(() => loadSnippets(storageRef.current))
  const state = useRef(snippets)

  const sync = useCallback((current: Snippet[]) => {
    state.current = current
    setSnippets(current)
  }, [])

  const reload = useCallback(() => {
    const current = tryLoadSnippets(storageRef.current)
    if (current) sync(current)
  }, [sync])

  const publish = useCallback((result: SnippetMutationResult): SnippetMutationResult => {
    if (!result.ok) return result
    if (!saveSnippets(result.snippets, storageRef.current)) {
      return {
        ok: false,
        snippets: [...state.current],
        error: 'storage-failed',
      }
    }
    sync(result.snippets)
    return result
  }, [sync])

  const mutateLatest = useCallback((
    mutate: (current: readonly Snippet[]) => SnippetMutationResult,
  ): SnippetMutationResult => {
    const current = tryLoadSnippetsForAppend(storageRef.current)
    if (!current) return { ok: false, snippets: [...state.current], error: 'storage-read-failed' }
    // 即使操作冲突或写入失败，也显示其他页面已保存的列表。
    sync(current)
    return publish(mutate(current))
  }, [publish, sync])
  const add = useCallback(
    (draft: SnippetDraft) => mutateLatest((current) => addSnippetValue(current, draft)),
    [mutateLatest],
  )
  const update = useCallback(
    (id: string, draft: SnippetDraft) => publish(updateSnippetValue(state.current, id, draft)),
    [publish],
  )
  const remove = useCallback(
    (id: string) => mutateLatest((current) => deleteSnippetValue(current, id)),
    [mutateLatest],
  )
  const restore = useCallback(
    (deleted: DeletedSnippet) => mutateLatest((current) => restoreSnippet(current, deleted)),
    [mutateLatest],
  )
  const move = useCallback((id: string, direction: SnippetMoveDirection) => {
    const current = state.current
    const next = moveSnippet(current, id, direction)
    const result = { ok: true, snippets: next }
    return next.every((item, i) => item === current[i]) ? result : publish(result)
  }, [publish])

  return { snippets, reload, add, update, remove, restore, move }
}
