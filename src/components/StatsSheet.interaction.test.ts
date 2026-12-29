import {
  Children, createElement, isValidElement, useEffect, useMemo, useRef, useState,
  type ComponentProps, type JSX, type ReactNode,
} from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../App'
import { createFilterPreset, isPresetActive, presetToFilters } from '../domain/filterPresets'
import { applyFilters, EMPTY_FILTERS } from '../domain/search'
import { computeStats } from '../domain/stats'
import type { Entry } from '../domain/types'
import * as entriesState from '../state/useEntries'
import { MenuSheet } from './MenuSheet'
import { SearchBar, useSearchCopy } from './SearchBar'
import { StatsSheet } from './StatsSheet'
import { TopBar } from './TopBar'

vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof import('react')>()
  return {
    ...react,
    useState: vi.fn(react.useState),
    useMemo: vi.fn(react.useMemo),
    useRef: vi.fn(react.useRef),
    useEffect: vi.fn(react.useEffect),
  }
})

const now = new Date(2026, 4, 6, 12).getTime()

function record(id: string, day: string, ...tags: string[]): Entry {
  const createdAt = new Date(day + 'T12:00:00').getTime()
  return { id, text: '测试记录 ' + id, tags, createdAt, updatedAt: createdAt }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(now)
  vi.stubGlobal('window', { location: { search: '' }, setTimeout, clearTimeout })
  vi.stubGlobal('requestAnimationFrame', vi.fn())
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

// 从实际 JSX 取事件，单独收集可由读屏软件播报的状态。
function mountSheet(props: ComponentProps<typeof StatsSheet>) {
  const { render, unmount } = mountView(() => {
    const buttons = new Map<string, JSX.Element>()
    const inputs = new Map<string, JSX.Element>()
    const text: string[] = []
    const statuses: string[] = []
    function visit(nodes: ReactNode) {
      Children.forEach(nodes, child => {
        if (typeof child === 'string' || typeof child === 'number') text.push(String(child))
        if (!isValidElement<{ children?: ReactNode; 'aria-label'?: string; role?: string }>(child)) return
        if (child.props.role === 'status') statuses.push(Children.toArray(child.props.children).join(''))
        if (typeof child.type === 'function') {
          const elementProps = child.props
          const component = child.type as (props: typeof elementProps) => ReactNode
          visit(component(elementProps))
        } else if (child.type === 'label') {
          const [label, input] = Children.toArray(child.props.children)
          if (typeof label === 'string' && isValidElement<{ type: string }>(input)
            && input.type === 'input' && input.props.type === 'date') {
            inputs.set(label, input)
          }
        } else if (child.type === 'button') {
          const label = child.props['aria-label'] ?? child.props.children
          if (typeof label === 'string') {
            const backdrop = label === '关闭' && child.props.children == null
            buttons.set(backdrop ? '背景' : label, child)
          }
        } else {
          visit(child.props.children)
        }
      })
    }
    const dialog = StatsSheet(props)
    visit(dialog)
    return { dialog, buttons, inputs, text, statuses }
  })
  function button(label: string) {
    const control = render().buttons.get(label)
    if (!control) throw new Error('未找到统计按钮 ' + label)
    return control.props
  }
  function dateInput(label: string) {
    const input = render().inputs.get(label)
    if (!input) throw new Error('未找到日期输入框 ' + label)
    return input.props
  }
  return {
    button,
    unmount,
    click: (label: string) => button(label).onClick(),
    labels: () => [...render().buttons.keys()],
    text: () => render().text,
    statuses: () => render().statuses,
    dateInput,
    dates: () => ({ start: dateInput('开始日期').value, end: dateInput('结束日期').value }),
    changeDate: (label: string, value: string) => dateInput(label).onChange({ target: { value } }),
    updateEntries(entries: Entry[]) {
      props = { ...props, entries, stats: computeStats(entries) }
      render()
    },
    escape() {
      const preventDefault = vi.fn()
      render().dialog.props.onCancel({ preventDefault })
      expect(preventDefault).toHaveBeenCalledOnce()
    },
  }
}

// 仅在读取当前视图时替代 hooks，App 仍由 React 驱动。保留真实复制逻辑依赖的
// ref 和挂载清理，记录清空时也卸载位于面板末尾的 TagBars。
function mountView<T>(view: () => T) {
  const state: unknown[] = []
  const cleanups = new Map<number, () => void>()
  function disposeFrom(first: number) {
    for (const [slot, cleanup] of cleanups) {
      if (slot < first) continue
      cleanup()
      cleanups.delete(slot)
    }
    state.length = first
  }
  function render() {
    let index = 0
    vi.mocked(useState).mockImplementation((initial?: unknown) => {
      const slot = index++
      if (!(slot in state)) state[slot] = initial
      return [state[slot], (value: unknown) => {
        state[slot] = typeof value === 'function' ? value(state[slot]) : value
      }]
    })
    vi.mocked(useMemo).mockImplementation(<V>(factory: () => V, deps: readonly unknown[]) => {
      const slot = index++
      const cached = state[slot] as { deps: readonly unknown[]; value: V } | undefined
      if (cached && cached.deps.length === deps.length && deps.every((dep, i) => Object.is(dep, cached.deps[i]))) {
        return cached.value
      }
      const value = factory()
      state[slot] = { deps, value }
      return value
    })
    vi.mocked(useRef).mockImplementation((initial: unknown) => {
      const slot = index++
      return (state[slot] ??= { current: initial }) as { current: unknown }
    })
    vi.mocked(useEffect).mockImplementation(setup => {
      const slot = index++
      if (!cleanups.has(slot)) cleanups.set(slot, setup() || (() => {}))
    })
    try {
      const result = view()
      disposeFrom(index)
      return result
    } finally {
      vi.mocked(useState).mockReset()
      vi.mocked(useMemo).mockReset()
      vi.mocked(useRef).mockReset()
      vi.mocked(useEffect).mockReset()
    }
  }
  return { render, unmount: () => disposeFrom(0) }
}

function openSheet(entries: Entry[], snapshot = now) {
  return mountSheet({ stats: computeStats(entries, snapshot), entries, onSearch: vi.fn(), onClose: vi.fn() })
}

const manyTags = Array.from({ length: 10 }, (_, i) => 'tag' + i)
const many = [record('many', '2026-05-06', ...manyTags), record('plain', '2026-05-05')]

describe('复制标签分布', () => {
  const button = '复制标签分布'
  const success = '已复制'
  const failure = '复制失败，请重试'
  const writeText = vi.fn<(text: string) => Promise<void>>()
  const execCommand = vi.fn<(command: string) => boolean>()
  const textarea = {
    value: '', setAttribute: vi.fn(), select: vi.fn(), setSelectionRange: vi.fn(), remove: vi.fn(),
  }

  beforeEach(() => {
    writeText.mockReset().mockResolvedValue(undefined)
    execCommand.mockReset().mockReturnValue(false)
    textarea.value = ''
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    vi.stubGlobal('document', {
      createElement: () => textarea, body: { appendChild: vi.fn() }, execCommand,
    })
  })

  async function copy(sheet: ReturnType<typeof openSheet>) {
    sheet.click(button)
    await vi.advanceTimersByTimeAsync(0)
  }

  // 只延后下一次浏览器写入，实际的回退、请求顺序和计时器仍由 useCopyFeedback 处理。
  function deferWrite() {
    let finish!: (ok: boolean) => void
    writeText.mockReturnValueOnce(new Promise<void>((resolve, reject) => {
      finish = ok => ok ? resolve() : reject(new Error('拒绝写入'))
    }))
    return async (ok: boolean) => {
      finish(ok)
      await vi.advanceTimersByTimeAsync(0)
    }
  }

  it('折叠和展开都复制全部标签，展开收起保留状态提示，提示到期清除', async () => {
    const sheet = openSheet(many)
    const expected = [
      '标签分布：全部', ...manyTags.map(tag => `#${tag}：1 条`),
      '无标签：1 条', '多标签记录会分别计入各个标签。',
    ].join('\n')
    expect(sheet.labels()).not.toContain('查看 #tag9 的 1 条记录')
    expect(sheet.statuses()).toEqual([''])
    expect(sheet.button(button).disabled).toBe(false)
    await copy(sheet)
    expect(sheet.statuses()).toEqual([success])
    sheet.click('显示全部 10 个标签')
    expect(sheet.labels()).toContain('查看 #tag9 的 1 条记录')
    expect(sheet.statuses()).toEqual([success])
    const finish = deferWrite()
    sheet.click(button)
    expect(writeText.mock.calls).toEqual([[expected], [expected]])
    sheet.click('收起')
    expect(sheet.statuses()).toEqual([''])
    await finish(true)
    expect(sheet.statuses()).toEqual([success])
    vi.advanceTimersByTime(2000)
    expect(sheet.statuses()).toEqual([''])
  })

  it.each([
    ['本周', '2026-05-25 ~ 2026-05-31', 'may'],
    ['本月', '2026-05-01 ~ 2026-05-31', 'may'],
    ['上月', '2026-04-01 ~ 2026-04-30', 'apr'],
    ['自选日期', '2026-05-01 ~ 2026-05-31', 'may'],
  ])('面板打开后跨周跨月，%s 复制原快照中的日期和条数', async (label, dates, tag) => {
    const sheet = openSheet([
      record('apr', '2026-04-30', 'apr'), record('may', '2026-05-31', 'may'), record('jun', '2026-06-01', 'jun'),
    ], new Date(2026, 4, 31, 23, 59, 59, 999).getTime())
    sheet.click(label)
    vi.setSystemTime(new Date(2026, 5, 1))
    await copy(sheet)
    expect(writeText.mock.calls).toEqual([[`标签分布：${dates}\n#${tag}：1 条`]])
  })

  it('预设空范围禁用，只有无标签记录的范围可复制', async () => {
    const sheet = openSheet([record('plain', '2026-04-30')])
    sheet.click('本周')
    expect(sheet.button(button).disabled).toBe(true)
    await copy(sheet)
    expect(writeText).not.toHaveBeenCalled()
    expect(execCommand).not.toHaveBeenCalled()
    sheet.click('上月')
    expect(sheet.button(button).disabled).toBe(false)
    await copy(sheet)
    expect(writeText.mock.calls).toEqual([['标签分布：2026-04-01 ~ 2026-04-30\n无标签：1 条']])
    expect(sheet.statuses()).toEqual([success])
  })

  it.each([
    ['开始日期', ''], ['结束日期', ''], ['开始日期', '2026-05-07'], ['结束日期', '2026-05-04'],
  ])('自选%s为「%s」时禁用，直接调用也不写入，修正后可复制', async (field, value) => {
    const sheet = openSheet([record('a', '2026-05-06', 'a')])
    sheet.click('自选日期')
    sheet.changeDate(field, value)
    expect(sheet.button(button).disabled).toBe(true)
    await copy(sheet)
    expect(writeText).not.toHaveBeenCalled()
    expect(execCommand).not.toHaveBeenCalled()
    sheet.changeDate(field, '2026-05-06')
    expect(sheet.button(button).disabled).toBe(false)
    await copy(sheet)
    const start = field === '开始日期' ? '2026-05-06' : '2026-05-01'
    expect(writeText.mock.calls).toEqual([[`标签分布：${start} ~ 2026-05-06\n#a：1 条`]])
    expect(sheet.statuses()).toEqual([success])
  })

  it('主接口与备用复制都失败时播报失败，保留按钮供重试', async () => {
    const sheet = openSheet([record('a', '2026-05-06', 'a')])
    writeText.mockRejectedValueOnce(new Error('拒绝写入'))
    await copy(sheet)
    expect(execCommand).toHaveBeenCalledWith('copy')
    expect(sheet.statuses()).toEqual([failure])
    expect(sheet.button(button).disabled).toBe(false)
    await copy(sheet)
    expect(writeText.mock.calls).toEqual([['标签分布：全部\n#a：1 条'], ['标签分布：全部\n#a：1 条']])
    expect(execCommand).toHaveBeenCalledOnce()
    expect(sheet.statuses()).toEqual([success])
  })

  it('主接口拒绝但备用复制成功，写入同一份纯文本并清理临时输入框', async () => {
    const sheet = openSheet([record('a', '2026-05-06', 'a')])
    writeText.mockRejectedValueOnce(new Error('拒绝写入'))
    execCommand.mockReturnValueOnce(true)
    await copy(sheet)
    expect(execCommand).toHaveBeenCalledWith('copy')
    expect(textarea.value).toBe('标签分布：全部\n#a：1 条')
    expect(writeText).toHaveBeenCalledWith(textarea.value)
    expect(textarea.remove).toHaveBeenCalledOnce()
    expect(sheet.statuses()).toEqual([success])
  })

  const outcomes = [{ ok: true, label: success }, { ok: false, label: failure }]
  const monthEnd = new Date(2026, 4, 31, 12).getTime()

  it.each(outcomes)('切换范围或修改任一端日期，立即清除「$label」', async ({ ok, label }) => {
    const sheet = openSheet(many, monthEnd)
    for (const change of [
      () => sheet.click('本月'),
      () => sheet.click('自选日期'),
      () => sheet.changeDate('开始日期', '2026-05-02'),
      () => sheet.changeDate('结束日期', '2026-05-30'),
    ]) {
      if (!ok) writeText.mockRejectedValueOnce(new Error('拒绝写入'))
      await copy(sheet)
      expect(sheet.statuses()).toEqual([label])
      change()
      expect(sheet.statuses()).toEqual([''])
    }
    // 月末的本月与未编辑的自选日期产生完全相同的文本。
    expect(writeText).toHaveBeenCalledTimes(4)
    expect(writeText.mock.calls[1]).toEqual(writeText.mock.calls[2])
  })

  it.each(outcomes)('切到相同日期的另一种范围，迟到的「$label」不显示', async ({ ok }) => {
    const sheet = openSheet(many, monthEnd)
    sheet.click('本月')
    const finish = deferWrite()
    sheet.click(button)
    sheet.click('自选日期')
    expect(sheet.dates()).toEqual({ start: '2026-05-01', end: '2026-05-31' })
    await finish(ok)
    expect(sheet.statuses()).toEqual([''])
    sheet.click('本月')
    expect(sheet.statuses()).toEqual([''])
  })

  it.each(outcomes)('写入完成前切换再切回或改回原日期，忽略迟到的「$label」', async ({ ok }) => {
    const sheet = openSheet(many)
    sheet.click('自选日期')
    for (const roundTrip of [
      () => {
        sheet.click('本周')
        sheet.click('自选日期')
      },
      () => {
        sheet.changeDate('开始日期', '2026-05-02')
        sheet.changeDate('开始日期', '2026-05-01')
      },
      () => {
        sheet.changeDate('结束日期', '2026-05-07')
        sheet.changeDate('结束日期', '2026-05-06')
      },
    ]) {
      const finish = deferWrite()
      sheet.click(button)
      roundTrip()
      expect(sheet.dates()).toEqual({ start: '2026-05-01', end: '2026-05-06' })
      await finish(ok)
      expect(sheet.statuses()).toEqual([''])
    }
    expect(writeText).toHaveBeenCalledTimes(3)
  })

  it.each(outcomes)('旧范围迟到的「$label」不能覆盖新范围的相反结果', async ({ ok }) => {
    const sheet = openSheet(many)
    const finish = deferWrite()
    sheet.click(button)
    sheet.click('本周')
    if (ok) writeText.mockRejectedValueOnce(new Error('拒绝写入'))
    await copy(sheet)
    const current = ok ? failure : success
    expect(sheet.statuses()).toEqual([current])
    vi.advanceTimersByTime(1000)
    await finish(ok)
    expect(sheet.statuses()).toEqual([current])
    vi.advanceTimersByTime(1000)
    expect(sheet.statuses()).toEqual([''])
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each(outcomes)('关闭卸载后才返回「$label」，不创建提示计时器，重开无反馈', async ({ ok }) => {
    const sheet = openSheet(many)
    const finish = deferWrite()
    sheet.click(button)
    expect(writeText).toHaveBeenCalledOnce()
    sheet.click('关闭')
    sheet.unmount()
    await finish(ok)
    expect(vi.getTimerCount()).toBe(0)
    expect(openSheet(many).statuses()).toEqual([''])
  })

  it('写入期间同一周的记录改了标签，旧成功失效，重试复制更新后的分布', async () => {
    const sheet = openSheet([record('one', '2026-05-06', 'a')])
    sheet.click('本周')
    const finish = deferWrite()
    sheet.click(button)
    sheet.updateEntries([record('one', '2026-05-06', 'b', 'c')])
    expect(sheet.labels()).not.toContain('查看 #a 的 1 条记录')
    expect(sheet.labels()).toContain('查看 #b 的 1 条记录')
    await finish(true)
    expect(sheet.statuses()).toEqual([''])
    await copy(sheet)
    expect(writeText.mock.calls).toEqual([
      ['标签分布：2026-05-04 ~ 2026-05-10\n#a：1 条'],
      ['标签分布：2026-05-04 ~ 2026-05-10\n#b：1 条\n#c：1 条\n多标签记录会分别计入各个标签。'],
    ])
    expect(sheet.statuses()).toEqual([success])
  })

  it('写入期间跨月更新记录，未编辑的自选日期、条数和下次复制一起更新', async () => {
    const may = record('may', '2026-05-31', 'a')
    const june = record('june', '2026-06-01', 'b')
    const sheet = openSheet([may], monthEnd)
    sheet.click('自选日期')
    const finish = deferWrite()
    sheet.click(button)
    expect(writeText).toHaveBeenLastCalledWith('标签分布：2026-05-01 ~ 2026-05-31\n#a：1 条')
    vi.setSystemTime(new Date(2026, 5, 1, 12))
    sheet.updateEntries([may, june])
    expect(sheet.dates()).toEqual({ start: '2026-06-01', end: '2026-06-01' })
    expect(sheet.labels()).toContain('查看 #b 的 1 条记录')
    await finish(true)
    expect(sheet.statuses()).toEqual([''])
    await copy(sheet)
    expect(writeText).toHaveBeenLastCalledWith('标签分布：2026-06-01 ~ 2026-06-01\n#b：1 条')
    expect(sheet.statuses()).toEqual([success])
    sheet.updateEntries([may, june, record('added', '2026-06-01', 'b')])
    expect(sheet.statuses()).toEqual([''])
    await copy(sheet)
    expect(writeText).toHaveBeenLastCalledWith('标签分布：2026-06-01 ~ 2026-06-01\n#b：2 条')
  })

  it('写入期间已编辑的范围变空又恢复，保留日期并忽略旧失败', async () => {
    const sheet = openSheet(many)
    sheet.click('自选日期')
    sheet.changeDate('开始日期', '2026-05-06')
    const finish = deferWrite()
    sheet.click(button)
    sheet.updateEntries([record('outside', '2026-05-05', 'x')])
    expect(sheet.button(button).disabled).toBe(true)
    expect(sheet.text()).toContain('这段时间没有记录')
    await copy(sheet)
    expect(writeText).toHaveBeenCalledOnce()
    await finish(false)
    expect(sheet.text()).not.toContain(failure)
    sheet.updateEntries([record('plain', '2026-05-06')])
    expect(sheet.dates()).toEqual({ start: '2026-05-06', end: '2026-05-06' })
    expect(sheet.statuses()).toEqual([''])
    await copy(sheet)
    expect(writeText).toHaveBeenLastCalledWith('标签分布：2026-05-06 ~ 2026-05-06\n无标签：1 条')
    expect(sheet.statuses()).toEqual([success])
  })

  it('所有记录清空时移除标签分布，迟到的结果不影响重新出现的控件', async () => {
    const sheet = openSheet(many)
    sheet.click('本周')
    const finish = deferWrite()
    sheet.click(button)
    sheet.updateEntries([])
    expect(sheet.labels()).not.toContain(button)
    expect(sheet.text()).toContain('还没有记录')
    sheet.updateEntries([record('next', '2026-05-06', 'new')])
    await finish(true)
    expect(vi.getTimerCount()).toBe(0)
    expect(sheet.statuses()).toEqual([''])
    await copy(sheet)
    expect(writeText).toHaveBeenLastCalledWith('标签分布：全部\n#new：1 条')
  })

  it('统计与搜索复制并发时各自播报，卸载统计不清除搜索的提示或计时器', async () => {
    const search = mountView(() => useSearchCopy(many, EMPTY_FILTERS, 'newest'))
    const sheet = openSheet(many)
    const finish = deferWrite()
    sheet.click(button)
    search.render().copyPlainText()
    await vi.advanceTimersByTimeAsync(0)
    expect(writeText).toHaveBeenLastCalledWith(expect.stringContaining('测试记录 many'))
    expect(search.render().copyAnnouncement).toBe('已复制纯文本')
    await finish(false)
    expect(sheet.statuses()).toEqual([failure])
    expect(search.render().plainCopyLabel).toBe('已复制纯文本')
    sheet.unmount()
    expect(vi.getTimerCount()).toBe(1)
    vi.advanceTimersByTime(1799)
    expect(search.render().copyAnnouncement).toBe('已复制纯文本')
    vi.advanceTimersByTime(1)
    expect(search.render().plainCopyLabel).toBe('复制纯文本')
    expect(search.render().copyAnnouncement).toBe('')
    search.unmount()
  })
})

describe('标签分布控件', () => {
  it('默认全部且只显示前八，展开和收起不影响无标签行', () => {
    const sheet = openSheet(many)
    const rows = () => sheet.labels().filter(label => label.startsWith('查看 #'))
    const all = manyTags.map(tag => '查看 #' + tag + ' 的 1 条记录')
    expect(sheet.button('全部')['aria-pressed']).toBe(true)
    expect(rows()).toEqual(all.slice(0, 8))
    expect(sheet.labels()).toContain('查看 1 条无标签记录')
    expect(sheet.button('显示全部 10 个标签')['aria-expanded']).toBe(false)
    sheet.click('显示全部 10 个标签')
    expect(rows()).toEqual(all)
    expect(sheet.button('收起')['aria-expanded']).toBe(true)
    sheet.click('收起')
    expect(rows()).toEqual(all.slice(0, 8))
    expect(sheet.labels()).toContain('查看 1 条无标签记录')
  })

  it('从展开状态切换到同样超过八个标签的范围会折叠，切回来仍折叠', () => {
    const sheet = openSheet(many)
    for (const label of ['本周', '本月', '全部']) {
      sheet.click('显示全部 10 个标签')
      sheet.click(label)
      expect(sheet.button(label)['aria-pressed']).toBe(true)
      expect(sheet.labels()).not.toContain('查看 #tag8 的 1 条记录')
      expect(sheet.labels()).toContain('显示全部 10 个标签')
    }
  })

  it('正好八个标签没有展开按钮，也没有无标签行', () => {
    const sheet = openSheet([record('eight', '2026-05-06', ...manyTags.slice(0, 8))])
    const labels = sheet.labels()
    expect(labels.filter(label => label.startsWith('查看 #'))).toHaveLength(8)
    expect(labels.join(' ')).not.toMatch(/显示全部|收起|无标签/)
  })

  it('区分只有无标签记录、只有标签记录和没有记录的范围', () => {
    const sheet = openSheet([
      record('plain', '2026-04-03'), record('also-plain', '2026-04-12'),
      record('tagged', '2026-05-01', 'a'),
    ])
    sheet.click('上月')
    expect(sheet.labels()).toContain('查看 2 条无标签记录')
    expect(sheet.text()).not.toContain('这段时间没有记录')
    sheet.click('本月')
    expect(sheet.labels()).toContain('查看 #a 的 1 条记录')
    expect(sheet.labels().join(' ')).not.toContain('无标签')
    sheet.click('本周')
    expect(sheet.text()).toContain('这段时间没有记录')
    expect(sheet.labels().join(' ')).not.toMatch(/查看 #|无标签|显示全部/)
  })
})

describe('自选日期标签分布', () => {
  const invalidMessage = '请选择有效日期，结束日期不能早于开始日期。'

  it.each([
    ['2026-05-06T00:00:00.000', '2026-05-01', '2026-05-06', '2026-05-07'],
    ['2026-05-31T23:59:59.999', '2026-05-01', '2026-05-31', '2026-06-01'],
    ['2025-12-31T23:59:59.999', '2025-12-01', '2025-12-31', '2026-01-01'],
  ])('时钟已到次日，仍按本地快照 %s 初始化月初至今天', (snapshot, start, end, next) => {
    vi.setSystemTime(new Date(next + 'T00:00:00'))
    const sheet = openSheet([
      record('first', start, 'a'), record('last', end, 'a'), record('next', next, 'a'),
    ], new Date(snapshot).getTime())
    expect(sheet.button('全部')['aria-pressed']).toBe(true)
    expect(sheet.labels()).toContain('查看 #a 的 3 条记录')
    sheet.click('自选日期')
    expect(sheet.button('自选日期')['aria-pressed']).toBe(true)
    expect(sheet.dates()).toEqual({ start, end })
    expect(sheet.labels()).toContain('查看 #a 的 2 条记录')
  })

  it.each([
    ['开始日期', ''],
    ['结束日期', ''],
    ['开始日期', '2026-02-29'],
    ['开始日期', '1900-02-29'],
    ['开始日期', '2026-02-30'],
    ['开始日期', '2026-5-01'],
    ['结束日期', '2026/05/06'],
    ['开始日期', '2026-05-07'],
  ])('%s 为「%s」时保留输入，隐藏所有行，修正后恢复', (field, value) => {
    const sheet = openSheet(many)
    sheet.click('自选日期')
    sheet.click('显示全部 10 个标签')
    const original = sheet.dates()
    const key = field === '开始日期' ? 'start' : 'end'
    sheet.changeDate(field, value)
    expect(sheet.dates()).toEqual({ ...original, [key]: value })
    expect(sheet.dateInput(field)['aria-invalid']).toBe(true)
    expect(sheet.text()).toContain(invalidMessage)
    expect(sheet.text()).not.toContain('这段时间没有记录')
    expect(sheet.labels().join(' ')).not.toMatch(/查看 #|无标签|显示全部|收起/)

    sheet.changeDate(field, original[key])
    expect(sheet.dateInput(field)['aria-invalid']).toBe(false)
    expect(sheet.text()).not.toContain(invalidMessage)
    expect(sheet.labels()).toContain('查看 #tag0 的 1 条记录')
    expect(sheet.labels()).toContain('查看 1 条无标签记录')
    expect(sheet.button('显示全部 10 个标签')['aria-expanded']).toBe(false)
  })

  it('允许先把结束日期选到上月，再把开始日期改成同一天', () => {
    const sheet = openSheet([...many, record('apr', '2026-04-30', 'apr')])
    sheet.click('自选日期')
    // 原生日期选择器会禁用 min 之前的日期，直接触发 onChange 无法模拟该限制。
    expect(sheet.dateInput('结束日期').min).toBeUndefined()
    sheet.changeDate('结束日期', '2026-04-30')
    expect(sheet.dates()).toEqual({ start: '2026-05-01', end: '2026-04-30' })
    expect(sheet.text()).toContain(invalidMessage)
    sheet.changeDate('开始日期', '2026-04-30')
    expect(sheet.text()).not.toContain(invalidMessage)
    expect(sheet.labels()).toContain('查看 #apr 的 1 条记录')
    expect(sheet.labels().join(' ')).not.toMatch(/#tag|无标签/)
  })

  it('区分有效空范围和只有无标签记录的范围', () => {
    const sheet = openSheet(many)
    sheet.click('自选日期')
    sheet.changeDate('结束日期', '2026-05-04')
    expect(sheet.text()).toContain('这段时间没有记录')
    expect(sheet.text()).not.toContain(invalidMessage)
    expect(sheet.labels().join(' ')).not.toMatch(/查看 #|无标签|显示全部/)
    sheet.changeDate('结束日期', '2026-05-05')
    expect(sheet.text()).not.toContain('这段时间没有记录')
    expect(sheet.labels()).toContain('查看 1 条无标签记录')
    expect(sheet.labels().join(' ')).not.toMatch(/查看 #|显示全部/)
  })

  it('修改开始日期、结束日期或切换预设，即使标签数没变也折叠', () => {
    const sheet = openSheet(many)
    sheet.click('自选日期')
    for (const change of [
      () => sheet.changeDate('开始日期', '2026-05-02'),
      () => sheet.changeDate('结束日期', '2026-05-07'),
      () => sheet.click('本周'),
    ]) {
      sheet.click('显示全部 10 个标签')
      expect(sheet.labels()).toContain('查看 #tag9 的 1 条记录')
      change()
      expect(sheet.button('显示全部 10 个标签')['aria-expanded']).toBe(false)
      expect(sheet.labels()).not.toContain('查看 #tag9 的 1 条记录')
    }
  })

  it('跨月更新记录时，未编辑的日期和标签一起跟随新快照', () => {
    const entries = [record('may', '2026-05-31', 'may')]
    const sheet = openSheet(entries, new Date(2026, 4, 31, 23, 59, 59, 999).getTime())
    sheet.click('自选日期')
    vi.setSystemTime(new Date(2026, 5, 1))
    expect(sheet.dates()).toEqual({ start: '2026-05-01', end: '2026-05-31' })
    expect(sheet.labels()).toContain('查看 #may 的 1 条记录')
    sheet.updateEntries([...entries, record('jun', '2026-06-01', 'jun')])
    expect(sheet.dates()).toEqual({ start: '2026-06-01', end: '2026-06-01' })
    expect(sheet.labels()).toContain('查看 #jun 的 1 条记录')
    expect(sheet.labels()).not.toContain('查看 #may 的 1 条记录')
  })

  it('已编辑的日期跨月保留，按最新记录重新计数', () => {
    const entries = [record('old', '2026-05-05', 'a')]
    const sheet = openSheet(entries)
    sheet.click('自选日期')
    sheet.changeDate('开始日期', '2026-05-05')
    expect(sheet.labels()).toContain('查看 #a 的 1 条记录')
    vi.setSystemTime(new Date(2026, 5, 1))
    sheet.updateEntries([
      ...entries, record('added', '2026-05-06', 'a'), record('outside', '2026-06-01', 'a'),
    ])
    expect(sheet.dates()).toEqual({ start: '2026-05-05', end: '2026-05-06' })
    expect(sheet.labels()).toContain('查看 #a 的 2 条记录')
  })

  it('自选上月单日不影响连续天数、周月对比、热力图和预设', () => {
    const sheet = openSheet([
      record('apr', '2026-04-30', 'a'), record('yesterday', '2026-05-05', 'a'),
      record('today', '2026-05-06', 'a'),
    ])
    const summary = () => {
      const text = sheet.text()
      return text.slice(0, text.indexOf('标签分布'))
    }
    const before = summary()
    expect(before[before.indexOf('连续天数') - 1]).toBe('2')
    expect(before[before.indexOf('本周条数') - 1]).toBe('2')
    expect(before[before.indexOf('比上周') - 1]).toBe('+100%')
    expect(before).toContain('比上月多 1 条（+100%）')
    expect(before.join('')).toContain('最近 30 天共 3 条')
    sheet.click('自选日期')
    sheet.changeDate('开始日期', '2026-04-30')
    sheet.changeDate('结束日期', '2026-04-30')
    expect(sheet.labels()).toContain('查看 #a 的 1 条记录')
    expect(summary()).toEqual(before)
    expect(sheet.labels()).toContain('查看 2026-05-06 的 1 条记录')
    for (const [label, count] of [['本周', 2], ['本月', 2], ['上月', 1], ['全部', 3]] as const) {
      sheet.click(label)
      expect(sheet.labels()).toContain(`查看 #a 的 ${count} 条记录`)
    }
  })
})

function propsOf<P>(app: JSX.Element, component: (props: P) => ReactNode): P {
  for (const child of Children.toArray(app.props.children)) {
    if (isValidElement<P>(child) && child.type === component) return child.props
  }
  throw new Error('未找到组件 ' + component.name)
}

function expectClosed(app: JSX.Element) {
  const children = Children.toArray(app.props.children)
  expect(children.some(child => isValidElement(child) && child.type === StatsSheet)).toBe(false)
}

// 逐步调用 App 传给各组件的回调，每一步都读取 React 更新后的 JSX。
function runApp(entries: Entry[], ...steps: ((app: JSX.Element) => void)[]) {
  const useEntries = entriesState.useEntries
  vi.spyOn(entriesState, 'useEntries').mockImplementation(store => ({
    ...useEntries(store), status: 'ready' as const, entries,
  }))
  function Probe() {
    const [step, setStep] = useState(0)
    const app = App()
    steps[step]!(app)
    if (step + 1 < steps.length) setStep(step + 1)
    return null
  }
  renderToStaticMarkup(createElement(Probe))
}

function drill(entries: Entry[], select: (sheet: ReturnType<typeof mountSheet>) => void) {
  let result!: ComponentProps<typeof SearchBar>
  const previous = {
    query: '旧关键词', excludeQuery: '测试记录', pinnedOnly: true,
    tags: ['旧一', '旧二'], tagMatchMode: 'all' as const, dayKey: '2025-10-01',
  }
  runApp(entries,
    app => propsOf(app, TopBar).onToggleSearch(),
    app => propsOf(app, SearchBar).onChange(previous),
    app => {
      const search = propsOf(app, SearchBar)
      expect(search.filters).toMatchObject(previous)
      expect(search.entries).toHaveLength(0)
      propsOf(app, MenuSheet).onOpenStats()
    },
    app => select(mountSheet(propsOf(app, StatsSheet))),
    app => {
      expectClosed(app)
      result = propsOf(app, SearchBar)
      expect(result.hasActiveFilter).toBe(true)
      result.onClearFilters()
    },
    app => {
      const cleared = propsOf(app, SearchBar)
      expect(cleared.hasActiveFilter).toBe(false)
      expect(cleared.filters).toEqual(EMPTY_FILTERS)
      expect(cleared.entries).toEqual(entries)
    },
  )
  return result
}

const dates = [
  '2026-03-10', '2026-04-30', '2026-05-01', '2026-05-06',
  '2026-05-10', '2026-05-11', '2026-06-01',
]
const records = dates.flatMap(day => [
  record('tag-' + day, day, 'a', 'b', 'a'),
  record('plain-' + day, day),
  record('named-' + day, day, '无标签'),
])

describe.each([
  { label: '全部', days: dates, customRange: undefined },
  { label: '本周', days: ['2026-05-06', '2026-05-10'], customRange: { start: '2026-05-04', end: '2026-05-10' } },
  {
    label: '本月', days: ['2026-05-01', '2026-05-06', '2026-05-10', '2026-05-11'],
    customRange: { start: '2026-05-01', end: '2026-05-31' },
  },
  { label: '上月', days: ['2026-04-30'], customRange: { start: '2026-04-01', end: '2026-04-30' } },
  {
    label: '自选日期', days: ['2026-04-30', '2026-05-01', '2026-05-06', '2026-05-10'],
    customRange: { start: '2026-04-30', end: '2026-05-10' },
  },
])('App 钻取 $label', ({ label, days, customRange }) => {
  it.each([
    { name: '#a', prefix: 'tag-', tag: 'a' },
    { name: '无标签', prefix: 'plain-', tag: null },
    { name: '#无标签', prefix: 'named-', tag: '无标签' },
  ])('按 $name 打开对应记录并替换全部旧筛选', ({ prefix, tag }) => {
    const search = drill(records, sheet => {
      if (label !== '全部') sheet.click(label)
      if (label === '自选日期' && customRange) {
        sheet.changeDate('开始日期', customRange.start)
        sheet.changeDate('结束日期', customRange.end)
      }
      sheet.click(tag === null ? `查看 ${days.length} 条无标签记录` : `查看 #${tag} 的 ${days.length} 条记录`)
    })
    expect(search.filters).toEqual({
      ...EMPTY_FILTERS, tag, tags: tag === null ? [] : [tag], untaggedOnly: tag === null, customRange,
    })
    expect(search.entries.map(entry => entry.id)).toEqual(days.map(day => prefix + day))
    const html = renderToStaticMarkup(createElement(SearchBar, search))
    expect(html).toContain('aria-label="清空全部筛选"')
    if (customRange) {
      expect(html).toMatch(/aria-pressed="true"[^>]*>自选日期<\/button>/)
      expect(html).toContain(`value="${customRange.start}"`)
      expect(html).toContain(`value="${customRange.end}"`)
    } else {
      expect(html).toMatch(/aria-pressed="true"[^>]*>全部<\/button>/)
      expect(html).not.toContain('type="date"')
    }
  })
})

it('全时间标签筛选能保存为常用筛选，恢复后仍无日期限制', () => {
  const search = drill(records, sheet => sheet.click('查看 #a 的 7 条记录'))
  const saved = createFilterPreset([], '全部记录中的标签', search.filters, { makeId: () => 'one' })
  expect(saved.ok).toBe(true)
  const preset = saved.preset!
  expect(preset.filter).not.toHaveProperty('customRange')
  expect(isPresetActive(preset, search.filters)).toBe(true)
  expect(applyFilters(records, presetToFilters(preset))).toEqual(search.entries)
})

it.each(['上月', '自选日期'])('标签范围为%s时热力图仍只钻取精确日', range => {
  const search = drill(records, sheet => {
    sheet.click(range)
    if (range === '自选日期') sheet.changeDate('结束日期', '2026-05-01')
    sheet.click('查看 2026-05-06 的 3 条记录')
  })
  expect(search.filters).toEqual({ ...EMPTY_FILTERS, dayKey: '2026-05-06' })
  expect(search.entries.map(entry => entry.id)).toEqual(['tag-2026-05-06', 'plain-2026-05-06', 'named-2026-05-06'])
})

const closeCases = ['本周', '自选日期'].flatMap(range =>
  ['关闭', '背景', 'Escape', '钻取'].map(action => ({ range, action })),
)

it.each(closeCases)('$range 经 $action 后卸载，再打开恢复全部、日期和折叠', ({ range, action }) => {
  runApp(many,
    app => propsOf(app, MenuSheet).onOpenStats(),
    app => {
      const sheet = mountSheet(propsOf(app, StatsSheet))
      sheet.click(range)
      if (range === '自选日期') {
        sheet.changeDate('开始日期', '2026-05-06')
        sheet.changeDate('结束日期', '2026-05-08')
        expect(sheet.dates()).toEqual({ start: '2026-05-06', end: '2026-05-08' })
      }
      sheet.click('显示全部 10 个标签')
      expect(sheet.button(range)['aria-pressed']).toBe(true)
      expect(sheet.button('收起')['aria-expanded']).toBe(true)
      if (action === 'Escape') sheet.escape()
      else if (action === '钻取') sheet.click('查看 #tag9 的 1 条记录')
      else sheet.click(action)
    },
    app => {
      expectClosed(app)
      expect(propsOf(app, TopBar).searching).toBe(action === '钻取')
      if (action === '钻取') expect(propsOf(app, SearchBar).filters.tag).toBe('tag9')
      vi.setSystemTime(new Date(2026, 4, 7))
      propsOf(app, MenuSheet).onOpenStats()
    },
    app => {
      const sheet = mountSheet(propsOf(app, StatsSheet))
      expect(sheet.button('全部')['aria-pressed']).toBe(true)
      expect(sheet.button(range)['aria-pressed']).toBe(false)
      expect(sheet.button('显示全部 10 个标签')['aria-expanded']).toBe(false)
      expect(sheet.labels()).not.toContain('查看 #tag9 的 1 条记录')
      sheet.click('自选日期')
      expect(sheet.dates()).toEqual({ start: '2026-05-01', end: '2026-05-07' })
    },
  )
})

it.each([
  { label: '本周', ids: ['sun'], start: '2026-05-25', end: '2026-05-31' },
  { label: '本月', ids: ['may', 'sun'], start: '2026-05-01', end: '2026-05-31' },
  { label: '上月', ids: ['apr'], start: '2026-04-01', end: '2026-04-30' },
  { label: '自选日期', ids: ['may', 'sun'], start: '2026-05-01', end: '2026-05-31' },
])('面板打开后跨过周一和月初，钻取 $label 沿用面板显示的日期', ({ label, ids, start, end }) => {
  vi.setSystemTime(new Date(2026, 4, 31, 23, 59, 59, 999))
  const entries = [
    record('apr', '2026-04-30', 'a'), record('may', '2026-05-01', 'a'),
    record('sun', '2026-05-31', 'a'), record('mon', '2026-06-01', 'a'),
  ]
  const search = drill(entries, sheet => {
    sheet.click(label)
    if (label === '自选日期') expect(sheet.dates()).toEqual({ start, end })
    const row = sheet.button(`查看 #a 的 ${ids.length} 条记录`)
    vi.setSystemTime(new Date(2026, 5, 1))
    row.onClick()
  })
  expect(search.filters.customRange).toEqual({ start, end })
  expect(search.entries.map(entry => entry.id)).toEqual(ids)
})
