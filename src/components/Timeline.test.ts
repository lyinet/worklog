import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { groupByDay } from '../domain/grouping'
import type { DayNote, Entry, ReviewOrder } from '../domain/types'
import * as clipboard from './clipboard'
import { Timeline, useDayCopy } from './Timeline'

const now = new Date(2026, 11, 28, 12).getTime()

function entry(day: number, hour: number, id: string): Entry {
  const createdAt = new Date(2026, 11, day, hour).getTime()
  return { id, text: id, tags: [], createdAt, updatedAt: createdAt }
}

function renderTimeline(
  entries: Entry[],
  reviewOrder: ReviewOrder = 'newest',
  dayNotes: DayNote[] = [],
  selectionMode = false,
) {
  return renderToStaticMarkup(createElement(Timeline, {
    groups: groupByDay(entries, now, reviewOrder),
    dayNotes,
    onSaveDayNote: vi.fn(),
    selectionMode,
    reviewOrder,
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

function renderHeadings(days: number[]) {
  const html = renderTimeline(days.map((day) => entry(day, 10, String(day))))
  return html.match(/<h2\b[^>]*>[\s\S]*?<\/h2>/g) ?? []
}

function copyButtons(heading: string) {
  const buttons = heading.matchAll(/<button\b[^>]*aria-label="(复制 [^"]+)"[^>]*>([\s\S]*?)<\/button>/g)
  return Array.from(buttons, ([, label, content]) => [label, content?.replace(/<[^>]+>/g, '')])
}

describe('时间线每日备注', () => {
  const entries = [entry(28, 17, '复盘'), entry(20, 9, '准备'), entry(28, 8, '联调')]
  const note = { day: '2026-12-28', text: '出差\n版本发布', updatedAt: now }

  it('按可见日期显示备注或编辑入口，正文在标题下，不计入记录条数', () => {
    const html = renderTimeline(entries, 'newest', [note, { ...note, day: '2026-12-19', text: '隐藏日' }])
    const headings = html.match(/<h2\b[^>]*>[\s\S]*?<\/h2>/g) ?? []
    expect(headings).toHaveLength(2)
    expect(headings[0]).toMatch(/>2 条<\/span>.*aria-label="编辑 2026-12-28 的备注"[^>]*>编辑<\/button>/)
    expect(headings[1]).toMatch(/>1 条<\/span>.*aria-label="添加 2026-12-20 的备注"[^>]*>备注<\/button>/)
    expect(html).toMatch(/<\/h2><p[^>]*break-all[^>]*>出差 版本发布<\/p>/)
    expect(html).not.toContain('隐藏日')
    expect(html).not.toContain('<textarea')
    expect(renderTimeline(entries.slice(1, 2), 'newest', [note])).not.toContain('出差')
    expect(renderTimeline(entries, 'oldest', [note])).toContain('出差 版本发布')
  })

  it('多选保留备注正文，隐藏添加和编辑入口', () => {
    const html = renderTimeline(entries, 'newest', [note], true)
    expect(html).toContain('出差 版本发布')
    expect(html).not.toContain('的备注"')
    expect(html).not.toContain('<textarea')
  })
})

describe('时间线回看顺序', () => {
  const entries = [entry(28, 17, '复盘'), entry(20, 9, '准备'), entry(28, 8, '联调')]

  it('无记录时隐藏切换，有一天记录时也能切换且不占日期标题行', () => {
    expect(renderTimeline([])).not.toContain('回看顺序')
    const html = renderTimeline([entry(28, 8, '联调')])
    expect(html).toContain('role="group" aria-label="回看顺序"')
    expect(html).toMatch(/<button[^>]*aria-pressed="true"[^>]*shrink-0[^>]*>从新到旧<\/button>/)
    expect(html).toMatch(/<button[^>]*aria-pressed="false"[^>]*shrink-0[^>]*>从早到晚<\/button>/)
    expect(html.indexOf('从早到晚')).toBeLessThan(html.indexOf('<h2'))
  })

  it('从早到晚时跳转选项、日期标题和记录都正序，切回后恢复倒序', () => {
    const oldest = renderTimeline(entries, 'oldest')
    expect(oldest).toMatch(/aria-pressed="false"[^>]*>从新到旧<\/button>/)
    expect(oldest).toMatch(/aria-pressed="true"[^>]*>从早到晚<\/button>/)
    expect(oldest).toMatch(/<option value="2026-12-20"[^>]*>2026-12-20 · 1 条.*<option value="2026-12-28"[^>]*>2026-12-28 · 2 条/)
    const rowIds = (html: string) => Array.from(html.matchAll(/ id="((?:day|entry)-[^"]+)"/g), (m) => m[1])
    expect(rowIds(oldest)).toEqual([
      'day-2026-12-20', 'entry-准备', 'day-2026-12-28', 'entry-联调', 'entry-复盘',
    ])
    const newest = renderTimeline(entries, 'newest')
    expect(newest).toMatch(/aria-pressed="true"[^>]*>从新到旧<\/button>/)
    expect(rowIds(newest)).toEqual([
      'day-2026-12-28', 'entry-复盘', 'entry-联调', 'day-2026-12-20', 'entry-准备',
    ])
  })
})

describe('时间线按天复制', () => {
  afterEach(() => { vi.restoreAllMocks() })

  it('两种回看顺序都复制本日备注，记录从早到晚，同一时刻保持原先顺序', () => {
    const entries = [entry(28, 17, '复盘'), entry(28, 8, '联调'), entry(28, 8, '同步')]
    const note = { day: '2026-12-28', text: '出差\n发版', updatedAt: now }
    const copy = vi.fn()
    vi.spyOn(clipboard, 'useCopyFeedback').mockReturnValue({ copy, feedback: null })
    function Probe({ order }: { order: ReviewOrder }) {
      const actions = useDayCopy(order, new Map([[note.day, note]]))
      const group = groupByDay(entries, now, order)[0]!
      actions.copyMarkdown(group)
      actions.copyPlainText(group)
      return null
    }
    for (const order of ['newest', 'oldest'] as const) {
      copy.mockClear()
      renderToStaticMarkup(createElement(Probe, { order }))
      expect(copy.mock.calls).toEqual([
        ['# 工作日报 · 12月28日 周一\n\n备注：出差 发版\n\n- 08:00 联调\n- 08:00 同步\n- 17:00 复盘\n', note.day],
        ['工作日报 · 12月28日 周一\n\n备注：出差 发版\n\n08:00 联调\n08:00 同步\n17:00 复盘\n', note.day + ':plain'],
      ])
    }
  })

  it('切换回看顺序后两种日报逐字一致，时间升序且同一时刻保留原先的先后', () => {
    const entries = [
      entry(28, 10, '联调'), entry(28, 17, '复盘'), entry(28, 10, '同步'), entry(28, 8, '准备'),
    ]
    const copy = vi.fn()
    vi.spyOn(clipboard, 'useCopyFeedback').mockReturnValue({ copy, feedback: null })
    function Probe({ order }: { order: ReviewOrder }) {
      const actions = useDayCopy(order)
      const day = groupByDay(entries, now, order)[0]!
      Object.freeze(day.entries)
      actions.copyMarkdown(day)
      actions.copyPlainText(day)
      return null
    }

    const expected = [
      ['# 工作日报 · 12月28日 周一\n\n- 08:00 准备\n- 10:00 联调\n- 10:00 同步\n- 17:00 复盘\n', '2026-12-28'],
      ['工作日报 · 12月28日 周一\n\n08:00 准备\n10:00 联调\n10:00 同步\n17:00 复盘\n', '2026-12-28:plain'],
    ]
    for (const order of ['newest', 'oldest'] as const) {
      copy.mockClear()
      renderToStaticMarkup(createElement(Probe, { order }))
      expect(copy.mock.calls).toEqual(expected)
    }
  })

  it('今天的两个按钮使用完整日期作为可访问名称，初始不显示复制反馈', () => {
    const headings = renderHeadings([28])
    expect(headings).toHaveLength(1)
    expect(copyButtons(headings[0] ?? '')).toEqual([
      ['复制 12月28日 周一 的记录', '复制'],
      ['复制 12月28日 周一 的记录为纯文本', '复制纯文本'],
    ])
    expect(headings[0]).not.toMatch(/已复制|复制失败/)
  })

  it('多个分组的每个标题都有对应日期的两种复制按钮', () => {
    const headings = renderHeadings([20, 28])
    expect(headings.map(copyButtons)).toEqual([
      [['复制 12月28日 周一 的记录', '复制'], ['复制 12月28日 周一 的记录为纯文本', '复制纯文本']],
      [['复制 12月20日 周日 的记录', '复制'], ['复制 12月20日 周日 的记录为纯文本', '复制纯文本']],
    ])
  })

  it('窄屏下主日期允许收缩并截断，给复制按钮留出空间', () => {
    const [heading] = renderHeadings([20])
    const classes = heading?.match(/<span class="([^"]+)">12月20日 周日<\/span>/)?.[1]?.split(' ')
    expect(classes).toContain('truncate')
    expect(classes).not.toContain('shrink-0')
  })

  it.each([
    ['2026-12-28', true, '已复制', '复制纯文本'],
    ['2026-12-28:plain', true, '复制', '已复制纯文本'],
    ['2026-12-28', false, '复制失败', '复制纯文本'],
    ['2026-12-28:plain', false, '复制', '复制失败'],
  ] as const)('仅对应日期和格式的按钮显示反馈（%s，成功 %s）', (key, ok, markdown, plain) => {
    vi.spyOn(clipboard, 'useCopyFeedback').mockReturnValueOnce({ copy: vi.fn(), feedback: { key, ok } })
    const headings = renderHeadings([28, 20])
    expect(headings.map((heading) => copyButtons(heading).map(([, text]) => text))).toEqual([
      [markdown, plain],
      ['复制', '复制纯文本'],
    ])
  })
})
