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

function renderCopy(duration = 1800) {
  let copy!: ReturnType<typeof useCopyFeedback>['copy']
  function Probe() {
    copy = useCopyFeedback(duration).copy
    return null
  }
  renderToStaticMarkup(createElement(Probe))
  return copy
}

function mockFallback(execCommand: () => boolean) {
  const event = { clipboardData: { setData: vi.fn() }, preventDefault: vi.fn() }
  const textarea = {
    set value(text: string) { this.normalized = text.replace(/\r\n?/g, '\n') },
    get value() { return this.normalized },
    normalized: '',
    setAttribute: vi.fn(), select: vi.fn(), setSelectionRange: vi.fn(), remove: vi.fn(),
    oncopy: null as ((e: typeof event) => void) | null,
  }
  const command = vi.fn(() => {
    textarea.oncopy?.(event)
    return execCommand()
  })
  vi.stubGlobal('document', {
    createElement: () => textarea, body: { appendChild: vi.fn() }, execCommand: command,
  })
  return { textarea, command, event }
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

  it.each(['返回 false', '抛错'])('剪贴板拒绝写入且回退%s 时只反馈失败', async (failure) => {
    writeText.mockRejectedValueOnce(new Error('拒绝写入'))
    const { textarea, command } = mockFallback(() => {
      if (failure === '抛错') throw new Error('无法复制')
      return false
    })
    await renderCopy()('正文', '已复制纯文本')
    expect(command).toHaveBeenCalledWith('copy')
    expect(textarea.remove).toHaveBeenCalledOnce()
    expect(publish.mock.calls).toEqual([[null], [{ key: '已复制纯文本', ok: false }]])
  })

  it('回退时跳过 textarea 的换行归一化，写入原文', async () => {
    const text = '  #测试\r\n第二行\n  '
    writeText.mockRejectedValueOnce(new Error('拒绝写入'))
    const { event } = mockFallback(() => true)
    await renderCopy()(text, '已复制纯文本')
    expect(writeText).toHaveBeenCalledWith(text)
    expect(event.clipboardData.setData).toHaveBeenCalledWith('text/plain', text)
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(publish).toHaveBeenLastCalledWith({ key: '已复制纯文本', ok: true })
  })

  it('回退无法写入原始换行时，即使命令成功也反馈失败', async () => {
    writeText.mockRejectedValueOnce(new Error('拒绝写入'))
    const { event } = mockFallback(() => true)
    event.clipboardData.setData.mockImplementation(() => { throw new Error('拒绝原文') })
    await renderCopy()('第一行\r\n第二行', '已复制纯文本')
    expect(publish).toHaveBeenLastCalledWith({ key: '已复制纯文本', ok: false })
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

  it('连续复制周报时，迟到的 Markdown 成功不会覆盖纯文本失败反馈', async () => {
    let finishMarkdown!: () => void
    writeText.mockReturnValueOnce(new Promise<void>(resolve => { finishMarkdown = resolve }))
      .mockRejectedValueOnce(new Error('拒绝写入'))
    const copy = renderCopy()
    const pending = copy('# 工作周报\n\n备注：版本发布')
    const plain = '工作周报\n备注：版本发布'
    await copy(plain)
    finishMarkdown()
    await pending

    expect(publish.mock.calls).toEqual([[null], [null], [{ key: plain, ok: false }]])
    expect(vi.getTimerCount()).toBe(1)
  })

  it('连续复制两条每日备注，上一条到期不影响下一条的反馈，满 2000ms 后清除', async () => {
    const copy = renderCopy(2000)
    await copy('2026-12-28\n发布', '2026-12-28')
    vi.advanceTimersByTime(1000)
    await copy('2026-12-25\n复盘', '2026-12-25')
    vi.advanceTimersByTime(1999)
    expect(publish).toHaveBeenLastCalledWith({ key: '2026-12-25', ok: true })
    vi.advanceTimersByTime(1)
    expect(publish).toHaveBeenLastCalledWith(null)
    expect(vi.getTimerCount()).toBe(0)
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
