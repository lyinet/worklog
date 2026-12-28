import type { Entry } from '../domain/types'

export function entryRowId(id: string) {
  return `entry-${id}`
}

const ENTRY_HASH_PREFIX = `#${entryRowId('')}`

export function entryHash(id: string): string {
  return ENTRY_HASH_PREFIX + encodeURIComponent(id)
}

export function parseEntryHash(hash: string): string | null {
  if (!hash.startsWith(ENTRY_HASH_PREFIX)) return null
  try {
    return decodeURIComponent(hash.slice(ENTRY_HASH_PREFIX.length)) || null
  } catch {
    return null
  }
}

/** 同一 hash 再次赋值不会触发 hashchange。只在跳转完成后移除匹配的定位。 */
export function consumeEntryHash(id: string) {
  const { location, history } = window
  if (parseEntryHash(location.hash) !== id) return
  try {
    history.replaceState(history.state, '', location.pathname + location.search)
  } catch {
    // 受限的 WebView 可能禁止修改历史记录，保留原定位。
  }
}

export function dayHeadingId(dayKey: string) {
  return `day-${dayKey}`
}

export function shouldClearFiltersForJump(id: string, filtered: readonly Pick<Entry, 'id'>[]): boolean {
  return !filtered.some((entry) => entry.id === id)
}

interface EntryJumpContext {
  ready: boolean
  entries: readonly Pick<Entry, 'id'>[]
  filtered: readonly Pick<Entry, 'id'>[]
  keptOpen: boolean
  timelineMounted: boolean
}

type EntryJumpDecision =
  | { kind: 'wait' | 'ignore' | 'jump' }
  | { kind: 'prepare'; clearFilters: boolean; closeKept: boolean }

export function decideEntryJump(id: string, context: EntryJumpContext): EntryJumpDecision {
  const { ready, entries, filtered, keptOpen, timelineMounted } = context
  if (!ready) return { kind: 'wait' }
  if (!entries.some((entry) => entry.id === id)) return { kind: 'ignore' }

  // 空筛选结果会卸载时间线，必须先清除筛选才能等到它重新挂载。
  const clearFilters = shouldClearFiltersForJump(id, filtered)
  if (clearFilters || keptOpen) return { kind: 'prepare', clearFilters, closeKept: keptOpen }
  return { kind: timelineMounted ? 'jump' : 'wait' }
}

/** 取消帧时保留目标，让 StrictMode 重新执行 effect 时能再次预约跳转。 */
export function scheduleEntryJump(pending: { current: string | null }, jump: (id: string) => void) {
  const id = pending.current
  if (id === null) return
  const frame = requestAnimationFrame(() => {
    if (pending.current !== id) return
    pending.current = null
    jump(id)
  })
  return () => cancelAnimationFrame(frame)
}

/** 记录和日期标题共用一个高亮，重复跳到同一目标也重新计时。 */
export function createEntryJump() {
  let highlighted: HTMLElement | null = null
  let timer: ReturnType<typeof setTimeout> | undefined

  function clear() {
    clearTimeout(timer)
    if (highlighted) delete highlighted.dataset.highlighted
    highlighted = null
  }

  function jumpTo(targetId: string, block: 'center' | 'start') {
    // 导入的 id 可能含有 CSS 选择器里的特殊字符。
    const target = document.getElementById(targetId)
    if (!target) return

    clear()
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    // 时间线容器默认即时滚动，auto 也兼容不支持 instant 的旧 WebView。
    target.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block })
    target.focus({ preventScroll: true })
    target.dataset.highlighted = ''
    highlighted = target
    timer = setTimeout(clear, 1500)
  }

  return {
    jump: (id: string) => jumpTo(entryRowId(id), 'center'),
    jumpToDay: (key: string) => jumpTo(dayHeadingId(key), 'start'),
    clear,
  }
}
