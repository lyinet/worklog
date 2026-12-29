import { Children, createElement, isValidElement, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { groupByDay } from '../domain/grouping'
import { applyFilters, EMPTY_FILTERS, matchingDayNotes, type SearchFilters } from '../domain/search'
import type { DayNote, Entry, ReviewOrder } from '../domain/types'
import * as clipboard from './clipboard'
import * as dayHeading from './DayHeading'
import * as dayJump from './DayJumpBar'
import { DayJumpList } from './DayJumpList'
import { noteExportControls } from './noteExport.testUtils'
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
  filters: SearchFilters = EMPTY_FILTERS,
  Component: typeof Timeline = Timeline,
) {
  const visible = applyFilters(entries, { ...filters, now })
  const matches = matchingDayNotes(dayNotes, { ...filters, now })
  return renderToStaticMarkup(createElement(Component, {
    groups: groupByDay(visible, now, reviewOrder, matches.keys()),
    dayNotes,
    highlightQuery: filters.query,
    onSaveDayNote: vi.fn(),
    selectionMode,
    reviewOrder,
    onReviewOrderChange: vi.fn(),
    preserveLineBreaks: false,
    onPreserveLineBreaksChange: vi.fn(),
    rankedTags: [],
    onUpdate: vi.fn(),
    onTogglePin: vi.fn(),
    onDuplicate: vi.fn(),
    onSaveAsSnippet: vi.fn(),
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
  afterEach(() => { vi.restoreAllMocks() })

  const entries = [entry(28, 17, '复盘'), entry(20, 9, '准备'), entry(28, 8, '联调')]
  const note = { day: '2026-12-28', text: '出差\n版本发布', updatedAt: now }

  it('两天可分别展开，筛掉首日再恢复时 section 的 key 始终跟随日期', () => {
    const other = { day: '2026-12-20', text: '准备\n资料', updatedAt: now }
    const observedTimeline = vi.fn(Timeline)
    const originalHeading = dayHeading.DayHeading
    const headings = vi.spyOn(dayHeading, 'DayHeading')
    // 静态渲染不会协调前后两棵子树，直接检查 Timeline 交给 React 的 key。
    function snapshot(filters: SearchFilters) {
      headings.mockClear()
      const html = renderTimeline(entries, 'newest', [note, other], false, filters, observedTimeline)
      const result = observedTimeline.mock.results.at(-1)
      if (result?.type !== 'return') throw new Error('时间线未返回视图')
      const keys = Children.map(result.value.props.children, child =>
        isValidElement(child) && child.type === 'section' ? child.key : null,
      )
      const kept = headings.mock.calls.find(([props]) => props.group.key === other.day)![0]
      return { html, keys, kept }
    }

    headings.mockImplementation(function ExpandedHeading(props) {
      const [step, setStep] = useState(0)
      const heading = dayHeading.useDayHeading(props)
      if (step === 0) {
        heading.toggleFullText!()
        setStep(1)
      }
      return dayHeading.renderDayHeading(heading)
    })
    const initial = snapshot(EMPTY_FILTERS)
    expect(initial.keys).toEqual([note.day, other.day])
    expect(initial.html).toContain('aria-label="收起 2026-12-28 备注全文"')
    expect(initial.html).toContain('aria-label="收起 2026-12-20 备注全文"')
    headings.mockImplementation(originalHeading)

    const filtered = snapshot({ query: '准备', tag: null })
    expect(filtered.keys).toEqual([other.day])
    expect(filtered.html).not.toContain('id="day-2026-12-28"')
    const restored = snapshot(EMPTY_FILTERS)
    expect(restored.keys).toEqual(initial.keys)
    expect(restored.html).toContain('aria-label="展开 2026-12-28 备注全文"')

    // 对始终存在的日期，在同一标题实例中依次传入三次渲染的实际属性。
    const history = [initial.kept, filtered.kept, restored.kept]
    function KeptHeading() {
      const [step, setStep] = useState(0)
      const heading = dayHeading.useDayHeading(history[step]!)
      if (step === 0) heading.toggleFullText!()
      else expect(heading.expanded).toBe(true)
      if (step === 2) return dayHeading.renderDayHeading(heading)
      setStep(step + 1)
      return null
    }
    expect(renderToStaticMarkup(createElement(KeptHeading))).toContain('aria-label="收起 2026-12-20 备注全文"')
  })

  it('有存量备注但没有分组时只显示空状态，不生成日期标题', () => {
    const html = renderTimeline([], 'newest', [note])
    expect(html).toContain('还没有记录')
    expect(html).not.toContain('id="day-')
  })

  it('只有备注的日期显示 0 条、正确日期和编辑入口，高亮单行文本且不改变原文', () => {
    const stored = Object.freeze({ ...note, text: '准备 API\r\n出差，Api 出差中' })
    const filters = { query: ' api 出差 ', tag: null }
    const html = renderTimeline(entries, 'newest', [stored], false, filters)
    expect(html).toMatch(/id="day-2026-12-28".*?>今天<.*?>12月28日 周一<.*?>0 条<\/span>/)
    expect(html).toContain('aria-label="编辑 2026-12-28 的备注"')
    expect(html).toMatch(/<\/h2><div[^>]*><p[^>]*>准备 <mark[^>]*>API 出差<\/mark>，<mark[^>]*>Api 出差<\/mark>中<\/p>/)
    expect(html).toContain('aria-label="展开 2026-12-28 备注全文"')
    expect(html).not.toMatch(/id="entry-|还没有记录|没有匹配的记录|跳到某天/)
    expect(stored.text).toBe('准备 API\r\n出差，Api 出差中')

    const selected = renderTimeline([], 'newest', [stored], true, filters)
    expect(selected).toContain('>0 条</span>')
    expect(selected).toContain('>API 出差</mark>')
    expect(selected).not.toContain('的备注"')
    expect(selected).not.toContain('备注全文')
  })

  it('排除词只命中备注或启用记录属性筛选时，记录日仍展示并高亮备注', () => {
    const record = { ...entry(28, 8, '出差报销'), pinned: true }
    for (const extra of [{ excludeQuery: '发布' }, { pinnedOnly: true }, { untaggedOnly: true }]) {
      const filters = { query: '出差', tag: null, ...extra }
      const html = renderTimeline([record], 'newest', [note, { ...note, day: '2026-12-27' }], false, filters)
      expect(html).toContain('id="entry-出差报销"')
      expect(html).toMatch(/<\/h2><div[^>]*><p[^>]*><mark[^>]*>出差<\/mark> 版本发布<\/p>/)
      expect(html).not.toContain('day-2026-12-27')
    }
  })

  it('备注的高亮不去掉关键词开头的井号', () => {
    const html = renderTimeline([entry(28, 8, '#出差')], 'newest', [
      { ...note, text: '出差 #团队出差 #出差' },
    ], false, { query: '#出差', tag: null })
    expect(html).toMatch(/<\/h2><p[^>]*>出差 #团队出差 <mark[^>]*>#出差<\/mark><\/p>/)
  })

  it('按可见日期显示备注或编辑入口，正文在标题下，不计入记录条数', () => {
    const html = renderTimeline(entries, 'newest', [note, { ...note, day: '2026-12-19', text: '隐藏日' }])
    const headings = html.match(/<h2\b[^>]*>[\s\S]*?<\/h2>/g) ?? []
    expect(headings).toHaveLength(2)
    expect(headings[0]).toMatch(/>2 条<\/span>.*aria-label="编辑 2026-12-28 的备注"[^>]*>编辑<\/button>/)
    expect(headings[1]).toMatch(/>1 条<\/span>.*aria-label="添加 2026-12-20 的备注"[^>]*>备注<\/button>/)
    expect(html).toMatch(/<\/h2><div[^>]*><p[^>]*break-all[^>]*>出差 版本发布<\/p>/)
    expect(html).not.toContain('隐藏日')
    expect(html).not.toContain('<textarea')
    expect(renderTimeline(entries.slice(1, 2), 'newest', [note])).not.toContain('出差')
    expect(renderTimeline(entries, 'oldest', [note])).toContain('出差 版本发布')
  })

  it('多选保留原来的单行预览，隐藏添加、编辑和展开入口', () => {
    const html = renderTimeline(entries, 'newest', [note], true)
    expect(html).toMatch(/<\/h2><p[^>]*>出差 版本发布<\/p>/)
    expect(html).not.toContain('的备注"')
    expect(html).not.toContain('备注全文')
    expect(html).not.toContain('<textarea')
  })
})

describe('时间线回看顺序', () => {
  afterEach(() => { vi.restoreAllMocks() })

  const entries = [entry(28, 17, '复盘'), entry(20, 9, '准备'), entry(28, 8, '联调')]

  it('无记录时隐藏切换，有一天记录时也能切换且不占日期标题行', () => {
    expect(renderTimeline([])).not.toContain('回看顺序')
    const html = renderTimeline([entry(28, 8, '联调')])
    expect(html).toContain('role="group" aria-label="回看顺序"')
    expect(html).toMatch(/<button[^>]*aria-pressed="true"[^>]*shrink-0[^>]*>从新到旧<\/button>/)
    expect(html).toMatch(/<button[^>]*aria-pressed="false"[^>]*shrink-0[^>]*>从早到晚<\/button>/)
    expect(html.indexOf('从早到晚')).toBeLessThan(html.indexOf('<h2'))
  })

  it('切换顺序时跳转列表跟随日期标题，仍显示对应日期的最新备注和条数', () => {
    // 静态渲染时模拟展开，分组和备注均由 Timeline 提供。
    vi.spyOn(dayJump, 'DayJumpBar').mockImplementation(function ExpandedBar(props) {
      const { list, toggle } = dayJump.useDayJumpBar(props)
      if (!list) {
        toggle()
        return null
      }
      return createElement(DayJumpList, { id: 'days', ...list })
    })
    const notes = [
      { day: '2026-12-28', text: '发布\n验收', updatedAt: now },
      { day: '2026-12-28', text: '过期备注', updatedAt: now - 1 },
    ]
    const oldest = renderTimeline(entries, 'oldest', notes)
    expect(oldest).toMatch(/aria-pressed="false"[^>]*>从新到旧<\/button>/)
    expect(oldest).toMatch(/aria-pressed="true"[^>]*>从早到晚<\/button>/)
    expect(oldest).toMatch(/>2026-12-20 · 1 条<\/button>.*>2026-12-28 · 2 条<span[^>]*>发布 验收<\/span>/)
    const rowIds = (html: string) => Array.from(html.matchAll(/ id="((?:day|entry)-[^"]+)"/g), (m) => m[1])
    expect(rowIds(oldest)).toEqual([
      'day-2026-12-20', 'entry-准备', 'day-2026-12-28', 'entry-联调', 'entry-复盘',
    ])
    const newest = renderTimeline(entries, 'newest', notes)
    expect(newest).toMatch(/aria-pressed="true"[^>]*>从新到旧<\/button>/)
    expect(newest).toMatch(/>2026-12-28 · 2 条<span[^>]*>发布 验收<\/span>.*>2026-12-20 · 1 条<\/button>/)
    expect(rowIds(newest)).toEqual([
      'day-2026-12-28', 'entry-复盘', 'entry-联调', 'day-2026-12-20', 'entry-准备',
    ])
  })
})

describe('时间线按天复制', () => {
  afterEach(() => { vi.restoreAllMocks() })

  it('390px 下回看顺序后只有一行保留换行，默认关闭，启用后所有日期的两种复制都生效', () => {
    const entries = [entry(28, 17, '复盘'), entry(20, 9, '准备')]
    const notes = [
      { day: '2026-12-28', text: '发布\r\n验收\n\n回归', updatedAt: now },
      { day: '2026-12-20', text: '计划\n评审', updatedAt: now },
    ]
    const initial = renderTimeline(entries, 'newest', notes)
    expect(initial.match(/保留换行/g)).toHaveLength(1)
    expect(initial).toMatch(/从早到晚<\/button><\/div><label[^>]*min-h-11 min-w-0 flex-wrap/)
    expect(initial).toMatch(/日报复制<\/span><input[^>]*type="checkbox"[^>]*>保留换行<\/label>/)
    expect(initial).not.toMatch(/<input[^>]*type="checkbox"[^>]*checked=/)
    expect(initial.indexOf('保留换行')).toBeLessThan(initial.indexOf('<h2'))

    const copy = vi.fn()
    vi.spyOn(clipboard, 'useCopyFeedback').mockReturnValue({ copy, feedback: null })
    function Page(props: Parameters<typeof Timeline>[0]) {
      const [checked, setChecked] = useState(false)
      const view = Timeline({ ...props, preserveLineBreaks: checked, onPreserveLineBreaksChange: setChecked })
      const { option, click } = noteExportControls(view)
      if (!checked) option!.onChange(true)
      else {
        for (const group of props.groups) {
          click('复制 ' + group.label + ' 的记录')
          click('复制 ' + group.label + ' 的记录为纯文本')
        }
      }
      return view
    }
    const html = renderTimeline(entries, 'newest', notes, false, EMPTY_FILTERS, Page)
    expect(html).toMatch(/<input[^>]*type="checkbox"[^>]*checked=""/)
    expect(copy.mock.calls.map(([text]) => text)).toEqual([
      '# 工作日报 · 12月28日 周一\n\n备注：发布\n验收\n\n回归\n\n- 17:00 复盘\n',
      '工作日报 · 12月28日 周一\n\n备注：发布\n验收\n\n回归\n\n17:00 复盘\n',
      '# 工作日报 · 12月20日 周日\n\n备注：计划\n评审\n\n- 09:00 准备\n',
      '工作日报 · 12月20日 周日\n\n备注：计划\n评审\n\n09:00 准备\n',
    ])
  })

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
