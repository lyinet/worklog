import { createElement, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import {
  toFilteredMarkdown,
  toFilteredMarkdownByTag,
  toFilteredPlainText,
  toFilteredPlainTextByTag,
  toJSON,
  toMarkdown,
  toMarkdownByTag,
  toPlainText,
  toPlainTextByTag,
} from '../domain/export'
import { EMPTY_FILTERS, matchingDayNotes } from '../domain/search'
import { createSummary, summaryToMarkdown, summaryToPlainText } from '../domain/summary'
import type { DayNote, Entry } from '../domain/types'
import { DayNotesList, useDayNotesList, type DayNotesListOptions } from './DayNotesList'
import { DayNotesSheet } from './DayNotesSheet'
import {
  clearConfirmationText,
  dayNotesDownload,
  jsonBackupDownload,
  jsonBackupFilename,
  markdownDownload,
  markdownFilename,
  MenuSheet,
  plainTextDownload,
  plainTextFilename,
  summaryDownload,
} from './MenuSheet'
import { noteExportControls } from './noteExport.testUtils'

// 静态渲染不会执行 effect。捕获菜单的重置逻辑，按标签用例另预填分组。
interface MenuProbe {
  setGrouping?: (value: string) => void
  effect?: { run: () => void; deps: readonly unknown[] | undefined }
}

let menuProbe: MenuProbe | undefined
vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof import('react')>()
  return {
    ...react,
    useState: (initial: unknown) => initial === 'day' && menuProbe?.setGrouping
      ? ['tag', menuProbe.setGrouping]
      : react.useState(initial),
    useEffect: (run: () => void, deps?: readonly unknown[]) => {
      if (menuProbe && !menuProbe.effect) menuProbe.effect = { run, deps }
      react.useEffect(run, deps)
    },
  }
})

function renderMenu(
  filters = EMPTY_FILTERS, filtered: readonly Entry[] = [], entries: readonly Entry[] = [], open = true,
  dayNotes: readonly DayNote[] = [],
  Component: typeof MenuSheet = MenuSheet,
) {
  return renderToStaticMarkup(createElement(Component, {
    open, entries, filtered, filters, dayNotes, snippets: [], importFeedback: null, onUndoImport: vi.fn(),
    groups: [], onJumpToDay: vi.fn(), dayNotesUnsaved: false, onSaveDayNote: vi.fn(),
    onClearDayNote: vi.fn(), onUndoClearDayNote: vi.fn(),
    readDayNoteCopySource: vi.fn(), onCopyDayNote: vi.fn(),
    onViewKept: vi.fn(), onDismissImportResult: vi.fn(),
    onClose: vi.fn(), onClearAll: vi.fn(), onOpenStats: vi.fn(), onPreviewBackup: vi.fn(),
    onImportBackup: vi.fn(), onRenameTag: vi.fn(), onAddSnippet: vi.fn(),
    onUpdateSnippet: vi.fn(), onDeleteSnippet: vi.fn(), onRestoreSnippet: vi.fn(), onMoveSnippet: vi.fn(),
  }))
}

function renderTagMenu(open = true, dayNotes: readonly DayNote[] = []) {
  const probe: MenuProbe = { setGrouping: vi.fn() }
  menuProbe = probe
  try {
    const html = renderMenu({ ...EMPTY_FILTERS, query: '未命中' }, [], [
      { id: '1', text: '项目', tags: [], createdAt: 1, updatedAt: 1 },
    ], open, dayNotes)
    return { html, ...probe }
  } finally {
    menuProbe = undefined
  }
}

it('菜单底部列出桌面快捷键', () => {
  const html = renderMenu()
  expect(html).toContain('桌面快捷键')
  expect(html).toContain('/ 或 Ctrl/Cmd + K 搜索')
  expect(html).toContain('n 新建记录')
  expect(html).toContain('Esc 关闭面板或搜索')
})

it('没有记录和备注时也能打开每日备注，入口在窄屏可换行', () => {
  const button = renderMenu().match(/<button[^>]*>每日备注<span[^>]*>[^<]*<\/span><\/button>/)?.[0]
  expect(button).toContain('aria-haspopup="dialog"')
  expect(button).toContain('min-w-0')
  expect(button).toContain('flex-wrap')
  expect(button).not.toContain('disabled')
})

it('没有可见记录时禁用清空全部数据', () => {
  expect(renderMenu()).toMatch(/<button[^>]*disabled=""[^>]*>清空全部数据<\/button>/)
})

it('仅剩每日备注时也能清空，确认文案单独列出备注数', () => {
  const notes = [{ day: '2026-12-28', text: '出差', updatedAt: 1 }]
  const html = renderMenu(EMPTY_FILTERS, [], [], true, notes)
  const button = html.match(/<button[^>]*>清空全部数据<\/button>/)?.[0]
  expect(button).toBeDefined()
  expect(button).not.toContain('disabled=""')
  expect(clearConfirmationText(0, 1)).toBe('清空全部 1 条每日备注？清空后 12 秒内可撤销。')
  expect(clearConfirmationText(3, 1)).toBe('清空全部 3 条记录 和 1 条每日备注？清空后 12 秒内可撤销。')
})

it('有记录时可清空全部数据，即使当前筛选没有命中', () => {
  const html = renderMenu({ ...EMPTY_FILTERS, query: '未命中' }, [], [
    { id: '1', text: '项目', tags: [], createdAt: 1, updatedAt: 1 },
  ])
  const button = html.match(/<button[^>]*>清空全部数据<\/button>/)?.[0]
  expect(button).toBeDefined()
  expect(button).not.toContain('disabled=""')
  expect(html).not.toContain('>全部清空</button>')
})

it('清空确认文案包含记录数和撤销期限', () => {
  const text = clearConfirmationText(7)
  expect(text).toBe('清空全部 7 条记录？清空后 12 秒内可撤销。')
  expect(text).not.toContain('不可恢复')
})

it('只有记录、没有备注时，传入 0 条备注仍保留原清空文案', () => {
  expect(clearConfirmationText(3, 0)).toBe('清空全部 3 条记录？清空后 12 秒内可撤销。')
})

it('导出分组默认按天，只有 Markdown 和纯文本按钮显示分组提示', () => {
  const filtered = renderMenu({ ...EMPTY_FILTERS, excludeQuery: '草稿' })
  for (const [html, count] of [[renderMenu(), 2], [filtered, 4]] as const) {
    expect(html).toContain('role="group" aria-label="导出分组"')
    expect(html).toContain('>导出分组</span>')
    expect(html).toMatch(/<button[^>]*aria-pressed="true"[^>]*>按天<\/button>/)
    expect(html).toMatch(/<button[^>]*aria-pressed="false"[^>]*>按标签<\/button>/)
    expect(html.match(/>按天分组<\/span>/g)).toHaveLength(count)
    expect(html).not.toContain('按标签分组')
  }
})

it('无筛选时显示全部记录的 Markdown 和纯文本导出按钮', () => {
  const html = renderMenu()
  expect(html).toContain('保留换行')
  expect(html).toContain('>导出 Markdown')
  expect(html).toContain('>导出纯文本')
  expect(html).not.toContain('当前筛选结果')
  expect(html).not.toContain('>全部记录<')
})

it('无筛选时 JSON 备份保持全部内容的单个按钮', () => {
  const html = renderMenu()
  expect(html).toContain('>导出 JSON 备份<span')
  expect(html).toContain('记录 · 常用片段 · 常用筛选')
  expect(html).not.toContain('导出当前筛选结果的 JSON 备份')
})

it('有筛选时先显示当前筛选结果和全部记录', () => {
  const html = renderMenu({ ...EMPTY_FILTERS, query: '项目' }, [{
    id: '1', text: '项目', tags: [], createdAt: 0, updatedAt: 0,
  }])
  expect(html).toContain('当前筛选结果（1 条）')
  expect(html).toContain('>全部记录<span')
  expect(html).not.toContain('>导出 Markdown')
})

it('仅看置顶等非关键词筛选也显示两个导出选项', () => {
  const html = renderMenu({ ...EMPTY_FILTERS, pinnedOnly: true }, [{
    id: '1', text: '置顶记录', tags: [], createdAt: 0, updatedAt: 0, pinned: true,
  }])
  expect(html).toContain('当前筛选结果（1 条）')
  expect(html).toContain('>全部记录<span')
  expect(html).toContain('导出当前筛选结果的 JSON 备份，共 1 条')
  expect(html).toContain('导出全部记录的 JSON 备份')
})

it('筛选结果为零时禁用当前筛选结果导出', () => {
  const html = renderMenu({ ...EMPTY_FILTERS, query: '未命中' })
  expect(html).toContain('当前筛选结果（0 条）')
  expect(html).toMatch(/<button[^>]*disabled=""[^>]*aria-label="当前筛选没有匹配记录，无法导出"/)
  expect(html).toMatch(/<button[^>]*disabled=""[^>]*aria-label="当前筛选没有匹配记录，无法导出纯文本"/)
  const allButton = html.match(/<button[^>]*>全部记录<span[\s\S]*?<\/button>/)?.[0]
  expect(allButton).toBeDefined()
  expect(allButton).not.toContain('disabled=""')
})

it('只有备注命中时按天允许两种文本导出，按标签和筛选 JSON 仍禁用', () => {
  const notes = [{ day: '2026-01-01', text: '记录未命中', updatedAt: 1 }]
  const html = renderMenu({ ...EMPTY_FILTERS, query: '未命中' }, [], [], true, notes)
  const current = html.match(/<button[^>]*>当前筛选结果（0 条，备注命中 1 天）/g) ?? []
  expect(current).toHaveLength(2)
  for (const button of current) expect(button).not.toContain('disabled=""')
  expect(html).toMatch(/<button[^>]*disabled=""[^>]*aria-label="当前筛选没有匹配记录，无法导出 JSON 备份"/)
  const tag = renderTagMenu(true, notes).html
  expect(tag).not.toContain('备注命中')
  expect(tag.match(/<button[^>]*disabled=""[^>]*>当前筛选结果（0 条）/g)).toHaveLength(3)
})

it('按标签时零匹配仍禁用两种当前结果导出，保留提示和两个全部记录按钮', () => {
  const { html } = renderTagMenu()
  expect(html).not.toContain('保留换行')
  expect(html).toMatch(/<button[^>]*aria-pressed="true"[^>]*>按标签<\/button>/)
  expect(html).toMatch(/<button[^>]*aria-pressed="false"[^>]*>按天<\/button>/)
  const buttons = html.match(/<button[^>]*>[^<]*<span[^>]*>按标签分组<\/span><\/button>/g) ?? []
  expect(buttons).toHaveLength(4)
  const current = buttons.filter((button) => button.includes('当前筛选结果（0 条）'))
  expect(current).toHaveLength(2)
  expect(current[0]).toContain('aria-label="当前筛选没有匹配记录，无法导出"')
  expect(current[1]).toContain('aria-label="当前筛选没有匹配记录，无法导出纯文本"')
  for (const button of current) expect(button).toContain('disabled=""')
  const all = buttons.filter((button) => button.includes('>全部记录<'))
  expect(all).toHaveLength(2)
  for (const button of all) expect(button).not.toContain('disabled=""')
})

it.each([true, false])('菜单 open=%s 时重置为按天，重置只依赖菜单开关', (open) => {
  const { effect, setGrouping } = renderTagMenu(open)
  expect(effect?.deps).toEqual([open])
  expect(setGrouping).not.toHaveBeenCalled()
  effect?.run()
  expect(setGrouping).toHaveBeenCalledWith('day')
})

it('390px 下按天导出只有一个默认关闭的开关，独占一行，说明和下载按钮可换行', () => {
  const filtered = renderMenu({ ...EMPTY_FILTERS, query: '联调' })
  for (const [html, count] of [[renderMenu(), 2], [filtered, 4]] as const) {
    expect(html.match(/保留换行/g)).toHaveLength(1)
    expect(html).toMatch(/按标签<\/button><\/div><\/div><label[^>]*min-h-11 min-w-0 flex-wrap/)
    expect(html).toMatch(/<span[^>]*min-w-0 break-all[^>]*>导出备注<\/span><input[^>]*>保留换行<\/label><button/)
    const checkbox = html.match(/<input[^>]*type="checkbox"[^>]*>保留换行/)?.[0]
    expect(checkbox).toContain('shrink-0')
    expect(checkbox).not.toContain('checked=')
    const buttons = html.match(/<button[^>]*>[^<]*<span[^>]*>按天分组<\/span><\/button>/g) ?? []
    expect(buttons).toHaveLength(count)
    for (const button of buttons) expect(button).toContain('w-full flex-wrap')
  }
})

it.each([
  { label: '导出 Markdown', filtered: false, markdown: true },
  { label: '导出纯文本', filtered: false, markdown: false },
  { label: '导出当前筛选结果，共 1 条', filtered: true, markdown: true },
  { label: '导出当前筛选结果的纯文本，共 1 条', filtered: true, markdown: false },
])('勾选后点击「$label」保留换行，关闭菜单再打开后下载恢复单行', async ({ label, filtered, markdown }) => {
  const createdAt = new Date(2026, 0, 1, 9).getTime()
  const entries = [{ id: '1', text: '联调', tags: [], createdAt, updatedAt: createdAt }]
  const filters = filtered ? { ...EMPTY_FILTERS, query: '联调' } : EMPTY_FILTERS
  const notes = [{ day: '2026-01-01', text: '发布\r\n验收\n\n回归', updatedAt: 1 }]
  const closing: MenuProbe = {}
  function Probe(props: Parameters<typeof MenuSheet>[0]) {
    const [step, setStep] = useState(0)
    if (step === 2) menuProbe = closing
    const view = MenuSheet({
      ...props, open: step !== 2,
      onClose: () => {
        if (step === 1) setStep(2)
      },
    })
    const { option, click } = noteExportControls(view)
    if (step === 0) {
      expect(option?.checked).toBe(false)
      option!.onChange(true)
      setStep(1)
    } else if (step === 2) {
      expect(view).toBeNull()
      expect(closing.effect?.deps).toEqual([false])
      closing.effect!.run()
      setStep(3)
    } else {
      expect(option?.checked).toBe(step === 1)
      click(label)
    }
    return view
  }

  const files = await captureMenuDownloads(() => renderMenu(filters, entries, entries, true, notes, Probe))
  const record = markdown ? '\n\n- 09:00 联调\n' : '\n09:00 联调\n'
  expect(files).toHaveLength(2)
  expect(files[0]!.content).toContain('备注：发布\n验收\n\n回归' + record)
  expect(files[1]!.content).toContain('备注：发布 验收 回归' + record)
  expect(files[1]!.filename).toBe(files[0]!.filename)
})

const downloadTime = new Date(2026, 0, 4, 8, 9)

async function captureMenuDownloads(render: () => void) {
  vi.useFakeTimers({ now: downloadTime })
  const blobs = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test')
  const filenames: string[] = []
  const link = { download: '', click() { filenames.push(this.download) } }
  vi.stubGlobal('document', { createElement: () => link })
  try {
    render()
    expect(blobs).toHaveBeenCalledTimes(filenames.length)
    const files = await Promise.all(filenames.map(async (filename, index) => ({
      filename, content: await (blobs.mock.calls[index]![0] as Blob).text(),
    })))
    return files
  } finally {
    menuProbe = undefined
    blobs.mockRestore()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }
}

describe('有筛选时勾选保留换行后点击下载', () => {
  const morning = new Date(2026, 0, 2, 9).getTime()
  const evening = new Date(2026, 0, 2, 18).getTime()
  const kept = { id: '1', text: '联调 #演练', tags: ['演练'], createdAt: morning, updatedAt: morning }
  const other = { id: '2', text: '归档 #演练', tags: ['演练'], createdAt: evening, updatedAt: evening }
  const entries = [other, kept]
  const filters = { ...EMPTY_FILTERS, query: '联调' }
  const dayNotes = [
    { day: '2026-01-02', text: '排期\r\n\r\n复盘', updatedAt: 1 },
    { day: '2026-01-01', text: '联调\n准备', updatedAt: 2 },
  ]

  async function download(label: string, byTag = false) {
    function Probe(props: Parameters<typeof MenuSheet>[0]) {
      const [step, setStep] = useState(0)
      const view = MenuSheet(props)
      const { option, click } = noteExportControls(view)
      if (step === 0) {
        expect(option?.checked).toBe(false)
        option!.onChange(true)
        setStep(1)
      } else if (step === 1 && byTag) {
        expect(option?.checked).toBe(true)
        click('按标签')
        setStep(2)
      } else {
        if (byTag) expect(option).toBeUndefined()
        else expect(option?.checked).toBe(true)
        click(label)
        expect(props.onClose).toHaveBeenCalledOnce()
      }
      return view
    }

    const files = await captureMenuDownloads(() => renderMenu(filters, [kept], entries, true, dayNotes, Probe))
    expect(files).toHaveLength(1)
    return files[0]!
  }

  it('全部记录保留当天完整备注和未命中的记录，不插入仅备注命中的日期', async () => {
    expect(await download('全部记录')).toEqual({
      filename: '工作记录-20260104-0809.md',
      content: '# 工作记录\n\n## 2026-01-02\n\n备注：排期\n\n复盘\n\n- 09:00 联调 #演练\n- 18:00 归档 #演练\n',
    })
    expect(await download('导出全部记录的纯文本')).toEqual({
      filename: 'worklog-20260104-0809.txt',
      content: '2026-01-02\n备注：排期\n\n复盘\n18:00 归档 #演练\n09:00 联调 #演练\n',
    })
  })

  it('当前筛选结果只含命中的记录和相关备注，保留筛选说明和仅备注命中的日期', async () => {
    const description = '筛选：关键词 "联调" · 共 1 条\n\n'
    expect(await download('导出当前筛选结果，共 1 条，备注命中 1 天')).toEqual({
      filename: '工作记录-筛选-20260104-0809.md',
      content: '# 工作记录（筛选结果）\n' + description +
        '## 2026-01-02\n\n备注：排期\n\n复盘\n\n- 09:00 联调 #演练\n\n## 2026-01-01\n\n备注：联调\n准备\n',
    })
    expect(await download('导出当前筛选结果的纯文本，共 1 条，备注命中 1 天')).toEqual({
      filename: 'worklog-筛选-20260104-0809.txt',
      content: description + '2026-01-02\n备注：排期\n\n复盘\n09:00 联调 #演练\n\n2026-01-01\n备注：联调\n准备\n',
    })
  })

  it('切到按标签后隐藏开关，全部记录的两种文件都不含备注', async () => {
    expect(await download('全部记录', true)).toEqual({
      filename: '工作记录-20260104-0809.md',
      content: '# 工作记录\n\n## #演练\n\n- 2026-01-02 09:00 联调 #演练\n- 2026-01-02 18:00 归档 #演练\n',
    })
    expect(await download('导出全部记录的纯文本', true)).toEqual({
      filename: 'worklog-20260104-0809.txt',
      content: '#演练\n2026-01-02 09:00 联调 #演练\n2026-01-02 18:00 归档 #演练\n',
    })
  })

  it('完整 JSON 备份保留备注原始换行，筛选 JSON 仍仅备份匹配记录', async () => {
    const header = { version: 1, exportedAt: downloadTime.toISOString() }
    expect(await download('导出全部记录的 JSON 备份')).toEqual({
      filename: 'worklog-20260104-0809.json',
      content: JSON.stringify({ ...header, entries, snippets: [], filterPresets: [], dayNotes }, null, 2),
    })
    expect(await download('导出当前筛选结果的 JSON 备份，共 1 条')).toEqual({
      filename: 'worklog-筛选-20260104-0809.json',
      content: JSON.stringify({ ...header, entries: [kept] }, null, 2),
    })
  })
})

it('有筛选时提供纯文本导出的筛选结果和全部记录选项', () => {
  const html = renderMenu({ ...EMPTY_FILTERS, query: '项目' }, [
    { id: '1', text: '项目', tags: [], createdAt: 0, updatedAt: 0 },
  ])
  expect(html).toContain('>导出纯文本</p>')
  expect(html).toContain('导出当前筛选结果的纯文本，共 1 条')
  expect(html).toContain('导出全部记录的纯文本')
  const filteredPlainTextButton = html.match(/<button[^>]*aria-label="导出当前筛选结果的纯文本，共 1 条"[\s\S]*?<\/button>/)?.[0]
  expect(filteredPlainTextButton).toBeDefined()
  expect(filteredPlainTextButton).not.toContain('disabled=""')
})

it('有筛选时 JSON 备份提供当前结果和全部记录两个选项', () => {
  const html = renderMenu({ ...EMPTY_FILTERS, query: '项目' }, [
    { id: '1', text: '项目', tags: [], createdAt: 0, updatedAt: 0 },
  ])
  expect(html).toContain('>导出 JSON 备份</p>')
  expect(html).toContain('导出当前筛选结果的 JSON 备份，共 1 条')
  expect(html).toContain('当前筛选结果（1 条）')
  expect(html).toContain('仅记录，不含常用片段、筛选和每日备注')
  expect(html).toContain('导出全部记录的 JSON 备份')
  expect(html).toContain('记录 · 常用片段 · 常用筛选')
})

it('筛选 JSON 备份为零条时禁用当前结果并保留全部记录选项', () => {
  const html = renderMenu({ ...EMPTY_FILTERS, query: '未命中' })
  expect(html).toMatch(/<button[^>]*disabled=""[^>]*aria-label="当前筛选没有匹配记录，无法导出 JSON 备份"/)
  const allJsonButton = html.match(/<button[^>]*aria-label="导出全部记录的 JSON 备份"[\s\S]*?<\/button>/)?.[0]
  expect(allJsonButton).toBeDefined()
  expect(allJsonButton).not.toContain('disabled=""')
})

it('Markdown 文件名按筛选状态区分并沿用本地分钟时间戳', () => {
  const date = new Date(2026, 0, 2, 3, 4)
  expect(markdownFilename(false, date)).toBe('工作记录-20260102-0304.md')
  expect(markdownFilename(true, date)).toBe('工作记录-筛选-20260102-0304.md')
})

it('JSON 文件名按筛选状态区分并沿用本地分钟时间戳', () => {
  const date = new Date(2026, 0, 2, 3, 4)
  expect(jsonBackupFilename(false, date)).toBe('worklog-20260102-0304.json')
  expect(jsonBackupFilename(true, date)).toBe('worklog-筛选-20260102-0304.json')
})

it('纯文本文件名按筛选状态区分并沿用本地分钟时间戳', () => {
  const date = new Date(2026, 0, 2, 3, 4)
  expect(plainTextFilename(false, date)).toBe('worklog-20260102-0304.txt')
  expect(plainTextFilename(true, date)).toBe('worklog-筛选-20260102-0304.txt')
})

it.each([
  { filter: '全部行数', expected: '每日备注\n\n2026-01-03\n排期\n\n2026-01-02\n联调\n验收\n' },
  { filter: '单行', expected: '每日备注\n行数：单行\n\n2026-01-03\n排期\n' },
  { filter: '多行', expected: '每日备注\n行数：多行\n\n2026-01-02\n联调\n验收\n' },
])('从已勾选保留换行的菜单打开总览，$filter 分段下载仍用原来的本地分钟文件名', async ({ filter, expected }) => {
  const notes = [
    { day: '2026-01-02', text: '联调\r\n验收', updatedAt: 1 },
    { day: '2026-01-03', text: '排期', updatedAt: 2 },
  ]
  function Overview(props: DayNotesListOptions) {
    const view = DayNotesList(useDayNotesList(props))
    const { input, change, click } = noteExportControls(view)
    expect(input('保留换行').checked).toBe(false)
    if (!input('按备注分段').checked) {
      if (filter !== '全部行数') click(filter)
      change('按备注分段', true)
    } else {
      click('下载 Markdown')
      click('下载纯文本')
    }
    return view
  }
  function Probe(props: Parameters<typeof MenuSheet>[0]) {
    const view = MenuSheet(props)
    if (view?.type === DayNotesSheet) {
      // 使用菜单实际传给总览的下载回调，捕获最终文件。
      return createElement(Overview, view.props)
    }
    const { option, click } = noteExportControls(view)
    if (!option) throw new Error('菜单缺少保留换行选项')
    if (!option.checked) option.onChange(true)
    else click('每日备注')
    return view
  }
  const files = await captureMenuDownloads(() => renderMenu(EMPTY_FILTERS, [], [], true, notes, Probe))
  expect(files).toEqual([
    { filename: '每日备注-20260104-0809.md', content: '# ' + expected },
    { filename: '每日备注-20260104-0809.txt', content: expected },
  ])
})

it('每日备注下载使用本地分钟和对应的扩展名、MIME，保留清单原文', () => {
  const date = new Date(2026, 11, 29, 3, 55, 59)
  const markdown = '# 每日备注\n\n- 2026-12-28 发布 验收\n'
  const plain = '每日备注\n\n2026-12-28 发布 验收\n'
  expect(dayNotesDownload('markdown', markdown, date)).toEqual({
    filename: '每日备注-20261229-0355.md', content: markdown, mime: 'text/markdown',
  })
  expect(dayNotesDownload('plain', plain, date)).toEqual({
    filename: '每日备注-20261229-0355.txt', content: plain, mime: 'text/plain',
  })
})

it('周报下载按格式设置文件名和 MIME，保留带每日备注的原文和本地分钟时间戳', () => {
  const date = new Date(2026, 0, 2, 3, 4)
  const createdAt = date.getTime()
  const summary = createSummary([
    { id: '1', text: '完成回归', tags: [], createdAt, updatedAt: createdAt },
  ], { start: '2025-12-29', end: '2026-01-04' })
  const notes = [{ day: '2026-01-02', text: '版本发布', updatedAt: createdAt }]
  const plain = summaryToPlainText(summary, notes)
  const markdown = summaryToMarkdown(summary, notes)
  expect(plain).toContain('备注：版本发布\n03:04 完成回归')
  expect(markdown).toContain('备注：版本发布\n\n- 03:04 完成回归')
  expect(summaryDownload('plain', plain, date)).toEqual({
    filename: '工作周报-20260102-0304.txt',
    content: plain,
    mime: 'text/plain',
  })
  expect(summaryDownload('markdown', markdown, date)).toEqual({
    filename: '工作周报-20260102-0304.md',
    content: markdown,
    mime: 'text/markdown',
  })
})

it('下载周报纯文本保留多行原文与标签，不添加 Markdown 标题和列表前缀', () => {
  const createdAt = new Date(2026, 0, 31, 9, 5).getTime()
  const text = '完成联调 #开发\n  补充回归测试 #测试'
  const summary = createSummary([
    { id: 'both', text, tags: ['开发', '测试'], createdAt, updatedAt: createdAt },
  ], { start: '2026-01-26', end: '2026-02-01' })
  const plain = summaryToPlainText(summary)
  const file = summaryDownload('plain', plain, new Date(2026, 0, 31, 23, 59))

  expect(file.filename).toBe('工作周报-20260131-2359.txt')
  expect(file.content).toBe(plain)
  expect(file.content).toContain(text)
  expect(file.content).toContain('\n#开发\n')
  expect(file.content).toContain('\n#测试\n')
  expect(file.content).not.toMatch(/^(?:#{1,6}|-) /m)
})

it('月初下载空周报保留纯文本内容并按本地分钟命名', () => {
  const summary = createSummary([], { start: '2026-01-26', end: '2026-02-01' })
  const plain = summaryToPlainText(summary)
  const file = summaryDownload('plain', plain, new Date(2026, 1, 1, 0, 5))

  expect(file).toEqual({
    filename: '工作周报-20260201-0005.txt',
    content: plain,
    mime: 'text/plain',
  })
  expect(file.content).toContain('这段时间没有记录。')
})

it('Markdown 和纯文本下载默认按天，切换分组只改变内容，筛选与全部使用各自的记录和文件名', () => {
  const date = new Date(2026, 0, 2, 3, 4)
  const createdAt = new Date(2026, 0, 1, 23, 59).getTime()
  const entries: Entry[] = [
    { id: 'draft', text: '草稿 #项目', tags: ['项目'], createdAt, updatedAt: createdAt },
    { id: 'done', text: '已完成 #项目', tags: ['项目'], createdAt, updatedAt: createdAt },
  ]
  const filtered = entries.slice(1)
  const filters = {
    ...EMPTY_FILTERS, excludeQuery: '草稿',
    customRange: { start: '2026-01-01', end: '2026-01-02' },
  }
  const options = { entries, filtered, filters, date }
  const byTag = { ...options, grouping: 'tag' as const }
  for (const [download, all, selected, allByTag, selectedByTag] of [
    [markdownDownload, toMarkdown, toFilteredMarkdown, toMarkdownByTag, toFilteredMarkdownByTag],
    [plainTextDownload, toPlainText, toFilteredPlainText, toPlainTextByTag, toFilteredPlainTextByTag],
  ] as const) {
    const full = download(false, options)
    const subset = download(true, options)
    expect(full.content).toBe(all(entries))
    expect(full.content).not.toContain('筛选：')
    expect(subset.content).toBe(selected(filtered, filters))
    expect(subset.content).toContain('筛选：排除：草稿 · 2026-01-01 ~ 2026-01-02 · 共 1 条')
    expect(download(false, { ...options, grouping: 'day' })).toEqual(full)
    expect(download(true, { ...options, grouping: 'day' })).toEqual(subset)
    expect(download(false, byTag)).toEqual({ filename: full.filename, content: allByTag(entries) })
    expect(download(true, byTag)).toEqual({ filename: subset.filename, content: selectedByTag(filtered, filters) })
  }
  expect(markdownDownload(false, options).filename).toBe('工作记录-20260102-0304.md')
  expect(markdownDownload(true, options).filename).toBe('工作记录-筛选-20260102-0304.md')
  expect(plainTextDownload(false, options).filename).toBe('worklog-20260102-0304.txt')
  expect(plainTextDownload(true, options).filename).toBe('worklog-筛选-20260102-0304.txt')
})

it('Markdown 和纯文本下载仅按天分组带备注，按标签的全部及筛选版本都不带', () => {
  const createdAt = new Date(2026, 0, 1, 20).getTime()
  const entries = [{ id: 'a', text: '联调 #项目', tags: ['项目'], createdAt, updatedAt: createdAt }]
  const dayNotes = [{ day: '2026-01-01', text: '发布\n出差', updatedAt: 1 }]
  const options = { entries, filtered: entries, filters: { ...EMPTY_FILTERS, query: '联调' }, dayNotes, date: new Date(createdAt) }
  for (const download of [markdownDownload, plainTextDownload]) {
    for (const filtered of [true, false]) {
      const original = download(filtered, options)
      expect(original.content).toContain('备注：发布 出差\n')
      expect(download(filtered, { ...options, preserveLineBreaks: false })).toEqual(original)
      expect(download(filtered, { ...options, preserveLineBreaks: true })).toEqual({
        filename: original.filename,
        content: original.content.replace('发布 出差', '发布\n出差'),
      })
      const tag = download(filtered, { ...options, grouping: 'tag' })
      expect(download(filtered, { ...options, grouping: 'tag', preserveLineBreaks: true })).toEqual(tag)
      expect(tag.content).toContain('#项目')
      expect(tag.content).not.toMatch(/备注：|发布|出差/)
    }
  }
})

it('按天筛选下载固定从新到旧插入备注日，按标签、完整导出、筛选备份都不新增日期', () => {
  const createdAt = new Date(2026, 0, 2, 9).getTime()
  const entries = [{ id: 'a', text: '出差 #项目', tags: ['项目'], createdAt, updatedAt: createdAt }]
  const filters = { query: '出差', tag: null }
  const dayNotes = [
    { day: '2026-01-01', text: '出差\n准备', updatedAt: 1 },
    { day: '2026-01-02', text: '发布', updatedAt: 1 },
    { day: '2026-01-03', text: '出差返程', updatedAt: 1 },
  ]
  // 即使调用方附带从早到晚的回看偏好，文件仍按日期倒序。
  const options = {
    entries, filtered: entries, filters, dayNotes,
    matchedNotes: matchingDayNotes(dayNotes, filters), reviewOrder: 'oldest' as const,
  }
  for (const download of [markdownDownload, plainTextDownload]) {
    const subset = download(true, options).content
    expect(subset.match(/2026-01-\d\d/g)).toEqual(['2026-01-03', '2026-01-02', '2026-01-01'])
    expect(subset).toContain('共 1 条')
    expect(subset).toMatch(/2026-01-03\n+备注：出差返程/)
    expect(subset).toMatch(/2026-01-02\n+备注：发布\n+(?:- )?09:00 出差 #项目/)
    expect(subset).toMatch(/2026-01-01\n+备注：出差 准备/)
    const tag = download(true, { ...options, grouping: 'tag' }).content
    expect(tag).toContain('#项目')
    expect(tag).not.toMatch(/2026-01-0[13]|备注：|发布|返程/)
    const full = download(false, options).content
    expect(full).toContain('备注：发布')
    expect(full).not.toMatch(/2026-01-0[13]|返程|准备/)
  }
  const backup = jsonBackupDownload(true, { ...options, snippets: [], filterPresets: [] })
  expect(JSON.parse(backup.content)).toEqual({ version: 1, exportedAt: expect.any(String), entries })
})

it('JSON 下载纯函数按选择返回对应内容和文件名', () => {
  const date = new Date(2026, 0, 2, 3, 4)
  const entries: Entry[] = [
    { id: 'all-1', text: '全部一', tags: [], createdAt: 1, updatedAt: 1 },
    { id: 'all-2', text: '筛选二', tags: ['api'], createdAt: 2, updatedAt: 2 },
  ]
  const filtered = entries.slice(1)
  const snippets = [{ id: 's', label: '片段', body: '常用片段', createdAt: 1, updatedAt: 1 }]
  const filterPresets = [{ id: 'p', name: '接口', filter: { ...EMPTY_FILTERS, query: 'api' } }]
  const dayNotes = [{ day: '2026-12-28', text: '出差', updatedAt: 1 }]

  vi.useFakeTimers({ now: date })
  try {
    const all = jsonBackupDownload(false, { entries, filtered, snippets, filterPresets, dayNotes, date })
    expect(all.filename).toBe('worklog-20260102-0304.json')
    expect(all.content).toBe(toJSON(entries, snippets, filterPresets, dayNotes))
    expect(all.content).toBe(JSON.stringify({
      version: 1, exportedAt: date.toISOString(), entries, snippets,
      filterPresets: [{
        id: 'p', name: '接口',
        filter: { query: 'api', tag: null, tags: [], tagMatchMode: 'any', dateRange: 'all' },
      }],
      dayNotes,
    }, null, 2))

    const selected = jsonBackupDownload(true, { entries, filtered, snippets, filterPresets, dayNotes, date })
    expect(selected.filename).toBe('worklog-筛选-20260102-0304.json')
    expect(selected.content).toBe(toJSON(filtered))
    expect(selected.content).toBe(JSON.stringify({
      version: 1, exportedAt: date.toISOString(), entries: filtered,
    }, null, 2))
    expect(JSON.parse(selected.content)).not.toHaveProperty('snippets')
    expect(JSON.parse(selected.content)).not.toHaveProperty('filterPresets')
    expect(JSON.parse(selected.content)).not.toHaveProperty('dayNotes')
  } finally {
    vi.useRealTimers()
  }
})
