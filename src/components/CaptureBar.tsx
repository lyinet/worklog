import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, RefObject } from 'react'
import type { Entry } from '../domain/types'
import { appendVoiceText, clampVoiceText } from '../domain/voiceText'
import { parseTags } from '../domain/tags'
import {
  appendQuickTag,
  applyTagSuggestion,
  detectActiveTagToken,
  filterTagSuggestions,
  rankTagSuggestions,
  tagsOutsideToken,
} from '../domain/tagSuggest'
import { voiceMessage } from '../domain/voiceErrors'
import { createVoiceEngine, type VoiceEngine } from '../plugins/voice'
import { MicButton } from './MicButton'
import { TagSuggestBar } from './TagSuggestBar'
import { VoiceStatus } from './VoiceStatus'

interface CaptureBarProps {
  entries: readonly Entry[]
  onAdd: (text: string) => Promise<unknown>
  /** 外部（例如空状态按钮）用来聚焦输入框。 */
  inputRef: RefObject<HTMLInputElement | null>
}

interface TagSelection {
  /** 离开输入区或选中一段文字时没有插入点。 */
  cursor: number | null
  /** Esc 关闭补全，直到下一次编辑或移动光标。 */
  selected: number | null
}

/**
 * The whole point of the app: type, hit enter, done. Kept at the bottom of the
 * screen so a thumb can reach it, and it never loses the draft.
 */
export function CaptureBar({ entries, onAdd, inputRef }: CaptureBarProps) {
  const [text, setText] = useState('')
  const [{ cursor, selected }, setSelection] = useState<TagSelection>({ cursor: null, selected: 0 })
  const listId = useId()
  const [busy, setBusy] = useState(false)
  const [flash, setFlash] = useState(0)
  // 语音：录音态 / 状态文案 / 当前平台是否支持。
  const [voiceState, setVoiceState] = useState<{
    status: 'idle' | 'recording' | 'error'
    message: string
  }>({ status: 'idle', message: '' })
  const [voiceReady, setVoiceReady] = useState(true)
  const recording = voiceState.status === 'recording'
  // 中文输入法组合期间别把 Enter 当提交（选词的那一下就是 Enter）。
  const composing = useRef(false)
  // 部分浏览器 compositionend 后才派发 Enter；这个标记在下个事件循环里清掉。
  const justEndedComposition = useRef(false)
  const flashTimer = useRef<number | null>(null)
  const flashSeq = useRef(0)
  const engineRef = useRef<VoiceEngine | null>(null)
  // 识别结果要追加到「当前」草稿末尾，回调里不能拿到过期的 text。
  const textRef = useRef(text)
  textRef.current = text

  useEffect(() => {
    inputRef.current?.focus()
    const engine = createVoiceEngine()
    engineRef.current = engine
    void engine.availability().then(({ available, hint }) => {
      setVoiceReady(available)
      if (!available) setVoiceState({ status: 'error', message: hint ?? '这台设备不支持语音输入。' })
    })
    return () => {
      if (flashTimer.current !== null) window.clearTimeout(flashTimer.current)
      void engine.dispose()
      engineRef.current = null
    }
  }, [])

  // 历史列表变化时才重新计数、排序。输入时只从排好的标签里找前 6 个。
  const ranked = useMemo(() => rankTagSuggestions(entries, { limit: Infinity }), [entries])
  const tags = parseTags(text)
  const token = cursor === null ? null : detectActiveTagToken(text, cursor)
  const exclude = token ? tagsOutsideToken(text, token) : tags
  const showSuggestions = token ? selected !== null : cursor !== null || !!text.trim()
  const suggestions = showSuggestions
    ? filterTagSuggestions(ranked, { prefix: token?.prefix, exclude })
    : []
  const activeIndex = token && selected !== null && suggestions.length > 0
    ? Math.min(selected, suggestions.length - 1)
    : null

  function trackCursor(input: HTMLInputElement, edited = false) {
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

  /** 等受控输入框写入新值后再恢复光标。语音和快捷标签默认移到末尾。 */
  function replaceDraft(next: string, position = next.length) {
    setText(next)
    setSelection({ cursor: position, selected: 0 })
    requestAnimationFrame(() => {
      const input = inputRef.current
      if (!input || input.value !== next) return
      input.focus()
      input.setSelectionRange(position, position)
    })
  }

  function pickTag(tag: string) {
    if (composing.current || justEndedComposition.current) return
    if (token && cursor !== null) {
      const next = applyTagSuggestion(text, cursor, tag)
      replaceDraft(next.text, next.cursor)
    } else {
      replaceDraft(appendQuickTag(text, tag))
    }
  }

  function guardCompositionSubmit() {
    justEndedComposition.current = true
    window.setTimeout(() => {
      justEndedComposition.current = false
    }, 0)
  }

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    // 中文选词的 Enter、方向键和 Tab 都交给输入法。
    if (composing.current || justEndedComposition.current) return
    if (e.nativeEvent.isComposing || e.keyCode === 229) {
      // 有些键盘只发 229，没有 compositionstart，仍可能触发表单隐式提交。
      if (e.key === 'Enter') guardCompositionSubmit()
      return
    }
    if (activeIndex !== null && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        const step = e.key === 'ArrowDown' ? 1 : -1
        const next = (activeIndex + step + suggestions.length) % suggestions.length
        setSelection({ cursor, selected: next })
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        setSelection({ cursor, selected: null })
        return
      }
      const item = suggestions[activeIndex]
      if (item && (e.key === 'Tab' || e.key === 'Enter')) {
        e.preventDefault()
        pickTag(item.tag)
        return
      }
    }
    if (e.key === 'Enter' && !text.trim()) e.preventDefault()
  }

  /** 点麦克风：录音中→停止，空闲→开始。识别结果只追加，不提交。 */
  function toggleVoice() {
    const engine = engineRef.current
    if (!engine || !voiceReady) return
    if (recording) {
      void engine.stop()
      return
    }
    setVoiceState({ status: 'idle', message: '' })
    // 本次录音的标记：onError / onEnd 都可能最后到，靠它决定要不要留错误提示。
    const session = { errored: false }
    void engine.start({
      onListening: () => setVoiceState({ status: 'recording', message: '在听… 说完点一下停止' }),
      onResult: (spoken) => {
        // 只把字放进输入框，光标移到末尾，人改完再回车。
        replaceDraft(appendVoiceText(textRef.current, clampVoiceText(spoken)))
      },
      onError: (failure) => {
        const message = voiceMessage(failure, engine.platform)
        if (!message) return
        session.errored = true
        setVoiceState({ status: 'error', message })
      },
      onEnd: () => {
        // 出错就留着错误给用户看；正常结束收掉状态行。
        if (session.errored) return
        setVoiceState({ status: 'idle', message: '' })
      },
    })
  }

  function dismissVoiceError() {
    setVoiceState({ status: 'idle', message: '' })
  }

  /** 一次极轻的反馈：边框闪一下 + 轻微缩放，180ms 内结束，不堆 toast。 */
  function giveFeedback() {
    const seq = ++flashSeq.current
    setFlash(seq)
    if (flashTimer.current !== null) window.clearTimeout(flashTimer.current)
    flashTimer.current = window.setTimeout(() => {
      setFlash((current) => (current === seq ? 0 : current))
      flashTimer.current = null
    }, 180)
  }

  async function submit() {
    // 空内容、还没写完上一笔，不动。
    if (busy) return
    const value = text.trim()
    if (!value) return
    setBusy(true)
    setText('')
    setSelection({ cursor: 0, selected: 0 })
    giveFeedback()
    try {
      await onAdd(value)
    } finally {
      setBusy(false)
      inputRef.current?.focus()
    }
  }

  return (
    <div className="safe-bottom border-t border-[#232326] bg-[#0e0e10]/95 backdrop-blur">
      <form
        className="px-3 pt-2.5 pb-2"
        onBlur={(e) => {
          // Shift+Tab 移入常用标签时，空草稿也要保留这排按钮。
          if (e.relatedTarget?.parentElement?.id === listId) return
          setSelection({ cursor: null, selected: 0 })
        }}
        onSubmit={(e) => {
          e.preventDefault()
          // 隐式提交派发的是 SubmitEvent，组合中和刚结束的那一下都要忽略。
          if (composing.current || justEndedComposition.current) return
          void submit()
        }}
      >
        <VoiceStatus
          status={voiceState.status}
          message={voiceState.message}
          onDismiss={voiceState.status === 'error' ? dismissVoiceError : undefined}
        />
        <TagSuggestBar
          id={listId}
          suggestions={suggestions}
          activeIndex={activeIndex}
          onPick={pickTag}
        />
        <div className="flex items-end gap-2">
          <input
            ref={inputRef}
            value={text}
            onChange={(e) => {
              setText(e.currentTarget.value)
              trackCursor(e.currentTarget, true)
            }}
            onFocus={(e) => trackCursor(e.currentTarget)}
            onSelect={(e) => trackCursor(e.currentTarget)}
            onCompositionStart={() => {
              composing.current = true
              justEndedComposition.current = false
            }}
            onCompositionEnd={() => {
              composing.current = false
              guardCompositionSubmit()
            }}
            onKeyDown={handleKeyDown}
            enterKeyHint="send"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            placeholder="刚做了什么？ 用 #标签 归类"
            aria-label="记录工作"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={activeIndex !== null}
            aria-controls={activeIndex !== null ? listId : undefined}
            aria-activedescendant={activeIndex !== null ? `${listId}-${activeIndex}` : undefined}
            className={[
              'min-w-0 flex-1 rounded-2xl border bg-[#17171a] px-4 py-3 text-[15px] leading-6 text-[#ededed] outline-none placeholder:text-[#5d5d64]',
              'transition-[border-color,box-shadow,transform] duration-[180ms] ease-out',
              flash > 0
                ? 'scale-[1.015] border-[#7ee2a8] shadow-[0_0_0_3px_rgba(126,226,168,0.14)]'
                : 'scale-100 border-[#2a2a2e] focus:border-[#3a3a40]',
            ].join(' ')}
          />
          <MicButton
            recording={recording}
            disabled={!voiceReady}
            onClick={toggleVoice}
          />
          <button
            type="submit"
            disabled={!text.trim() || busy}
            className="h-12 shrink-0 rounded-2xl bg-[#7ee2a8] px-5 text-[15px] font-semibold text-[#0b0b0c] transition enabled:hover:bg-[#93ecb8] disabled:opacity-30"
          >
            记下
          </button>
        </div>
        {tags.length > 0 && (
          <div className="no-scrollbar mt-2 flex gap-1.5 overflow-x-auto px-1 text-[12px] whitespace-nowrap text-[#7ee2a8]">
            {tags.map((t) => (
              <span key={t} className="shrink-0">#{t}</span>
            ))}
          </div>
        )}
      </form>
    </div>
  )
}
