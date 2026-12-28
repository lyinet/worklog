import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useCopyFeedback, type CopyFeedback } from './clipboard'
import { searchCopyLabel } from './SearchBar'

// 服务端渲染不会执行 effect 或重渲染。接住清理函数和状态更新，保留真实的 ref 和复制逻辑。
const publish = vi.fn<(value: CopyFeedback | null) => void>()
let unmount: () => void
vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  useState: () => [null, publish],
  useEffect: (setup: () => () => void) => { unmount = setup() },
}))

function renderCopy() {
  let copy!: ReturnType<typeof useCopyFeedback>['copy']
  function Probe() {
    copy = useCopyFeedback(1800).copy
    return null
  }
  renderToStaticMarkup(createElement(Probe))
  return copy
}

describe('useCopyFeedback', () => {
  const writeText = vi.fn<(text: string) => Promise<void>>()

  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('window', { setTimeout, clearTimeout })
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    writeText.mockResolvedValue(undefined)
  })

  afterEach(() => {
    vi.clearAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('剪贴板拒绝写入且没有 DOM 可回退时显示复制失败，到期恢复', async () => {
    writeText.mockRejectedValueOnce(new Error('拒绝写入'))
    const copy = renderCopy()
    const key = Symbol()
    await copy('搜索结果', key)
    expect(writeText).toHaveBeenCalledWith('搜索结果')
    const feedback = publish.mock.lastCall?.[0] ?? null
    expect(feedback).toEqual({ key, ok: false })
    expect(searchCopyLabel(feedback, key)).toBe('复制失败')
    expect(searchCopyLabel(feedback, Symbol())).toBe('复制结果')
    vi.advanceTimersByTime(1800)
    expect(publish).toHaveBeenLastCalledWith(null)
  })

  it('写入返回时结果已变化，旧的成功反馈不会显示在新结果上', async () => {
    const copy = renderCopy()
    const previous = Symbol()
    const pending = copy('旧结果', previous)
    const current = Symbol()
    await pending
    const feedback = publish.mock.lastCall?.[0] ?? null
    expect(searchCopyLabel(feedback, previous)).toBe('已复制')
    expect(searchCopyLabel(feedback, current)).toBe('复制结果')
  })

  it('时间线沿用日期键，周报默认用正文作键，重复复制和卸载都会清理计时器', async () => {
    const copy = renderCopy()
    await copy('日报内容', '2026-12-27')
    expect(publish).toHaveBeenLastCalledWith({ key: '2026-12-27', ok: true })
    await copy('周报内容')
    expect(publish).toHaveBeenLastCalledWith({ key: '周报内容', ok: true })
    expect(vi.getTimerCount()).toBe(1)
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('卸载后才完成的写入不触发反馈或新计时器', async () => {
    const copy = renderCopy()
    const pending = copy('搜索结果', Symbol())
    unmount()
    await pending
    expect(publish.mock.calls).toEqual([[null]])
    expect(vi.getTimerCount()).toBe(0)
  })
})
