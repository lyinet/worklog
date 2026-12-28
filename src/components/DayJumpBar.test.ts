import { createElement, useState, type KeyboardEvent } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { indexDayNotes } from '../domain/dayNotes'
import { groupByDay } from '../domain/grouping'
import { hideRemoval, initialRemovalState, undoRemoval } from '../domain/removal'
import { applyFilters } from '../domain/search'
import type { DayGroup, DayNote, Entry } from '../domain/types'
import { DayJumpBar, scheduleDayJumpDismiss, useDayJumpBar } from './DayJumpBar'
import { DayJumpList } from './DayJumpList'
import { dayHeadingId } from './entryJump'
import { Timeline } from './Timeline'

const now = new Date(2026, 11, 20, 12).getTime()

function entry(id: string, day: number, changes: Partial<Entry> = {}): Entry {
  const createdAt = new Date(2026, 11, day, 12).getTime()
  return { id, text: id, tags: ['开发'], createdAt, updatedAt: createdAt, pinned: true, ...changes }
}

function renderTimeline(entries: Entry[]) {
  return renderToStaticMarkup(createElement(Timeline, {
    groups: groupByDay(entries, now),
    reviewOrder: 'newest',
    onReviewOrderChange: vi.fn(),
    rankedTags: [],
    onUpdate: vi.fn(),
    onTogglePin: vi.fn(),
    onDuplicate: vi.fn(),
    onDelete: vi.fn(),
    onTagClick: vi.fn(),
    onTryRecord: vi.fn(),
  }))
}

type Bar = ReturnType<typeof useDayJumpBar>

// 先展开，再逐次执行交互，最后用与跳转栏相同的 props 渲染列表。
function renderList(groups: DayGroup<Entry>[], options: {
  notes?: DayNote[]
  onJump?: (dayKey: string) => void
  steps?: ((bar: Bar) => void)[]
} = {}) {
  const dayNotes = indexDayNotes(options.notes ?? [])
  const onJump = options.onJump ?? vi.fn()
  const steps = [(bar: Bar) => bar.toggle(), ...(options.steps ?? [])]
  function Probe() {
    const [step, setStep] = useState(0)
    const bar = useDayJumpBar({ groups, dayNotes, onJump })
    const action = steps[step]
    if (action) {
      action(bar)
      setStep(step + 1)
      return null
    }
    return bar.list && createElement(DayJumpList, { id: 'days', ...bar.list })
  }
  return renderToStaticMarkup(createElement(Probe))
}

function rowLabels(html: string) {
  return Array.from(html.matchAll(/<button\b[^>]*>(\d{4}-\d{2}-\d{2} · \d+ 条)/g), match => match[1]!)
}

describe('时间线日期跳转栏', () => {
  it('没有记录或同一天有多条记录时完全不渲染', () => {
    for (const entries of [[], [entry('a', 20), entry('b', 20)]]) {
      const groups = groupByDay(entries, now)
      expect(renderToStaticMarkup(createElement(DayJumpBar, { groups, onJump: vi.fn() }))).toBe('')
      expect(renderTimeline(entries)).not.toMatch(/跳到某天|type="date"/)
    }
  })

  it('位于置顶区之前，按筛选结果倒序显示日期和条数，精确日筛选后隐藏', () => {
    const entries = [
      entry('联调准备', 18), entry('联调完成', 20), entry('联调复盘', 20),
      entry('评审', 19), entry('联调其他项目', 17, { tags: [] }),
      entry('联调普通记录', 16, { pinned: false }), entry('联调旧记录', 0),
    ]
    const filters = { query: '联调', tag: '开发', dateRange: 'thisMonth', pinnedOnly: true, now } as const
    const visible = applyFilters(entries, filters)
    const html = renderTimeline(visible)
    expect(html).toContain('aria-label="跳到某天"')
    expect(html.indexOf('aria-label="跳到某天"')).toBeLessThan(html.indexOf('aria-label="置顶"'))
    expect(rowLabels(renderList(groupByDay(visible, now)))).toEqual([
      '2026-12-20 · 2 条', '2026-12-18 · 1 条',
    ])
    const exact = renderTimeline(applyFilters(entries, { ...filters, dayKey: '2026-12-20' }))
    expect(exact).not.toMatch(/跳到某天|type="date"/)
    expect(exact).toContain('id="day-2026-12-20"')
  })

  it('按钮与日期输入并排，均有可访问名称和焦点轮廓，列表默认收起且日期为空', () => {
    const groups = groupByDay([entry('a', 18), entry('b', 20)], now)
    const html = renderToStaticMarkup(createElement(DayJumpBar, { groups, onJump: vi.fn() }))
    const button = html.match(/<button[^>]*>跳到某天<\/button>/)?.[0]
    const input = html.match(/<input[^>]*>/)?.[0]
    expect(html).toContain('grid-cols-2')
    expect(button).toContain('aria-label="跳到某天"')
    expect(button).toContain('aria-expanded="false"')
    expect(html).not.toMatch(/<select|<option|查找备注|<ul/)
    expect(input).toContain('aria-label="按日期跳转"')
    expect(input).toContain('type="date"')
    expect(input).toContain('value=""')
    for (const control of [button, input]) {
      expect(control).toContain('focus-visible:outline-2')
      expect(control).toContain('[color-scheme:dark]')
      expect(control).toContain('min-w-0')
    }
    expect(html).toMatch(/role="status"[^>]*pointer-events-none/)
    expect(html).not.toContain('该日无记录')
  })

  it('从三天筛到两天更新日期及条数，剩一天隐藏，清除筛选后恢复', () => {
    const entries = [entry('联调准备', 18), entry('评审', 19), entry('联调完成', 20), entry('发布', 20)]
    function options(query: string) {
      const visible = applyFilters(entries, { query, tag: null })
      return rowLabels(renderList(groupByDay(visible, now)))
    }
    const all = ['2026-12-20 · 2 条', '2026-12-19 · 1 条', '2026-12-18 · 1 条']
    expect(options('')).toEqual(all)
    expect(options('联调')).toEqual(['2026-12-20 · 1 条', '2026-12-18 · 1 条'])
    const single = renderTimeline(applyFilters(entries, { query: '联调准备', tag: null }))
    expect(single).not.toMatch(/跳到某天|type="date"|role="status"/)
    expect(options('')).toEqual(all)
  })

  it('所有选项都对应唯一可聚焦的吸顶日期标题', () => {
    const entries = [entry('2026-12-18', 18), entry('day-2026-12-20', 20), entry('c', 19)]
    const html = renderTimeline(entries)
    const ids = Array.from(html.matchAll(/ id="([^"]+)"/g), (match) => match[1])
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).toContain('entry-2026-12-18')
    expect(ids).toContain('entry-day-2026-12-20')
    const keys = rowLabels(renderList(groupByDay(entries, now))).map(label => label.split(' · ')[0]!)
    const headings = Array.from(html.matchAll(/<h2\b[^>]* id="(day-[^"]+)"[^>]*>/g))
    const headingIds = headings.map((match) => match[1])
    expect(headingIds).toEqual(['day-2026-12-20', 'day-2026-12-19', 'day-2026-12-18'])
    expect(headingIds).toEqual(keys.map(dayHeadingId))
    for (const [heading] of headings) {
      expect(heading).toContain('tabindex="-1"')
      expect(heading).toContain('sticky top-0')
      expect(heading).toContain('focus-visible:outline-2')
      expect(heading).toContain('data-[highlighted]')
    }
  })

  it('撤销窗口中排除当日最后一条记录，撤销后恢复该日选项', () => {
    const initial = initialRemovalState([entry('a', 20), entry('b', 18)])
    const hidden = hideRemoval(initial, 'b', now).state
    const filters = { query: '', tag: null }
    expect(renderTimeline(applyFilters(hidden.entries, filters))).not.toContain('跳到某天')
    const restored = undoRemoval(hidden, now + 1).state
    const visible = applyFilters(restored.entries, filters)
    expect(renderTimeline(visible)).toContain('跳到某天')
    expect(renderList(groupByDay(visible, now))).toContain('2026-12-18 · 1 条')
  })
})

describe('跳转列表的每日备注', () => {
  const entries = [entry('a', 20), entry('b', 20), entry('c', 18), entry('API 联调', 17)]
  const notes = [
    { day: '2026-12-20', text: '完成 API\r\n联调验收', updatedAt: now },
    { day: '2026-12-19', text: 'API 联调，只有备注', updatedAt: now },
    { day: '2026-12-18', text: 'API  联调', updatedAt: now },
  ]
  const groups = groupByDay(entries, now, 'newest', ['2026-12-19'])
  const all = ['2026-12-20 · 2 条', '2026-12-18 · 1 条', '2026-12-17 · 1 条']

  it('按回看顺序展示日期和单行备注，无备注不留空行，只有备注的分组不参与跳转', () => {
    const html = renderList(groups, { notes })
    expect(rowLabels(html)).toEqual(all)
    expect(html).toMatch(/>2026-12-20 · 2 条<span[^>]*>完成 API 联调验收<\/span><\/button>/)
    expect(html).toContain('>2026-12-17 · 1 条</button>')
    expect(html).not.toMatch(/2026-12-19|只有备注/)
    const oldest = groupByDay(entries, now, 'oldest', ['2026-12-19'])
    expect(rowLabels(renderList(oldest, { notes }))).toEqual([...all].reverse())
  })

  it('只有一个记录日时，即使另有备注命中日也不显示跳转栏', () => {
    const single = groupByDay([entry('a', 20)], now, 'newest', ['2026-12-19'])
    expect(renderToStaticMarkup(createElement(DayJumpBar, {
      groups: single, dayNotes: indexDayNotes(notes), onJump: vi.fn(),
    }))).toBe('')
  })

  it('查找中时间线缩到一个记录日，恢复多天后列表仍收起，重开时已清空查找', () => {
    const single = groupByDay([entry('a', 20)], now, 'newest', ['2026-12-19'])
    const dayNotes = indexDayNotes(notes)
    const onJump = vi.fn()
    function Probe() {
      const [step, setStep] = useState(0)
      const { days, list, toggle } = useDayJumpBar({
        groups: step === 3 ? single : groups, dayNotes, onJump,
      })
      if (step === 0) toggle()
      if (step === 1) list!.onQueryChange('验收')
      if (step === 2) expect(list?.items).toHaveLength(1)
      if (step === 3) expect(days).toHaveLength(1)
      if (step === 4) {
        expect(list).toBeNull()
        toggle()
      }
      if (step === 5) return list && createElement(DayJumpList, { id: 'days', ...list })
      setStep(step + 1)
      return null
    }
    const html = renderToStaticMarkup(createElement(Probe))
    expect(html).toContain('value=""')
    expect(rowLabels(html)).toEqual(all)
    expect(onJump).not.toHaveBeenCalled()
  })

  it('窄屏列表跨两列，输入框和行可收缩，长备注只在视觉上截断', () => {
    const text = 'A'.repeat(200)
    const html = renderList(groups, { notes: [{ day: '2026-12-20', text, updatedAt: now }] })
    expect(html).toMatch(/<div[^>]*col-span-2[^>]*min-w-0/)
    expect(html).toMatch(/<input[^>]*aria-label="查找备注"[^>]*min-w-0 flex-1/)
    expect(html).toMatch(/<button[^>]*w-full min-w-0[^>]*>2026-12-20 · 2 条<span[^>]*block truncate/)
    expect(html).toContain(`>${text}</span>`)
  })

  it('查找只匹配单行备注，清空后恢复全部日期，未命中时保留查找框并提示', () => {
    const filter = (bar: Bar) => bar.list!.onQueryChange('  aPi 联调  ')
    const filtered = renderList(groups, { notes, steps: [filter] })
    expect(rowLabels(filtered)).toEqual([all[0]])
    expect(filtered).toContain('aria-label="清空查找备注"')
    expect(filtered).not.toContain('没有匹配的备注')
    const cleared = renderList(groups, { notes, steps: [filter, bar => bar.list!.onQueryChange('')] })
    expect(rowLabels(cleared)).toEqual(all)
    const empty = renderList(groups, { notes, steps: [bar => bar.list!.onQueryChange('不存在')] })
    expect(rowLabels(empty)).toEqual([])
    expect(empty).toContain('aria-label="查找备注"')
    expect(empty).toContain('没有匹配的备注')
  })

  it('收起再展开不保留查询，也不读写本地存储', () => {
    const storage = { getItem: vi.fn(), setItem: vi.fn(), removeItem: vi.fn(), clear: vi.fn() }
    vi.stubGlobal('localStorage', storage)
    try {
      const html = renderList(groups, { notes, steps: [
        bar => bar.list!.onQueryChange('验收'),
        bar => {
          expect(bar.list?.items).toHaveLength(1)
          bar.toggle()
        },
        bar => {
          expect(bar.list).toBeNull()
          bar.toggle()
        },
      ] })
      expect(html).toContain('value=""')
      expect(rowLabels(html)).toEqual(all)
      for (const method of Object.values(storage)) expect(method).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('组词时忽略 Escape，正常按下时只收起列表，收起后不再拦截', () => {
    const preventDefault = vi.fn()
    function escape(isComposing = false) {
      return {
        key: 'Escape', nativeEvent: { isComposing }, preventDefault: () => preventDefault(),
      } as KeyboardEvent<HTMLDivElement>
    }
    const html = renderList(groups, { notes, steps: [
      bar => bar.list!.onQueryChange('验收'),
      bar => bar.onKeyDown(escape(true)),
      bar => {
        expect(bar.list?.query).toBe('验收')
        expect(preventDefault).not.toHaveBeenCalled()
        bar.onKeyDown(escape())
      },
      bar => {
        expect(bar.list).toBeNull()
        bar.onKeyDown(escape())
        bar.toggle()
      },
    ] })
    expect(preventDefault).toHaveBeenCalledTimes(1)
    expect(rowLabels(html)).toEqual(all)
  })

  it('点击筛选后的日期行按该行日期跳转并收起，重开时无筛选', () => {
    const onJump = vi.fn()
    const html = renderList(groups, { notes, onJump, steps: [
      bar => bar.list!.onQueryChange('API  联调'),
      bar => bar.list!.items[0]!.jump(),
      bar => {
        expect(bar.list).toBeNull()
        expect(bar.message).toBe('')
        bar.toggle()
      },
    ] })
    expect(onJump).toHaveBeenCalledExactlyOnceWith('2026-12-18')
    expect(rowLabels(html)).toEqual(all)
  })

  it('查找无结果时日期输入仍能精确跳转，空分组等距回退到较晚的记录日', () => {
    const onJump = vi.fn()
    renderList(groups, { notes, onJump, steps: [
      bar => bar.list!.onQueryChange('不存在'),
      bar => {
        expect(bar.list?.items).toEqual([])
        bar.select('2026-12-19')
      },
      bar => {
        expect(bar.message).toBe('该日无记录，已跳至最近：2026-12-20')
        bar.toggle()
      },
      bar => bar.list!.onQueryChange('验收'),
      bar => bar.select('2026-12-17'),
      bar => expect(bar.message).toBe(''),
    ] })
    expect(onJump.mock.calls).toEqual([['2026-12-20'], ['2026-12-17']])
  })
})

describe('日期跳转交互', () => {
  const groups = groupByDay([entry('a', 18), entry('b', 20)], now)

  it.each([
    ['2026-12-18', '2026-12-18'],
    ['2026-12-19', '2026-12-20'],
  ])('连续两次选择 %s 均跳转到 %s', (value, target) => {
    const onJump = vi.fn()
    function Probe() {
      const [step, setStep] = useState(0)
      const { select } = useDayJumpBar({ groups, onJump })
      if (step < 2) {
        select(value)
        setStep(step + 1)
      }
      return null
    }
    renderToStaticMarkup(createElement(Probe))
    expect(onJump.mock.calls).toEqual([[target], [target]])
  })

  it('提示在 2.5 秒后消失，连续选择重新计时，卸载后不再触发', () => {
    vi.useFakeTimers()
    try {
      const dismiss = vi.fn()
      const cancel = scheduleDayJumpDismiss(dismiss)
      vi.advanceTimersByTime(1000)
      cancel()
      scheduleDayJumpDismiss(dismiss)
      expect(vi.getTimerCount()).toBe(1)
      vi.advanceTimersByTime(2499)
      expect(dismiss).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1)
      expect(dismiss).toHaveBeenCalledTimes(1)
      const unmount = scheduleDayJumpDismiss(dismiss)
      unmount()
      expect(vi.getTimerCount()).toBe(0)
      vi.advanceTimersByTime(2500)
      expect(dismiss).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('忽略空值和非法日期，回退时提示最近日期，精确命中后立即清除', () => {
    const onJump = vi.fn()
    const messages: string[] = []
    function Probe() {
      const [step, setStep] = useState(0)
      const { select, message } = useDayJumpBar({ groups, onJump })
      messages.push(message)
      if (step === 0) {
        select('')
        select('2026-12-32')
        select('2026-12-19')
        setStep(1)
      } else if (step === 1) {
        select('2026-12-18')
        setStep(2)
      }
      return null
    }
    renderToStaticMarkup(createElement(Probe))
    expect(onJump.mock.calls).toEqual([['2026-12-20'], ['2026-12-18']])
    expect(messages).toEqual(['', '该日无记录，已跳至最近：2026-12-20', ''])
  })

  it('筛选后原目标仍可见时也不沿用旧提示', () => {
    const onJump = vi.fn()
    const next = groupByDay([entry('b', 20), entry('c', 17)], now)
    function Probe() {
      const [current, setCurrent] = useState(groups)
      const { select, message } = useDayJumpBar({ groups: current, onJump })
      if (current === groups) {
        select('2026-12-19')
        setCurrent(next)
      }
      return message
    }
    expect(renderToStaticMarkup(createElement(Probe))).toBe('')
    expect(onJump).toHaveBeenCalledExactlyOnceWith('2026-12-20')
  })
})
