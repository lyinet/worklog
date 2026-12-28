import { useEffect, useRef, useState } from 'react'

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    const clipboard = navigator.clipboard
    if (clipboard?.writeText) {
      await clipboard.writeText(text)
      return true
    }
  } catch {
    // 部分 WebView 暴露了剪贴板接口，但写入时会拒绝授权。
  }

  try {
    const previous = document.activeElement
    const textarea = document.createElement('textarea')
    textarea.value = text
    // textarea 会把 CRLF 和 CR 转为 LF。此时在 copy 事件中直接写入原文。
    let exact = textarea.value === text
    if (!exact) {
      textarea.oncopy = (event) => {
        event.preventDefault()
        if (!event.clipboardData) return
        try {
          event.clipboardData.setData('text/plain', text)
          exact = true
        } catch {
          // 禁止设置剪贴板内容时，不把已归一化的文本当成成功。
        }
      }
    }
    textarea.readOnly = true
    textarea.setAttribute('aria-hidden', 'true')
    textarea.tabIndex = -1
    textarea.className = 'pointer-events-none fixed top-0 left-0 h-px w-px opacity-0'
    document.body.appendChild(textarea)
    try {
      textarea.select()
      textarea.setSelectionRange(0, textarea.value.length)
      return document.execCommand('copy') && exact
    } finally {
      textarea.remove()
      if (previous && previous instanceof HTMLElement) previous.focus({ preventScroll: true })
    }
  } catch {
    return false
  }
}

export interface CopyFeedback {
  key: string | symbol
  ok: boolean
}

export function useCopyFeedback(duration: number) {
  const [feedback, setFeedback] = useState<CopyFeedback | null>(null)
  const latest = useRef(0)
  const timer = useRef<number>(undefined)

  useEffect(() => () => {
    latest.current++
    window.clearTimeout(timer.current)
  }, [])

  async function copy(text: string, key: CopyFeedback['key'] = text) {
    const request = ++latest.current
    window.clearTimeout(timer.current)
    setFeedback(null)
    const ok = await copyTextToClipboard(text)
    // 只反馈最后一次点击，忽略迟到的结果和卸载后的回调。
    if (request !== latest.current) return
    setFeedback({ key, ok })
    timer.current = window.setTimeout(() => setFeedback(null), duration)
  }

  return { copy, feedback }
}
