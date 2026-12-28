import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  consumeEntryHash, createEntryJump, decideEntryJump, entryHash, parseEntryHash,
  scheduleEntryJump, shouldClearFiltersForJump,
} from './entryJump'

function mockRow() {
  return { dataset: {}, scrollIntoView: vi.fn(), focus: vi.fn() }
}

describe('记录定位', () => {
  it('解析记录锚点，忽略无关、空和编码损坏的 hash', () => {
    expect(parseEntryHash('#entry-abc-123')).toBe('abc-123')
    for (const hash of ['', '#day-2026-12-20', '#entry-', '#entry-%E0%A4']) {
      expect(parseEntryHash(hash)).toBeNull()
    }
  })

  it('含特殊字符的 id 复制后经浏览器 hash 仍能还原', () => {
    const id = '中文 a[#1]:b%20'
    expect(parseEntryHash('#entry-a[#1]:b')).toBe('a[#1]:b')
    expect(parseEntryHash(new URL(entryHash(id), 'https://example.org/').hash)).toBe(id)
  })

  it('百分号和形似转义序列的字面值只解码一次', () => {
    const id = '%20%# 中文'
    expect(entryHash(id)).toBe('#entry-%2520%25%23%20%E4%B8%AD%E6%96%87')
    expect(parseEntryHash(entryHash(id))).toBe(id)
  })

  it('只消费当前成功跳转的定位，保留路径、参数和历史状态，允许再次使用同一定位', () => {
    const location = new URL('https://example.org/log/?demo=1#entry-a%25')
    const state = { page: 1 }
    const replaceState = vi.fn((_state: unknown, _title: string, url: string) => {
      location.href = new URL(url, location).href
    })
    vi.stubGlobal('window', { location, history: { state, replaceState } })
    try {
      consumeEntryHash('b')
      expect(replaceState).not.toHaveBeenCalled()
      consumeEntryHash('a%')
      expect(replaceState).toHaveBeenCalledWith(state, '', '/log/?demo=1')
      expect(location.hash).toBe('')
      location.hash = entryHash('a%')
      expect(parseEntryHash(location.hash)).toBe('a%')
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('记录定位和保留记录共用的跳转决策', () => {
  const ready = {
    ready: true, entries: [{ id: 'a' }, { id: 'b' }], filtered: [{ id: 'a' }],
    keptOpen: false, timelineMounted: true,
  }

  it('目标可见时直接跳转，隐藏时先清除筛选', () => {
    expect(decideEntryJump('a', ready)).toEqual({ kind: 'jump' })
    expect(decideEntryJump('b', ready)).toEqual({
      kind: 'prepare', clearFilters: true, closeKept: false,
    })
  })

  it('空结果先清筛选，等时间线挂载后再跳转', () => {
    const unmounted = { ...ready, timelineMounted: false }
    expect(decideEntryJump('a', { ...unmounted, filtered: [] })).toEqual({
      kind: 'prepare', clearFilters: true, closeKept: false,
    })
    expect(decideEntryJump('a', unmounted)).toEqual({ kind: 'wait' })
    expect(decideEntryJump('a', ready)).toEqual({ kind: 'jump' })
  })

  it('数据未就绪时等待，就绪后忽略不存在的目标，不动筛选和面板', () => {
    const empty = { ...ready, entries: [], filtered: [], keptOpen: true, timelineMounted: false }
    expect(decideEntryJump('a', { ...empty, ready: false })).toEqual({ kind: 'wait' })
    expect(decideEntryJump('a', empty)).toEqual({ kind: 'ignore' })
  })

  it('跳转前关闭保留记录面板，仅目标被隐藏时清筛选', () => {
    const open = { ...ready, keptOpen: true }
    expect(decideEntryJump('a', open)).toEqual({
      kind: 'prepare', clearFilters: false, closeKept: true,
    })
    expect(decideEntryJump('b', open)).toEqual({
      kind: 'prepare', clearFilters: true, closeKept: true,
    })
  })
})

describe('跳转前的筛选判断', () => {
  it('目标已在结果中时保留筛选', () => {
    expect(shouldClearFiltersForJump('a', [{ id: 'b' }, { id: 'a' }])).toBe(false)
  })

  it('结果仅含其他记录或没有匹配项时清除筛选', () => {
    expect(shouldClearFiltersForJump('a', [{ id: 'ab' }])).toBe(true)
    expect(shouldClearFiltersForJump('a', [])).toBe(true)
  })
})

describe('时间线跳转', () => {
  const rows = new Map<string, ReturnType<typeof mockRow>>()

  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => setTimeout(() => callback(16), 16))
    vi.stubGlobal('cancelAnimationFrame', clearTimeout)
    vi.stubGlobal('document', { getElementById: (id: string) => rows.get(id) ?? null })
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) })
  })

  afterEach(() => {
    rows.clear()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('StrictMode 清理再执行时保留待跳转 id，挂载后只跳转并高亮一次', () => {
    const pending = { current: 'a' }
    const { jump } = createEntryJump()
    const cancel = scheduleEntryJump(pending, jump)
    cancel?.()
    expect(vi.getTimerCount()).toBe(0)
    expect(pending.current).toBe('a')

    scheduleEntryJump(pending, jump)
    const row = mockRow()
    rows.set('entry-a', row)
    vi.advanceTimersByTime(16)
    expect(pending.current).toBeNull()
    expect(row.dataset).toHaveProperty('highlighted')
    expect(scheduleEntryJump(pending, jump)).toBeUndefined()
    vi.advanceTimersByTime(1500)
    expect(row.scrollIntoView).toHaveBeenCalledTimes(1)
    expect(row.dataset).not.toHaveProperty('highlighted')
  })

  it('旧帧不会执行或清掉后来选中的目标', () => {
    const pending = { current: 'a' }
    const jump = vi.fn()
    scheduleEntryJump(pending, jump)
    pending.current = 'b'
    vi.advanceTimersByTime(16)
    expect(jump).not.toHaveBeenCalled()
    expect(pending.current).toBe('b')
  })

  it('精确查找带特殊字符的 id，居中滚动并聚焦，1.5 秒后清除高亮', () => {
    const row = mockRow()
    rows.set('entry-a[#1]:b', row)
    createEntryJump().jump('a[#1]:b')
    expect(row.scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center' })
    expect(row.focus).toHaveBeenCalledWith({ preventScroll: true })
    vi.advanceTimersByTime(1499)
    expect(row.dataset).toHaveProperty('highlighted')
    vi.advanceTimersByTime(1)
    expect(row.dataset).not.toHaveProperty('highlighted')
  })

  it('偏好减少动态效果时立即滚动，仍然聚焦', () => {
    const matchMedia = vi.fn(() => ({ matches: true }))
    vi.stubGlobal('window', { matchMedia })
    const row = mockRow()
    rows.set('entry-a', row)
    createEntryJump().jump('a')
    expect(matchMedia).toHaveBeenCalledWith('(prefers-reduced-motion: reduce)')
    expect(row.scrollIntoView).toHaveBeenCalledWith({ behavior: 'auto', block: 'center' })
    expect(row.focus).toHaveBeenCalledWith({ preventScroll: true })
  })

  it('连续点击同一行重置计时，切换行和卸载时清理旧高亮及定时器', () => {
    const a = mockRow()
    const b = mockRow()
    rows.set('entry-a', a)
    rows.set('entry-b', b)
    const { jump, clear } = createEntryJump()
    jump('a')
    vi.advanceTimersByTime(1000)
    jump('a')
    vi.advanceTimersByTime(500)
    expect(a.dataset).toHaveProperty('highlighted')
    jump('b')
    expect(a.dataset).not.toHaveProperty('highlighted')
    expect(b.dataset).toHaveProperty('highlighted')
    expect(vi.getTimerCount()).toBe(1)
    clear()
    expect(b.dataset).not.toHaveProperty('highlighted')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('目标已经不可见时安全返回', () => {
    createEntryJump().jump('不存在')
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each([
    [false, 'smooth'],
    [true, 'auto'],
  ] as const)('日期标题滚到顶部并聚焦，减少动态效果为 %s 时使用 %s', (matches, behavior) => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches }) })
    const heading = mockRow()
    rows.set('day-2026-12-20', heading)
    createEntryJump().jumpToDay('2026-12-20')
    expect(heading.scrollIntoView).toHaveBeenCalledWith({ behavior, block: 'start' })
    expect(heading.focus).toHaveBeenCalledWith({ preventScroll: true })
    vi.advanceTimersByTime(1499)
    expect(heading.dataset).toHaveProperty('highlighted')
    vi.advanceTimersByTime(1)
    expect(heading.dataset).not.toHaveProperty('highlighted')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('日期和置顶记录之间切换时只有一个高亮，重复跳转重新计时，卸载时清理', () => {
    const heading = mockRow()
    const row = mockRow()
    rows.set('day-2026-12-20', heading)
    rows.set('entry-a', row)
    const { jumpToDay, jump, clear } = createEntryJump()
    jumpToDay('2026-12-20')
    vi.advanceTimersByTime(1000)
    jumpToDay('2026-12-20')
    vi.advanceTimersByTime(500)
    expect(heading.dataset).toHaveProperty('highlighted')
    jump('a')
    expect(heading.dataset).not.toHaveProperty('highlighted')
    expect(row.dataset).toHaveProperty('highlighted')
    jumpToDay('2026-12-20')
    expect(row.dataset).not.toHaveProperty('highlighted')
    expect(vi.getTimerCount()).toBe(1)
    clear()
    expect(heading.dataset).not.toHaveProperty('highlighted')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('日期标题已不存在时不滚动，也不启动计时器', () => {
    createEntryJump().jumpToDay('2026-12-20')
    expect(vi.getTimerCount()).toBe(0)
  })
})
