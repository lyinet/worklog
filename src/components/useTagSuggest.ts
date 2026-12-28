import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { ChangeEvent, FocusEvent, KeyboardEvent, RefObject, SyntheticEvent } from 'react'
import {
  appendQuickTag,
  applyTagSuggestion,
  detectActiveTagToken,
  filterTagSuggestions,
  tagsOutsideToken,
  type TagSuggestion,
} from '../domain/tagSuggest'
import { parseTags } from '../domain/tags'

type TagInput = HTMLInputElement | HTMLTextAreaElement
type Mode = 'capture' | 'edit'

interface TagSelection {
  /** 离开输入区或选中一段文字时没有插入点。 */
  cursor: number | null
  /** Esc 关闭补全，直到下一次编辑或移动光标。 */
  selected: number | null
}

export function tagSuggestionsForDraft(
  text: string,
  rankedTags: readonly TagSuggestion[],
  { cursor, selected }: TagSelection,
  mode: Mode,
) {
  const tags = mode === 'capture' ? parseTags(text) : []
  const token = cursor === null ? null : detectActiveTagToken(text, cursor)
  const showQuickTags = mode === 'capture' && (cursor !== null || !!text.trim())
  const showSuggestions = token ? selected !== null : showQuickTags
  const suggestions = showSuggestions
    ? filterTagSuggestions(rankedTags, {
        prefix: token?.prefix,
        exclude: token ? tagsOutsideToken(text, token) : tags,
      })
    : []
  const activeIndex = token && selected !== null && suggestions.length > 0
    ? Math.min(selected, suggestions.length - 1)
    : null
  return { tags, suggestions, activeIndex }
}

interface KeyContext {
  mode: Mode
  activeIndex: number | null
  count: number
  composing: boolean
}

type TagKey = Pick<KeyboardEvent, 'key' | 'shiftKey' | 'altKey' | 'ctrlKey' | 'metaKey' | 'keyCode'> & {
  nativeEvent: { isComposing: boolean }
}

export function decideTagKey(e: TagKey, { mode, activeIndex, count, composing }: KeyContext) {
  if (composing || e.nativeEvent.isComposing || e.keyCode === 229) return 'ime'
  // 显式保存始终使用当前草稿，不接受高亮标签。
  if (mode === 'edit' && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) return 'save'
  if (e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return 'default'
  if (activeIndex !== null && count > 0) {
    if (e.key === 'ArrowDown') return (activeIndex + 1) % count
    if (e.key === 'ArrowUp') return (activeIndex + count - 1) % count
    if (e.key === 'Escape') return 'dismiss'
    if (e.key === 'Tab' || e.key === 'Enter') return 'pick'
  }
  if (mode === 'edit' && activeIndex === null && e.key === 'Escape') return 'cancel'
  return 'default'
}

type TagSuggestOptions = {
  inputRef: RefObject<TagInput | null>
  rankedTags: readonly TagSuggestion[]
} & (
  | { mode: 'capture'; initialText?: () => string; onDraftChange?: (text: string) => void }
  | {
      mode: 'edit'
      initialText: string
      onDraftChange?: (text: string) => void
      onSave: (text: string) => void
      onCancel: () => void
    }
)

export function useTagSuggest(options: TagSuggestOptions) {
  const { inputRef, rankedTags, mode } = options
  const [text, setText] = useState(options.initialText ?? '')
  const [selection, setSelection] = useState<TagSelection>({ cursor: null, selected: 0 })
  const { tags, suggestions, activeIndex } = tagSuggestionsForDraft(text, rankedTags, selection, mode)
  const listId = useId()
  const composing = useRef(false)
  const compositionTimer = useRef<number | null>(null)

  function trackCursor(input: TagInput, edited = false) {
    const next = input.selectionStart === input.selectionEnd ? input.selectionStart : null
    setSelection((prev) =>
      !edited && next === prev.cursor ? prev : { cursor: next, selected: 0 },
    )
  }

  // 触屏拖动插入点或程序设置选区时，浏览器可能只派发输入框自己的 selectionchange。
  useEffect(() => {
    const input = inputRef.current
    if (!input) return
    const sync = () => {
      if (document.activeElement === input) trackCursor(input)
    }
    input.addEventListener('selectionchange', sync)
    return () => input.removeEventListener('selectionchange', sync)
  }, [inputRef])

  // 手动输入和程序插入都更新草稿。提交时的 clearDraft 只清空界面。
  function updateDraft(next: string) {
    setText(next)
    options.onDraftChange?.(next)
  }

  /** 等受控输入框写入新值后再恢复光标。语音和快捷标签默认移到末尾。 */
  function replaceDraft(next: string, position = next.length) {
    updateDraft(next)
    setSelection({ cursor: position, selected: 0 })
    requestAnimationFrame(() => {
      const input = inputRef.current
      if (!input || input.value !== next) return
      input.focus()
      input.setSelectionRange(position, position)
    })
  }

  const clearCompositionGuard = useCallback(() => {
    if (compositionTimer.current !== null) window.clearTimeout(compositionTimer.current)
    compositionTimer.current = null
  }, [])

  useEffect(() => clearCompositionGuard, [clearCompositionGuard])

  // 有的键盘在 compositionend 后才发 Enter，或只发 229 后直接提交表单。
  function guardCompositionSubmit() {
    clearCompositionGuard()
    compositionTimer.current = window.setTimeout(() => {
      compositionTimer.current = null
    }, 0)
  }

  function isComposing() {
    return composing.current || compositionTimer.current !== null
  }

  function pickTag(tag: string) {
    if (isComposing()) return
    if (activeIndex !== null && selection.cursor !== null) {
      const next = applyTagSuggestion(text, selection.cursor, tag)
      replaceDraft(next.text, next.cursor)
    } else if (mode === 'capture') {
      replaceDraft(appendQuickTag(text, tag))
    }
  }

  function handleKeyDown(e: KeyboardEvent<TagInput>) {
    const action = decideTagKey(e, {
      mode, activeIndex, count: suggestions.length, composing: isComposing(),
    })
    if (action === 'ime') {
      // 只有原生组合信号时也保护同轮的点选、Enter 和隐式提交。
      if (!isComposing()) guardCompositionSubmit()
      return
    }
    if (action === 'default') {
      if (mode === 'capture' && e.key === 'Enter' && !text.trim()) e.preventDefault()
      return
    }
    e.preventDefault()
    if (typeof action === 'number' || action === 'dismiss') {
      setSelection({ ...selection, selected: action === 'dismiss' ? null : action })
    } else if (action === 'pick' && activeIndex !== null) {
      const item = suggestions[activeIndex]
      if (item) pickTag(item.tag)
    } else if (mode === 'edit') {
      if (action === 'cancel') options.onCancel()
      if (action === 'save') options.onSave(text)
    }
  }

  function onBlur(e: FocusEvent<HTMLElement>) {
    // Shift+Tab 移入常用标签时，空草稿也要保留这排按钮。
    if (e.relatedTarget?.parentElement?.id === listId) return
    setSelection({ cursor: null, selected: 0 })
  }

  return {
    text,
    tags,
    replaceDraft,
    clearDraft() {
      setText('')
      setSelection({ cursor: 0, selected: 0 })
    },
    isComposing,
    onBlur,
    listProps: { id: listId, suggestions, activeIndex, onPick: pickTag },
    inputProps: {
      value: text,
      onChange(e: ChangeEvent<TagInput>) {
        updateDraft(e.currentTarget.value)
        trackCursor(e.currentTarget, true)
      },
      onFocus: (e: FocusEvent<TagInput>) => trackCursor(e.currentTarget),
      onSelect: (e: SyntheticEvent<TagInput>) => trackCursor(e.currentTarget),
      onCompositionStart() {
        clearCompositionGuard()
        composing.current = true
      },
      onCompositionEnd() {
        composing.current = false
        guardCompositionSubmit()
      },
      onKeyDown: handleKeyDown,
      role: 'combobox',
      'aria-autocomplete': 'list' as const,
      'aria-expanded': activeIndex !== null,
      'aria-controls': activeIndex !== null ? listId : undefined,
      'aria-activedescendant': activeIndex !== null ? `${listId}-${activeIndex}` : undefined,
    },
  }
}
