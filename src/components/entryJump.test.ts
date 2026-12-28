import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEntryJump, scheduleEntryJump, shouldClearFiltersForJump } from './entryJump'

function mockRow() {
  return { dataset: {}, scrollIntoView: vi.fn(), focus: vi.fn() }
}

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
