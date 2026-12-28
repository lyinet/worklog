import { createElement, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { groupByDay } from '../domain/grouping'
import { applyFilters, matchingDayNotes } from '../domain/search'
import type { DayNote, Entry } from '../domain/types'
import { DayNotesList, useDayNotesList, type DayNotesListOptions } from './DayNotesList'
import { DayNotesSheet } from './DayNotesSheet'

const now = new Date(2026, 11, 28, 12).getTime()
const longText = 'A'.repeat(190)
const notes: readonly DayNote[] = Object.freeze([
  { day: '2026-12-26', text: '被筛选隐藏', updatedAt: now },
  { day: '2026-12-28', text: '旧版', updatedAt: now - 1 },
  { day: '2026-12-29', text: ' \n　', updatedAt: now },
  { day: '2026-12-28', text: '发布\r\n验收', updatedAt: now },
  { day: '2026-12-25', text: '只有备注\n' + longText, updatedAt: now },
  { day: '2026-12-27', text: '联调计划', updatedAt: now },
])
const filters = Object.freeze({ query: '联调', tag: null })
const entries: Entry[] = [
  { id: '1', text: '联调', tags: [], createdAt: now, updatedAt: now },
  { id: '2', text: '联调完成', tags: [], createdAt: now, updatedAt: now },
  { id: '3', text: '其他', tags: [], createdAt: new Date(2026, 11, 26).getTime(), updatedAt: now },
]
const groups = groupByDay(applyFilters(entries, filters), now, 'oldest', matchingDayNotes(notes, filters).keys())

function sheetProps(dayNotes = notes) {
  return { dayNotes, groups, onClose: vi.fn(), onCloseAll: vi.fn(), onJumpToDay: vi.fn() }
}

function renderSheet(dayNotes = notes) {
  return renderToStaticMarkup(createElement(DayNotesSheet, sheetProps(dayNotes)))
}

type List = ReturnType<typeof useDayNotesList>

// 和跳转栏一样，在静态渲染中逐步执行列表使用的处理函数，再渲染更新后的行。
function renderList(props: DayNotesListOptions, ...steps: ((list: List) => void)[]) {
  function Probe() {
    const [step, setStep] = useState(0)
    const list = useDayNotesList(props)
    const action = steps[step]
    if (action) {
      action(list)
      setStep(step + 1)
      return null
    }
    return createElement(DayNotesList, list)
  }
  return renderToStaticMarkup(createElement(Probe))
}

function rows(html: string) {
  return html.match(/<li\b[^>]*>[\s\S]*?<\/li>/g) ?? []
}

function selectDay(dayKey: string) {
  return (list: List) => list.select(list.rows.find(row => row.dayKey === dayKey)!)
}

const newest = ['2026-12-28', '2026-12-27', '2026-12-26', '2026-12-25']
const hint = '这一天在当前时间线里没有记录'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('每日备注面板', () => {
  it('没有备注或只有空白时展示空状态，提供关闭和返回菜单入口', () => {
    for (const dayNotes of [[], [{ day: '2026-12-28', text: ' \t\n', updatedAt: now }]]) {
      const html = renderSheet(dayNotes)
      expect(html).toMatch(/<dialog[^>]*aria-modal="true"[^>]*aria-labelledby="day-notes-title"/)
      expect(html).toMatch(/<h2 id="day-notes-title"[^>]*>每日备注<\/h2>/)
      expect(html).toContain('aria-label="关闭每日备注"')
      expect(html).toContain('>返回菜单</button>')
      expect(html).toContain('还没有每日备注')
      expect(rows(html)).toHaveLength(0)
    }
  })

  it('列出全部备注的单行预览，搜索命中的空分组显示 0 条，缺少标题的日期才提示无记录', () => {
    const html = renderSheet()
    expect(html.match(/\d{4}-\d{2}-\d{2}/g)).toEqual(newest)
    expect(html).not.toMatch(/旧版|还没有每日备注|查找|编辑|清除|导出|<input|<textarea/)
    const [visible, hit, hidden, orphan] = rows(html)
    expect(visible).toContain('>2 条</span>')
    expect(visible).toContain('>发布 验收</span>')
    expect(hit).toContain('联调计划')
    expect(hit).toContain('>0 条</span>')
    expect(hit).not.toContain('aria-expanded')
    expect(hidden).toContain('被筛选隐藏')
    expect(orphan).toContain('只有备注 ' + longText)
    for (const row of [hidden, orphan]) expect(row).toContain('当前时间线无记录')
    expect(html).not.toContain(hint)
  })

  it('没有任何时间线分组时所有日期都只展开备注，即使备注已命中搜索也不预约跳转', () => {
    const props = { ...sheetProps(), groups: [] }
    const schedule = vi.fn()
    vi.stubGlobal('requestAnimationFrame', schedule)
    expect(matchingDayNotes(notes, filters).has('2026-12-27')).toBe(true)
    const html = renderList(props)
    expect(html.match(/当前时间线无记录/g)).toHaveLength(newest.length)
    for (const day of newest) {
      const expanded = rows(renderList(props, selectDay(day))).filter(row => row.includes(hint))
      expect(expanded).toHaveLength(1)
      expect(expanded[0]).toContain(day)
      expect(expanded[0]).toContain('aria-expanded="true"')
    }
    expect(schedule).not.toHaveBeenCalled()
    expect(props.onCloseAll).not.toHaveBeenCalled()
    expect(props.onJumpToDay).not.toHaveBeenCalled()
  })

  it('排序仅在面板内有效，重开恢复从新到旧，不读写本地存储或修改时间线回看顺序', () => {
    const storage = { getItem: vi.fn(() => 'oldest'), setItem: vi.fn(), removeItem: vi.fn(), clear: vi.fn() }
    vi.stubGlobal('localStorage', storage)
    const props = sheetProps()
    const before = renderSheet()
    expect(before).toMatch(/aria-pressed="true"[^>]*>从新到旧<\/button>/)
    const oldest = renderList(props, list => list.setOrder('oldest'))
    expect(oldest).toMatch(/aria-pressed="true"[^>]*>从早到晚<\/button>/)
    expect(oldest).toMatch(/aria-pressed="false"[^>]*>从新到旧<\/button>/)
    expect(oldest.match(/\d{4}-\d{2}-\d{2}/g)).toEqual([...newest].reverse())
    expect(renderSheet()).toBe(before)
    expect(groups.map(group => group.key)).toEqual(['2026-12-27', '2026-12-28'])
    expect(props.onCloseAll).not.toHaveBeenCalled()
    expect(props.onJumpToDay).not.toHaveBeenCalled()
    for (const method of Object.values(storage)) expect(method).not.toHaveBeenCalled()
  })

  it.each(['2026-12-28', '2026-12-27'])('仅有 %s 一个分组时（含 0 条）先关闭两层，再跳到该日', day => {
    const props = { ...sheetProps(), groups: groups.filter(group => group.key === day) }
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => {
      expect(props.onCloseAll).toHaveBeenCalledTimes(1)
      return frames.push(run)
    })
    renderList(props, selectDay(day))
    expect(props.onCloseAll).toHaveBeenCalledTimes(1)
    expect(props.onClose).not.toHaveBeenCalled()
    expect(props.onJumpToDay).not.toHaveBeenCalled()
    expect(frames).toHaveLength(1)
    frames[0]!(16)
    expect(props.onJumpToDay).toHaveBeenCalledExactlyOnceWith(day)
  })

  it('只有备注和被筛选隐藏的日期原地展开全文，再点另一行只保留新提示，不修改筛选或备注', () => {
    const props = sheetProps()
    const before = notes.map(note => ({ ...note }))
    const orphan = selectDay('2026-12-25')
    const hidden = selectDay('2026-12-26')
    const first = rows(renderList(props, orphan))
    expect(first[3]).toContain('aria-expanded="true"')
    expect(first[3]).toContain('break-all')
    expect(first[3]).toContain('>只有备注 ' + longText + '</span>')
    expect(first[3]).toContain(hint)
    const next = rows(renderList(props, orphan, hidden))
    expect(next[3]).toContain('aria-expanded="false"')
    expect(next[3]).toContain('truncate')
    expect(next[3]).not.toContain(hint)
    expect(next[2]).toContain('被筛选隐藏')
    expect(next[2]).toContain(hint)
    expect(props.onClose).not.toHaveBeenCalled()
    expect(props.onCloseAll).not.toHaveBeenCalled()
    expect(props.onJumpToDay).not.toHaveBeenCalled()
    expect(filters).toEqual({ query: '联调', tag: null })
    expect(notes).toEqual(before)
  })

  it('窄屏面板、排序和行可收缩，长单词只用样式截断，提示可换行', () => {
    const html = renderSheet()
    expect(html).toMatch(/<div class="safe-bottom [^"]*w-full min-w-0/)
    expect(html).toMatch(/aria-label="备注排序"[^>]*min-w-0[^>]*grid-cols-2/)
    expect(html).toMatch(/<ul[^>]*min-w-0[^>]*overflow-y-auto/)
    for (const row of rows(html)) {
      expect(row).toMatch(/<button[^>]*w-full min-w-0/)
      expect(row).toMatch(/<span[^>]*min-w-0[^>]*flex-wrap/)
      expect(row).toMatch(/<span[^>]*min-w-0[^>]*truncate/)
    }
    expect(html).toContain(longText)
    const open = renderList(sheetProps(), selectDay('2026-12-25'))
    expect(open).toMatch(/<p role="status"[^>]*min-w-0[^>]*>这一天在当前时间线里没有记录/)
  })
})
