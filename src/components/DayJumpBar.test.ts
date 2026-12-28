import { createElement, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { groupByDay } from '../domain/grouping'
import { hideRemoval, initialRemovalState, undoRemoval } from '../domain/removal'
import { applyFilters } from '../domain/search'
import type { Entry } from '../domain/types'
import { DayJumpBar, scheduleDayJumpDismiss, useDayJumpBar } from './DayJumpBar'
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

describe('时间线日期跳转栏', () => {
  it('没有记录或同一天有多条记录时完全不渲染', () => {
    for (const entries of [[], [entry('a', 20), entry('b', 20)]]) {
      const groups = groupByDay(entries, now)
      expect(renderToStaticMarkup(createElement(DayJumpBar, { groups, onJump: vi.fn() }))).toBe('')
      expect(renderTimeline(entries)).not.toMatch(/<select|type="date"/)
    }
  })

  it('位于置顶区之前，按筛选结果倒序显示日期和条数，精确日筛选后隐藏', () => {
    const entries = [
      entry('联调准备', 18), entry('联调完成', 20), entry('联调复盘', 20),
      entry('评审', 19), entry('联调其他项目', 17, { tags: [] }),
      entry('联调普通记录', 16, { pinned: false }), entry('联调旧记录', 0),
    ]
    const filters = { query: '联调', tag: '开发', dateRange: 'thisMonth', pinnedOnly: true, now } as const
    const html = renderTimeline(applyFilters(entries, filters))
    expect(html.indexOf('<select')).toBeLessThan(html.indexOf('aria-label="置顶"'))
    const options = Array.from(html.matchAll(/<option value="([^"]+)"[^>]*>([^<]+)<\/option>/g))
    expect(options.map(([, key, text]) => [key, text])).toEqual([
      ['2026-12-20', '2026-12-20 · 2 条'],
      ['2026-12-18', '2026-12-18 · 1 条'],
    ])
    const exact = renderTimeline(applyFilters(entries, { ...filters, dayKey: '2026-12-20' }))
    expect(exact).not.toMatch(/<select|type="date"/)
    expect(exact).toContain('id="day-2026-12-20"')
  })

  it('控件有可访问名称和焦点轮廓，默认日期为空，选中的占位项不可选', () => {
    const groups = groupByDay([entry('a', 18), entry('b', 20)], now)
    const html = renderToStaticMarkup(createElement(DayJumpBar, { groups, onJump: vi.fn() }))
    const select = html.match(/<select[^>]*>/)?.[0]
    const input = html.match(/<input[^>]*>/)?.[0]
    expect(select).toContain('aria-label="跳到某天"')
    expect(input).toContain('aria-label="按日期跳转"')
    expect(input).toContain('type="date"')
    expect(input).toContain('value=""')
    for (const control of [select, input]) {
      expect(control).toContain('focus-visible:outline-2')
      expect(control).toContain('[color-scheme:dark]')
      expect(control).toContain('min-w-0')
    }
    const placeholder = html.match(/<option[^>]*>跳到某天<\/option>/)?.[0]
    expect(placeholder).toContain('value=""')
    expect(placeholder).toContain('disabled=""')
    expect(placeholder).toContain('selected=""')
    expect(html).toMatch(/role="status"[^>]*pointer-events-none/)
    expect(html).not.toContain('该日无记录')
  })

  it('从三天筛到两天更新日期及条数，剩一天隐藏，清除筛选后恢复', () => {
    const entries = [entry('联调准备', 18), entry('评审', 19), entry('联调完成', 20), entry('发布', 20)]
    function options(query: string) {
      const html = renderTimeline(applyFilters(entries, { query, tag: null }))
      return Array.from(html.matchAll(/<option value="[^"]+"[^>]*>([^<]+)<\/option>/g), (m) => m[1])
    }
    const all = ['2026-12-20 · 2 条', '2026-12-19 · 1 条', '2026-12-18 · 1 条']
    expect(options('')).toEqual(all)
    expect(options('联调')).toEqual(['2026-12-20 · 1 条', '2026-12-18 · 1 条'])
    const single = renderTimeline(applyFilters(entries, { query: '联调准备', tag: null }))
    expect(single).not.toMatch(/<select|type="date"|role="status"/)
    expect(options('')).toEqual(all)
  })

  it('所有选项都对应唯一可聚焦的吸顶日期标题', () => {
    const html = renderTimeline([entry('2026-12-18', 18), entry('day-2026-12-20', 20), entry('c', 19)])
    const ids = Array.from(html.matchAll(/ id="([^"]+)"/g), (match) => match[1])
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).toContain('entry-2026-12-18')
    expect(ids).toContain('entry-day-2026-12-20')
    const keys = Array.from(html.matchAll(/<option value="([^"]+)"/g), (match) => match[1]!)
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
    expect(renderTimeline(applyFilters(hidden.entries, filters))).not.toContain('<select')
    const restored = undoRemoval(hidden, now + 1).state
    expect(renderTimeline(applyFilters(restored.entries, filters))).toContain('2026-12-18 · 1 条')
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
