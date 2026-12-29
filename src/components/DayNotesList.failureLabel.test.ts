import { createElement, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import type { DayNote } from '../domain/types'
import { useDayNotes } from '../state/useDayNotes'
import { DAY_NOTES_STORAGE_KEY } from '../storage/dayNotes'
import { DayNotesList, useDayNotesList } from './DayNotesList'
import { showDayNoteClearNotice } from './dayNoteClearNotice'

afterEach(() => { vi.unstubAllGlobals() })

it('撤销清除冲突保留顶部提示中的原日期，且同一快照只能撤销一次', () => {
  const cleared = { day: '2026-03-04', text: '画了一棵树' }
  const pending: { current: typeof cleared | null } = { current: null }
  const setNotice = vi.fn<Parameters<typeof showDayNoteClearNotice>[2]>()
  const restore = vi.fn<(note: typeof cleared) => string>().mockReturnValue('这一天已有备注，无法撤销')
  showDayNoteClearNotice(cleared, pending, setNotice, restore)

  const notice = setNotice.mock.calls[0]?.[0]
  expect(notice?.message).toBe('已清除 2026-03-04 的备注')
  if (!notice?.undo) throw new Error('未提供撤销操作')
  notice.undo()
  expect(restore).toHaveBeenCalledWith(cleared)
  expect(setNotice).toHaveBeenLastCalledWith({ message: '这一天已有备注，无法撤销：2026-03-04' })
  notice.undo()
  expect(restore).toHaveBeenCalledTimes(1)
  expect(setNotice).toHaveBeenCalledTimes(2)
})

it('新的清除提示替换旧提示，只有当前日期可以撤销，成功后移除提示', () => {
  const first = { day: '2026-03-03', text: '看云' }
  const second = { day: '2026-03-04', text: '看海' }
  const pending: { current: typeof first | null } = { current: null }
  const setNotice = vi.fn<Parameters<typeof showDayNoteClearNotice>[2]>()
  const restore = vi.fn<(note: typeof first) => null>().mockReturnValue(null)
  showDayNoteClearNotice(first, pending, setNotice, restore)
  showDayNoteClearNotice(second, pending, setNotice, restore)
  const previous = setNotice.mock.calls[0]?.[0]
  const current = setNotice.mock.calls[1]?.[0]
  if (!previous?.undo || !current?.undo) throw new Error('未提供撤销操作')
  previous.undo()
  expect(restore).not.toHaveBeenCalled()
  expect(setNotice).toHaveBeenCalledTimes(2)
  current.undo()
  expect(restore).toHaveBeenCalledWith(second)
  expect(setNotice).toHaveBeenLastCalledWith(null)
})

const source = { day: '2026-03-03', text: '画了一棵树', updatedAt: 10 }
const other = { day: '2026-03-04', text: '画了一座桥', updatedAt: 20 }
type Step = (list: ReturnType<typeof useDayNotesList>) => void

function openNotes() {
  let stored = JSON.stringify([other, source])
  vi.stubGlobal('localStorage', {
    getItem: (name: string) => name === DAY_NOTES_STORAGE_KEY ? stored : null,
    setItem(name: string, value: string) {
      if (name === DAY_NOTES_STORAGE_KEY) stored = value
    },
  })
  function replaceNotes(notes: DayNote[]) {
    stored = JSON.stringify(notes)
  }
  function render(...steps: Step[]) {
    function Probe() {
      const [index, setIndex] = useState(0)
      const { notes, unsaved, actions } = useDayNotes()
      const options = {
        dayNotes: notes, dayNotesUnsaved: unsaved, groups: [],
        onSaveDayNote: actions.save, onClearDayNote: actions.clear, onUndoClearDayNote: actions.undoClear,
        readDayNoteCopySource: actions.readCopySource, onCopyDayNote: actions.copy,
        onClose: vi.fn(), onCloseAll: vi.fn(), onJumpToDay: vi.fn(), onDownload: vi.fn(),
      }
      const list = useDayNotesList(options)
      const step = steps[index]
      if (!step) return createElement(DayNotesList, list)
      step(list)
      setIndex(index + 1)
      return null
    }
    return renderToStaticMarkup(createElement(Probe))
  }
  return { render, replaceNotes }
}

const editSource: Step = list => list.startEdit(list.rows.find(row => row.dayKey === source.day)!)
const clearSource: Step = list => list.editor!.clear()
const undo: Step = list => list.clearNotice!.undo!()

it('列表撤销冲突使用被清除行的日期，筛选隐藏该行也不提示保存成功', () => {
  const { render, replaceNotes } = openNotes()
  const html = render(editSource, clearSource, list => {
    expect(list.clearNotice?.message).toBe('已清除 2026-03-03 的备注')
    list.setQuery('桥')
    replaceNotes([other, { ...source, text: '画了一座山', updatedAt: 30 }])
  }, undo, list => {
    expect(list.clearNotice?.message).toBe('这一天已有备注，无法撤销：2026-03-03')
    expect(list.clearNotice?.undo).toBeUndefined()
    expect(list.savedHidden).toBeFalsy()
    expect(list.rows.map(row => row.dayKey)).toEqual([other.day])
  })
  expect(html).toMatch(/role="status"[^>]*><span[^>]*>这一天已有备注，无法撤销：2026-03-03<\/span>/)
  expect(html).not.toContain('备注已保存，但被当前筛选隐藏。')
  expect(html).not.toContain('>撤销</button>')
})

it('列表撤销成功后恢复原行并移除顶部提示', () => {
  const { render } = openNotes()
  const html = render(editSource, clearSource, list => {
    expect(list.rows.map(row => row.dayKey)).toEqual([other.day])
    undo(list)
  }, list => {
    expect(list.clearNotice).toBeNull()
    expect(list.rows.find(row => row.dayKey === source.day)?.text).toBe(source.text)
  })
  expect(html).toContain(source.text)
  expect(html).not.toMatch(/已清除|撤销/)
})

it('来源备注被删除时只在该日编辑框下提示，保留未保存的草稿', () => {
  const { render, replaceNotes } = openNotes()
  const html = render(editSource, list => list.editor!.change('画了一片树林'), list => {
    replaceNotes([other])
    list.editor!.startCopy()
  }, list => {
    expect(list.copyForm).toBeNull()
    expect(list.editor?.error).toBe('来源备注已删除，无法复制。')
  })
  const rows = html.match(/<li\b[^>]*>[\s\S]*?<\/li>/g) ?? []
  expect(rows.find(row => row.includes(source.day))).toMatch(
    /<textarea[^>]*aria-label="2026-03-03 的备注"[^>]*>画了一片树林<\/textarea><p role="alert"[^>]*>来源备注已删除，无法复制。<\/p>/,
  )
  expect(rows.find(row => row.includes(other.day))).not.toContain('role="alert"')
})

it.each([
  { date: '', draft: '画了一朵云', reason: '请选择有效日期。' },
  { date: '2026-03-05', draft: '云'.repeat(201), reason: '备注最多 200 个字。' },
])('新增备注表单保留日期和草稿，只显示校验原因「$reason」', ({ date, draft, reason }) => {
  const { render } = openNotes()
  const html = render(list => list.toggleAdd(), list => list.addForm!.changeDate(date),
    list => list.addForm!.changeDraft(draft), list => list.addForm!.save())
  const form = html.match(/<form[^>]*aria-label="新增备注"[^>]*>[\s\S]*?<\/form>/)?.[0] ?? ''
  expect(form).toContain('value="' + date + '"')
  expect(form).toContain('>' + draft + '</textarea>')
  expect(form.match(/<p role="alert"[^>]*>([^<]*)<\/p>/)?.[1]).toBe(reason)
})

it('复制到同一天时在表单内保留两个日期，提示只显示校验原因', () => {
  const { render } = openNotes()
  const html = render(editSource, list => list.editor!.startCopy(),
    list => list.copyForm!.changeDate(source.day), list => list.copyForm!.save())
  const form = html.match(/<form[^>]*aria-label="复制到其他日期"[^>]*>[\s\S]*?<\/form>/)?.[0] ?? ''
  expect(form).toContain('来自 2026-03-03 的备注')
  expect(form).toContain('value="2026-03-03"')
  expect(form).toMatch(/<p role="alert"[^>]*>目标日期不能与来源日期相同。<\/p>/)
})
