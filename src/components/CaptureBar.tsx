import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import {
  canInsertSnippet,
  insertSnippetAtCursor,
  snippetBodyPreview,
  snippetPreviewLine,
  snippetPreviewText,
  type Snippet,
} from '../domain/snippets'
import type { TagSuggestion } from '../domain/tagSuggest'
import { appendVoiceText, clampVoiceText } from '../domain/voiceText'
import { voiceMessage } from '../domain/voiceErrors'
import { createVoiceEngine, type VoiceEngine } from '../plugins/voice'
import { clearCaptureDraft, loadCaptureDraft, saveCaptureDraft } from '../storage/captureDraft'
import { MicButton } from './MicButton'
import { SnippetPreviewLine } from './SnippetPreviewLine'
import { TagSuggestBar } from './TagSuggestBar'
import { useTagSuggest } from './useTagSuggest'
import { VoiceStatus } from './VoiceStatus'

interface CaptureBarProps {
  rankedTags: readonly TagSuggestion[]
  snippets?: readonly Snippet[]
  onAdd: (text: string) => Promise<unknown>
  /** 外部（例如空状态按钮）用来聚焦输入框。 */
  inputRef: RefObject<HTMLInputElement | null>
}

export function useCaptureDraft(
  { rankedTags, onAdd, inputRef }: CaptureBarProps,
  giveFeedback: () => void,
  preview?: { insertedId: string | null; setInsertedId: (id: string | null) => void },
) {
  const suggest = useTagSuggest({
    mode: 'capture', inputRef, rankedTags,
    initialText: loadCaptureDraft,
    onDraftChange: handleDraftChange,
  })
  const [busy, setBusy] = useState(false)
  // busy 到下次渲染才生效，同一轮的重复提交也要拦住。
  const pending = useRef(false)
  // null 表示提交后还没有新的输入，空字符串表示用户主动删空。
  const textRef = useRef<string | null>(suggest.text)

  function handleDraftChange(next: string) {
    textRef.current = next
    if (next === '') preview?.setInsertedId(null)
    saveCaptureDraft(next)
  }

  function appendVoice(spoken: string) {
    suggest.replaceDraft(appendVoiceText(textRef.current ?? '', clampVoiceText(spoken)))
  }

  function insertSnippet(snippet: Snippet) {
    if (!canInsertSnippet({ composing: suggest.isComposing() })) return
    const input = inputRef.current
    const inserted = insertSnippetAtCursor(
      suggest.text,
      input?.selectionStart ?? null,
      input?.selectionEnd ?? null,
      snippet.body,
    )
    suggest.replaceDraft(inserted.text, inserted.caret)
    // 空白正文不会插入文字，也不替换最近一次成功插入的记录。
    if (snippet.body.trim()) preview?.setInsertedId(snippet.id)
  }

  async function submit() {
    const text = textRef.current ?? ''
    const value = text.trim()
    if (pending.current || !value) return
    const input = inputRef.current
    // 提交时暂时清空预览，只有原草稿回填时才恢复这次插入记录。
    const insertedId = preview?.insertedId ?? null
    pending.current = true
    setBusy(true)
    textRef.current = null
    suggest.clearDraft()
    preview?.setInsertedId(null)
    giveFeedback()
    let saved = false
    try {
      saved = (await onAdd(value)) != null
    } catch {
      // 抛错和返回 null 一样，保留草稿供重试。
    }
    pending.current = false
    setBusy(false)

    // 批量选择会卸载输入栏。旧提交不能回填到新输入栏或删除它的新草稿。
    const sameInput = input === inputRef.current
    if (textRef.current === null) {
      if (saved) {
        if (sameInput || loadCaptureDraft() === text) clearCaptureDraft()
        textRef.current = ''
      } else if (sameInput) {
        suggest.replaceDraft(text)
        preview?.setInsertedId(insertedId)
      }
    }
    if (sameInput) input?.focus()
  }

  return { suggest, busy, submit, appendVoice, insertSnippet }
}

/**
 * The whole point of the app: type, hit enter, done. Kept at the bottom of the
 * screen so a thumb can reach it, and it never loses the draft.
 */
export function CaptureBar(props: CaptureBarProps) {
  const { snippets = [], inputRef } = props
  const [insertedSnippetId, setInsertedSnippetId] = useState<string | null>(null)
  const { suggest, busy, submit, appendVoice, insertSnippet } = useCaptureDraft(props, giveFeedback, {
    insertedId: insertedSnippetId, setInsertedId: setInsertedSnippetId,
  })
  const { text, tags, inputProps, listProps, onBlur, isComposing } = suggest
  const [flash, setFlash] = useState(0)
  const [focusedSnippetId, setFocusedSnippetId] = useState<string | null>(null)
  const inputEmpty = text === ''
  const previewLine = snippetPreviewLine(snippets, focusedSnippetId, insertedSnippetId, inputEmpty)

  // 语音：录音态 / 状态文案 / 当前平台是否支持。
  const [voiceState, setVoiceState] = useState<{
    status: 'idle' | 'recording' | 'error'
    message: string
  }>({ status: 'idle', message: '' })
  const [voiceReady, setVoiceReady] = useState(true)
  const recording = voiceState.status === 'recording'
  const flashTimer = useRef<number | null>(null)
  const flashSeq = useRef(0)
  const engineRef = useRef<VoiceEngine | null>(null)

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
      onResult: appendVoice,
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

  return (
    <div className="safe-bottom border-t border-[#232326] bg-[#0e0e10]/95 backdrop-blur">
      <form
        className="px-3 pt-2.5 pb-2"
        onBlur={onBlur}
        onSubmit={(e) => {
          e.preventDefault()
          // 隐式提交派发的是 SubmitEvent，组合中和刚结束的那一下都要忽略。
          if (isComposing()) return
          void submit()
        }}
      >
        <VoiceStatus
          status={voiceState.status}
          message={voiceState.message}
          onDismiss={voiceState.status === 'error' ? dismissVoiceError : undefined}
        />
        <TagSuggestBar {...listProps} />
        {snippets.length > 0 && (
          <div data-testid="snippet-chips" className="mb-2 flex min-w-0 max-w-full items-center gap-2 pl-1">
            <span aria-hidden="true" className="shrink-0 text-[12px] text-[#929299]">片段</span>
            <div
              role="group"
              aria-label="常用片段"
              className="no-scrollbar flex min-w-0 gap-1.5 overflow-x-auto whitespace-nowrap"
              onBlur={(event) => {
                // 组内切换交给下一个按钮的 onFocus，离组才回到最近插入的片段。
                const next = event.relatedTarget
                if (next instanceof HTMLButtonElement && event.currentTarget.contains(next)) return
                setFocusedSnippetId(null)
              }}
            >
              {snippets.map((snippet) => {
                const preview = snippetBodyPreview(snippet.body)
                const accessibleLabel = `插入片段：${snippetPreviewText(snippet.label, preview)}`
                return (
                  <button
                    key={snippet.id}
                    type="button"
                    aria-label={accessibleLabel}
                    title={preview || snippet.label}
                    onPointerDown={(event) => event.preventDefault()}
                    onMouseDown={(event) => event.preventDefault()}
                    onFocus={() => setFocusedSnippetId(snippet.id)}
                    onClick={() => insertSnippet(snippet)}
                    className="flex h-8 max-w-[10rem] shrink-0 items-center rounded-full border border-[#2a2a2e] bg-[#131315] px-2.5 text-[13px] text-[#c9c9ce] transition-colors hover:bg-[#1b1b1f] active:bg-[#232326] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#7ee2a8]"
                  >
                    <span className="truncate">{snippet.label}</span>
                  </button>
                )
              })}
            </div>
          </div>
        )}
        <SnippetPreviewLine text={previewLine} />
        <div className="flex items-end gap-2">
          <input
            ref={inputRef}
            {...inputProps}
            enterKeyHint="send"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            placeholder="刚做了什么？ 用 #标签 归类"
            aria-label="记录工作"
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
