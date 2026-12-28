import { createElement, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getAvailableDays, getDayJumpRows } from '../domain/dateJump'
import { indexDayNotes } from '../domain/dayNotes'
import { groupByDay } from '../domain/grouping'
import { applyFilters, matchingDayNotes } from '../domain/search'
import type { DayNote, Entry } from '../domain/types'
import { useDayNotes } from '../state/useDayNotes'
import { DAY_NOTES_STORAGE_KEY, loadDayNotes } from '../storage/dayNotes'
import * as clipboard from './clipboard'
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
  return {
    dayNotes, groups, dayNotesUnsaved: false,
    onSaveDayNote: vi.fn<DayNotesListOptions['onSaveDayNote']>(() => null),
    onDownload: vi.fn<DayNotesListOptions['onDownload']>(),
    onClose: vi.fn(), onCloseAll: vi.fn(), onJumpToDay: vi.fn(),
  }
}

function renderSheet(dayNotes = notes) {
  return renderToStaticMarkup(createElement(DayNotesSheet, sheetProps(dayNotes)))
}

type List = ReturnType<typeof useDayNotesList>
type Step = (list: List) => void

// 和跳转栏一样，在静态渲染中逐步执行列表使用的处理函数，再渲染更新后的行。
function renderList(props: DayNotesListOptions | (() => DayNotesListOptions), ...steps: Step[]) {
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
    return props
  }
  return { props, setItem, render: (...steps: Step[]) => renderList(useSession, ...steps) }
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

const changeDraft = (value: string) => (list: List) => list.editor!.change(value)
const save: Step = list => list.editor!.save()
const clear: Step = list => list.editor!.clear()
const search = (value: string) => (list: List) => list.setQuery(value)
const today = '2026-12-28'
const noteOnly = '2026-12-25'
const newest = ['2026-12-28', '2026-12-27', '2026-12-26', '2026-12-25']
const hint = '这一天在当前时间线里没有记录'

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

describe('导出当前显示的每日备注', () => {
  function exportButtons(html: string) {
    const group = html.match(/<div[^>]*aria-label="复制或下载当前显示的备注"[^>]*>[\s\S]*?<\/div>/)?.[0]
    return group?.match(/<button\b[^>]*>[^<]*<\/button>/g) ?? []
  }

  it('390px 窄屏下四个按钮分两列，按钮可收缩，文案可换行', () => {
    const html = renderSheet()
    expect(html).toMatch(/aria-label="复制或下载当前显示的备注"[^>]*grid min-w-0[^>]*grid-cols-2/)
    const buttons = exportButtons(html)
    expect(buttons.map(button => button.match(/>([^<]*)<\/button>/)?.[1])).toEqual([
      '复制 Markdown', '复制纯文本', '下载 Markdown', '下载纯文本',
    ])
    for (const button of buttons) {
      expect(button).toContain('min-w-0')
      expect(button).toContain('whitespace-normal')
      expect(button).toContain('break-all')
      expect(button).not.toContain('disabled=""')
    }
  })

  it('没有备注或查找无匹配时全部禁用，重新匹配到只有备注的日期时全部可用', () => {
    const props = sheetProps()
    for (const html of [renderSheet([]), renderList(props, search('无匹配'))]) {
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

  it('复制和下载使用查找、排序后的同一份预览，不写入草稿，也不关闭面板', async () => {
    const props = sheetProps([
      { day: today, text: '发布\r\n验收', updatedAt: now },
      { day: '2026-12-27', text: '联调', updatedAt: now },
      { day: noteOnly, text: '发布计划', updatedAt: now },
    ])
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    vi.stubGlobal('window', { setTimeout: vi.fn(), clearTimeout: vi.fn() })
    let actions!: List['exportActions']
    const html = renderList(props, search('发布'), list => list.setOrder('oldest'),
      editDay(today), changeDraft('未保存的草稿'), list => { actions = list.exportActions })
    expect(rowDays(html)).toEqual([noteOnly, today])
    for (const action of actions) {
      await action.copy()
      action.download()
    }
    const markdown = '# 每日备注\n\n- 2026-12-25 发布计划\n- 2026-12-28 发布 验收\n'
    const plain = '每日备注\n\n2026-12-25 发布计划\n2026-12-28 发布 验收\n'
    expect(writeText.mock.calls).toEqual([[markdown], [plain]])
    expect(props.onDownload.mock.calls).toEqual([[markdown, 'markdown'], [plain, 'plain']])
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
      ['每日备注\n\n2026-12-27 联调计划\n2026-12-25 联调准备\n', 'plain'],
      ['每日备注\n\n2026-12-27 联调计划\n2026-12-25 联调 完成\n', 'plain'],
      ['每日备注\n\n2026-12-25 联调 完成\n', 'plain'],
    ])
    expect(rowDays(html)).toEqual([noteOnly])
  })

  it.each([
    { index: 0, ok: true, labels: ['已复制', '复制纯文本'] },
    { index: 1, ok: false, labels: ['复制 Markdown', '复制失败，请重试'] },
  ])('只在点击的按钮上反馈复制结果（成功为 $ok），切换排序后恢复', ({ index, ok, labels }) => {
    let feedback: clipboard.CopyFeedback | null = null
    vi.spyOn(clipboard, 'useCopyFeedback').mockImplementation(() => ({
      feedback,
      copy: async (text, key = text) => { feedback = { key, ok } },
    }))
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

describe('总览行内编辑', () => {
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

  it('加载期间点击正在编辑的行只展开已存全文，保留草稿且不预约跳转', () => {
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
    expect(props.onSaveDayNote).toHaveBeenCalledExactlyOnceWith(today, value)
    expect(loadDayNotes().some(note => note.day === today)).toBe(false)
    expect(rowDays(html)).toEqual(newest.slice(1))
    expect(html).not.toContain('<textarea')
  })

  it('只有备注的日期可直接清除，删掉最后一条时即使有查询也显示无备注', () => {
    const { props, render } = setupSession([{ day: noteOnly, text: '计划', updatedAt: now }])
    const html = render(search('计划'), editDay(noteOnly), changeDraft('未保存'), clear)
    expect(props.onSaveDayNote).toHaveBeenCalledExactlyOnceWith(noteOnly, '')
    expect(loadDayNotes()).toEqual([])
    expect(html).toContain('还没有每日备注')
    expect(html).not.toMatch(/没有匹配的备注|2026-12-25|<textarea/)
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
