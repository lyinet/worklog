import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEntryJump } from './entryJump'

function mockRow() {
  return { dataset: {}, scrollIntoView: vi.fn(), focus: vi.fn() }
}

describe('时间线跳转', () => {
  const rows = new Map<string, ReturnType<typeof mockRow>>()

  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('document', { getElementById: (id: string) => rows.get(id) ?? null })
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) })
  })

  afterEach(() => {
    rows.clear()
    vi.unstubAllGlobals()
    vi.useRealTimers()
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
})
