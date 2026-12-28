import { useCallback, useRef, useState } from 'react'
import {
  addSnippet as addSnippetValue,
  deleteSnippet as deleteSnippetValue,
  moveSnippet,
  updateSnippet as updateSnippetValue,
  type Snippet,
  type SnippetDraft,
  type SnippetMoveDirection,
  type SnippetMutationResult,
} from '../domain/snippets'
import { loadSnippets, saveSnippets, tryLoadSnippets, type SnippetStorage } from '../storage/snippets'

export interface UseSnippets {
  snippets: Snippet[]
  reload: () => void
  add: (draft: SnippetDraft) => SnippetMutationResult
  update: (id: string, draft: SnippetDraft) => SnippetMutationResult
  remove: (id: string) => SnippetMutationResult
  move: (id: string, direction: SnippetMoveDirection) => SnippetMutationResult
}

export function useSnippets(storage?: SnippetStorage): UseSnippets {
  const storageRef = useRef(storage)
  const [snippets, setSnippets] = useState<Snippet[]>(() => loadSnippets(storageRef.current))
  const state = useRef(snippets)

  const reload = useCallback(() => {
    const current = tryLoadSnippets(storageRef.current)
    if (!current) return
    state.current = current
    setSnippets(current)
  }, [])

  const publish = useCallback((result: SnippetMutationResult): SnippetMutationResult => {
    if (!result.ok) return result
    if (!saveSnippets(result.snippets, storageRef.current)) {
      return {
        ok: false,
        snippets: [...state.current],
        error: 'storage-failed',
      }
    }
    state.current = result.snippets
    setSnippets(result.snippets)
    return result
  }, [])

  const add = useCallback(
    (draft: SnippetDraft) => publish(addSnippetValue(state.current, draft)),
    [publish],
  )
  const update = useCallback(
    (id: string, draft: SnippetDraft) => publish(updateSnippetValue(state.current, id, draft)),
    [publish],
  )
  const remove = useCallback(
    (id: string) => publish(deleteSnippetValue(state.current, id)),
    [publish],
  )
  const move = useCallback((id: string, direction: SnippetMoveDirection) => {
    const current = state.current
    const next = moveSnippet(current, id, direction)
    const result = { ok: true, snippets: next }
    return next.every((item, i) => item === current[i]) ? result : publish(result)
  }, [publish])

  return { snippets, reload, add, update, remove, move }
}
