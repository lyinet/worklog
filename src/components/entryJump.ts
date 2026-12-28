export function entryRowId(id: string) {
  return `entry-${id}`
}

/** 每条时间线只保留一个高亮，重复跳到同一行也重新计时。 */
export function createEntryJump() {
  let highlighted: HTMLElement | null = null
  let timer: ReturnType<typeof setTimeout> | undefined

  function clear() {
    clearTimeout(timer)
    if (highlighted) delete highlighted.dataset.highlighted
    highlighted = null
  }

  function jump(id: string) {
    // 导入的 id 可能含有 CSS 选择器里的特殊字符。
    const row = document.getElementById(entryRowId(id))
    if (!row) return

    clear()
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    // 时间线容器默认即时滚动，auto 也兼容不支持 instant 的旧 WebView。
    row.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'center' })
    row.focus({ preventScroll: true })
    row.dataset.highlighted = ''
    highlighted = row
    timer = setTimeout(clear, 1500)
  }

  return { jump, clear }
}
