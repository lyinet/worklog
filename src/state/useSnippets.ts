import { useCallback, useRef, useState } from 'react'
import {
  addSnippet as addSnippetValue,
  deleteSnippet as deleteSnippetValue,
  moveSnippet,
  restoreSnippet,
  snippetCopyDraft,
  undoSnippetEdit,
  updateSnippet as updateSnippetValue,
  type DeletedSnippet,
  type EditedSnippet,
  type Snippet,
  type SnippetCopyResult,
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
  readCopyDraft: (id: string) => SnippetCopyResult
  add: (draft: SnippetDraft) => SnippetMutationResult
  update: (id: string, draft: SnippetDraft, original?: Snippet) => SnippetMutationResult
  undoEdit: (edited: EditedSnippet) => SnippetMutationResult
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

  const readCopyDraft = useCallback((id: string): SnippetCopyResult => {
    // 只读来源，避免其他页面的改名使正在确认的编辑行从查找结果中消失。
    const current = tryLoadSnippetsForAppend(storageRef.current)
    if (!current) return { ok: false, error: 'storage-read-failed' }
    const source = current.find((snippet) => snippet.id === id)
    if (!source) return { ok: false, error: 'not-found' }
    return { ok: true, draft: snippetCopyDraft(source) }
  }, [])

  const mutateLatest = useCallback((
    mutate: (current: readonly Snippet[]) => SnippetMutationResult,
  ): SnippetMutationResult => {
    const current = tryLoadSnippetsForAppend(storageRef.current)
    if (!current) return { ok: false, snippets: [...state.current], error: 'storage-read-failed' }
    // 即使操作冲突或写入失败，也显示其他页面已保存的列表。
    sync(current)
    const result = mutate(current)
    if (!result.ok) return result
    // 未改动的编辑和越界移动只刷新列表，不写回。
    const next = result.snippets
    if (next.length === current.length && next.every((item, i) => item === current[i])) return result
    if (!saveSnippets(next, storageRef.current)) {
      return { ok: false, snippets: [...current], error: 'storage-failed' }
    }
    sync(next)
    return result
  }, [sync])

  const add = useCallback(
    (draft: SnippetDraft) => mutateLatest((current) => addSnippetValue(current, draft)),
    [mutateLatest],
  )
  const update = useCallback(
    (id: string, draft: SnippetDraft, original?: Snippet) =>
      mutateLatest((current) => updateSnippetValue(current, id, draft, { original })),
    [mutateLatest],
  )
  const undoEdit = useCallback(
    (edited: EditedSnippet) => mutateLatest((current) => undoSnippetEdit(current, edited)),
    [mutateLatest],
  )
  const remove = useCallback(
    (id: string) => mutateLatest((current) => deleteSnippetValue(current, id)),
    [mutateLatest],
  )
  const restore = useCallback(
    (deleted: DeletedSnippet) => mutateLatest((current) => restoreSnippet(current, deleted)),
    [mutateLatest],
  )
  const move = useCallback(
    (id: string, direction: SnippetMoveDirection) => mutateLatest((current) => ({
      ok: true, snippets: moveSnippet(current, id, direction),
    })),
    [mutateLatest],
  )

  return { snippets, reload, readCopyDraft, add, update, undoEdit, remove, restore, move }
}
