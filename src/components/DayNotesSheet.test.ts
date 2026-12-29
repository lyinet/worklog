import { createElement, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getAvailableDays, getDayJumpRows } from '../domain/dateJump'
import { indexDayNotes } from '../domain/dayNotes'
import { groupByDay } from '../domain/grouping'
import { applyFilters, matchingDayNotes } from '../domain/search'
import { dayKey } from '../domain/time'
import type { DayNote, Entry } from '../domain/types'
import { useDayNotes } from '../state/useDayNotes'
import { DAY_NOTES_STORAGE_KEY, loadDayNotes } from '../storage/dayNotes'
import * as clipboard from './clipboard'
import { AddDayNoteForm } from './AddDayNoteForm'
import { DayNotesList, useDayNotesList, type DayNotesListOptions } from './DayNotesList'
import { DayNotesSheet } from './DayNotesSheet'
import { noteExportControls } from './noteExport.testUtils'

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
  return {
    dayNotes, groups, dayNotesUnsaved: false,
    onSaveDayNote: vi.fn<DayNotesListOptions['onSaveDayNote']>(() => null),
    onClearDayNote: vi.fn<DayNotesListOptions['onClearDayNote']>(() => null),
    onUndoClearDayNote: vi.fn<DayNotesListOptions['onUndoClearDayNote']>(() => null),
    readDayNoteCopySource: vi.fn<DayNotesListOptions['readDayNoteCopySource']>(),
    onCopyDayNote: vi.fn<DayNotesListOptions['onCopyDayNote']>(() => null),
    onDownload: vi.fn<DayNotesListOptions['onDownload']>(),
    onClose: vi.fn(), onCloseAll: vi.fn(), onJumpToDay: vi.fn(),
  }
}

function renderSheet(dayNotes = notes) {
  return renderToStaticMarkup(createElement(DayNotesSheet, sheetProps(dayNotes)))
}

type List = ReturnType<typeof useDayNotesList>
type ListSource = DayNotesListOptions | (() => DayNotesListOptions)
type Step = (list: List) => void

// 和跳转栏一样，在静态渲染中逐步执行列表使用的处理函数，再渲染更新后的行。
function renderList(props: ListSource, ...steps: Step[]) {
  const useOptions = typeof props === 'function' ? props : () => props
  function Probe() {
    const [step, setStep] = useState(0)
    const list = useDayNotesList(useOptions())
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

// 每次操作都从最新的 JSX 读取控件和事件回调，保持同一个总览实例。
type ControlStep = (controls: ReturnType<typeof noteExportControls>) => void
function renderControls(props: ListSource, ...steps: ControlStep[]) {
  const useOptions = typeof props === 'function' ? props : () => props
  function Probe() {
    const [step, setStep] = useState(0)
    const view = DayNotesList(useDayNotesList(useOptions()))
    const action = steps[step]
    if (action) {
      action(noteExportControls(view))
      setStep(step + 1)
    }
    return view
  }
  return renderToStaticMarkup(createElement(Probe))
}

// 保存测试使用时间线同一套会话和写入逻辑，只替换本地存储。
function setupSession(dayNotes = notes) {
  let raw = JSON.stringify(dayNotes)
  const setItem = vi.fn((key: string, value: string) => {
    if (key === DAY_NOTES_STORAGE_KEY) raw = value
  })
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => key === DAY_NOTES_STORAGE_KEY ? raw : null,
    setItem,
  })
  const props = sheetProps(dayNotes)
  function useSession() {
    const session = useDayNotes()
    props.dayNotes = session.notes
    props.dayNotesUnsaved = session.unsaved
    props.onSaveDayNote.mockImplementation(session.actions.save)
    props.onClearDayNote.mockImplementation(session.actions.clear)
    props.onUndoClearDayNote.mockImplementation(session.actions.undoClear)
    props.readDayNoteCopySource.mockImplementation(session.actions.readCopySource)
    props.onCopyDayNote.mockImplementation(session.actions.copy)
    return props
  }
  function writeFromAnotherTab(notes: readonly DayNote[]) {
    raw = JSON.stringify(notes)
  }
  return { props, setItem, writeFromAnotherTab, useSession, render: (...steps: Step[]) => renderList(useSession, ...steps) }
}

function rows(html: string) {
  return html.match(/<li\b[^>]*>[\s\S]*?<\/li>/g) ?? []
}

function rowDays(html: string) {
  return rows(html).map(row => row.match(/\d{4}-\d{2}-\d{2}/)?.[0])
}

function selectDay(dayKey: string) {
  return (list: List) => list.select(list.rows.find(row => row.dayKey === dayKey)!)
}

function editDay(dayKey: string) {
  return (list: List) => list.startEdit(list.rows.find(row => row.dayKey === dayKey)!)
}

function copyDay(dayKey: string): Step {
  return list => { void list.copyRow(list.rows.find(row => row.dayKey === dayKey)!) }
}

// 静态渲染不会等剪贴板返回。默认同步发布，也可指定返回时机，两个 hook 的反馈各自独立。
function mockCopyFeedback(
  succeeds: (key: clipboard.CopyFeedback['key']) => boolean,
  schedule: (publish: () => void) => void = publish => publish(),
) {
  vi.spyOn(clipboard, 'useCopyFeedback').mockImplementation(function useTestCopyFeedback() {
    const [feedback, setFeedback] = useState<clipboard.CopyFeedback | null>(null)
    async function copy(text: string, key: clipboard.CopyFeedback['key'] = text) {
      schedule(() => setFeedback({ key, ok: succeeds(key) }))
    }
    return { feedback, copy }
  })
}

const toggleFullText = (day: string): Step => list => list.toggleFullText(day)
const changeDraft = (value: string) => (list: List) => list.editor!.change(value)
const save: Step = list => list.editor!.save()
const clear: Step = list => list.editor!.clear()
const search = (value: string) => (list: List) => list.setQuery(value)
const chooseLines = (value: List['lineFilter']): Step => list => list.setLineFilter(value)
const chooseRange = (value: Parameters<List['range']['select']>[0]): Step => list => list.range.select(value)
const changeDate = (field: 'start' | 'end', value: string): Step => list => list.range.changeDate(field, value)
const customDates = (start: string, end: string) => [
  chooseRange('custom'), changeDate('start', start), changeDate('end', end),
]
const today = '2026-12-28'
const noteOnly = '2026-12-25'
const newest = ['2026-12-28', '2026-12-27', '2026-12-26', '2026-12-25']
const hint = '这一天在当前时间线里没有记录'
const hiddenAfterSave = '备注已保存，但被当前筛选隐藏。'

afterEach(() => {
  vi.restoreAllMocks()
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
      expect(html).not.toContain('没有匹配的备注')
      expect(rows(html)).toHaveLength(0)
    }
  })

  it('列出全部备注的单行预览，搜索命中的空分组显示 0 条，缺少标题的日期才提示无记录', () => {
    const html = renderSheet()
    expect(rowDays(html)).toEqual(newest)
    expect(html).not.toMatch(/旧版|还没有每日备注|没有匹配的备注|清除|导出|<textarea/)
    expect(html.match(/>编辑<\/button>/g)).toHaveLength(newest.length)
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

  it('没有任何时间线分组时所有日期都提示无记录，即使备注已命中搜索也不预约跳转', () => {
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
    expect(rowDays(oldest)).toEqual([...newest].reverse())
    expect(renderSheet()).toBe(before)
    expect(groups.map(group => group.key)).toEqual(['2026-12-27', '2026-12-28'])
    expect(props.onCloseAll).not.toHaveBeenCalled()
    expect(props.onJumpToDay).not.toHaveBeenCalled()
    for (const method of Object.values(storage)) expect(method).not.toHaveBeenCalled()
  })

  it('查找按单行预览匹配，隐藏未命中日期，空结果仍能清空；查询不读写存储，重开为空', () => {
    const storage = { getItem: vi.fn(), setItem: vi.fn(), removeItem: vi.fn(), clear: vi.fn() }
    vi.stubGlobal('localStorage', storage)
    const props = sheetProps()
    const before = renderSheet()
    expect(before).toMatch(/<input[^>]*aria-label="查找备注"[^>]*placeholder="查找备注"[^>]*value=""/)
    expect(before).not.toContain('清空查找备注')
    const hit = renderList(props, search('  布 验  '))
    expect(rowDays(hit)).toEqual([today])
    expect(hit).toContain('显示 1 条备注')
    expect(hit).toContain('发布 验收')
    expect(hit).not.toMatch(/联调计划|被筛选隐藏|只有备注/)
    const miss = renderList(props, search('布  验'))
    expect(rows(miss)).toHaveLength(0)
    expect(miss).toContain('没有匹配的备注')
    expect(miss).not.toContain('还没有每日备注')
    expect(miss).toMatch(/aria-label="清空查找备注"[^>]*>清空<\/button>/)
    const reset = renderList(props, search('布  验'), search(''))
    expect(rowDays(reset)).toEqual(newest)
    expect(reset).not.toContain('清空查找备注')
    const blank = renderList(props, search('发布'), search(' 　'))
    expect(rowDays(blank)).toEqual(newest)
    expect(blank).not.toMatch(/显示 \d+ 条备注/)
    expect(blank).toContain('清空查找备注')
    expect(renderSheet()).toBe(before)
    expect(props.onSaveDayNote).not.toHaveBeenCalled()
    for (const method of Object.values(storage)) expect(method).not.toHaveBeenCalled()
  })

  it('先排序再查找、查找中切换排序、清空查找均保留当前的排序方向', () => {
    const props = sheetProps([
      { day: today, text: 'WorkLog', updatedAt: now },
      { day: '2026-12-27', text: '发布', updatedAt: now },
      { day: noteOnly, text: 'log 计划', updatedAt: now },
    ])
    const oldest: Step = list => list.setOrder('oldest')
    const lookup = search(' LoG ')
    expect(rowDays(renderList(props, oldest, lookup))).toEqual([noteOnly, today])
    expect(rowDays(renderList(props, lookup, oldest))).toEqual([noteOnly, today])
    expect(rowDays(renderList(props, lookup, oldest, search('')))).toEqual([noteOnly, '2026-12-27', today])
  })

  it.each([
    { day: today, editing: false },
    { day: '2026-12-27', editing: false },
    { day: today, editing: true },
    { day: '2026-12-27', editing: true },
  ])('仅有 $day 一个分组时（含 0 条）先关闭两层再跳转，不写草稿（编辑中为 $editing）', ({ day, editing }) => {
    const props = { ...sheetProps(), groups: groups.filter(group => group.key === day) }
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => {
      expect(props.onCloseAll).toHaveBeenCalledTimes(1)
      return frames.push(run)
    })
    const steps = editing ? [editDay(day), changeDraft('未保存的草稿')] : []
    renderList(props, ...steps, selectDay(day))
    expect(props.onCloseAll).toHaveBeenCalledTimes(1)
    expect(props.onClose).not.toHaveBeenCalled()
    expect(props.onJumpToDay).not.toHaveBeenCalled()
    expect(frames).toHaveLength(1)
    frames[0]!(16)
    expect(props.onJumpToDay).toHaveBeenCalledExactlyOnceWith(day)
    expect(props.onSaveDayNote).not.toHaveBeenCalled()
  })

  it('只有备注和被筛选隐藏的日期原地提示无记录，再点另一行只保留新提示，不修改筛选或备注', () => {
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

  it('窄屏面板、查找、排序和行可收缩，长单词只用样式截断，提示可换行', () => {
    const html = renderSheet()
    expect(html).toMatch(/<div class="safe-bottom [^"]*w-full min-w-0/)
    expect(html).toMatch(/<div class="[^"]*flex min-w-0[^"]*"><input[^>]*min-w-0 flex-1/)
    const searching = renderList(sheetProps(), search(longText))
    expect(searching).toMatch(/aria-label="清空查找备注"[^>]*shrink-0/)
    expect(rowDays(searching)).toEqual([noteOnly])
    expect(html).toMatch(/aria-label="备注排序"[^>]*min-w-0[^>]*grid-cols-2/)
    expect(html).toMatch(/<ul[^>]*min-w-0[^>]*overflow-y-auto/)
    for (const row of rows(html)) {
      expect(row).toMatch(/<button[^>]*w-full min-w-0 flex-1/)
      expect(row).toMatch(/<\/button><button[^>]*aria-label="编辑 [^"]+ 的备注"[^>]*shrink-0/)
      expect(row).toMatch(/<span[^>]*min-w-0[^>]*flex-wrap/)
      expect(row).toMatch(/<span[^>]*min-w-0[^>]*truncate/)
    }
    expect(html).toContain(longText)
    const open = renderList(sheetProps(), selectDay('2026-12-25'))
    expect(open).toMatch(/<p role="status"[^>]*min-w-0[^>]*>这一天在当前时间线里没有记录/)
  })
})

describe('每日备注总览行数', () => {
  function lineLabels(html: string) {
    return Array.from(html.matchAll(/>(\d+ 行)<\/span>/g), match => match[1])
  }

  const edit: ControlStep = ({ click }) => click('编辑 2026-12-28 的备注')
  const draft = (text: string): ControlStep => ({ change }) => change('2026-12-28 的备注', text)
  const submit: ControlStep = ({ click }) => click('保存')

  it('内部空行计入行数，长预览可截断，旁边的行数不收缩也不换行', () => {
    const text = '计划\r\n\n复盘\u2028' + longText
    const [row] = rows(renderSheet([{ day: today, text, updatedAt: now }]))
    expect(row).toMatch(/<span[^>]*flex min-w-0[^>]*><span[^>]*min-w-0[^>]*truncate[^>]*>计划 复盘 A{190}<\/span>/)
    expect(row).toMatch(/A{190}<\/span><span[^>]*shrink-0[^>]*whitespace-nowrap[^>]*>4 行<\/span><\/span>/)
  })

  it('短单行和可展开的长单行都只显示原来的预览', () => {
    const html = renderSheet([
      { day: today, text: '计划 复盘', updatedAt: now },
      { day: noteOnly, text: longText, updatedAt: now },
    ])
    const [short, long] = rows(html)
    expect(short).toContain('>计划 复盘</span></button>')
    expect(long).toContain('>' + longText + '</span></button>')
    expect(long).toContain('>展开</button>')
    expect(lineLabels(html)).toEqual([])
  })

  it('达到 200 字上限时连续空行仍逐行计数', () => {
    const text = '甲' + '\n'.repeat(198) + '乙'
    const html = renderSheet([{ day: today, text, updatedAt: now }])
    expect(html).toContain('>甲 乙</span>')
    expect(lineLabels(html)).toEqual(['199 行'])
  })

  it('展开时用原文替换预览和标签，收起后恢复 Unicode 分隔符对应的行数', () => {
    const text = '初稿\u2028校对\u2029定稿'
    const props = sheetProps([{ day: today, text, updatedAt: now }])
    const expand: ControlStep = ({ click }) => click('展开 2026-12-28 的备注')
    const opened = renderControls(props, expand)
    expect(opened).toContain('>' + text + '</p>')
    expect(opened).not.toContain('初稿 校对 定稿')
    expect(lineLabels(opened)).toEqual([])

    const closed = renderControls(props, expand, ({ click }) => click('收起 2026-12-28 的备注'))
    expect(closed).toContain('>初稿 校对 定稿</span>')
    expect(lineLabels(closed)).toEqual(['3 行'])
    expect(closed).not.toContain(text)
  })

  it.each([
    { before: '甲\n乙', after: '甲 乙', labels: [] },
    { before: '甲 乙', after: ' \n甲\n\n乙\n ', labels: ['3 行'] },
  ])('保存后即使预览相同也按新原文更新标签，预期为 $labels', ({ before, after, labels }) => {
    const { useSession } = setupSession([{ day: today, text: before, updatedAt: now }])
    const html = renderControls(useSession, edit, draft(after), submit)
    expect(html).not.toContain('<textarea')
    expect(html).toContain('>甲 乙</span>')
    expect(lineLabels(html)).toEqual(labels)
  })

  it('取消编辑不采用草稿行数', () => {
    const props = sheetProps([{ day: today, text: '初稿\n复核', updatedAt: now }])
    const html = renderControls(props, edit, draft('改成一行'), ({ click }) => click('取消'))
    expect(html).not.toContain('<textarea')
    expect(html).toContain('>初稿 复核</span>')
    expect(lineLabels(html)).toEqual(['2 行'])
    expect(props.onSaveDayNote).not.toHaveBeenCalled()
  })

  it('超长草稿保存失败时仍显示原备注行数', () => {
    const { useSession, setItem } = setupSession([{ day: today, text: '初稿\n复核', updatedAt: now }])
    const tooLong = '字'.repeat(201)
    const html = renderControls(useSession, edit, draft(tooLong), submit)
    expect(html).toContain('备注最多 200 个字。')
    expect(html).toContain('>' + tooLong + '</textarea>')
    expect(lineLabels(html)).toEqual(['2 行'])
    expect(setItem).not.toHaveBeenCalled()
  })

  it('会话已更新但本地写入失败时，标签跟随当前可见的会话备注', () => {
    const { useSession, setItem, props } = setupSession([{ day: today, text: '初稿', updatedAt: now }])
    setItem.mockImplementationOnce(() => { throw new Error('空间不足') })
    const html = renderControls(useSession, edit, draft('初稿\n复核'), submit)
    expect(props.dayNotesUnsaved).toBe(true)
    expect(html).toContain('>初稿 复核</span>')
    expect(lineLabels(html)).toEqual(['2 行'])
    expect(loadDayNotes()[0]?.text).toBe('初稿')
  })

  it('查找和日期范围取交集，反转排序后每个标签仍跟随对应日期', () => {
    const props = sheetProps([
      { day: '2026-12-24', text: '计划\n准备', updatedAt: now },
      { day: noteOnly, text: '计划\n\n准备', updatedAt: now },
      { day: '2026-12-27', text: '复盘\n完成', updatedAt: now },
      { day: today, text: '计划\r\n准备', updatedAt: now },
    ])
    const html = renderControls(props,
      ({ click }) => click('自选日期'),
      ({ change }) => change('开始日期', noteOnly),
      ({ change }) => change('结束日期', today),
      ({ change }) => change('查找备注', '计划 准备'),
      ({ click }) => click('从早到晚'),
    )
    expect(rowDays(html)).toEqual([noteOnly, today])
    expect(rows(html).map(lineLabels)).toEqual([['3 行'], ['2 行']])
  })

  it('查找只匹配正文里的「3 行」，忽略同名标签', () => {
    const props = sheetProps([
      { day: today, text: '初稿\n复核\n定稿', updatedAt: now },
      { day: noteOnly, text: '补写 3 行', updatedAt: now },
    ])
    const html = renderControls(props, ({ change }) => change('查找备注', '3 行'))
    expect(rowDays(html)).toEqual([noteOnly])
    expect(html).toContain('>补写 3 行</span>')
  })

  it('复制这条和两种格式的批量复制、下载都不包含预览旁的行数', () => {
    const props = sheetProps([{ day: today, text: '联调\r\n\n回归', updatedAt: now }])
    const copy = vi.fn()
    vi.spyOn(clipboard, 'useCopyFeedback').mockReturnValue({ feedback: null, copy })
    const html = renderControls(props, ({ click }) => {
      click('复制这条备注（2026-12-28）')
      click('复制 Markdown')
      click('复制纯文本')
      click('下载 Markdown')
      click('下载纯文本')
    })
    expect(lineLabels(html)).toEqual(['3 行'])
    const markdown = '# 每日备注\n\n- 2026-12-28 联调 回归\n'
    const plain = '每日备注\n\n2026-12-28 联调 回归\n'
    expect(copy.mock.calls.map(([text]) => text)).toEqual(['2026-12-28\n联调\r\n\n回归', markdown, plain])
    expect(props.onDownload.mock.calls).toEqual([[markdown, 'markdown'], [plain, 'plain']])
  })

  it('点击有行数标签的日期，有标题时跳转，没有标题时只提示', () => {
    const props = sheetProps([
      { day: today, text: '计划\n完成', updatedAt: now },
      { day: noteOnly, text: '初稿\n\n复核', updatedAt: now },
    ])
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => frames.push(run))
    const html = renderControls(props, ({ click }) => click(noteOnly))
    expect(rows(html)[1]).toContain(hint)
    expect(lineLabels(html)).toEqual(['2 行', '3 行'])
    expect(props.onCloseAll).not.toHaveBeenCalled()
    expect(frames).toHaveLength(0)

    renderControls(props, ({ click }) => click(today))
    expect(props.onCloseAll).toHaveBeenCalledTimes(1)
    expect(frames).toHaveLength(1)
    frames[0]!(16)
    expect(props.onJumpToDay).toHaveBeenCalledExactlyOnceWith(today)
  })
})

describe('每日备注总览按行数筛选', () => {
  it('390px 下备注行数有名称，三个按钮等宽可收缩，默认仅选中全部行数', () => {
    const html = renderSheet()
    const group = html.match(/<div[^>]*role="group"[^>]*aria-label="备注行数"[^>]*>[\s\S]*?<\/div>/)?.[0]
    expect(group).toMatch(/grid min-w-0[^>]*grid-cols-3/)
    const buttons = group?.match(/<button\b[^>]*>[^<]*<\/button>/g) ?? []
    expect(buttons.map(button => button.match(/>([^<]*)<\/button>/)?.[1])).toEqual(['全部行数', '单行', '多行'])
    for (const [index, button] of buttons.entries()) {
      expect(button).toContain('min-w-0')
      expect(button).toContain(index === 0 ? 'aria-pressed="true"' : 'aria-pressed="false"')
    }
    expect(html).not.toMatch(/显示 \d+ 条备注/)
    expect(rowDays(html)).toEqual(newest)
  })

  it('从单行切到多行再恢复全部，按当前排序更新日期、选中状态和条数', () => {
    const props = sheetProps()
    const single: ControlStep = ({ click }) => click('单行')
    const multi: ControlStep = ({ click }) => click('多行')
    const oldest: ControlStep = ({ click }) => click('从早到晚')
    const first = renderControls(props, single)
    expect(first).toMatch(/aria-pressed="true"[^>]*>单行<\/button>/)
    expect(first).toContain('显示 2 条备注')
    expect(rowDays(first)).toEqual(['2026-12-27', '2026-12-26'])
    const next = renderControls(props, single, oldest, multi)
    expect(next).toMatch(/aria-pressed="true"[^>]*>多行<\/button>/)
    expect(next).toMatch(/aria-pressed="false"[^>]*>单行<\/button>/)
    expect(next).toContain('显示 2 条备注')
    expect(rowDays(next)).toEqual([noteOnly, today])
    const all = renderControls(props, single, oldest, multi, ({ click }) => click('全部行数'))
    expect(rowDays(all)).toEqual([...newest].reverse())
    expect(all).not.toMatch(/显示 \d+ 条备注/)
  })

  it('展开的行仍匹配时保留全文，被行数筛选隐藏后再显示则收起', () => {
    const props = sheetProps()
    const opened = [toggleFullText(today), chooseLines('multi')]
    expect(rows(renderList(props, ...opened))[0]).toContain('>收起</button>')
    expect(rowDays(renderList(props, ...opened, chooseLines('single')))).not.toContain(today)
    const restored = renderList(props, ...opened, chooseLines('single'), chooseLines('multi'))
    expect(rows(restored)[0]).toContain('>展开</button>')
    expect(rows(restored)[0]).toContain('>2 行</span>')
  })

  it('草稿改成单行后仍按已存多行筛选，隐藏再恢复保留草稿，取消不写入也不提示', () => {
    const props = sheetProps()
    const steps = [chooseLines('multi'), editDay(today), changeDraft('未保存的草稿'), chooseLines('single')]
    const filtered = renderList(props, ...steps)
    expect(rowDays(filtered)).not.toContain(today)
    expect(filtered).not.toMatch(/<textarea|未保存的草稿/)
    const restored = renderList(props, ...steps, chooseLines('multi'))
    expect(restored).toContain('>未保存的草稿</textarea>')
    expect(restored).not.toContain(hiddenAfterSave)
    const cancelled = renderList(props, ...steps, chooseLines('multi'), list => list.editor!.cancel())
    expect(cancelled).toBe(renderList(props, chooseLines('multi')))
    expect(props.onSaveDayNote).not.toHaveBeenCalled()
  })

  it('关闭后重新挂载恢复全部行数，切换过程中不读写存储', () => {
    const storage = { getItem: vi.fn(), setItem: vi.fn(), removeItem: vi.fn(), clear: vi.fn() }
    vi.stubGlobal('localStorage', storage)
    const props = sheetProps()
    const filtered = renderList(props, chooseLines('multi'), list => {
      list.onCancel({ preventDefault: () => {} } as Parameters<List['onCancel']>[0])
    })
    expect(rowDays(filtered)).toEqual([today, noteOnly])
    expect(props.onClose).toHaveBeenCalledTimes(1)
    const reopened = renderList(props)
    expect(reopened).toMatch(/aria-pressed="true"[^>]*>全部行数<\/button>/)
    expect(reopened).not.toMatch(/显示 \d+ 条备注/)
    expect(rowDays(reopened)).toEqual(newest)
    expect(props.onSaveDayNote).not.toHaveBeenCalled()
    for (const method of Object.values(storage)) expect(method).not.toHaveBeenCalled()
  })
})

describe('每日备注总览展开全文', () => {
  it('相同的短预览只有原文换行时可展开，含 emoji 的单行从第 19 个码点起显示按钮', () => {
    const limit = '字'.repeat(17) + '🚀'
    const [multi, single, atLimit, overLimit] = rows(renderSheet([
      { day: today, text: '甲\n乙', updatedAt: now },
      { day: '2026-12-27', text: '甲 乙', updatedAt: now },
      { day: '2026-12-26', text: limit, updatedAt: now },
      { day: noteOnly, text: limit + '字', updatedAt: now },
    ]))
    for (const row of [multi, single]) expect(row).toContain('>甲 乙</span>')
    for (const row of [multi, overLimit]) expect(row).toContain('>展开</button>')
    for (const row of [single, atLimit]) expect(row).not.toContain('>展开</button>')
  })

  it('可见日期能原地展开和收起，只有点击日期才关闭总览并跳转', () => {
    const props = sheetProps()
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => frames.push(run))
    const before = renderList(props)
    const [visible, hit, hidden] = rows(before)
    expect(visible).toMatch(/aria-label="展开 2026-12-28 的备注"[^>]*aria-expanded="false"[^>]*>展开<\/button>/)
    expect(visible).toContain('>发布 验收</span>')
    expect(visible).not.toContain('发布\r\n验收')
    for (const short of [hit, hidden]) expect(short).not.toMatch(/展开|收起/)

    const toggle = toggleFullText(today)
    const [open] = rows(renderList(props, toggle))
    expect(open).toMatch(/aria-label="收起 2026-12-28 的备注"[^>]*aria-expanded="true"[^>]*>收起<\/button>/)
    expect(open).toMatch(/<p[^>]*min-w-0[^>]*break-all[^>]*whitespace-pre-wrap[^>]*>发布\r\n验收<\/p>/)
    expect(open).not.toContain('发布 验收')
    expect(open).not.toContain(hint)
    expect(renderList(props, toggle, toggle)).toBe(before)
    expect(props.onClose).not.toHaveBeenCalled()
    expect(props.onCloseAll).not.toHaveBeenCalled()
    expect(props.onJumpToDay).not.toHaveBeenCalled()
    expect(frames).toHaveLength(0)

    renderList(props, toggle, selectDay(today))
    expect(props.onCloseAll).toHaveBeenCalledTimes(1)
    expect(frames).toHaveLength(1)
    frames[0]!(16)
    expect(props.onJumpToDay).toHaveBeenCalledExactlyOnceWith(today)
  })

  it('0 条记录的可见日期也能展开，原文保留连续换行、缩进和 Unicode 分隔符', () => {
    const day = '2026-12-27'
    const text = '联调\n\n  计划\u2028执行\u2029复盘'
    const props = sheetProps([{ day, text, updatedAt: now }])
    const [open] = rows(renderList(props, toggleFullText(day)))
    expect(open).toContain('>0 条</span>')
    expect(open).toContain('>' + text + '</p>')
    expect(open).not.toContain(hint)
    expect(props.onCloseAll).not.toHaveBeenCalled()
  })

  it('无记录日期的行提示与全文开关互不触发，收起全文保留已显示的提示', () => {
    const props = sheetProps()
    const toggle = toggleFullText(noteOnly)
    const select = selectDay(noteOnly)
    const raw = '>只有备注\n' + longText + '</p>'
    const opened = renderList(props, toggle)
    const row = rows(opened)[3]!
    const [dateButton, noteButton] = row.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) ?? []
    expect(dateButton).toContain(noteOnly)
    expect(dateButton).toContain('当前时间线无记录')
    expect(dateButton).toContain('aria-expanded="false"')
    expect(noteButton).toContain('aria-label="收起 2026-12-25 的备注"')
    expect(noteButton).toContain('aria-expanded="true"')
    expect(row).toContain(raw)
    expect(opened).not.toContain(hint)
    const selected = renderList(props, select)
    expect(rows(selected)[3]).toContain(hint)
    expect(rows(selected)[3]).toMatch(/aria-label="展开 [^"]+"[^>]*aria-expanded="false"/)
    expect(selected).not.toContain(raw)
    const both = renderList(props, select, toggle)
    expect(rows(both)[3]).toContain(raw)
    expect(rows(both)[3]).toContain(hint)
    expect(rows(both)[3]?.match(/aria-expanded="true"/g)).toHaveLength(2)
    expect(renderList(props, toggle, select)).toBe(both)
    expect(renderList(props, select, toggle, toggle)).toBe(selected)
    expect(props.onCloseAll).not.toHaveBeenCalled()
    expect(props.onJumpToDay).not.toHaveBeenCalled()
  })

  it('一次只展开一个日期，重开总览全部收起，不读写存储', () => {
    const storage = { getItem: vi.fn(), setItem: vi.fn(), removeItem: vi.fn(), clear: vi.fn() }
    vi.stubGlobal('localStorage', storage)
    const props = sheetProps()
    const before = renderList(props)
    const opened = renderList(props, toggleFullText(today), toggleFullText(noteOnly))
    expect(rows(opened)[0]).toBe(rows(before)[0])
    expect(rows(opened)[3]).toContain('>收起</button>')
    expect(renderList(props)).toBe(before)
    expect(props.onSaveDayNote).not.toHaveBeenCalled()
    for (const method of Object.values(storage)) expect(method).not.toHaveBeenCalled()
  })

  it.each([
    { reason: '查找', steps: [search('只有备注')], reset: search('') },
    { reason: '日期范围', steps: customDates(noteOnly, noteOnly), reset: chooseRange('all') },
  ])('$reason仅收起被隐藏的行，恢复显示时不再展开，始终匹配的行不受影响', ({ steps, reset }) => {
    const props = sheetProps()
    const initial = rows(renderList(props))
    const hidden = [toggleFullText(today), ...steps]
    expect(rows(renderList(props, ...hidden))).toEqual([initial[3]])
    expect(rows(renderList(props, ...hidden, reset))).toEqual(initial)

    const matched = toggleFullText(noteOnly)
    const expanded = rows(renderList(props, matched))
    expect(rows(renderList(props, matched, ...steps))).toEqual([expanded[3]])
    expect(rows(renderList(props, matched, ...steps, reset))).toEqual(expanded)
    expect(props.onSaveDayNote).not.toHaveBeenCalled()
  })

  it('自选范围未填完时保留全文，生效后与查找交集为空，再放宽范围时收起', () => {
    const props = sheetProps()
    const pending = [search('发布'), toggleFullText(today), chooseRange('custom'), changeDate('start', noteOnly)]
    expect(rows(renderList(props, ...pending))[0]).toContain('>发布\r\n验收</p>')
    const empty = [...pending, changeDate('end', noteOnly)]
    expect(renderList(props, ...empty)).toContain('没有匹配的备注')
    const restored = renderList(props, ...empty, changeDate('end', today))
    expect(rows(restored)).toEqual(rows(renderList(props, search('发布'))))
  })

  it('排序后全文跟随日期，查找和导出仍使用单行预览', () => {
    const props = sheetProps()
    const sorted: Step = list => list.setOrder('oldest')
    const opened = renderList(props, toggleFullText(today), sorted)
    expect(rowDays(opened)).toEqual([...newest].reverse())
    expect(rows(opened)[3]).toContain('>发布\r\n验收</p>')
    const hit = renderList(props, toggleFullText(today), sorted, search('布 验'), list => {
      for (const action of list.exportActions) action.download()
    })
    expect(rows(hit)).toEqual([rows(opened)[3]])
    expect(props.onDownload.mock.calls).toEqual([
      ['# 每日备注\n查找：布 验\n\n- 2026-12-28 发布 验收\n', 'markdown'],
      ['每日备注\n查找：布 验\n\n2026-12-28 发布 验收\n', 'plain'],
    ])
  })

  it('390px 下日期可收缩，展开和编辑并排，全文在下方断行，复制单独占一行', () => {
    const props = sheetProps([{ day: today, text: longText, updatedAt: now }])
    const [closed] = rows(renderList(props))
    const [open] = rows(renderList(props, toggleFullText(today)))
    expect(closed).toMatch(/<span[^>]*truncate[^>]*>A{190}<\/span>/)
    expect(open).toMatch(/<\/div><p[^>]*min-w-0[^>]*break-all[^>]*whitespace-pre-wrap[^>]*>A{190}<\/p><div/)
    for (const row of [closed, open]) {
      const header = row?.split('</div>')[0]
      expect(header).toMatch(/<li[^>]*min-w-0[^>]*><div[^>]*flex min-w-0[^>]*><button[^>]*min-w-0 flex-1/)
      expect(header).toMatch(/<\/button><button[^>]*>(展开|收起)<\/button><button[^>]*>编辑<\/button>$/)
      expect(header?.match(/<button[^>]*h-10 shrink-0[^>]*whitespace-nowrap/g)).toHaveLength(2)
      expect(row).toMatch(/<div[^>]*flex min-w-0 flex-wrap[^>]*><span role="status"[^>]*min-w-0[^>]*break-all/)
      expect(row).toMatch(/<\/span><button[^>]*h-10 shrink-0[^>]*whitespace-nowrap[^>]*>复制这条<\/button><\/div><\/li>/)
    }
  })
})

describe('每日备注总览日期范围', () => {
  const warning = '请选择有效日期，结束日期不能早于开始日期。'
  const acrossYears = [
    ...notes,
    { day: '2025-12-31', text: '去年总结', updatedAt: now },
    { day: '2026-11-30', text: '上月发布', updatedAt: now },
    { day: '2027-01-01', text: '元旦计划', updatedAt: now },
  ]

  it('390px 下六个选项分三列，日期输入和条数可收缩，默认全部且不显示条数', () => {
    const html = renderSheet()
    const group = html.match(/<div[^>]*aria-label="备注日期范围"[^>]*>[\s\S]*?<\/div>/)?.[0]
    expect(group).toMatch(/grid min-w-0[^>]*grid-cols-3/)
    const buttons = group?.match(/<button\b[^>]*>[^<]*<\/button>/g) ?? []
    expect(buttons.map(button => button.match(/>([^<]*)<\/button>/)?.[1])).toEqual([
      '全部', '本月', '上月', '今年', '去年', '自选日期',
    ])
    for (const [index, button] of buttons.entries()) {
      expect(button).toContain('min-w-0')
      expect(button).toContain(index === 0 ? 'aria-pressed="true"' : 'aria-pressed="false"')
    }
    expect(html).not.toMatch(/type="date"|显示 \d+ 条备注/)
    const custom = renderList(sheetProps(), ...customDates(noteOnly, today))
    expect(custom).toMatch(/aria-pressed="true"[^>]*>自选日期<\/button>/)
    expect(custom).toMatch(/<label[^>]*min-w-0[^>]*>开始日期<input[^>]*type="date"[^>]*value="2026-12-25"/)
    expect(custom).toMatch(/<label[^>]*min-w-0[^>]*>结束日期<input[^>]*type="date"[^>]*min="2026-12-25"[^>]*value="2026-12-28"/)
    expect(custom.match(/<input[^>]*type="date"[^>]*w-full min-w-0/g)).toHaveLength(2)
    expect(custom).toMatch(/<p[^>]*min-w-0[^>]*break-all[^>]*>显示 4 条备注<\/p>/)
  })

  it.each([
    { preset: 'thisMonth', days: newest, description: '范围：2026-12-01 ~ 2026-12-31' },
    { preset: 'lastMonth', days: ['2026-11-30'], description: '范围：2026-11-01 ~ 2026-11-30' },
    { preset: 'thisYear', days: [...newest, '2026-11-30'], description: '范围：2026-01-01 ~ 2026-12-31' },
    { preset: 'lastYear', days: ['2025-12-31'], description: '范围：2025-01-01 ~ 2025-12-31' },
  ] as const)('本地年末选择 $preset 后按范围显示和计数，两种导出都写明完整范围', ({ preset, days, description }) => {
    vi.spyOn(Date, 'now').mockReturnValue(new Date(2027, 0, 1).getTime() - 1)
    const props = sheetProps(acrossYears)
    const filtered = renderList(props, chooseRange(preset), list => {
      for (const action of list.exportActions) action.download()
    })
    expect(rowDays(filtered)).toEqual(days)
    expect(filtered).toContain('显示 ' + days.length + ' 条备注')
    expect(props.onDownload.mock.calls.map(([content]) => content.split('\n').slice(0, 3))).toEqual([
      ['# 每日备注', description, ''],
      ['每日备注', description, ''],
    ])
    expect(renderList(props, chooseRange(preset), chooseRange('all'))).toBe(renderList(props))
  })

  it.each([
    { start: '', end: today },
    { start: noteOnly, end: '' },
    { start: '2026-02-30', end: today },
    { start: '2026-02-01', end: '2026-02-30' },
    { start: today, end: noteOnly },
  ])('自选 $start 至 $end 无效时沿用上月，修正后立即应用单日范围', ({ start, end }) => {
    vi.spyOn(Date, 'now').mockReturnValue(now)
    const props = sheetProps(acrossYears)
    const steps = [chooseRange('lastMonth'), ...customDates(start, end)]
    const download: Step = list => list.exportActions[0]!.download()
    const invalid = renderList(props, ...steps, download)
    expect(invalid).toContain(warning)
    expect(invalid.match(/aria-invalid="true"/g)).toHaveLength(2)
    expect(rowDays(invalid)).toEqual(['2026-11-30'])
    expect(invalid).toContain('显示 1 条备注')
    const valid = renderList(props, ...steps, changeDate('start', today), changeDate('end', today), download)
    expect(valid).not.toContain(warning)
    expect(valid.match(/aria-invalid="false"/g)).toHaveLength(2)
    expect(rowDays(valid)).toEqual([today])
    expect(props.onDownload.mock.calls).toEqual([
      ['# 每日备注\n范围：2026-11-01 ~ 2026-11-30\n\n- 2026-11-30 上月发布\n', 'markdown'],
      ['# 每日备注\n范围：2026-12-28 ~ 2026-12-28\n\n- 2026-12-28 发布 验收\n', 'markdown'],
    ])
  })

  it('从全部进入空自选时不显示条数，查找仍生效，切回预设后移除提示', () => {
    const props = sheetProps()
    const custom = chooseRange('custom')
    const blank = renderList(props, custom)
    expect(blank).toContain(warning)
    expect(rowDays(blank)).toEqual(newest)
    expect(blank).not.toMatch(/显示 \d+ 条备注/)
    const hit = renderList(props, custom, search('发布'))
    expect(rowDays(hit)).toEqual([today])
    expect(hit).toContain('显示 1 条备注')
    expect(renderList(props, custom, search('发布'), chooseRange('all'))).toBe(renderList(props, search('发布')))
  })

  it.each([
    { field: 'start', value: '' },
    { field: 'end', value: '' },
    { field: 'start', value: '2026-02-30' },
    { field: 'end', value: noteOnly },
  ] as const)('自选生效后把 $field 改为「$value」仍保留最近一次有效结果，改正后立即更新', ({ field, value }) => {
    const props = sheetProps()
    const steps = [...customDates(noteOnly, today), changeDate('start', '2026-12-27'), changeDate(field, value)]
    const invalid = renderList(props, ...steps)
    expect(invalid).toContain(warning)
    expect(rowDays(invalid)).toEqual([today, '2026-12-27'])
    expect(invalid).toContain('显示 2 条备注')
    const singleDay = field === 'start' ? today : '2026-12-27'
    const fixed = renderList(props, ...steps, changeDate(field, singleDay))
    expect(fixed).not.toContain(warning)
    expect(rowDays(fixed)).toEqual([singleDay])
    expect(fixed).toContain('显示 1 条备注')
  })

  it('清空自选的一端后按最近有效的自选范围继续查找、排序和导出', () => {
    vi.spyOn(Date, 'now').mockReturnValue(now)
    const props = sheetProps([...acrossYears, { day: '2026-12-24', text: '发布准备', updatedAt: now }])
    const html = renderList(props, chooseRange('thisYear'), ...customDates('2026-12-24', today),
      changeDate('end', ''), search('发布'), list => list.setOrder('oldest'),
      list => list.exportActions[1]!.download())
    expect(html).toContain(warning)
    expect(rowDays(html)).toEqual(['2026-12-24', today])
    expect(html).toContain('显示 2 条备注')
    expect(props.onDownload).toHaveBeenCalledExactlyOnceWith(
      '每日备注\n范围：2026-12-24 ~ 2026-12-28；查找：发布\n\n2026-12-24 发布准备\n2026-12-28 发布 验收\n', 'plain',
    )
  })

  it('从本月进入自选，选中上月的一天后再切回本月，恢复本月结果并收起输入', () => {
    vi.spyOn(Date, 'now').mockReturnValue(now)
    const props = sheetProps(acrossYears)
    const month = chooseRange('thisMonth')
    const pending = renderList(props, month, chooseRange('custom'))
    expect(pending).toContain(warning)
    expect(rowDays(pending)).toEqual(newest)
    const steps = [month, ...customDates('2026-11-30', '2026-11-30')]
    expect(rowDays(renderList(props, ...steps))).toEqual(['2026-11-30'])
    const back = renderList(props, ...steps, month)
    expect(back).toBe(renderList(props, month))
    expect(back).not.toContain('type="date"')
    expect(back).not.toContain(warning)
  })

  it('范围与查找只在本次打开生效，重新挂载后自选输入为空，不写备注或存储', () => {
    const storage = { getItem: vi.fn(), setItem: vi.fn(), removeItem: vi.fn(), clear: vi.fn() }
    vi.stubGlobal('localStorage', storage)
    const props = sheetProps()
    const filtered = renderList(props, ...customDates(today, today), search('发布'))
    expect(rowDays(filtered)).toEqual([today])
    const reopened = renderList(props)
    expect(reopened).toMatch(/aria-pressed="true"[^>]*>全部<\/button>/)
    expect(reopened).toMatch(/aria-label="查找备注"[^>]*value=""/)
    expect(reopened).not.toMatch(/type="date"|显示 \d+ 条备注/)
    expect(rowDays(reopened)).toEqual(newest)
    expect(renderList(props, chooseRange('custom')).match(/<input[^>]*type="date"[^>]*value=""/g)).toHaveLength(2)
    expect(props.onSaveDayNote).not.toHaveBeenCalled()
    for (const method of Object.values(storage)) expect(method).not.toHaveBeenCalled()
  })
})

describe('每日备注总览复制单条', () => {
  it('每行都有一个带日期的复制按钮，包括 0 条和只有备注的日期，编辑时只隐藏当前行的复制', () => {
    const initial = rows(renderSheet())
    expect(initial).toHaveLength(newest.length)
    for (const [index, row] of initial.entries()) {
      expect(row.match(/>复制这条<\/button>/g)).toHaveLength(1)
      expect(row).toContain(`aria-label="复制这条备注（${newest[index]}）"`)
    }
    const editing = rows(renderList(sheetProps(), editDay(today)))
    expect(editing[0]).not.toContain('复制这条')
    expect(editing[0]).toMatch(/<div[^>]*flex min-w-0 flex-wrap[^>]*><button[^>]*>清除<\/button>/)
    expect(editing.slice(1)).toEqual(initial.slice(1))
  })

  it('编辑当前行后取消或保存都恢复复制按钮，不恢复旧反馈，重新复制仍可反馈', () => {
    mockCopyFeedback(() => true)
    const { render } = setupSession()
    const copy = copyDay(today)
    const cancel: Step = list => list.editor!.cancel()
    const editing = [copy, editDay(today), changeDraft('新内容')]
    expect(rows(render(...editing))[0]).not.toMatch(/复制这条|已复制/)
    expect(render(...editing, cancel)).toBe(render())
    expect(rows(render(...editing, cancel, copy))[0]).toContain('已复制')
    const saved = rows(render(...editing, save))[0]
    expect(saved).toContain('新内容')
    expect(saved).toContain('>复制这条</button>')
    expect(saved).not.toContain('已复制')
    expect(rows(render(copy, editDay(noteOnly)))[0]).toContain('已复制')
  })

  it('剪贴板在取消编辑后才返回时，忽略编辑前的复制结果', () => {
    let finish!: () => void
    mockCopyFeedback(() => true, publish => { finish = publish })
    const props = sheetProps()
    const copy = copyDay(today)
    const complete: Step = () => finish()
    expect(rows(renderList(props, copy, complete))[0]).toContain('已复制')
    const cancelled = renderList(props, copy, editDay(today), list => list.editor!.cancel(), complete)
    expect(rows(cancelled)).toEqual(rows(renderList(props)))
  })

  it.each([
    { reason: '查找', steps: [search('只有备注')], reset: search('') },
    { reason: '日期范围', steps: customDates(noteOnly, noteOnly), reset: chooseRange('all') },
  ])('$reason隐藏后恢复的行不再显示旧反馈，始终可见的行保留反馈', ({ steps, reset }) => {
    mockCopyFeedback(() => false)
    const props = sheetProps()
    const restored = renderList(props, copyDay(today), ...steps, reset)
    expect(rows(restored)).toEqual(rows(renderList(props)))
    const visible = renderList(props, copyDay(noteOnly), ...steps)
    expect(rowDays(visible)).toEqual([noteOnly])
    expect(rows(visible)[0]).toContain('复制失败，请重试')
    expect(visible).not.toContain(hint)
  })

  it.each([
    { day: today, other: noteOnly, expected: '2026-12-28\n发布\r\n验收' },
    { day: noteOnly, other: today, expected: '2026-12-25\n发布\n计划' },
  ])('复制 $day 的原文，保留查找、范围、排序、全文、另一行的草稿及存储', async ({ day, other, expected }) => {
    const { render, props, setItem } = setupSession([
      { day: today, text: '发布\r\n验收', updatedAt: now },
      { day: '2026-12-27', text: '联调', updatedAt: now },
      { day: noteOnly, text: '发布\n计划', updatedAt: now },
      { day: '2026-12-24', text: '发布准备', updatedAt: now },
    ])
    const saved = loadDayNotes()
    const writeText = vi.fn().mockResolvedValue(undefined)
    const schedule = vi.fn()
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    vi.stubGlobal('window', { setTimeout: schedule, clearTimeout: vi.fn() })
    vi.stubGlobal('requestAnimationFrame', vi.fn())
    const steps: Step[] = [
      search(' 发布 '), ...customDates(noteOnly, today), list => list.setOrder('oldest'),
      toggleFullText(day), editDay(other), changeDraft('尚未保存'),
    ]
    const before = render(...steps)
    let pending!: Promise<void>
    const html = render(...steps, list => {
      pending = list.copyRow(list.rows.find(row => row.dayKey === day)!)
    })
    await pending
    expect(writeText).toHaveBeenCalledExactlyOnceWith(expected)
    expect(schedule).toHaveBeenCalledExactlyOnceWith(expect.any(Function), 2000)
    expect(rowDays(html)).toEqual([noteOnly, today])
    expect(html).toContain(`aria-label="收起 ${day} 的备注"`)
    expect(html).toContain('尚未保存')
    expect(html).not.toContain(hint)
    expect(html).toBe(before)
    expect(requestAnimationFrame).not.toHaveBeenCalled()
    expect(props.onJumpToDay).not.toHaveBeenCalled()
    expect(props.onClose).not.toHaveBeenCalled()
    expect(props.onCloseAll).not.toHaveBeenCalled()
    expect(props.onSaveDayNote).not.toHaveBeenCalled()
    expect(props.onDownload).not.toHaveBeenCalled()
    expect(setItem).not.toHaveBeenCalled()
    expect(props.dayNotes).toEqual(saved)
    expect(loadDayNotes()).toEqual(saved)
  })

  it('成功和失败只反馈在最后点击的行，排序后跟随日期，长提示可以换行', () => {
    mockCopyFeedback(key => key === today)
    const props = sheetProps()
    const first = renderList(props, copyDay(today))
    expect(rows(first)[0]).toMatch(/<span role="status"[^>]*>已复制<\/span>/)
    expect(first.match(/已复制|复制失败/g)).toHaveLength(1)

    const next = renderList(props, copyDay(today), copyDay(noteOnly))
    expect(rows(next)[3]).toMatch(/<span role="status"[^>]*min-w-0[^>]*break-all[^>]*>复制失败，请重试<\/span>/)
    expect(next.match(/已复制|复制失败/g)).toHaveLength(1)
    expect(next).not.toContain(hint)
    const sorted = renderList(props, copyDay(noteOnly), list => list.setOrder('oldest'))
    expect(rows(sorted)).toEqual(rows(next).reverse())
  })
})

describe('导出当前显示的每日备注', () => {
  const preserveLineBreaks: Step = list => list.setPreserveLineBreaks(true)

  function exportGroup(html: string) {
    return html.match(/<div[^>]*aria-label="复制或下载当前显示的备注"[^>]*>[\s\S]*?<\/div>/)?.[0] ?? ''
  }

  function exportButtons(html: string) {
    return exportGroup(html).match(/<button\b[^>]*>[^<]*<\/button>/g) ?? []
  }

  it('行数筛选无结果时显示 0 条并禁用四个批量操作，切换后恢复可用', () => {
    const props = sheetProps([{ day: today, text: longText, updatedAt: now }])
    const filtered = renderControls(props, ({ click }) => click('多行'))
    expect(filtered).toContain('没有匹配的备注')
    const empty = renderList(sheetProps([]), chooseLines('single'))
    expect(empty).toContain('还没有每日备注')
    const miss = renderList(sheetProps(), ...customDates(today, today), search('验收'), chooseLines('single'))
    for (const html of [filtered, empty, miss]) {
      expect(rowDays(html)).toEqual([])
      expect(html).toContain('显示 0 条备注')
      const buttons = exportButtons(html)
      expect(buttons).toHaveLength(4)
      for (const button of buttons) expect(button).toContain('disabled=""')
    }
    const restored = renderList(props, chooseLines('multi'), chooseLines('single'))
    expect(restored).toContain('显示 1 条备注')
    expect(rowDays(restored)).toEqual([today])
    for (const button of exportButtons(restored)) expect(button).not.toContain('disabled=""')
  })

  it.each([
    {
      filter: '单行', days: ['2026-12-26'], copyDay: '2026-12-26', original: '计划 验收',
      markdownBody: '- 2026-12-26 计划 验收\n',
      plainBody: '2026-12-26 计划 验收\n',
    },
    {
      filter: '多行', days: [noteOnly, today], copyDay: today, original: '计划\r\n验收',
      markdownBody: '- 2026-12-25 计划\n  复核\n- 2026-12-28 计划\n  验收\n',
      plainBody: '2026-12-25 计划\n复核\n2026-12-28 计划\n验收\n',
    },
  ])('$filter 与查找、已生效日期取交集，四个批量操作保留换行和排序，复制这条只含日期和原文', ({
    filter, days, copyDay, original, markdownBody, plainBody,
  }) => {
    const props = sheetProps([
      { day: '2026-12-24', text: '计划\n准备', updatedAt: now },
      { day: noteOnly, text: '计划\u2028复核', updatedAt: now },
      { day: '2026-12-26', text: '计划 验收', updatedAt: now },
      { day: '2026-12-27', text: '发布\n验收', updatedAt: now },
      { day: today, text: '计划\r\n验收', updatedAt: now },
    ])
    const copy = vi.fn()
    vi.spyOn(clipboard, 'useCopyFeedback').mockReturnValue({ feedback: null, copy })
    const html = renderControls(props,
      ({ click }) => click('自选日期'),
      ({ change }) => change('开始日期', noteOnly),
      ({ change }) => change('结束日期', today),
      ({ change }) => change('结束日期', ''),
      ({ change }) => change('查找备注', ' 计划 '),
      ({ click }) => click(filter),
      ({ click }) => click('从早到晚'),
      ({ change }) => change('保留换行', true),
      ({ click }) => {
        click('复制 Markdown')
        click('复制纯文本')
        click('下载 Markdown')
        click('下载纯文本')
        click('复制这条备注（' + copyDay + '）')
      },
    )
    expect(rowDays(html)).toEqual(days)
    expect(html).toContain('显示 ' + days.length + ' 条备注')
    expect(html).toContain('请选择有效日期')
    const header = '每日备注\n范围：2026-12-25 ~ 2026-12-28；查找：计划；行数：' + filter + '\n\n'
    const markdown = '# ' + header + markdownBody
    const plain = header + plainBody
    expect(copy.mock.calls.map(([text]) => text)).toEqual([markdown, plain, copyDay + '\n' + original])
    expect(props.onDownload.mock.calls).toEqual([[markdown, 'markdown'], [plain, 'plain']])
  })

  it('单行筛选只改变说明时也清除批量复制反馈，回到全部行数恢复原格式', () => {
    const props = sheetProps([{ day: today, text: '确认', updatedAt: now }])
    mockCopyFeedback(() => true)
    const copied: Step = list => { void list.exportActions[0]!.copy() }
    expect(exportButtons(renderList(props, copied))[0]).toContain('>已复制</button>')
    const download: Step = list => list.exportActions[0]!.download()
    const filtered = renderList(props, copied, chooseLines('single'), download)
    expect(exportButtons(filtered)[0]).toContain('>复制 Markdown</button>')
    renderList(props, chooseLines('single'), chooseLines('all'), download)
    expect(props.onDownload.mock.calls).toEqual([
      ['# 每日备注\n行数：单行\n\n- 2026-12-28 确认\n', 'markdown'],
      ['# 每日备注\n\n- 2026-12-28 确认\n', 'markdown'],
    ])
  })

  it('按备注分段默认关闭，筛选排序后四个按钮只导出可见日期，复制这条保留原文', () => {
    const props = sheetProps([
      { day: '2026-12-24', text: '发布 验收准备', updatedAt: now },
      { day: noteOnly, text: '发布 验收计划', updatedAt: now },
      { day: '2026-12-27', text: '联调', updatedAt: now },
      { day: today, text: '发布\r\n验收\n\n  回归', updatedAt: now },
    ])
    const copy = vi.fn()
    vi.spyOn(clipboard, 'useCopyFeedback').mockReturnValue({ feedback: null, copy })
    const html = renderControls(props,
      ({ input, change }) => {
        expect(input('按备注分段').checked).toBe(false)
        change('按备注分段', true)
      },
      ({ click }) => click('自选日期'),
      ({ change }) => change('开始日期', noteOnly),
      ({ change }) => change('结束日期', today),
      ({ change }) => change('查找备注', ' 发布 验收 '),
      ({ click }) => click('从早到晚'),
      ({ input, click }) => {
        expect(input('按备注分段').checked).toBe(true)
        click('复制 Markdown')
        click('复制纯文本')
        click('下载 Markdown')
        click('下载纯文本')
        click('复制这条备注（2026-12-28）')
      },
    )
    expect(rowDays(html)).toEqual([noteOnly, today])
    const plain = '每日备注\n范围：2026-12-25 ~ 2026-12-28；查找：发布 验收\n\n' +
      '2026-12-25\n发布 验收计划\n\n2026-12-28\n发布\n验收\n\n  回归\n'
    expect(copy.mock.calls.map(([text]) => text)).toEqual([
      '# ' + plain, plain, '2026-12-28\n发布\r\n验收\n\n  回归',
    ])
    expect(props.onDownload.mock.calls).toEqual([['# ' + plain, 'markdown'], [plain, 'plain']])
  })

  it.each([false, true])('保留换行为 %s 时开启分段会禁用并保留原值，取消分段恢复两种格式', preserve => {
    const props = sheetProps([{ day: today, text: '发布\n验收', updatedAt: now }])
    const download: ControlStep = ({ click }) => {
      click('下载 Markdown')
      click('下载纯文本')
    }
    renderControls(props,
      ({ change }) => change('保留换行', preserve),
      download,
      ({ change }) => change('按备注分段', true),
      ({ input }) => expect(input('保留换行')).toMatchObject({ disabled: true, checked: preserve }),
      download,
      ({ change }) => change('按备注分段', false),
      ({ input }) => {
        expect(input('保留换行').disabled).toBeFalsy()
        expect(input('保留换行').checked).toBe(preserve)
      },
      download,
    )
    const original = [
      [preserve ? '# 每日备注\n\n- 2026-12-28 发布\n  验收\n' : '# 每日备注\n\n- 2026-12-28 发布 验收\n', 'markdown'],
      [preserve ? '每日备注\n\n2026-12-28 发布\n验收\n' : '每日备注\n\n2026-12-28 发布 验收\n', 'plain'],
    ]
    const block = '每日备注\n\n2026-12-28\n发布\n验收\n'
    expect(props.onDownload.mock.calls).toEqual([
      ...original, ['# ' + block, 'markdown'], [block, 'plain'], ...original,
    ])
  })

  it.each([
    { label: '复制 Markdown', ok: true, feedback: '已复制' },
    { label: '复制纯文本', ok: false, feedback: '复制失败，请重试' },
  ])('开关分段都清除「$label」的反馈，单条复制的反馈仍在', ({ label, ok, feedback }) => {
    mockCopyFeedback(key => typeof key === 'string' || ok)
    const props = sheetProps()
    const html = renderControls(props,
      ({ click }) => click('复制这条备注（2026-12-28）'),
      ({ click }) => click(label),
      ({ hasButton, change }) => {
        expect(hasButton(feedback)).toBe(true)
        change('按备注分段', true)
      },
      ({ click }) => click(label),
      ({ hasButton, change }) => {
        expect(hasButton(feedback)).toBe(true)
        change('按备注分段', false)
      },
    )
    expect(exportGroup(html)).toContain('>' + label + '</button>')
    expect(exportGroup(html)).not.toMatch(/已复制|复制失败/)
    expect(rows(html)[0]).toContain('已复制')
  })

  it('关闭总览后分段选项不写入存储，重新打开恢复默认的单行输出', () => {
    const storage = { getItem: vi.fn(), setItem: vi.fn(), removeItem: vi.fn(), clear: vi.fn() }
    vi.stubGlobal('localStorage', storage)
    const props = sheetProps([{ day: today, text: '发布\n验收', updatedAt: now }])
    renderList(props, list => list.setSeparateByNote(true), list => {
      expect(list.separateByNote).toBe(true)
      list.onCancel({ preventDefault: () => {} } as Parameters<List['onCancel']>[0])
    })
    expect(props.onClose).toHaveBeenCalledOnce()
    renderControls(props, ({ input, click }) => {
      expect(input('按备注分段').checked).toBe(false)
      expect(input('保留换行').disabled).toBeFalsy()
      click('下载纯文本')
    })
    expect(props.onDownload.mock.calls).toEqual([['每日备注\n\n2026-12-28 发布 验收\n', 'plain']])
    for (const method of Object.values(storage)) expect(method).not.toHaveBeenCalled()
  })

  it('保留换行默认关闭，重新打开总览恢复关闭，不读写存储', () => {
    const storage = { getItem: vi.fn(), setItem: vi.fn(), removeItem: vi.fn(), clear: vi.fn() }
    vi.stubGlobal('localStorage', storage)
    const props = sheetProps()
    const initial = renderList(props)
    expect(exportGroup(initial)).toMatch(/<input[^>]*type="checkbox"[^>]*>保留换行<\/label>/)
    expect(exportGroup(initial)).not.toContain('checked=')
    const enabled = renderList(props, preserveLineBreaks)
    expect(exportGroup(enabled)).toMatch(/<input[^>]*type="checkbox"[^>]*checked=""[^>]*>保留换行<\/label>/)
    expect(rows(enabled)).toEqual(rows(initial))
    expect(renderList(props)).toBe(initial)
    expect(props.onSaveDayNote).not.toHaveBeenCalled()
    for (const method of Object.values(storage)) expect(method).not.toHaveBeenCalled()
  })

  it('打开后仍按预览查找，四个导出动作按当前顺序保留换行，复制这条仍用原文', async () => {
    const props = sheetProps([
      { day: '2026-12-24', text: '发布 验收准备', updatedAt: now },
      { day: noteOnly, text: '发布 验收计划', updatedAt: now },
      { day: '2026-12-27', text: '联调', updatedAt: now },
      { day: today, text: '发布\r\n验收\n\n回归', updatedAt: now },
    ])
    const copied: string[] = []
    vi.spyOn(clipboard, 'useCopyFeedback').mockReturnValue({
      feedback: null, copy: async text => { copied.push(text) },
    })
    let list!: List
    const html = renderList(props, preserveLineBreaks, ...customDates(noteOnly, today), search(' 发布 验收 '),
      current => current.setOrder('oldest'), current => { list = current })
    expect(rowDays(html)).toEqual([noteOnly, today])
    expect(rows(html)[1]).toContain('>发布 验收 回归</span>')
    await list.copyRow(list.rows[1]!)
    for (const action of list.exportActions) {
      await action.copy()
      action.download()
    }
    const header = '每日备注\n范围：2026-12-25 ~ 2026-12-28；查找：发布 验收\n\n'
    const markdown = '# ' + header + '- 2026-12-25 发布 验收计划\n- 2026-12-28 发布\n  验收\n  \n  回归\n'
    const plain = header + '2026-12-25 发布 验收计划\n2026-12-28 发布\n验收\n\n回归\n'
    expect(copied).toEqual(['2026-12-28\n发布\r\n验收\n\n回归', markdown, plain])
    expect(props.onDownload.mock.calls).toEqual([[markdown, 'markdown'], [plain, 'plain']])
  })

  it('切换保留换行只清掉列表复制反馈，关回后仍导出单行预览', () => {
    mockCopyFeedback(() => true)
    const props = sheetProps()
    const html = renderList(props, search('发布'), copyDay(today), preserveLineBreaks,
      list => {
        expect(list.rowFeedback).toEqual({ key: today, ok: true })
        void list.exportActions[0]!.copy()
      },
      list => {
        expect(list.exportActions[0]!.copyLabel).toBe('已复制')
        list.setPreserveLineBreaks(false)
      },
      list => {
        for (const action of list.exportActions) action.download()
      })
    expect(rows(html)[0]).toContain('已复制')
    expect(exportButtons(html)[0]).toContain('>复制 Markdown</button>')
    expect(props.onDownload.mock.calls).toEqual([
      ['# 每日备注\n查找：发布\n\n- 2026-12-28 发布 验收\n', 'markdown'],
      ['每日备注\n查找：发布\n\n2026-12-28 发布 验收\n', 'plain'],
    ])
  })

  it('单条复制和列表复制互不显示对方的反馈，交替点击也各自保留结果', () => {
    mockCopyFeedback(key => typeof key === 'symbol')
    const props = sheetProps()
    const copyMarkdown: Step = list => { void list.exportActions[0]!.copy() }
    const copyNote = copyDay(noteOnly)
    const initial = renderList(props)
    const exported = renderList(props, copyMarkdown)
    expect(exportButtons(exported)[0]).toContain('>已复制</button>')
    expect(rows(exported)).toEqual(rows(initial))
    const copied = renderList(props, copyNote)
    expect(rows(copied)[3]).toContain('复制失败，请重试')
    expect(exportButtons(copied)).toEqual(exportButtons(initial))

    for (const steps of [[copyMarkdown, copyNote], [copyNote, copyMarkdown]]) {
      const both = renderList(props, ...steps)
      expect(rows(both)).toEqual(rows(copied))
      expect(exportButtons(both)).toEqual(exportButtons(exported))
    }
  })

  it('390px 下两个导出选项并排，四个按钮分两列且文案不折行，更窄时允许换行', () => {
    const html = renderSheet()
    const group = exportGroup(html)
    expect(group).toMatch(/<div[^>]*grid min-w-0[^>]*grid-cols-2/)
    const options = group.split('<button')[0]!
    expect(options).not.toContain('col-span-2')
    expect(options.match(/<label[^>]*min-w-0[^>]*><input[^>]*type="checkbox"[^>]*>/g)).toHaveLength(2)
    expect(options).toMatch(/>保留换行<\/label><label[^>]*><input[^>]*>按备注分段<\/label>$/)
    const buttons = exportButtons(html)
    expect(buttons.map(button => button.match(/>([^<]*)<\/button>/)?.[1])).toEqual([
      '复制 Markdown', '复制纯文本', '下载 Markdown', '下载纯文本',
    ])
    for (const button of buttons) {
      expect(button).toContain('min-w-0')
      expect(button).toContain('whitespace-nowrap')
      expect(button).toContain('max-[360px]:whitespace-normal')
      expect(button).toContain('max-[360px]:break-all')
      expect(button).not.toContain('disabled=""')
    }
  })

  it('没有备注或查找无匹配时全部禁用，重新匹配到只有备注的日期时全部可用', () => {
    const props = sheetProps()
    for (const html of [
      renderSheet([]), renderList(props, search('无匹配')),
      renderList(sheetProps([]), preserveLineBreaks), renderList(props, search('无匹配'), preserveLineBreaks),
    ]) {
      expect(rows(html)).toHaveLength(0)
      const buttons = exportButtons(html)
      expect(buttons).toHaveLength(4)
      for (const button of buttons) expect(button).toContain('disabled=""')
    }
    const hit = renderList(props, search('无匹配'), search('只有备注'))
    expect(rowDays(hit)).toEqual([noteOnly])
    const buttons = exportButtons(hit)
    expect(buttons).toHaveLength(4)
    for (const button of buttons) expect(button).not.toContain('disabled=""')
  })

  it('范围或交集为空时显示 0 条，没有已存备注时不显示条数，均禁用导出', () => {
    const steps = [...customDates(noteOnly, noteOnly), search('发布')]
    const outside = renderList(sheetProps(), ...customDates('2027-01-01', '2027-01-01'))
    const miss = renderList(sheetProps(), ...steps)
    for (const html of [outside, miss]) {
      expect(html).toContain('显示 0 条备注')
      expect(html).toContain('没有匹配的备注')
      expect(html).not.toContain('还没有每日备注')
    }
    const empty = renderList(sheetProps([]), ...steps)
    expect(empty).toContain('还没有每日备注')
    expect(empty).not.toMatch(/显示 \d+ 条备注|没有匹配的备注/)
    for (const html of [outside, miss, empty]) {
      expect(rows(html)).toHaveLength(0)
      const buttons = exportButtons(html)
      expect(buttons).toHaveLength(4)
      for (const button of buttons) expect(button).toContain('disabled=""')
    }
  })

  it('一月选择上月后切换排序，保留跨年的范围和查找原文，只改变行顺序', () => {
    vi.spyOn(Date, 'now').mockReturnValue(new Date(2027, 0, 1).getTime())
    const props = sheetProps([
      { day: '2026-12-31', text: 'LOG 总结', updatedAt: now },
      { day: '2026-12-01', text: 'Log 计划', updatedAt: now },
      { day: '2027-01-01', text: 'LOG 新年', updatedAt: now },
    ])
    const download: Step = list => list.exportActions[1]!.download()
    const html = renderList(props, chooseRange('lastMonth'), search('　LoG '), download,
      list => list.setOrder('oldest'), download)
    expect(rowDays(html)).toEqual(['2026-12-01', '2026-12-31'])
    const header = '每日备注\n范围：2026-12-01 ~ 2026-12-31；查找：LoG\n\n'
    expect(props.onDownload.mock.calls).toEqual([
      [header + '2026-12-31 LOG 总结\n2026-12-01 Log 计划\n', 'plain'],
      [header + '2026-12-01 Log 计划\n2026-12-31 LOG 总结\n', 'plain'],
    ])
  })

  it('显示行不变时，切回全部只保留查找，空白查找和未生效的自选恢复原格式', () => {
    const props = sheetProps([{ day: today, text: '出差上海', updatedAt: now }])
    const download: Step = list => list.exportActions[0]!.download()
    renderList(props, ...customDates(today, today), search(' 上海 '), download,
      chooseRange('all'), download, search('　 '), chooseRange('custom'), changeDate('start', today), download)
    expect(props.onDownload.mock.calls).toEqual([
      ['# 每日备注\n范围：2026-12-28 ~ 2026-12-28；查找：上海\n\n- 2026-12-28 出差上海\n', 'markdown'],
      ['# 每日备注\n查找：上海\n\n- 2026-12-28 出差上海\n', 'markdown'],
      ['# 每日备注\n\n- 2026-12-28 出差上海\n', 'markdown'],
    ])
  })

  it.each(['newest', 'oldest'] as const)('按 %s 显示范围与查找的交集，展开后复制和下载仍用单行预览', async order => {
    const props = sheetProps([
      { day: '2026-12-24', text: '发布准备', updatedAt: now },
      { day: noteOnly, text: '发布计划', updatedAt: now },
      { day: '2026-12-27', text: '联调', updatedAt: now },
      { day: today, text: '发布\n验收', updatedAt: now },
      { day: '2026-12-29', text: '发布总结', updatedAt: now },
    ])
    const copied: string[] = []
    vi.spyOn(clipboard, 'useCopyFeedback').mockReturnValue({
      feedback: null, copy: async text => { copied.push(text) },
    })
    let actions!: List['exportActions']
    const html = renderList(props, search(' 发布 '), ...customDates(noteOnly, today),
      toggleFullText(today), list => list.setOrder(order), list => { actions = list.exportActions })
    expect(rowDays(html)).toEqual(order === 'newest' ? [today, noteOnly] : [noteOnly, today])
    expect(html).toContain('显示 2 条备注')
    expect(html).toContain('>发布\n验收</p>')
    for (const action of actions) {
      await action.copy()
      action.download()
    }
    const lines = ['2026-12-25 发布计划', '2026-12-28 发布 验收']
    if (order === 'newest') lines.reverse()
    const description = '范围：2026-12-25 ~ 2026-12-28；查找：发布'
    const markdown = '# 每日备注\n' + description + '\n\n- ' + lines.join('\n- ') + '\n'
    const plain = '每日备注\n' + description + '\n\n' + lines.join('\n') + '\n'
    expect(copied).toEqual([markdown, plain])
    expect(props.onDownload.mock.calls).toEqual([[markdown, 'markdown'], [plain, 'plain']])
  })

  it('复制收起的原文后，列表复制和下载仍用查找、排序后的预览，不写入草稿或关闭面板', async () => {
    const props = sheetProps([
      { day: today, text: '发布\r\n验收', updatedAt: now },
      { day: '2026-12-27', text: '联调', updatedAt: now },
      { day: noteOnly, text: '发布\n计划', updatedAt: now },
    ])
    const writeText = vi.fn().mockResolvedValue(undefined)
    const schedule = vi.fn().mockReturnValueOnce(1).mockReturnValueOnce(2)
    const cancelTimer = vi.fn()
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    vi.stubGlobal('window', { setTimeout: schedule, clearTimeout: cancelTimer })
    let list!: List
    const html = renderList(props, search('发布'), list => list.setOrder('oldest'),
      editDay(today), changeDraft('未保存的草稿'), current => { list = current })
    expect(rowDays(html)).toEqual([noteOnly, today])
    await list.copyRow(list.rows[0]!)
    for (const action of list.exportActions) {
      await action.copy()
      action.download()
    }
    const markdown = '# 每日备注\n查找：发布\n\n- 2026-12-25 发布 计划\n- 2026-12-28 发布 验收\n'
    const plain = '每日备注\n查找：发布\n\n2026-12-25 发布 计划\n2026-12-28 发布 验收\n'
    expect(writeText.mock.calls).toEqual([['2026-12-25\n发布\n计划'], [markdown], [plain]])
    expect(props.onDownload.mock.calls).toEqual([[markdown, 'markdown'], [plain, 'plain']])
    // 第二次导出只清理上次导出的计时器，单条的反馈仍然有效。
    expect(cancelTimer).toHaveBeenCalledWith(2)
    expect(cancelTimer).not.toHaveBeenCalledWith(1)
    expect(props.onSaveDayNote).not.toHaveBeenCalled()
    expect(props.onClose).not.toHaveBeenCalled()
    expect(props.onCloseAll).not.toHaveBeenCalled()
  })

  it('默认下载包含 0 条记录的日期，保存和清除后立即按当前查找结果更新', () => {
    const { render, props } = setupSession([
      { day: '2026-12-27', text: '联调计划', updatedAt: now },
      { day: noteOnly, text: '联调准备', updatedAt: now },
    ])
    const downloadPlain: Step = list => list.exportActions[1]!.download()
    const html = render(search('联调'), downloadPlain,
      editDay(noteOnly), changeDraft('联调\n完成'), save, downloadPlain,
      editDay('2026-12-27'), clear, downloadPlain,
    )
    expect(props.onDownload.mock.calls).toEqual([
      ['每日备注\n查找：联调\n\n2026-12-27 联调计划\n2026-12-25 联调准备\n', 'plain'],
      ['每日备注\n查找：联调\n\n2026-12-27 联调计划\n2026-12-25 联调 完成\n', 'plain'],
      ['每日备注\n查找：联调\n\n2026-12-25 联调 完成\n', 'plain'],
    ])
    expect(rowDays(html)).toEqual([noteOnly])
  })

  it.each([
    { index: 0, ok: true, labels: ['已复制', '复制纯文本'] },
    { index: 1, ok: false, labels: ['复制 Markdown', '复制失败，请重试'] },
  ])('只在点击的按钮上反馈复制结果（成功为 $ok），切换排序后恢复', ({ index, ok, labels }) => {
    mockCopyFeedback(() => ok)
    const click: Step = list => { void list.exportActions[index]!.copy() }
    const clicked = exportButtons(renderList(sheetProps(), click))
    for (const [i, label] of labels.entries()) {
      expect(clicked[i]).toContain(`>${label}</button>`)
    }
    expect(clicked[2]).toContain('>下载 Markdown</button>')
    expect(clicked[3]).toContain('>下载纯文本</button>')

    const buttons = exportButtons(renderList(sheetProps(), click, list => list.setOrder('oldest')))
    expect(buttons[0]).toContain('>复制 Markdown</button>')
    expect(buttons[1]).toContain('>复制纯文本</button>')
  })
})

describe('总览新增每日备注', () => {
  const toggle: Step = list => list.toggleAdd()
  const setDay = (day: string): Step => list => list.addForm!.changeDate(day)
  const setText = (text: string): Step => list => list.addForm!.changeDraft(text)
  const fill = (day: string, text: string) => [toggle, setDay(day), setText(text)]
  const submit: Step = list => list.addForm!.save()
  const cancel: Step = list => list.addForm!.cancel()
  const replace: Step = list => list.addForm!.replace()
  const hidden = hiddenAfterSave

  it('单行筛选下新增多行备注后提示隐藏，切到多行后显示原文并清除提示', () => {
    const { render, props } = setupSession([])
    const steps = [chooseLines('single'), ...fill(today, '  初稿\n完成  '), submit]
    const html = render(...steps)
    expect(html).toContain(hidden)
    expect(html).toContain('显示 0 条备注')
    expect(html).not.toMatch(/<form|初稿/)
    expect(props.onSaveDayNote).toHaveBeenCalledExactlyOnceWith(today, '初稿\n完成', null)
    const restored = setupSession([]).render(...steps, chooseLines('multi'))
    expect(restored).not.toContain(hidden)
    expect(restored).toContain('>初稿 完成</span>')
    expect(restored).toContain('显示 1 条备注')
  })

  it('替换前另一页把单行改为多行，重新确认隐藏的原文后才写入，并按新内容提示', () => {
    const { render, writeFromAnotherTab, setItem } = setupSession([{ day: today, text: '初稿', updatedAt: now }])
    const latest = { day: today, text: '另一页\n修改', updatedAt: now + 1 }
    const html = render(chooseLines('single'), ...fill(today, '我的\n定稿'), submit, list => {
      expect(list.addForm?.existing).toBe('初稿')
      writeFromAnotherTab([latest])
    }, replace, list => {
      expect(list.rows).toEqual([])
      expect(list.savedHidden).toBe(false)
      expect(list.addForm).toMatchObject({ draft: '我的\n定稿', existing: latest.text })
      expect(setItem).not.toHaveBeenCalled()
      expect(loadDayNotes()).toEqual([latest])
    }, replace)
    expect(setItem).toHaveBeenCalledTimes(1)
    expect(loadDayNotes()[0]?.text).toBe('我的\n定稿')
    expect(html).toContain(hidden)
    expect(html).toContain('显示 0 条备注')
    expect(html).not.toContain('<form')
  })

  it('行数筛选隐藏的同日备注仍需确认，替换后符合筛选就直接显示', () => {
    const { render, props } = setupSession()
    const html = render(chooseLines('single'), ...fill(today, '验收完成'), submit, list => {
      expect(list.addForm?.existing).toBe('发布\r\n验收')
      expect(props.onSaveDayNote).not.toHaveBeenCalled()
    }, replace)
    expect(rowDays(html)).toEqual([today, '2026-12-27', '2026-12-26'])
    expect(html).toContain('显示 3 条备注')
    expect(html).not.toContain(hidden)
  })

  it('空列表也能打开，默认日期在每次打开时按本地午夜切换，跨日不修改已选日期', () => {
    const midnight = new Date(2027, 0, 1).getTime()
    const clock = vi.spyOn(Date, 'now').mockReturnValue(midnight - 1)
    const props = sheetProps([])
    const closed = renderList(props)
    expect(closed).toMatch(/aria-expanded="false"[^>]*>新增备注<\/button>/)
    expect(closed).not.toContain('<form')
    const open = renderList(props, toggle)
    expect(open).toMatch(/aria-expanded="true"[^>]*>新增备注<\/button>/)
    expect(open).toMatch(/备注日期<input[^>]*type="date"[^>]*value="2026-12-31"/)
    expect(open).toMatch(/<textarea[^>]*><\/textarea>/)
    expect(open).toContain('>取消</button>')
    expect(open).toContain('>保存</button>')
    const reopened = renderList(props, toggle, setText('临时草稿'), () => {
      clock.mockReturnValue(midnight)
    }, list => expect(list.addForm?.dayKey).toBe('2026-12-31'), toggle, toggle)
    expect(reopened).toMatch(/备注日期<input[^>]*value="2027-01-01"/)
    expect(reopened).not.toContain('临时草稿')
    expect(renderList(props)).toEqual(closed)
    expect(props.onSaveDayNote).not.toHaveBeenCalled()
  })

  it('取消或再次点击新增都放弃日期和草稿，重开面板也不保留', () => {
    vi.spyOn(Date, 'now').mockReturnValue(now)
    const props = sheetProps()
    const steps = fill(noteOnly, '临时草稿')
    const initial = renderList(props)
    expect(renderList(props, ...steps)).toContain('>临时草稿</textarea>')
    expect(renderList(props)).toEqual(initial)
    for (const close of [cancel, toggle]) {
      expect(renderList(props, ...steps, close)).toEqual(initial)
      expect(renderList(props, ...steps, close, toggle)).toEqual(renderList(props, toggle))
    }
    expect(props.onSaveDayNote).not.toHaveBeenCalled()
    expect(props.onClose).not.toHaveBeenCalled()
  })

  it('行内编辑时打开新增立即丢弃行内草稿，取消新增后重新编辑仍读原文', () => {
    vi.spyOn(Date, 'now').mockReturnValue(now)
    const { props, render, setItem } = setupSession()
    const html = render(editDay(noteOnly), changeDraft('不保存的草稿'), toggle, list => {
      expect(list.editor).toBeNull()
      expect(list.addForm).toMatchObject({ dayKey: today, draft: '', existing: null })
    }, cancel, list => {
      expect(list.editor).toBeNull()
      expect(list.addForm).toBeNull()
    }, editDay(noteOnly))
    expect(html).toContain('>只有备注\n' + longText + '</textarea>')
    expect(html).not.toContain('不保存的草稿')
    expect(props.onSaveDayNote).not.toHaveBeenCalled()
    expect(setItem).not.toHaveBeenCalled()
  })

  it('确认替换后收起新预览并清掉旧复制反馈，取消替换保留原文展开和反馈', () => {
    mockCopyFeedback(() => true)
    const steps = [toggleFullText(today), copyDay(today), ...fill(today, '新版本\n第二行'), submit]
    const cancelled = setupSession().render(...steps, cancel)
    expect(rows(cancelled)[0]).toContain('>发布\r\n验收</p>')
    expect(rows(cancelled)[0]).toContain('已复制')
    const replaced = setupSession().render(...steps, replace)
    expect(rows(replaced)[0]).toContain('>新版本 第二行</span>')
    expect(rows(replaced)[0]).toContain('>展开</button>')
    expect(rows(replaced)[0]).not.toContain('已复制')
  })

  it('清除已展开的备注后，同日重新新增从收起状态开始', () => {
    const { render } = setupSession()
    const html = render(toggleFullText(today), editDay(today), clear, list => {
      expect(list.rows.some(row => row.dayKey === today)).toBe(false)
      expect(list.fullTextDay).toBeNull()
    }, ...fill(today, '重新\n安排'), submit)
    expect(rows(html)[0]).toContain('>重新 安排</span>')
    expect(rows(html)[0]).toContain('>展开</button>')
  })

  it('有记录的今天保存后同步列表、时间线共用的备注、跳转预览和搜索命中', () => {
    vi.spyOn(Date, 'now').mockReturnValue(now)
    const { props, render, setItem } = setupSession([])
    const html = render(toggle, setText('  发布\n验收　'), submit)
    expect(props.onSaveDayNote.mock.calls).toEqual([[today, '发布\n验收', null]])
    expect(setItem).toHaveBeenCalledTimes(1)
    expect(rowDays(html)).toEqual([today])
    expect(rows(html)[0]).toContain('>2 条</span>')
    expect(html).toContain('>发布 验收</span>')
    expect(html).not.toMatch(/<form|<textarea|还没有每日备注/)
    expect(html).not.toContain(hidden)
    expect(props.dayNotes).toEqual([{ day: today, text: '发布\n验收', updatedAt: now }])
    expect(loadDayNotes()).toEqual(props.dayNotes)
    const byDay = indexDayNotes(props.dayNotes)
    expect(getDayJumpRows(getAvailableDays(props.groups), byDay, '发布')).toEqual([
      { dayKey: today, count: 2, preview: '发布 验收' },
    ])
    expect(matchingDayNotes(props.dayNotes, { ...filters, query: '发布 验收' }).get(today)).toBe(byDay.get(today))
    expect(props.onCloseAll).not.toHaveBeenCalled()
    expect(props.onJumpToDay).not.toHaveBeenCalled()
  })

  it.each(['1900-01-01', '2099-12-31'])('无记录的 %s 可新增，行上标明无记录，再次新增从空白开始', day => {
    vi.spyOn(Date, 'now').mockReturnValue(now)
    const { props, render } = setupSession([])
    const html = render(...fill(day, '只有备注'), submit, list => expect(list.addForm).toBeNull(), toggle)
    expect(props.onSaveDayNote.mock.calls).toEqual([[day, '只有备注', null]])
    expect(rowDays(html)).toEqual([day])
    expect(rows(html)[0]).toContain('当前时间线无记录')
    expect(rows(html)[0]).toContain('>只有备注</span>')
    expect(html).toMatch(/备注日期<input[^>]*value="2026-12-28"/)
    expect(html).toMatch(/<textarea[^>]*><\/textarea>/)
    expect(indexDayNotes(props.dayNotes).get(day)?.text).toBe('只有备注')
  })

  it.each([
    { day: '', text: '有内容', error: '请选择有效日期。' },
    { day: '2026-02-30', text: '有内容', error: '请选择有效日期。' },
    { day: today, text: '', error: '请输入备注。' },
    { day: today, text: ' \n\t　', error: '请输入备注。' },
    { day: today, text: '字'.repeat(200) + '🚀', error: '备注最多 200 个字。' },
  ])('新增校验提示「$error」，不询问替换、不写入也不删除', ({ day, text, error }) => {
    const { props, render, setItem } = setupSession()
    const before = loadDayNotes()
    const html = render(...fill(day, text), submit, list => {
      expect(list.addForm).toMatchObject({ dayKey: day, draft: text, error, existing: null })
    })
    expect(html).toMatch(/<p role="alert"[^>]*min-w-0[^>]*break-all/)
    expect(html).toContain('>' + error + '</p>')
    expect(html).not.toContain('这一天已有备注')
    expect(props.onSaveDayNote).not.toHaveBeenCalled()
    expect(setItem).not.toHaveBeenCalled()
    expect(props.dayNotes).toEqual(before)
    expect(loadDayNotes()).toEqual(before)
  })

  it('201 个码点保留草稿，改为首尾带空白的 200 个 emoji 后可保存', () => {
    const { props, render, setItem } = setupSession([])
    const limit = '🚀'.repeat(200)
    const steps = [...fill(today, limit + '字'), submit]
    const invalid = render(...steps)
    expect(invalid).toContain('>' + limit + '字</textarea>')
    expect(invalid).toContain('备注最多 200 个字。')
    expect(invalid).not.toMatch(/maxlength/i)
    expect(props.onSaveDayNote).not.toHaveBeenCalled()
    const valid = render(...steps, setText('　' + limit + '\n '),
      list => expect(list.addForm?.error).toBeNull(), submit)
    expect(valid).toContain('>' + limit + '</span>')
    expect(valid).not.toMatch(/<textarea|备注最多/)
    expect(props.onSaveDayNote.mock.calls).toEqual([[today, limit, null]])
    expect(setItem).toHaveBeenCalledTimes(1)
  })

  it('查找隐藏的同日备注也要确认，展示最新原文，取消确认后保留日期和原草稿', () => {
    const props = sheetProps()
    const steps = [search('联调'), ...fill(today, ' 新\n草稿 '), submit]
    const conflict = renderList(props, ...steps)
    expect(rowDays(conflict)).toEqual(['2026-12-27'])
    expect(conflict).toContain('这一天已有备注')
    expect(conflict).toMatch(/>发布\r?\n验收<\/p>/)
    expect(conflict).not.toContain('旧版')
    expect(conflict).toContain('>替换</button>')
    expect(conflict).toContain('>取消</button>')
    expect(conflict).not.toContain('>保存</button>')
    const back = renderList(props, ...steps, cancel)
    expect(back).not.toMatch(/这一天已有备注|替换/)
    expect(back).toMatch(/备注日期<input[^>]*value="2026-12-28"/)
    expect(back).toContain('> 新\n草稿 </textarea>')
    expect(back).toContain('>保存</button>')
    expect(props.onSaveDayNote).not.toHaveBeenCalled()
  })

  it('改日期或草稿立即撤销确认，重新保存时再次检查该日期，空白原文不冲突', () => {
    const props = sheetProps()
    const steps = [...fill(today, '初稿'), submit]
    const revised = [...steps, setText('改稿')]
    expect(renderList(props, ...revised)).not.toContain('这一天已有备注')
    expect(renderList(props, ...revised, submit)).toContain('这一天已有备注')
    const moved = [...steps, setDay(noteOnly)]
    expect(renderList(props, ...moved)).not.toContain('这一天已有备注')
    const again = renderList(props, ...moved, submit)
    expect(again).toContain('这一天已有备注')
    expect(again).toContain('>只有备注\n' + longText + '</p>')
    expect(props.onSaveDayNote).not.toHaveBeenCalled()
    renderList(props, ...steps, setDay('2026-12-29'), replace, list => {
      expect(list.addForm?.existing).toBeNull()
      expect(props.onSaveDayNote).not.toHaveBeenCalled()
    }, submit)
    expect(props.onSaveDayNote.mock.calls).toEqual([['2026-12-29', '初稿', null]])
  })

  it('只有替换才写入，按替换后的预览判断是否被原查找隐藏', () => {
    const { props, render, setItem } = setupSession()
    const html = render(search('发布'), ...fill(today, '  复盘  '), submit, list => {
      expect(list.addForm?.existing).toBe('发布\r\n验收')
      expect(props.onSaveDayNote).not.toHaveBeenCalled()
      expect(setItem).not.toHaveBeenCalled()
    }, replace)
    expect(props.onSaveDayNote.mock.calls).toEqual([[today, '复盘', '发布\r\n验收']])
    expect(setItem).toHaveBeenCalledTimes(1)
    expect(indexDayNotes(props.dayNotes).get(today)?.text).toBe('复盘')
    expect(loadDayNotes()).toEqual(props.dayNotes)
    expect(html).not.toMatch(/<form|这一天已有备注/)
    expect(html).toContain('value="发布"')
    expect(html).toContain('没有匹配的备注')
    expect(html).toContain(hidden)
  })

  it('确认期间会话原文变化，替换先展示变化后的原文', () => {
    const props = sheetProps()
    const html = renderList(props, ...fill(today, '初稿'), submit, () => {
      props.dayNotes = [{ day: today, text: '更新的会话值', updatedAt: now + 1 }]
    }, replace)
    expect(html).toContain('这一天已有备注')
    expect(html).toContain('>更新的会话值</p>')
    expect(html).toContain('>初稿</textarea>')
    expect(props.onSaveDayNote).not.toHaveBeenCalled()
  })

  it.each([null, '已确认的原文'])('另一页在保存前改写同日备注（原文 %j），必须确认新内容后才写入', original => {
    const { props, render, setItem, writeFromAnotherTab } = setupSession(
      original ? [{ day: today, text: original, updatedAt: now }] : [],
    )
    const latest = { day: today, text: '另一页的\n新内容', updatedAt: now + 1 }
    const html = render(...fill(today, '我的草稿'), ...(original ? [submit] : []), list => {
      expect(list.addForm?.existing).toBe(original)
      expect(props.onSaveDayNote).not.toHaveBeenCalled()
      writeFromAnotherTab([latest])
    }, original ? replace : submit, list => {
      expect(setItem).not.toHaveBeenCalled()
      expect(loadDayNotes()).toEqual([latest])
      expect(props.dayNotes).toEqual([latest])
      expect(list.addForm).toMatchObject({ dayKey: today, draft: '我的草稿', existing: latest.text })
    }, replace)
    expect(props.onSaveDayNote.mock.calls).toEqual([
      [today, '我的草稿', original],
      [today, '我的草稿', latest.text],
    ])
    expect(setItem).toHaveBeenCalledTimes(1)
    expect(loadDayNotes()[0]?.text).toBe('我的草稿')
    expect(html).toContain('>我的草稿</span>')
    expect(html).not.toContain('<form')
  })

  it('写入失败后替换以已确认的会话值为准，不让存储中的旧版触发二次确认', () => {
    const { props, render, setItem } = setupSession()
    setItem.mockImplementationOnce(() => { throw new Error('空间不足') })
    const html = render(editDay(today), changeDraft('仅在会话'), save,
      ...fill(today, '最终版'), submit, list => {
        expect(props.dayNotesUnsaved).toBe(true)
        expect(indexDayNotes(loadDayNotes()).get(today)?.text).toBe('发布\r\n验收')
        expect(list.addForm?.existing).toBe('仅在会话')
      }, replace)
    expect(setItem).toHaveBeenCalledTimes(2)
    expect(props.dayNotesUnsaved).toBe(false)
    expect(indexDayNotes(loadDayNotes()).get(today)?.text).toBe('最终版')
    expect(html).toContain('>最终版</span>')
    expect(html).not.toContain('这一天已有备注')
  })

  it('自选日期未填完时按最近有效范围提示隐藏，范围外的原文仍需明确替换', () => {
    const { props, render } = setupSession()
    const html = render(...customDates(noteOnly, noteOnly), changeDate('end', ''),
      ...fill(today, '新版本'), submit, submit, list => {
        expect(list.addForm?.existing).toBe('发布\r\n验收')
        expect(props.onSaveDayNote).not.toHaveBeenCalled()
      }, replace)
    expect(props.onSaveDayNote.mock.calls).toEqual([[today, '新版本', '发布\r\n验收']])
    expect(rowDays(html)).toEqual([noteOnly])
    expect(html).toContain('请选择有效日期，结束日期不能早于开始日期。')
    expect(html).toContain(hidden)
  })

  it.each([
    { reason: '查找', steps: [search('发布')], reset: search('') },
    { reason: '范围', steps: customDates(today, today), reset: chooseRange('all') },
  ])('新增被$reason隐藏时仍保留原列表并提示，清空筛选后不再提示', ({ steps, reset }) => {
    const { props, render } = setupSession()
    const actions = [...steps, ...fill('2026-12-24', '新计划'), submit]
    const html = render(...actions)
    expect(rowDays(html)).toEqual([today])
    expect(html).toContain('显示 1 条备注')
    expect(html).toContain(hidden)
    expect(html).toMatch(/<p role="status"[^>]*min-w-0[^>]*break-all[^>]*>备注已保存，但被当前筛选隐藏。/)
    expect(html).not.toMatch(/新计划|<textarea/)
    expect(indexDayNotes(props.dayNotes).get('2026-12-24')?.text).toBe('新计划')
    const cleared = setupSession().render(...actions, reset, ...steps)
    expect(rowDays(cleared)).toEqual([today])
    expect(cleared).not.toContain(hidden)
  })

  it('按单行预览通过查找和日期范围时以当前排序插入，不提示隐藏，也不改变导出范围', () => {
    const { props, render } = setupSession([
      { day: today, text: 'LOG 验收结束', updatedAt: now },
      { day: noteOnly, text: 'LOG 验收开始', updatedAt: now },
    ])
    const html = render(search(' log 验收 '), ...customDates(noteOnly, today),
      list => list.setOrder('oldest'), ...fill('2026-12-26', 'WorkLog\n验收'), submit,
      list => list.exportActions[1]!.download())
    expect(rowDays(html)).toEqual([noteOnly, '2026-12-26', today])
    expect(html).toContain('显示 3 条备注')
    expect(html).not.toContain(hidden)
    expect(props.onDownload).toHaveBeenCalledExactlyOnceWith(
      '每日备注\n范围：2026-12-25 ~ 2026-12-28；查找：log 验收\n\n' +
      '2026-12-25 LOG 验收开始\n2026-12-26 WorkLog 验收\n2026-12-28 LOG 验收结束\n', 'plain',
    )
  })

  it('写入失败保留会话值并沿用顶部提示，再新增同日备注仍需确认', () => {
    const { props, render, setItem } = setupSession([])
    setItem.mockImplementationOnce(() => { throw new Error('空间不足') })
    const html = render(...fill(today, '仅在会话'), submit, list => {
      expect(list.addForm).toBeNull()
      expect(list.rows[0]?.text).toBe('仅在会话')
    }, ...fill(today, '另一条'), submit)
    expect(setItem).toHaveBeenCalledTimes(1)
    expect(loadDayNotes()).toEqual([])
    expect(html).toContain('这一天已有备注')
    expect(html).toContain('>仅在会话</p>')
    expect(props.dayNotesUnsaved).toBe(true)
    const panel = renderToStaticMarkup(createElement(DayNotesSheet, props))
    expect(panel).toContain('每日备注写入失败，改动仅在本次会话有效。')
    expect(panel).toContain('>仅在会话</span>')
    expect(panel).not.toContain('<form')
  })

  it('保存函数返回错误时保留表单和草稿，不误报保存成功', () => {
    const props = sheetProps([])
    props.onSaveDayNote.mockReturnValue('无法保存')
    const html = renderList(props, search('无匹配'), ...fill(noteOnly, '未保存'), submit)
    expect(html).toMatch(/<p role="alert"[^>]*>无法保存<\/p>/)
    expect(html).toContain('>未保存</textarea>')
    expect(html).toMatch(/备注日期<input[^>]*value="2026-12-25"/)
    expect(html).not.toContain(hidden)
  })

  it.each(['Escape', 'cancel'])('%s 逐层退出确认、新增、行内编辑，最后才关闭面板', source => {
    const props = sheetProps()
    const preventDefault = vi.fn()
    const pressEscape = (isComposing = false): Step => list => {
      list.onKeyDown({
        key: 'Escape', nativeEvent: { isComposing }, preventDefault: () => preventDefault(),
      } as Parameters<List['onKeyDown']>[0])
    }
    const nativeCancel: Step = list => {
      list.onCancel({ preventDefault: () => preventDefault() } as Parameters<List['onCancel']>[0])
    }
    const dismiss = source === 'Escape' ? pressEscape() : nativeCancel
    const html = renderList(props,
      editDay(today), changeDraft('行内草稿'), search('无匹配'),
      ...fill(today, '新增草稿'), submit, pressEscape(true), list => {
        expect(list.editor).toBeNull()
        expect(list.addForm?.existing).toBe('发布\r\n验收')
        expect(preventDefault).not.toHaveBeenCalled()
      },
      dismiss, pressEscape(true), list => {
        expect(list.addForm).toMatchObject({ dayKey: today, draft: '新增草稿', existing: null })
        expect(preventDefault).toHaveBeenCalledTimes(1)
      },
      dismiss, list => {
        expect(list.addForm).toBeNull()
        expect(list.editor).toBeNull()
        expect(preventDefault).toHaveBeenCalledTimes(2)
      },
      search(''), editDay(noteOnly), changeDraft('另一份草稿'), dismiss, list => {
        expect(list.editor).toBeNull()
        expect(props.onClose).not.toHaveBeenCalled()
        expect(preventDefault).toHaveBeenCalledTimes(3)
        // 无草稿时 Escape 交还浏览器，由 dialog 的 cancel 事件关闭。
        if (source === 'Escape') pressEscape()(list)
        expect(preventDefault).toHaveBeenCalledTimes(3)
      }, nativeCancel,
    )
    expect(html).toEqual(renderList(props))
    expect(preventDefault).toHaveBeenCalledTimes(4)
    expect(props.onClose).toHaveBeenCalledTimes(1)
    expect(props.onCloseAll).not.toHaveBeenCalled()
    expect(props.onSaveDayNote).not.toHaveBeenCalled()
  })

  it('390px 下新增按钮、表单和确认操作可收缩，日期无范围限制，长原文可换行', () => {
    const html = renderList(sheetProps(), search(longText), ...fill(noteOnly, longText))
    expect(html).toMatch(/<button[^>]*min-w-0[^>]*>新增备注<\/button>/)
    const form = html.match(/<form\b[^>]*>[\s\S]*?<\/form>/)?.[0]
    expect(form).toMatch(/<form[^>]*grid min-w-0[^>]*grid-cols-1/)
    expect(form).toMatch(/<label[^>]*min-w-0[^>]*>备注日期<input[^>]*type="date"[^>]*w-full min-w-0/)
    expect(form).not.toMatch(/\s(?:min|max)=/)
    expect(form).toMatch(/<textarea[^>]*w-full min-w-0[^>]*break-all/)
    expect(form).toMatch(/<div[^>]*flex min-w-0 flex-wrap/)
    expect(form).toMatch(/<button[^>]*min-w-0[^>]*>取消<\/button>/)
    expect(form).toMatch(/<button[^>]*min-w-0[^>]*>保存<\/button>/)
    const confirm = renderList(sheetProps(), ...fill(noteOnly, longText), submit)
    expect(confirm).toMatch(/<div role="alert"[^>]*min-w-0[^>]*break-all/)
    expect(confirm).toMatch(/<p[^>]*min-w-0[^>]*break-all[^>]*whitespace-pre-wrap[^>]*>只有备注/)
    expect(confirm).toMatch(/<button[^>]*min-w-0[^>]*>替换<\/button>/)
  })
})

describe('总览复制到其他日期', () => {
  const source = { day: '2026-12-26', text: '站会\r\n跟进', updatedAt: 10 }
  const target = { day: today, text: '排期\n待确认', updatedAt: 20 }
  const other = { day: '2026-12-27', text: '联调', updatedAt: 30 }
  const start: Step = list => list.editor!.startCopy()
  const open = [editDay(source.day), start]
  const to = (day: string): Step => list => list.copyForm!.changeDate(day)
  const type = (text: string): Step => list => list.copyForm!.changeDraft(text)
  const submit: Step = list => list.copyForm!.save()
  const replace: Step = list => list.copyForm!.replace()
  const cancel: Step = list => noteExportControls(AddDayNoteForm(list.copyForm!)).click('取消')

  it('从行内编辑器的独立按钮打开，预填已保存的原文，不带入编辑草稿', () => {
    vi.spyOn(Date, 'now').mockReturnValue(now)
    const { useSession, setItem, props } = setupSession([source])
    const html = renderControls(useSession,
      controls => controls.click('编辑 2026-12-26 的备注'),
      controls => controls.change('2026-12-26 的备注', '还没保存'),
      controls => controls.click('复制到其他日期'),
    )
    expect(html).toContain('<form aria-label="复制到其他日期"')
    expect(html).toMatch(/目标日期<input[^>]*type="date"[^>]*value="2026-12-28"/)
    expect(html).toMatch(/<textarea[^>]*aria-label="副本内容"[^>]*>站会\r?\n跟进<\/textarea>/)
    expect(html).not.toMatch(/maxlength|还没保存|复制这条/i)
    expect(props.onCopyDayNote).not.toHaveBeenCalled()
    expect(props.onSaveDayNote).not.toHaveBeenCalled()
    expect(setItem).not.toHaveBeenCalled()
  })

  it.each([
    { label: '午夜', boundary: new Date(2026, 11, 19).getTime(), before: '2026-12-18', after: '2026-12-19' },
    { label: '闰年月末', boundary: new Date(2024, 2, 1).getTime(), before: '2024-02-29', after: '2024-03-01' },
    { label: '年末', boundary: new Date(2027, 0, 1).getTime(), before: '2026-12-31', after: '2027-01-01' },
    // 取纽约切换前的最后一毫秒再加一，避开跳过或重复的本地时刻。
    {
      label: '夏令时开始', boundary: new Date(2026, 2, 8, 1, 59, 59, 999).getTime() + 1,
      before: '2026-03-08', after: '2026-03-08',
    },
    {
      label: '夏令时结束', boundary: new Date(2026, 10, 1, 1, 59, 59, 999).getTime() + 1,
      before: '2026-11-01', after: '2026-11-01',
    },
  ])('$label 前后按打开时的本地日期预填，已打开的表单不跳日', ({ boundary, before, after }) => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(boundary - 1)
    const { render, setItem } = setupSession([source])
    render(...open, list => {
      expect(list.copyForm?.dayKey).toBe(dayKey(Date.now()))
      expect(list.copyForm?.dayKey).toBe(before)
      clock.mockReturnValue(boundary)
    }, list => expect(list.copyForm?.dayKey).toBe(before), cancel, start, list => {
      expect(list.copyForm?.dayKey).toBe(dayKey(Date.now()))
      expect(list.copyForm?.dayKey).toBe(after)
    })
    expect(setItem).not.toHaveBeenCalled()
  })

  it('可改到空日期并修改文字，保持来源时间戳、其他日期、查找和排序', () => {
    vi.spyOn(Date, 'now').mockReturnValue(now)
    const { render, setItem, props } = setupSession([source, other])
    const html = render(search('站会'), list => list.setOrder('oldest'), ...open,
      to('2024-02-29'), type('　站会\n新议题  '), submit, list => {
        expect(list.editor).toBeNull()
        expect(list.copyForm).toBeNull()
        expect(list.order).toBe('oldest')
        expect(list.query).toBe('站会')
      })
    expect(rowDays(html)).toEqual(['2024-02-29', source.day])
    expect(html).not.toContain(hiddenAfterSave)
    expect(props.onSaveDayNote).not.toHaveBeenCalled()
    expect(setItem).toHaveBeenCalledTimes(1)
    expect(loadDayNotes()).toEqual([source, other, { day: '2024-02-29', text: '站会\n新议题', updatedAt: now }])
    expect(props.dayNotes).toEqual(loadDayNotes())
  })

  it.each(['\r\n', '\r', '\n', '\u2028', '\u2029'])('未编辑的副本原样保留内部换行 %j', separator => {
    const note = { ...source, text: ['站会', '', '跟进'].join(separator) }
    const { render } = setupSession([note])
    render(...open, to(target.day), submit)
    expect(loadDayNotes()).toEqual([note, { day: target.day, text: note.text, updatedAt: expect.any(Number) }])
  })

  it.each([
    { reason: '空日期', day: '', draft: '计划', error: '请选择有效日期。' },
    { reason: '格式错误', day: '2026-2-03', draft: '计划', error: '请选择有效日期。' },
    { reason: '日期不存在', day: '2026-02-30', draft: '计划', error: '请选择有效日期。' },
    { reason: '同日', day: source.day, draft: '不同文字', error: '目标日期不能与来源日期相同。' },
    { reason: '空文字', day: target.day, draft: '', error: '请输入备注。' },
    { reason: '全空白', day: target.day, draft: '　\n\t ', error: '请输入备注。' },
    { reason: '超长', day: target.day, draft: '🚀'.repeat(201), error: '备注最多 200 个字。' },
  ])('$reason 时保留原草稿，不进入替换确认，不写入', ({ day, draft, error }) => {
    const { render, props, setItem } = setupSession([source, target])
    const html = render(...open, to(day), type(draft), submit, list => {
      expect(list.copyForm).toMatchObject({ dayKey: day, draft, error, existing: null })
    })
    expect(html).toContain(error)
    expect(html).not.toMatch(/maxlength|这一天已有备注|>替换</i)
    expect(props.onCopyDayNote).not.toHaveBeenCalled()
    expect(setItem).not.toHaveBeenCalled()
    expect(loadDayNotes()).toEqual([source, target])
  })

  it('201 个 emoji 报错后可改成 200 个并保存', () => {
    const { render, setItem } = setupSession([source])
    const limit = '🚀'.repeat(200)
    render(...open, to(target.day), type(limit + '🚀'), submit, type(' ' + limit + '\n'),
      list => expect(list.copyForm?.error).toBeNull(), submit)
    expect(setItem).toHaveBeenCalledTimes(1)
    expect(indexDayNotes(loadDayNotes()).get(target.day)?.text).toBe(limit)
  })

  it('查找隐藏的目标也显示多行原文，只有明确替换才写入', () => {
    const { render, setItem } = setupSession([source, target])
    const steps = [search('站会'), ...open, to(target.day), submit]
    const html = render(...steps)
    expect(html).toContain('这一天已有备注')
    expect(html).toMatch(/<p[^>]*whitespace-pre-wrap[^>]*>排期\n待确认<\/p>/)
    expect(html).toContain('>替换</button>')
    expect(html).not.toContain('>保存</button>')
    expect(setItem).not.toHaveBeenCalled()
    const saved = render(...steps, replace)
    expect(setItem).toHaveBeenCalledTimes(1)
    expect(rowDays(saved)).toEqual([target.day, source.day])
    expect(saved).not.toContain(hiddenAfterSave)
    expect(loadDayNotes()).toEqual([source, { ...target, text: source.text, updatedAt: expect.any(Number) }])
  })

  it('换目标或修改副本后旧确认失效，改回原日期也必须重新确认', () => {
    const { render, setItem } = setupSession([source, target, other])
    const noConflict: Step = list => expect(list.copyForm?.existing).toBeNull()
    render(...open, to(target.day), submit, to(other.day), noConflict, replace,
      submit, list => expect(list.copyForm?.existing).toBe(other.text),
      type('改副本'), noConflict, submit, to(target.day), noConflict, replace, submit, list => {
        expect(list.copyForm?.existing).toBe(target.text)
        expect(setItem).not.toHaveBeenCalled()
      }, replace)
    expect(setItem).toHaveBeenCalledTimes(1)
    expect(loadDayNotes()).toEqual([source, other, { ...target, text: '改副本', updatedAt: expect.any(Number) }])
  })

  it.each(['取消按钮', 'Escape', '原生取消'])('%s 逐层退出确认和副本，恢复行内草稿，不写入', method => {
    const { render, props, setItem } = setupSession([source, target])
    const preventDefault = vi.fn()
    const escape = (isComposing: boolean): Step => list => list.onKeyDown({
      key: 'Escape', nativeEvent: { isComposing }, preventDefault: () => preventDefault(),
    } as Parameters<List['onKeyDown']>[0])
    const nativeCancel: Step = list => list.onCancel({ preventDefault: () => preventDefault() } as Parameters<List['onCancel']>[0])
    const dismiss = method === '取消按钮' ? cancel : method === 'Escape' ? escape(false) : nativeCancel
    const html = render(editDay(source.day), changeDraft('行内草稿'), start,
      to(target.day), type('副本草稿'), submit, escape(true), list => {
        expect(list.copyForm?.existing).toBe(target.text)
        expect(preventDefault).not.toHaveBeenCalled()
      }, dismiss, list => {
        expect(list.copyForm).toMatchObject({ dayKey: target.day, draft: '副本草稿', existing: null })
      }, dismiss, list => {
        expect(list.copyForm).toBeNull()
        expect(list.editor).toMatchObject({ dayKey: source.day, draft: '行内草稿' })
      })
    expect(html).toContain('>行内草稿</textarea>')
    expect(html).not.toContain('副本草稿')
    if (method !== '取消按钮') expect(preventDefault).toHaveBeenCalledTimes(2)
    expect(props.onClose).not.toHaveBeenCalled()
    expect(props.onSaveDayNote).not.toHaveBeenCalled()
    expect(setItem).not.toHaveBeenCalled()
  })

  it('首次保存前另一页占用空目标，先确认新内容，写入时保留其他日期的最新修改', () => {
    const { render, writeFromAnotherTab, setItem } = setupSession([source, other])
    const latest = { ...other, text: '另一页改过', updatedAt: 31 }
    render(...open, to(target.day), type('我的草稿'), () => writeFromAnotherTab([source, other, target]),
      submit, list => {
        expect(list.copyForm).toMatchObject({ existing: target.text, draft: '我的草稿' })
        expect(setItem).not.toHaveBeenCalled()
        expect(loadDayNotes()).toEqual([source, other, target])
        writeFromAnotherTab([source, latest, target])
      }, replace)
    expect(setItem).toHaveBeenCalledTimes(1)
    expect(loadDayNotes()).toEqual([source, latest, { ...target, text: '我的草稿', updatedAt: expect.any(Number) }])
  })

  it.each([
    { field: '原文', latest: { ...target, text: '另一页\r\n新内容' } },
    { field: '时间戳', latest: { ...target, updatedAt: 21 } },
  ])('等待替换时另一页仅改变目标的$field，展示新版本并重新确认', ({ latest }) => {
    const { render, props, writeFromAnotherTab, setItem } = setupSession([source, target])
    render(...open, to(target.day), type('我的草稿'), submit, list => {
      expect(list.copyForm?.existing).toBe(target.text)
      writeFromAnotherTab([source, latest])
    }, replace, list => {
      expect(list.copyForm).toMatchObject({
        existing: latest.text, draft: '我的草稿', dayKey: target.day, error: '目标备注已更新，请重新确认。',
      })
      expect(setItem).not.toHaveBeenCalled()
      expect(loadDayNotes()).toEqual([source, latest])
    }, replace)
    expect(props.onCopyDayNote).toHaveBeenLastCalledWith(source.day, target.day, '我的草稿', latest)
    expect(setItem).toHaveBeenCalledTimes(1)
    expect(loadDayNotes()).toEqual([source, { ...target, text: '我的草稿', updatedAt: expect.any(Number) }])
  })

  it('确认前另一页删除目标，不自动重建，保留草稿并等用户再次保存', () => {
    const { render, writeFromAnotherTab, setItem } = setupSession([source, target])
    render(...open, to(target.day), type('保留这份'), submit, () => writeFromAnotherTab([source]),
      submit, list => {
        expect(list.copyForm?.existing).toBe(target.text)
        expect(setItem).not.toHaveBeenCalled()
        noteExportControls(AddDayNoteForm(list.copyForm!)).click('替换')
      }, list => {
        expect(list.copyForm).toMatchObject({
          existing: null, draft: '保留这份', dayKey: target.day, error: '目标备注已删除，请重新保存。',
        })
        expect(setItem).not.toHaveBeenCalled()
        expect(loadDayNotes()).toEqual([source])
      }, submit)
    expect(setItem).toHaveBeenCalledTimes(1)
    expect(loadDayNotes()).toEqual([source, { ...target, text: '保留这份', updatedAt: expect.any(Number) }])
  })

  it('行内编辑时另一页修改来源，打开副本使用最新已保存原文', () => {
    const { render, writeFromAnotherTab } = setupSession([source])
    const latest = { ...source, text: '新的\r\n站会', updatedAt: 11 }
    render(editDay(source.day), changeDraft('未保存'), () => writeFromAnotherTab([latest]),
      start, list => expect(list.copyForm?.draft).toBe(latest.text), to(target.day), submit)
    expect(loadDayNotes()).toEqual([latest, { ...target, text: latest.text, updatedAt: expect.any(Number) }])
  })

  it('行内编辑时另一页删除来源，提示并保留行内草稿，不从旧列表复制', () => {
    const { render, writeFromAnotherTab, setItem } = setupSession([source, other])
    const html = render(editDay(source.day), changeDraft('未保存'), () => writeFromAnotherTab([other]), start)
    expect(html).toContain('来源备注已删除，无法复制。')
    expect(html).toContain('>未保存</textarea>')
    expect(html).not.toContain('<form')
    expect(setItem).not.toHaveBeenCalled()
    expect(loadDayNotes()).toEqual([other])
  })

  it.each([
    { action: '修改', remaining: [{ ...source, text: '另一页的版本', updatedAt: 11 }] },
    { action: '删除', remaining: [] },
  ])('独立表单打开后另一页$action来源，保存副本不回写旧来源', ({ remaining }) => {
    const { render, writeFromAnotherTab, setItem } = setupSession([source])
    render(...open, to(target.day), () => writeFromAnotherTab(remaining), submit)
    expect(setItem).toHaveBeenCalledTimes(1)
    expect(loadDayNotes()).toEqual([...remaining, { ...target, text: source.text, updatedAt: expect.any(Number) }])
  })

  it('来源被删除且目标被占用，退出冲突和复制后仍能看到原编辑草稿', () => {
    const { render, writeFromAnotherTab, setItem } = setupSession([source])
    const html = render(editDay(source.day), changeDraft('正在编辑'), start, to(target.day),
      () => writeFromAnotherTab([target]), submit, list => expect(list.copyForm?.existing).toBe(target.text),
      cancel, cancel)
    expect(html).toContain('>正在编辑</textarea>')
    expect(setItem).not.toHaveBeenCalled()
    expect(loadDayNotes()).toEqual([target])
  })

  it.each([
    { filter: '关键词', steps: [search('站会')], note: source, text: '新议题' },
    { filter: '日期范围', steps: customDates(source.day, source.day), note: source, text: source.text },
    { filter: '单行', steps: [chooseLines('single')], note: { ...source, text: '站会' }, text: '站会\n跟进' },
    { filter: '多行', steps: [chooseLines('multi')], note: source, text: '只有一行' },
  ])('新副本被$filter筛选隐藏时提示已保存，保留原筛选', ({ steps, note, text }) => {
    const { render } = setupSession([note])
    const html = render(...steps, ...open, to(target.day), type(text), submit)
    expect(rowDays(html)).toEqual([source.day])
    expect(html).toContain(hiddenAfterSave)
    expect(html).not.toMatch(/<form|<textarea/)
    expect(indexDayNotes(loadDayNotes()).get(target.day)?.text).toBe(text)
  })

  const warning = '每日备注写入失败，改动仅在本次会话有效。'
  it('写入失败只显示会话警告，隐藏的副本仍留在会话中', () => {
    const { render, props, setItem } = setupSession([source])
    setItem.mockImplementationOnce(() => { throw new Error('空间不足') })
    const html = render(search('站会'), ...open, to(target.day), type('会话值'), submit, list => {
      expect(list.copyForm).toBeNull()
      expect(list.editor).toBeNull()
      expect(list.savedHidden).toBe(false)
    })
    expect(rowDays(html)).toEqual([source.day])
    expect(html).not.toContain(hiddenAfterSave)
    expect(loadDayNotes()).toEqual([source])
    expect(props.dayNotesUnsaved).toBe(true)
    expect(indexDayNotes(props.dayNotes).get(target.day)?.text).toBe('会话值')
    expect(renderToStaticMarkup(createElement(DayNotesSheet, props))).toContain(warning)
  })

  it.each(['复制', '编辑'])('写入失败后再次%s，保留会话副本并在成功后清除警告', operation => {
    const { render, props, setItem } = setupSession([source, other])
    setItem.mockImplementationOnce(() => { throw new Error('空间不足') })
    const next = operation === '复制'
      ? [editDay(target.day), start, to('2026-12-29'), submit]
      : [editDay(other.day), changeDraft('调整联调'), save]
    render(...open, to(target.day), type('会话副本'), submit, () => {
      expect(props.dayNotesUnsaved).toBe(true)
      expect(loadDayNotes()).toEqual([source, other])
    }, ...next)
    const saved = indexDayNotes(loadDayNotes())
    expect(saved.get(target.day)?.text).toBe('会话副本')
    expect(saved.get(source.day)).toEqual(source)
    if (operation === '复制') expect(saved.get('2026-12-29')?.text).toBe('会话副本')
    else expect(saved.get(other.day)?.text).toBe('调整联调')
    expect(setItem).toHaveBeenCalledTimes(2)
    expect(props.dayNotesUnsaved).toBe(false)
    expect(props.dayNotes).toEqual(loadDayNotes())
    expect(renderToStaticMarkup(createElement(DayNotesSheet, props))).not.toContain(warning)
  })

  it('副本仍可单条复制到剪贴板，新增和编辑继续各自写入', () => {
    const copied = vi.fn((_key: clipboard.CopyFeedback['key']) => true)
    mockCopyFeedback(copied)
    const { render, setItem, props } = setupSession([source])
    const html = render(...open, to(target.day), submit, copyDay(target.day), list => {
      expect(list.copyForm).toBeNull()
      expect(list.rowFeedback).toEqual({ key: target.day, ok: true })
      expect(setItem).toHaveBeenCalledTimes(1)
      list.toggleAdd()
    }, list => list.addForm!.changeDate(other.day), list => list.addForm!.changeDraft('新增'),
      list => list.addForm!.save(), editDay(other.day), changeDraft('编辑后'), save)
    expect(copied).toHaveBeenCalledExactlyOnceWith(target.day)
    expect(props.onCopyDayNote).toHaveBeenCalledTimes(1)
    expect(props.onSaveDayNote.mock.calls).toEqual([[other.day, '新增', null], [other.day, '编辑后']])
    expect(setItem).toHaveBeenCalledTimes(3)
    expect(rowDays(html)).toEqual([target.day, other.day, source.day])
    expect(indexDayNotes(loadDayNotes()).get(target.day)?.text).toBe(source.text)
    expect(html).toContain('>编辑后</span>')
  })
})

describe('总览行内编辑', () => {
  it.each([
    { filter: 'single', before: '初稿 复核', draft: '  初稿\n复核  ' },
    { filter: 'multi', before: '初稿\n复核', draft: '  初稿 复核  ' },
  ] as const)('$filter 筛选下保存后预览相同但行数改变，隐藏该行并提示', ({ filter, before, draft }) => {
    const { render } = setupSession([{ day: today, text: before, updatedAt: now }])
    const html = render(chooseLines(filter), editDay(today), changeDraft(draft), save)
    expect(loadDayNotes()[0]?.text).toBe(draft.trim())
    expect(rowDays(html)).toEqual([])
    expect(html).toContain('显示 0 条备注')
    expect(html).toContain(hiddenAfterSave)
    expect(html).not.toContain('<textarea')
  })

  it('按修剪后实际保存的行数显示备注，仍可见或清除时不提示隐藏', () => {
    const { render } = setupSession([{ day: today, text: '计划', updatedAt: now }])
    const html = render(chooseLines('single'), editDay(today), changeDraft('\n 完成 \r\n'), save)
    expect(rowDays(html)).toEqual([today])
    expect(html).toContain('>完成</span>')
    expect(html).not.toContain(hiddenAfterSave)
    const cleared = render(chooseLines('single'), editDay(today), clear)
    expect(cleared).toContain('还没有每日备注')
    expect(cleared).not.toContain(hiddenAfterSave)
  })

  it('超长单行草稿保存失败后按原文筛选，切换回来仍能修改并显示错误', () => {
    const { render, setItem } = setupSession()
    const draft = '字'.repeat(201)
    const html = render(chooseLines('multi'), editDay(today), changeDraft(draft), save,
      chooseLines('single'), list => {
        expect(list.rows.map(row => row.dayKey)).not.toContain(today)
        expect(list.editor?.draft).toBe(draft)
      }, chooseLines('multi'))
    expect(rowDays(html)).toEqual([today, noteOnly])
    expect(html).toContain('>' + draft + '</textarea>')
    expect(html).toContain('备注最多 200 个字。')
    expect(html).not.toContain(hiddenAfterSave)
    expect(setItem).not.toHaveBeenCalled()
  })

  it('写入失败时筛选跟随会话值，保留失败警告，不提示已保存', () => {
    const { render, props, setItem } = setupSession([{ day: today, text: '初稿', updatedAt: now }])
    setItem.mockImplementationOnce(() => { throw new Error('空间不足') })
    const html = render(chooseLines('single'), editDay(today), changeDraft('初稿\n更新'), save)
    expect(props.dayNotesUnsaved).toBe(true)
    expect(props.dayNotes[0]?.text).toBe('初稿\n更新')
    expect(loadDayNotes()[0]?.text).toBe('初稿')
    expect(html).toContain('显示 0 条备注')
    expect(html).not.toContain(hiddenAfterSave)
    const panel = renderToStaticMarkup(createElement(DayNotesSheet, props))
    expect(panel).toContain('每日备注写入失败，改动仅在本次会话有效。')
  })

  it('同日内容被另一页改写后清除原保存提示，旧内容恢复也不再提示', () => {
    const props = sheetProps([{ day: today, text: '初稿', updatedAt: now }])
    const saved = { day: today, text: '初稿\n复核', updatedAt: now + 1 }
    props.onSaveDayNote.mockImplementation(() => {
      props.dayNotes = [saved]
      return null
    })
    const html = renderList(props, chooseLines('single'), editDay(today), changeDraft(saved.text), save, list => {
      expect(list.savedHidden).toBe(true)
      props.dayNotes = [{ ...saved, text: '另一页\n修改', updatedAt: now + 2 }]
    }, list => {
      expect(list.savedHidden).toBe(false)
      expect(list.rows).toEqual([])
      props.dayNotes = [{ ...saved, updatedAt: now + 3 }]
    })
    expect(html).not.toContain(hiddenAfterSave)
    expect(html).toContain('显示 0 条备注')
  })

  it('开始编辑只收起该行，取消或保存后都不恢复展开', () => {
    const { render } = setupSession()
    const steps = [toggleFullText(today), editDay(today)]
    const editing = rows(render(...steps))[0]
    expect(editing).toContain('<textarea')
    expect(editing).not.toMatch(/展开|收起|whitespace-pre-wrap/)
    expect(render(...steps, list => list.editor!.cancel())).toBe(render())
    const other = render(toggleFullText(today), editDay(noteOnly))
    expect(rows(other)[0]).toContain('>发布\r\n验收</p>')
    const saved = render(...steps, changeDraft('改后\n验收'), save)
    expect(rows(saved)[0]).toContain('>改后 验收</span>')
    expect(rows(saved)[0]).toContain('>展开</button>')
  })

  it('只打开所选行，以最新版原文为草稿，取消不保存也不跳转', () => {
    const props = sheetProps()
    const html = renderList(props, editDay(today))
    expect(html.match(/<textarea/g)).toHaveLength(1)
    const [editing] = rows(html)
    expect(editing).toMatch(/<textarea[^>]*aria-label="2026-12-28 的备注"[^>]*>发布\r?\n验收<\/textarea>/)
    expect(editing).not.toContain('>编辑</button>')
    for (const action of ['清除', '取消', '保存']) expect(editing).toContain('>' + action + '</button>')
    const cancelled = renderList(props, editDay(today), changeDraft('放弃的修改'), list => list.editor!.cancel())
    expect(cancelled).toEqual(renderList(props))
    expect(props.onSaveDayNote).not.toHaveBeenCalled()
    expect(props.onCloseAll).not.toHaveBeenCalled()
    expect(props.onJumpToDay).not.toHaveBeenCalled()
  })

  it.each(['发布', '联调', '无匹配'])('查找「%s」时忽略组合输入的 Escape，首次 Escape 只取消草稿，再按交给原生面板', query => {
    const props = sheetProps()
    const preventDefault = vi.fn()
    const press = (key: string, isComposing = false): Step => list => {
      list.onKeyDown({
        key, nativeEvent: { isComposing }, preventDefault: () => preventDefault(),
      } as Parameters<List['onKeyDown']>[0])
    }
    const html = renderList(props, editDay(today), changeDraft('草稿'), search(query),
      press('Escape', true), press('Enter'), list => {
        expect(list.editor?.draft).toBe('草稿')
        expect(preventDefault).not.toHaveBeenCalled()
      },
      press('Escape'), list => {
        expect(list.editor).toBeNull()
        expect(preventDefault).toHaveBeenCalledTimes(1)
      },
      press('Escape'),
    )
    expect(preventDefault).toHaveBeenCalledTimes(1)
    expect(html).toEqual(renderList(props, search(query)))
    expect(props.onSaveDayNote).not.toHaveBeenCalled()
    expect(props.onClose).not.toHaveBeenCalled()
  })

  it('查找暂时隐藏编辑行时不写入，恢复匹配后草稿仍在', () => {
    const props = sheetProps()
    const steps = [editDay(today), changeDraft('未保存的草稿'), search('联调')]
    const hidden = renderList(props, ...steps)
    expect(rowDays(hidden)).toEqual(['2026-12-27'])
    expect(hidden).not.toMatch(/<textarea|未保存的草稿/)
    const html = renderList(props, ...steps, search(''))
    expect(html).toContain('>未保存的草稿</textarea>')
    expect(props.onSaveDayNote).not.toHaveBeenCalled()
  })

  it('日期范围隐藏编辑行时保留草稿，Escape 只取消编辑，范围不变', () => {
    const props = sheetProps()
    const preventDefault = vi.fn()
    const singleDay = customDates(noteOnly, noteOnly)
    const html = renderList(props, editDay(today), changeDraft('未保存的草稿'), ...singleDay, list => {
      expect(list.rows.map(row => row.dayKey)).toEqual([noteOnly])
      expect(list.editor?.draft).toBe('未保存的草稿')
      list.onKeyDown({
        key: 'Escape', nativeEvent: { isComposing: false }, preventDefault: () => preventDefault(),
      } as Parameters<List['onKeyDown']>[0])
    }, list => expect(list.editor).toBeNull())
    expect(preventDefault).toHaveBeenCalledTimes(1)
    expect(html).toEqual(renderList(props, ...singleDay))
    expect(props.onSaveDayNote).not.toHaveBeenCalled()
    expect(props.onClose).not.toHaveBeenCalled()
    expect(props.onCloseAll).not.toHaveBeenCalled()
  })

  it('加载期间点击正在编辑的行提示无记录，保留草稿且不预约跳转', () => {
    const props = { ...sheetProps(), groups: [] }
    const schedule = vi.fn()
    vi.stubGlobal('requestAnimationFrame', schedule)
    const html = renderList(props, editDay(today), changeDraft('未保存的草稿'), selectDay(today))
    const [first] = rows(html)
    expect(first).toContain(hint)
    expect(first).toContain('>发布 验收</span>')
    expect(first).toContain('>未保存的草稿</textarea>')
    expect(props.onSaveDayNote).not.toHaveBeenCalled()
    expect(props.onCloseAll).not.toHaveBeenCalled()
    expect(schedule).not.toHaveBeenCalled()
  })

  it('切换编辑行从新日期的原文开始，保存只写入新日期', () => {
    const { props, render } = setupSession()
    const html = render(editDay(today), changeDraft('上一行的草稿'), editDay(noteOnly), list => {
      expect(list.editor?.draft).toBe('只有备注\n' + longText)
      expect(props.onSaveDayNote).not.toHaveBeenCalled()
    }, changeDraft('仅修改这一天'), save)
    expect(props.onSaveDayNote).toHaveBeenCalledExactlyOnceWith(noteOnly, '仅修改这一天')
    expect(loadDayNotes().find(note => note.day === today)?.text).toBe('发布\r\n验收')
    expect(html).toContain('>仅修改这一天</span>')
    expect(html).not.toMatch(/<textarea|上一行的草稿/)
  })

  it.each([today, noteOnly])('保存 %s 走传入的保存函数，修剪后立即更新原文与单行预览', day => {
    const { props, render, setItem } = setupSession()
    const draft = '  改后\n验收  '
    const html = render(editDay(day), changeDraft(draft), save)
    expect(props.onSaveDayNote).toHaveBeenCalledExactlyOnceWith(day, draft)
    expect(setItem).toHaveBeenCalledTimes(1)
    expect(loadDayNotes().find(note => note.day === day)?.text).toBe('改后\n验收')
    expect(props.dayNotes).toEqual(loadDayNotes())
    expect(rowDays(html)).toEqual(newest)
    const row = rows(html).find(item => item.includes(day))
    expect(row).toContain('>改后 验收</span>')
    expect(row).not.toMatch(/发布 验收|只有备注/)
    expect(html).not.toContain('<textarea')
    expect(props.onCloseAll).not.toHaveBeenCalled()
    expect(props.onJumpToDay).not.toHaveBeenCalled()
  })

  it('保存前仍按已存备注匹配，保存后不再命中就隐藏，保留原查询', () => {
    const { render } = setupSession()
    const html = render(search('发布'), editDay(today), changeDraft('复盘'), list => {
      expect(list.rows.map(row => row.dayKey)).toEqual([today])
      expect(list.rows[0]?.preview).toBe('发布 验收')
    }, save)
    expect(rows(html)).toHaveLength(0)
    expect(html).toContain('没有匹配的备注')
    expect(html).toContain('value="发布"')
    expect(html).not.toContain('<textarea')
    expect(loadDayNotes().find(note => note.day === today)?.text).toBe('复盘')
  })

  it.each(['', ' \n\t　'])('保存空白 %j 删除所选日期，其余行不变', value => {
    const { props, render } = setupSession()
    const html = render(editDay(today), changeDraft(value), save)
    expect(props.onClearDayNote).toHaveBeenCalledExactlyOnceWith(today)
    expect(loadDayNotes().some(note => note.day === today)).toBe(false)
    expect(rowDays(html)).toEqual(newest.slice(1))
    expect(html).not.toContain('<textarea')
  })

  it('只有备注的日期可直接清除，删掉最后一条时即使有查询也显示无备注', () => {
    const { props, render } = setupSession([{ day: noteOnly, text: '计划', updatedAt: now }])
    const html = render(search('计划'), editDay(noteOnly), changeDraft('未保存'), clear)
    expect(props.onClearDayNote).toHaveBeenCalledExactlyOnceWith(noteOnly)
    expect(loadDayNotes()).toEqual([])
    expect(html).toContain('还没有每日备注')
    expect(html).toContain('已清除 2026-12-25 的备注')
    expect(rows(html)).toHaveLength(0)
    expect(html).not.toMatch(/没有匹配的备注|<textarea/)
    expect(props.onJumpToDay).not.toHaveBeenCalled()
  })

  it('201 个 Unicode 码点拒绝且保留草稿，改到 200 个后可保存，不按 UTF-16 单元截断', () => {
    const { render, setItem } = setupSession()
    const before = loadDayNotes()
    const limit = '🚀'.repeat(200)
    const tooLong = limit + '字'
    const rejected = render(editDay(today), changeDraft(tooLong), save)
    expect(rejected).toContain('>发布 验收</span>')
    expect(rejected).toContain('>' + tooLong + '</textarea>')
    expect(rejected).toMatch(/<p role="alert"[^>]*>备注最多 200 个字。<\/p>/)
    expect(rejected).not.toMatch(/maxlength/i)
    expect(setItem).not.toHaveBeenCalled()
    expect(loadDayNotes()).toEqual(before)
    const accepted = render(editDay(today), changeDraft(tooLong), save, changeDraft(' ' + limit + '\n'),
      list => expect(list.editor?.error).toBeNull(), save)
    expect(accepted).toContain('>' + limit + '</span>')
    expect(accepted).not.toMatch(/<textarea|备注最多/)
    expect(setItem).toHaveBeenCalledTimes(1)
    expect(loadDayNotes().find(note => note.day === today)?.text).toBe(limit)
  })

  it('保存函数返回错误时保留编辑，窄屏编辑框、操作和提示可收缩或换行', () => {
    const props = sheetProps()
    props.onSaveDayNote.mockReturnValue('无法保存' + longText)
    const html = renderList(props, editDay(noteOnly), changeDraft(longText), save)
    expect(props.onSaveDayNote).toHaveBeenCalledExactlyOnceWith(noteOnly, longText)
    expect(html).toMatch(/<textarea[^>]*w-full min-w-0[^>]*break-all/)
    expect(html).toContain('>' + longText + '</textarea>')
    expect(html).toMatch(/<p role="alert"[^>]*min-w-0[^>]*break-all[^>]*>无法保存/)
    expect(html).toMatch(/<div class="[^"]*flex min-w-0 flex-wrap[^"]*"><button[^>]*>清除<\/button>/)
    expect(html).toContain('>保存</button>')
    expect(html).toContain('>取消</button>')
  })

  it('写入失败也立即显示会话值并结束编辑，面板内显示与顶部相同的失败提示', () => {
    const { props, render, setItem } = setupSession()
    const warning = '每日备注写入失败，改动仅在本次会话有效。'
    expect(renderSheet()).not.toContain(warning)
    setItem.mockImplementationOnce(() => { throw new Error('空间不足') })
    const html = render(editDay(today), changeDraft('会话值'), save)
    expect(html).toContain('>会话值</span>')
    expect(html).not.toContain('<textarea')
    expect(loadDayNotes().find(note => note.day === today)?.text).toBe('发布\r\n验收')
    expect(props.dayNotesUnsaved).toBe(true)
    const panel = renderToStaticMarkup(createElement(DayNotesSheet, props))
    expect(panel).toContain('>会话值</span>')
    expect(panel).toMatch(/<p role="alert"[^>]*min-w-0[^>]*break-all/)
    expect(panel).toContain(warning)
  })

  it('写入失败后搜索和跳转预览使用会话值，下一次成功写入保留该改动并清除提示', () => {
    const { props, render, setItem } = setupSession()
    setItem.mockImplementationOnce(() => { throw new Error('空间不足') })
    render(editDay(today), changeDraft('会话\n修改'), save, () => {
      expect(props.dayNotesUnsaved).toBe(true)
      expect(loadDayNotes().find(note => note.day === today)?.text).toBe('发布\r\n验收')
      const hits = matchingDayNotes(props.dayNotes, { ...filters, query: '会话 修改' })
      expect(hits.get(today)?.text).toBe('会话\n修改')
      const days = getAvailableDays(props.groups)
      expect(getDayJumpRows(days, indexDayNotes(props.dayNotes), '')).toEqual([
        { dayKey: today, count: 2, preview: '会话 修改' },
      ])
    }, editDay(noteOnly), clear)
    expect(setItem).toHaveBeenCalledTimes(2)
    expect(props.dayNotesUnsaved).toBe(false)
    expect(loadDayNotes()).toEqual(props.dayNotes)
    const panel = renderToStaticMarkup(createElement(DayNotesSheet, props))
    expect(panel).toContain('>会话 修改</span>')
    expect(panel).not.toContain(noteOnly)
    expect(panel).not.toContain('每日备注写入失败，改动仅在本次会话有效。')
  })

  it('清除最后一条写入失败时，会话空状态和失败提示同时可见', () => {
    const last = { day: noteOnly, text: '计划', updatedAt: now }
    const { props, render, setItem } = setupSession([last])
    setItem.mockImplementationOnce(() => { throw new Error('空间不足') })
    render(editDay(noteOnly), clear)
    expect(loadDayNotes()).toEqual([last])
    expect(props.dayNotes).toEqual([])
    const panel = renderToStaticMarkup(createElement(DayNotesSheet, props))
    expect(panel).toContain('还没有每日备注')
    expect(panel).toContain('每日备注写入失败，改动仅在本次会话有效。')
    expect(panel).not.toContain('计划')
  })
})

describe('总览撤销清除每日备注', () => {
  const source = { day: today, text: '校对\r\n\r\n终稿\n签收', updatedAt: 10 }
  const other = { day: noteOnly, text: '校对封面', updatedAt: 20 }
  const undo: Step = list => list.clearNotice!.undo!()
  const conflict = '这一天已有备注，无法撤销'
  const warning = '每日备注写入失败，改动仅在本次会话有效。'

  it.each([
    { label: '点击清除', draft: '没保存的改稿', button: '清除' },
    { label: '保存空内容', draft: '', button: '保存' },
    { label: '保存全空白', draft: ' \r\n\t　', button: '保存' },
  ])('$label 后可撤销最后一条，恢复已存原文、换行和时间', ({ draft, button }) => {
    const { useSession, props, setItem } = setupSession([source])
    const html = renderControls(useSession,
      controls => controls.click('编辑 2026-12-28 的备注'),
      controls => controls.change('2026-12-28 的备注', draft),
      controls => controls.click(button),
      controls => {
        expect(loadDayNotes()).toEqual([])
        expect(props.dayNotes).toEqual([])
        controls.click('撤销')
      },
    )
    expect(props.onUndoClearDayNote).toHaveBeenCalledExactlyOnceWith(source)
    expect(setItem).toHaveBeenCalledTimes(2)
    expect(loadDayNotes()).toEqual([source])
    expect(props.dayNotes).toEqual([source])
    expect(rowDays(html)).toEqual([today])
    expect(html).not.toMatch(/已清除|撤销|没保存的改稿|还没有每日备注|<textarea/)
  })

  it.each(['取消', '保存'])('非空草稿点「%s」不产生清除提示', button => {
    const { useSession, props } = setupSession([source])
    const html = renderControls(useSession,
      controls => controls.click('编辑 2026-12-28 的备注'),
      controls => controls.change('2026-12-28 的备注', '复核'),
      controls => controls.click(button),
    )
    expect(props.onClearDayNote).not.toHaveBeenCalled()
    expect(html).not.toMatch(/已清除|撤销|<textarea/)
    expect(loadDayNotes()[0]?.text).toBe(button === '保存' ? '复核' : source.text)
  })

  it('清除取另一页最新的来源版本，撤销时也保留另一页刚修改的其他日期', () => {
    const { render, writeFromAnotherTab } = setupSession([source, other])
    const latest = { ...source, text: '修订\r\n排版', updatedAt: 11 }
    const updated = { ...other, text: '校对目录', updatedAt: 21 }
    const html = render(editDay(today), changeDraft('本页草稿'),
      () => writeFromAnotherTab([latest, other]), clear, () => {
        expect(loadDayNotes()).toEqual([other])
        writeFromAnotherTab([updated])
      }, undo)
    expect(loadDayNotes()).toEqual([updated, latest])
    expect(html).toContain('修订 排版')
    expect(html).toContain(updated.text)
    expect(html).not.toContain('本页草稿')
  })

  it('编辑期间另一页已删除该日，清除只刷新列表，不从旧行生成撤销', () => {
    const { render, writeFromAnotherTab, setItem } = setupSession([source, other])
    const html = render(editDay(today), () => writeFromAnotherTab([other]), clear)
    expect(rowDays(html)).toEqual([other.day])
    expect(setItem).not.toHaveBeenCalled()
    expect(html).not.toMatch(/已清除|撤销|<textarea/)
  })

  it('第二次清除替换第一次，旧按钮和重复点击都不会再写入', () => {
    const { useSession, props, setItem } = setupSession([source, other])
    let firstUndo: () => void
    const html = renderControls(useSession,
      controls => controls.click('编辑 2026-12-28 的备注'),
      controls => controls.click('清除'),
      controls => {
        firstUndo = () => controls.click('撤销')
        controls.click('编辑 2026-12-25 的备注')
      },
      controls => controls.click('清除'),
      controls => {
        firstUndo()
        expect(loadDayNotes()).toEqual([])
        controls.click('撤销')
        controls.click('撤销')
        firstUndo()
      },
    )
    expect(props.onUndoClearDayNote).toHaveBeenCalledExactlyOnceWith(other)
    expect(setItem).toHaveBeenCalledTimes(3)
    expect(loadDayNotes()).toEqual([other])
    expect(html).not.toMatch(/已清除|撤销/)
  })

  it('连续清除不创建定时器，空列表隔天仍只显示最后一次的提示', () => {
    vi.useFakeTimers()
    try {
      const { render } = setupSession([source, other])
      const html = render(editDay(today), clear, list => {
        expect(list.clearNotice?.message).toBe('已清除 2026-12-28 的备注')
        expect(vi.getTimerCount()).toBe(0)
      }, editDay(noteOnly), clear, () => {
        expect(vi.getTimerCount()).toBe(0)
        vi.advanceTimersByTime(86_400_000)
      }, search('校对'))
      expect(html).toContain('还没有每日备注')
      expect(html).toMatch(/role="status"[^>]*><span[^>]*>已清除 2026-12-25 的备注<\/span>/)
      expect(html).not.toContain('已清除 2026-12-28')
      expect(html.match(/>撤销<\/button>/g)).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it.each(['原生取消', '跳到日期'])('%s 关闭总览后，用同一会话重开不再显示撤销', action => {
    const { render, props } = setupSession([source, other])
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => callback(0))
    render(editDay(noteOnly), clear, list => {
      expect(list.clearNotice?.undo).toBeDefined()
      if (action === '跳到日期') selectDay(today)(list)
      else list.onCancel({ preventDefault: () => {} } as Parameters<List['onCancel']>[0])
    })
    if (action === '跳到日期') {
      expect(props.onCloseAll).toHaveBeenCalledOnce()
      expect(props.onJumpToDay).toHaveBeenCalledExactlyOnceWith(today)
    } else {
      expect(props.onClose).toHaveBeenCalledOnce()
    }
    const reopened = renderToStaticMarkup(createElement(DayNotesSheet, props))
    expect(rowDays(reopened)).toEqual([today])
    expect(reopened).not.toMatch(/已清除|撤销/)
  })

  it('取消编辑、保存其他日期都保留原来的撤销机会', () => {
    const { render } = setupSession([source, other])
    const html = render(editDay(today), clear,
      editDay(noteOnly), changeDraft(''), list => list.editor!.cancel(),
      editDay(noteOnly), changeDraft('换封面'), save, undo)
    expect(indexDayNotes(loadDayNotes()).get(today)).toEqual(source)
    expect(html).toContain('换封面')
    expect(html).not.toMatch(/已清除|撤销/)
  })

  it('本页给清除的日期新增了被行数筛选隐藏的备注，撤销不覆盖', () => {
    const { render, setItem } = setupSession([source])
    const html = render(chooseLines('multi'), editDay(today), clear,
      list => list.toggleAdd(), list => list.addForm!.changeDate(today),
      list => list.addForm!.changeDraft('新的单行备注'), list => list.addForm!.save(),
      list => {
        expect(list.rows).toEqual([])
        expect(list.savedHidden).toBe(true)
      }, undo)
    expect(setItem).toHaveBeenCalledTimes(2)
    expect(loadDayNotes()[0]?.text).toBe('新的单行备注')
    expect(html).toContain(conflict)
    expect(html).not.toContain(hiddenAfterSave)
    expect(html).not.toContain('>撤销</button>')
    expect(rowDays(html)).toEqual([])
  })

  it.each([
    { label: '可见', query: '', days: [today, noteOnly] },
    { label: '被查找隐藏', query: '校对', days: [noteOnly] },
  ])('另一页写入同日备注且$label，撤销提示冲突并刷新列表', ({ query, days }) => {
    const { render, props, setItem, writeFromAnotherTab } = setupSession([source, other])
    const replacement = { ...source, text: '重新排期', updatedAt: 1 }
    const changed = { ...other, text: '校对附录', updatedAt: 21 }
    const html = render(search(query), editDay(today), clear,
      () => writeFromAnotherTab([replacement, changed]), undo)
    expect(setItem).toHaveBeenCalledOnce()
    expect(props.dayNotes).toEqual([replacement, changed])
    expect(loadDayNotes()).toEqual(props.dayNotes)
    expect(rowDays(html)).toEqual(days)
    expect(html).toContain(changed.text)
    expect(html).toMatch(/role="status"[^>]*><span[^>]*>这一天已有备注，无法撤销：2026-12-28<\/span>/)
    expect(html).not.toMatch(/已清除|>撤销<\/button>|终稿/)
  })

  it.each([
    { filter: 'single', text: '校对终稿' },
    { filter: 'multi', text: '校对\r\n终稿' },
  ] as const)('清除和撤销都保留关键词、自选日期、$filter 行数筛选和升序', ({ filter, text }) => {
    const { render } = setupSession([{ ...source, text }, { ...other, text }])
    const checkFilters: Step = list => {
      expect(list.query).toBe('校对')
      expect(list.range.selected).toBe('custom')
      expect(list.range.applied).toEqual({ start: noteOnly, end: today })
      expect(list.lineFilter).toBe(filter)
      expect(list.order).toBe('oldest')
    }
    const html = render(search('校对'), ...customDates(noteOnly, today), chooseLines(filter),
      list => list.setOrder('oldest'), editDay(today), clear, checkFilters,
      list => expect(list.rows.map(row => row.dayKey)).toEqual([noteOnly]),
      undo, checkFilters)
    expect(rowDays(html)).toEqual([noteOnly, today])
    expect(html).toContain('显示 2 条备注')
    expect(html).not.toContain(hiddenAfterSave)
  })

  it.each([
    { label: '关键词', note: source, steps: [search('目录')] },
    { label: '自选日期', note: source, steps: customDates(noteOnly, noteOnly) },
    { label: '单行筛选', note: source, steps: [chooseLines('single')] },
    { label: '多行筛选', note: other, steps: [chooseLines('multi')] },
  ])('清除后更改$label，撤销成功但原备注被隐藏时提示', ({ note, steps }) => {
    const { render } = setupSession([note])
    const html = render(editDay(note.day), clear, ...steps, undo)
    expect(loadDayNotes()).toEqual([note])
    expect(html).toContain('没有匹配的备注')
    expect(html).toContain(hiddenAfterSave)
    expect(html).not.toMatch(/已清除|撤销|还没有每日备注/)
  })

  function failWrite(): never {
    throw new Error('空间不足')
  }

  it('清除写入失败，撤销时存储中的原版本不算冲突，成功后清除警告', () => {
    const { render, props, setItem } = setupSession([source])
    setItem.mockImplementationOnce(failWrite)
    const html = render(editDay(today), clear, list => {
      expect(props.dayNotesUnsaved).toBe(true)
      expect(list.hasNotes).toBe(false)
      expect(loadDayNotes()).toEqual([source])
    }, undo)
    expect(html).not.toContain(conflict)
    expect(rowDays(html)).toEqual([today])
    expect(props.dayNotesUnsaved).toBe(false)
    expect(props.dayNotes).toEqual([source])
    expect(setItem).toHaveBeenCalledTimes(2)
    expect(loadDayNotes()).toEqual([source])
  })

  it('撤销写入失败，筛选外的原文保留在会话中，只显示写入警告', () => {
    const { render, props, setItem } = setupSession([source])
    const html = render(editDay(today), clear, chooseLines('single'),
      () => setItem.mockImplementationOnce(failWrite), undo)
    expect(loadDayNotes()).toEqual([])
    expect(props.dayNotes).toEqual([source])
    expect(props.dayNotesUnsaved).toBe(true)
    expect(renderToStaticMarkup(createElement(DayNotesSheet, props))).toContain(warning)
    expect(html).toContain('没有匹配的备注')
    expect(html).not.toContain(hiddenAfterSave)
    expect(html).not.toMatch(/已清除|撤销/)
  })

  it.each(['撤销失败', '清除和撤销都失败'])('%s 后继续保存，保留会话原文和另一页最新的其他日期', failure => {
    const third = { day: '2026-12-26', text: '送印', updatedAt: 30 }
    const latest = { ...third, text: '延期送印', updatedAt: 31 }
    const { render, props, setItem, writeFromAnotherTab } = setupSession([source, other, third])
    const clearFailed = failure === '清除和撤销都失败'
    if (clearFailed) setItem.mockImplementationOnce(failWrite)
    const html = render(editDay(today), clear, () => setItem.mockImplementationOnce(failWrite), undo, list => {
      expect(props.dayNotesUnsaved).toBe(true)
      expect(list.rows.find(row => row.dayKey === today)?.text).toBe(source.text)
      expect(list.clearNotice).toBeNull()
      writeFromAnotherTab(clearFailed ? [source, other, latest] : [other, latest])
    }, editDay(noteOnly), changeDraft('补封面'), save)
    const saved = indexDayNotes(loadDayNotes())
    expect(saved.get(today)).toEqual(source)
    expect(saved.get(third.day)).toEqual(latest)
    expect(saved.get(noteOnly)?.text).toBe('补封面')
    expect(html).toContain(latest.text)
    expect(props.dayNotes).toEqual(loadDayNotes())
    expect(props.dayNotesUnsaved).toBe(false)
    expect(renderToStaticMarkup(createElement(DayNotesSheet, props))).not.toContain(warning)
    expect(setItem).toHaveBeenCalledTimes(3)
  })

  it.each(['修改', '删除'])('清除失败且撤销冲突后，另一页再次%s同日备注，后续保存不写回旧值', action => {
    const replacement = { ...source, text: '另一页的初稿', updatedAt: 11 }
    const latest = { ...replacement, text: '另一页的定稿', updatedAt: 12 }
    const { render, props, setItem, writeFromAnotherTab } = setupSession([source, other])
    setItem.mockImplementationOnce(failWrite)
    const html = render(editDay(today), clear, () => writeFromAnotherTab([replacement, other]), undo, list => {
      expect(list.clearNotice?.message).toBe(`${conflict}：${source.day}`)
      expect(list.rows[0]?.text).toBe(replacement.text)
      expect(props.dayNotesUnsaved).toBe(false)
      expect(setItem).toHaveBeenCalledOnce()
      writeFromAnotherTab(action === '修改' ? [latest, other] : [other])
    }, editDay(noteOnly), changeDraft('重印封面'), save)
    expect(indexDayNotes(loadDayNotes()).get(today)).toEqual(action === '修改' ? latest : undefined)
    expect(props.dayNotes).toEqual(loadDayNotes())
    expect(html).not.toContain(replacement.text)
    expect(html).toContain('重印封面')
    expect(setItem).toHaveBeenCalledTimes(2)
  })

  it.each(['撤销冲突', '再次写入失败'])('%s 时只放弃被另一页取代的清除，保留其他日期的待写入编辑', action => {
    const third = { day: '2026-12-26', text: '校样', updatedAt: 30 }
    const replacement = { ...source, text: '另一页的初稿', updatedAt: 11 }
    const { render, props, setItem, writeFromAnotherTab } = setupSession([source, other, third])
    setItem.mockImplementationOnce(failWrite).mockImplementationOnce(failWrite)
    const editOther = [editDay(noteOnly), changeDraft('会话封面'), save]
    const clearAndReplace = [editDay(today), clear, () => writeFromAnotherTab([replacement, other, third])]
    const steps = action === '撤销冲突'
      ? [...editOther, ...clearAndReplace, undo]
      : [...clearAndReplace, ...editOther]
    render(...steps, list => {
      expect(list.rows[0]?.text).toBe(replacement.text)
      expect(props.dayNotesUnsaved).toBe(true)
      writeFromAnotherTab([other, third])
    }, editDay(third.day), changeDraft('已校样'), save)
    const saved = indexDayNotes(loadDayNotes())
    expect(saved.has(today)).toBe(false)
    expect(saved.get(noteOnly)?.text).toBe('会话封面')
    expect(saved.get(third.day)?.text).toBe('已校样')
    expect(props.dayNotesUnsaved).toBe(false)
  })
})
