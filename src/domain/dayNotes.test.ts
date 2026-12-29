import { describe, expect, it } from 'vitest'
import {
  canExpandDayNote, dayNoteLineCount, dayNotePresetRange, dayNoteRowPlainText, dayNotesMarkdown, dayNotesPlainText,
  filterDayNoteRows, formatNoteParagraph, getDayNoteRows, mergeDayNotes, parseDayNoteCopyInput, parseDayNoteInput, singleLineNote,
  restoreClearedDayNote, splitDayNoteHighlight, storedDayNote, updateDayNote,
} from './dayNotes'
import { groupByDay } from './grouping'
import { applyFilters, matchingDayNotes, type SearchFilters } from './search'
import { dayKey } from './time'
import type { DayNote, Entry } from './types'

const day = '2026-12-28'
const local = { day, text: '出差', updatedAt: 2 }

describe('新增每日备注校验', () => {
  it.each(['', '2026-02-30', '2026-2-01', '2026-12-28T00:00'])('新增和编辑各自提示无效日期 %j', invalid => {
    expect(parseDayNoteInput(invalid, '计划', 'add')).toEqual({ error: '请选择有效日期。' })
    expect(updateDayNote([], invalid, '计划', 1)).toEqual({ error: '日期无效。' })
  })

  it.each(['', ' \n\t　'])('新增拒绝空白 %j，编辑仍可清除', value => {
    expect(parseDayNoteInput(day, value, 'add')).toEqual({ error: '请输入备注。' })
    expect(updateDayNote([local], day, value, 3)).toEqual({ notes: [] })
  })

  it.each(['1900-01-01', '2024-02-29', '2099-12-31'])('允许本地日期 %s，修剪后与写入共用码点上限', date => {
    const text = '🚀'.repeat(200)
    const draft = '　' + text + '\n'
    expect(parseDayNoteInput(date, draft, 'add')).toEqual({ text })
    expect(updateDayNote([], date, draft, 1)).toEqual({ notes: [{ day: date, text, updatedAt: 1 }] })
    const tooLong = '字'.repeat(200) + '🚀'
    expect(parseDayNoteInput(date, tooLong, 'add')).toEqual({ error: '备注最多 200 个字。' })
    expect(updateDayNote([], date, tooLong, 1)).toEqual({ error: '备注最多 200 个字。' })
  })
})

describe('复制每日备注校验', () => {
  const target = '2026-12-29'

  it('只修剪首尾，写入副本时保留内部换行，不修改来源或输入列表', () => {
    const source = Object.freeze({ ...local, text: '站会\r\n跟进\n\n确认' })
    const notes = Object.freeze([source])
    const input = parseDayNoteCopyInput(source.day, target, '　' + source.text + ' \t')
    expect(input).toEqual({ text: source.text })
    if ('error' in input) throw new Error(input.error)
    expect(updateDayNote(notes, target, input.text, 3)).toEqual({
      notes: [source, { day: target, text: source.text, updatedAt: 3 }],
    })
    expect(notes).toEqual([{ day, text: '站会\r\n跟进\n\n确认', updatedAt: 2 }])
  })

  it.each(['', '2026-2-01', '2026-02-30', '2026-02-29'])('拒绝无效目标日期 %j', date => {
    expect(parseDayNoteCopyInput(day, date, local.text)).toEqual({ error: '请选择有效日期。' })
  })

  it('允许闰年的 2 月 29 日', () => {
    expect(parseDayNoteCopyInput(day, '2024-02-29', local.text)).toEqual({ text: local.text })
  })

  it('即使改了文字也不能复制到来源日期', () => {
    expect(parseDayNoteCopyInput(day, day, '新内容')).toEqual({ error: '目标日期不能与来源日期相同。' })
  })

  it.each(['', ' \t\r\n　\u2028\u2029'])('拒绝空白副本 %j', text => {
    expect(parseDayNoteCopyInput(day, target, text)).toEqual({ error: '请输入备注。' })
  })

  it('修剪后接受 200 个 Unicode 码点，拒绝第 201 个码点，不截断 emoji', () => {
    const text = '🚀'.repeat(200)
    expect(parseDayNoteCopyInput(day, target, '\n' + text + ' ')).toEqual({ text })
    expect(parseDayNoteCopyInput(day, target, text + '🚀')).toEqual({ error: '备注最多 200 个字。' })
  })
})

describe('撤销清除每日备注', () => {
  const cleared = Object.freeze({ day, text: '校样\r\n\r\n复核\n签收', updatedAt: 42 })
  const other = Object.freeze({ day: '2026-12-27', text: '排版', updatedAt: 50 })

  it('补回原日期、换行、内部空行和原更新时间，不改输入或其他日期', () => {
    const notes = Object.freeze([other])
    expect(restoreClearedDayNote(notes, cleared)).toEqual({ notes: [other, cleared] })
    expect(notes).toEqual([other])
  })

  it.each([
    { label: '时间更早', current: { ...local, updatedAt: 1 } },
    { label: '时间更晚', current: { ...local, updatedAt: 99 } },
    { label: '原文和时间都相同', current: { ...cleared } },
  ])('同日备注$label 也不能覆盖或重复添加', ({ current }) => {
    const notes = Object.freeze([other, current])
    expect(restoreClearedDayNote(notes, cleared)).toEqual({ error: '这一天已有备注，无法撤销' })
    expect(notes).toEqual([other, current])
  })

  it('同日只有空白占位时，恢复后只剩一条有效备注', () => {
    const blank = { ...local, text: ' \t\r\n　' }
    expect(restoreClearedDayNote([blank, other], cleared)).toEqual({ notes: [other, cleared] })
  })

  it.each([
    { label: '无效日期', note: { ...local, day: '2026-02-29' }, error: '日期无效。' },
    { label: '无效更新时间', note: { ...local, updatedAt: NaN }, error: '更新时间无效。' },
    { label: '超过字数限制', note: { ...local, text: '稿'.repeat(201) }, error: '备注最多 200 个字。' },
  ])('恢复时拒绝$label 的快照', ({ note, error }) => {
    expect(restoreClearedDayNote([other], note)).toEqual({ error })
  })
})

describe('每日备注', () => {
  it('新建、编辑保留内部换行，纯空白删除且不影响其他日期', () => {
    const other = { ...local, day: '2026-12-27' }
    const original = Object.freeze([other])
    expect(updateDayNote(original, day, '  出差\t', 2)).toEqual({ notes: [other, local] })
    const notes = Object.freeze([other, local])
    const edited = { day, text: '发布\r\n验收\n\n复盘', updatedAt: 3 }
    expect(updateDayNote(notes, day, ' \n发布\r\n验收\n\n复盘  ', 3)).toEqual({ notes: [other, edited] })
    expect(singleLineNote(edited)).toBe('发布 验收 复盘')
    expect(updateDayNote(notes, day, ' \t\n　', 4)).toEqual({ notes: [other] })
    expect(updateDayNote(original, day, '', 5)).toEqual({ notes: [other] })
  })

  it.each(['2026-02-29', '2026-02-30', '2026-13-01', '2026-12-00', '2026-2-01', ' 2026-12-28', '2026-12-28T00:00'])(
    '拒绝无效本地日期 %s', invalid => {
      expect(updateDayNote([], invalid, '有内容', 1)).toHaveProperty('error')
      expect(storedDayNote({ ...local, day: invalid })).toBeNull()
    },
  )

  it('闰日可用，修剪后按 Unicode 码点限制 200 字，超长不截断也不覆盖', () => {
    const text = '🚀'.repeat(200)
    const note = { day: '2024-02-29', text, updatedAt: 1 }
    expect(updateDayNote([], note.day, ' ' + text + '\n', 1)).toEqual({ notes: [note] })
    expect(storedDayNote(note)).toEqual(note)
    const notes = Object.freeze([local])
    expect(updateDayNote(notes, day, text + '字', 3)).toEqual({ error: '备注最多 200 个字。' })
    expect(storedDayNote({ ...local, text: text + '字' })).toBeNull()
    expect(notes[0]?.text).toBe('出差')
  })

  it('本机较新或时间相同保留本机，备份较新覆盖，重复日期只合并一次', () => {
    const make = (day: string, updatedAt: number, text = '本机'): DayNote => ({ day, updatedAt, text })
    const before = [make('2026-12-25', 3), make('2026-12-26', 2), make('2026-12-27', 1), local]
    const incoming = [
      make('2026-12-25', 2, '较旧'), make('2026-12-26', 2, '相同'),
      make('2026-12-27', 2, '较新'), make('2026-12-27', 3, '最新'), make('2026-12-29', 1, '新增'),
    ]
    expect(mergeDayNotes(before, incoming)).toEqual({
      merged: [before[0], before[1], incoming[3], local, incoming[4]],
      added: 1, updated: 1, unchanged: 2, duplicates: 1,
    })
  })
})

describe('每日备注日期范围', () => {
  const marchEnd = new Date(2024, 3, 1).getTime() - 1
  const newYear = new Date(2027, 0, 1).getTime()

  it.each([
    { preset: 'thisMonth', now: marchEnd, before: '2024-02-29', start: '2024-03-01', end: '2024-03-31', after: '2024-04-01' },
    { preset: 'lastMonth', now: marchEnd, before: '2024-01-31', start: '2024-02-01', end: '2024-02-29', after: '2024-03-01' },
    { preset: 'thisYear', now: newYear - 1, before: '2025-12-31', start: '2026-01-01', end: '2026-12-31', after: '2027-01-01' },
    { preset: 'lastYear', now: newYear - 1, before: '2024-12-31', start: '2025-01-01', end: '2025-12-31', after: '2026-01-01' },
    { preset: 'lastMonth', now: newYear, before: '2026-11-30', start: '2026-12-01', end: '2026-12-31', after: '2027-01-01' },
  ] as const)('$preset 筛选和导出都用本地 $start 至 $end，排除相邻两天', ({ preset, now, before, start, end, after }) => {
    const range = dayNotePresetRange(preset, now)
    expect(range).toEqual({ start, end })
    const rows = getDayNoteRows([before, start, end, after].map(day => ({ ...local, day, updatedAt: now })), [])
    const matches = filterDayNoteRows(rows, '', range)
    expect(matches.map(row => row.dayKey)).toEqual([end, start])
    const description = '范围：' + start + ' ~ ' + end
    expect(dayNotesMarkdown(matches, { range }).split('\n')[1]).toBe(description)
    expect(dayNotesPlainText(matches, { range }).split('\n')[1]).toBe(description)
  })

  it('本地元旦零点切换月份和年份，范围包含当月和当年尚未到来的日期', () => {
    expect(dayNotePresetRange('thisMonth', newYear)).toEqual({ start: '2027-01-01', end: '2027-01-31' })
    expect(dayNotePresetRange('thisYear', newYear)).toEqual({ start: '2027-01-01', end: '2027-12-31' })
    expect(dayNotePresetRange('lastYear', newYear)).toEqual({ start: '2026-01-01', end: '2026-12-31' })
  })

  it('全部不限制日期，自选跨年包含两端，起止相同只保留当天', () => {
    const days = [new Date(2026, 11, 30).getTime(), newYear - 1, newYear, new Date(2027, 0, 2).getTime()]
    const rows = getDayNoteRows(days.map(ms => ({ ...local, day: dayKey(ms) })), [], 'oldest')
    const all = dayNotePresetRange('all', newYear)
    expect(filterDayNoteRows(rows, '　', all).map(row => row.dayKey)).toEqual([
      '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02',
    ])
    const start = '2026-12-31'
    const end = '2027-01-01'
    expect(filterDayNoteRows(rows, '', { start, end }).map(row => row.dayKey)).toEqual([start, end])
    expect(filterDayNoteRows(rows, '', { start, end: start }).map(row => row.dayKey)).toEqual([start])
  })

  it.each(['newest', 'oldest'] as const)('范围与查找取交集，保持 %s 顺序和单行预览', order => {
    const rows = getDayNoteRows([
      { ...local, day: '2026-12-31', text: 'LOG 验收' },
      { ...local, day: '2027-01-01', text: '发布' },
      { ...local, day: '2027-01-02', text: 'WorkLog\n验收' },
      { ...local, day: '2027-01-03', text: 'Log 验收完成' },
    ], [], order)
    const before = rows.map(row => ({ ...row }))
    const matches = filterDayNoteRows(rows, ' log 验收 ', dayNotePresetRange('thisMonth', newYear))
    const previews = ['WorkLog 验收', 'Log 验收完成']
    expect(matches.map(row => row.preview)).toEqual(order === 'oldest' ? previews : previews.reverse())
    expect(rows).toEqual(before)
  })
})

describe('每日备注按原文行数筛选', () => {
  it.each(['\n', '\r\n', '\r', '\u2028', '\u2029'])('预览相同时仍按原文中的 %j 区分单行和多行', separator => {
    const rows = getDayNoteRows([
      { ...local, text: '联调 验收' },
      { ...local, day: '2026-12-27', text: '联调' + separator + '验收' },
    ], [])
    expect(rows.map(row => row.preview)).toEqual(['联调 验收', '联调 验收'])
    expect(filterDayNoteRows(rows, '', null, 'single')).toEqual([rows[0]])
    expect(filterDayNoteRows(rows, '', null, 'multi')).toEqual([rows[1]])
  })

  it('全部行数沿用原列表，长单行和带内部空行的备注分开显示', () => {
    const rows = getDayNoteRows([
      { ...local, text: '甲'.repeat(200) },
      { ...local, day: '2026-12-27', text: '甲\n\n乙' },
    ], [])
    expect(filterDayNoteRows(rows, '')).toBe(rows)
    expect(filterDayNoteRows(rows, '　', null, 'all')).toBe(rows)
    expect(filterDayNoteRows(rows, '', null, 'single')).toEqual([rows[0]])
    expect(filterDayNoteRows(rows, '', null, 'multi')).toEqual([rows[1]])
  })

  it.each(['newest', 'oldest'] as const)('按 %s 取日期、关键词与行数的交集，含两端且不改原列表', order => {
    const range = { start: '2026-12-25', end: day }
    const rows = getDayNoteRows([
      { ...local, day: '2026-12-24', text: 'LOG\n验收' },
      { ...local, day: range.start, text: 'LOG\r\n验收' },
      { ...local, day: '2026-12-26', text: 'Log 验收' },
      { ...local, day: '2026-12-27', text: 'LOG\n复盘' },
      { ...local, day: range.end, text: 'Log\n\n验收完成' },
      { ...local, day: '2026-12-29', text: 'LOG\n验收' },
    ], [], order)
    const before = rows.map(row => ({ ...row }))
    const keyword = ' log 验收　'
    const all = filterDayNoteRows(rows, keyword, range)
    expect(filterDayNoteRows(rows, keyword, range, 'all')).toEqual(all)
    expect(all).toHaveLength(3)
    const single = filterDayNoteRows(rows, keyword, range, 'single')
    const multi = filterDayNoteRows(rows, keyword, range, 'multi')
    expect(single.map(row => row.dayKey)).toEqual(['2026-12-26'])
    expect(multi.map(row => row.dayKey)).toEqual(order === 'oldest' ? [range.start, day] : [day, range.start])
    expect(rows).toEqual(before)
  })

  it('空输入、仅有另一种行数或关键词无匹配时返回空列表', () => {
    const rows = getDayNoteRows([local], [])
    for (const filter of ['all', 'single', 'multi'] as const) {
      expect(filterDayNoteRows([], '', null, filter)).toEqual([])
    }
    expect(filterDayNoteRows(rows, '', null, 'multi')).toEqual([])
    expect(filterDayNoteRows(rows, '复盘', null, 'single')).toEqual([])
  })
})

describe('每日备注导出的筛选说明', () => {
  const rows = [{ dayKey: '2026-11-15', preview: '出差上海 WorkLog' }]
  const november = { start: '2026-11-01', end: '2026-11-30' }

  it.each([
    { range: november, query: ' \t　', expected: '范围：2026-11-01 ~ 2026-11-30' },
    { range: { start: '2026-11-15', end: '2026-11-15' }, query: '', expected: '范围：2026-11-15 ~ 2026-11-15' },
    { range: null, query: '　上海 ', expected: '查找：上海' },
    { range: null, query: '\t上海 WoRkLoG　', expected: '查找：上海 WoRkLoG' },
    { range: november, query: ' 上海 ', expected: '范围：2026-11-01 ~ 2026-11-30；查找：上海' },
  ])('两种格式都只在标题下增加一行「$expected」', ({ range, query, expected }) => {
    const markdown = dayNotesMarkdown(rows, { range, query })
    const plain = dayNotesPlainText(rows, { range, query })
    expect(markdown).toBe('# 每日备注\n' + expected + '\n\n- 2026-11-15 出差上海 WorkLog\n')
    expect(plain).toBe('每日备注\n' + expected + '\n\n2026-11-15 出差上海 WorkLog\n')
    expect(plain).not.toContain('#')
    expect(plain).not.toContain('- ')
    // 只传预览的旧调用没有原文，开启保留换行也应保留预览和筛选说明。
    const options = { range, query, preserveLineBreaks: true }
    expect(dayNotesMarkdown(rows, options)).toBe(markdown)
    expect(dayNotesPlainText(rows, options)).toBe(plain)
    expect(dayNotesMarkdown(rows, { range, query, lineFilter: 'all' })).toBe(markdown)
    expect(dayNotesPlainText(rows, { range, query, lineFilter: 'all' })).toBe(plain)
  })

  it.each(['', ' \t\n　'])('全部日期且查找为 %j 时保留原格式', query => {
    const filters = { range: null, query }
    expect(dayNotesMarkdown(rows, filters)).toBe('# 每日备注\n\n- 2026-11-15 出差上海 WorkLog\n')
    expect(dayNotesPlainText(rows, filters)).toBe('每日备注\n\n2026-11-15 出差上海 WorkLog\n')
    expect(dayNotesMarkdown(rows, { ...filters, lineFilter: 'all' })).toBe(dayNotesMarkdown(rows))
    expect(dayNotesPlainText(rows, { ...filters, lineFilter: 'all' })).toBe(dayNotesPlainText(rows))
  })

  it.each([
    { lineFilter: 'single', range: null, query: '', expected: '行数：单行' },
    { lineFilter: 'multi', range: null, query: '　', expected: '行数：多行' },
    { lineFilter: 'multi', range: november, query: '', expected: '范围：2026-11-01 ~ 2026-11-30；行数：多行' },
    { lineFilter: 'single', range: null, query: ' 上海 ', expected: '查找：上海；行数：单行' },
    { lineFilter: 'multi', range: november, query: ' 上海 ', expected: '范围：2026-11-01 ~ 2026-11-30；查找：上海；行数：多行' },
  ] as const)('两种格式都以行数结束筛选说明「$expected」', ({ lineFilter, range, query, expected }) => {
    const text = lineFilter === 'multi' ? '出差上海\nWorkLog' : '出差上海 WorkLog'
    const notes = getDayNoteRows([{ ...local, day: '2026-11-15', text }], [])
    const options = { lineFilter, range, query }
    expect(dayNotesMarkdown(notes, options)).toBe('# 每日备注\n' + expected + '\n\n- 2026-11-15 出差上海 WorkLog\n')
    expect(dayNotesPlainText(notes, options)).toBe('每日备注\n' + expected + '\n\n2026-11-15 出差上海 WorkLog\n')
  })

  it('保留换行和按备注分段只改变正文，行数说明仍在标题下方', () => {
    const notes = getDayNoteRows([
      { ...local, text: '计划\r\n\n验收' },
      { ...local, day: '2026-12-27', text: '计划\u2028复盘' },
    ], [])
    const header = '每日备注\n查找：计划；行数：多行\n\n'
    const options = { lineFilter: 'multi', query: '计划', preserveLineBreaks: true } as const
    expect(dayNotesMarkdown(notes, options)).toBe('# ' + header + '- 2026-12-28 计划\n  \n  验收\n- 2026-12-27 计划\n  复盘\n')
    expect(dayNotesPlainText(notes, options)).toBe(header + '2026-12-28 计划\n\n验收\n2026-12-27 计划\n复盘\n')
    const separated = { ...options, separateByNote: true }
    const body = '2026-12-28\n计划\n\n验收\n\n2026-12-27\n计划\n复盘\n'
    expect(dayNotesMarkdown(notes, separated)).toBe('# ' + header + body)
    expect(dayNotesPlainText(notes, separated)).toBe(header + body)
    for (const separateByNote of [false, true]) {
      const format = { preserveLineBreaks: true, separateByNote }
      expect(dayNotesMarkdown(notes, { ...format, lineFilter: 'all' })).toBe(dayNotesMarkdown(notes, format))
      expect(dayNotesPlainText(notes, { ...format, lineFilter: 'all' })).toBe(dayNotesPlainText(notes, format))
    }
  })

  it('空列表即使有范围和查找也不导出标题或说明', () => {
    const filters = { range: november, query: '北京' }
    expect(dayNotesMarkdown([], filters)).toBe('')
    expect(dayNotesPlainText([], filters)).toBe('')
    expect(dayNotesMarkdown([], { ...filters, lineFilter: 'multi' })).toBe('')
    expect(dayNotesPlainText([], { ...filters, lineFilter: 'single' })).toBe('')
  })
})

describe('每日备注导出保留换行', () => {
  const preserve = { preserveLineBreaks: true }
  const filters = { range: { start: '2026-12-25', end: day }, query: ' 发布 ' }
  const description = '范围：2026-12-25 ~ 2026-12-28；查找：发布'

  it('不传选项或明确关闭时，连续换行仍压成一个空格，有无筛选都沿用单行格式', () => {
    const rows = getDayNoteRows([{ ...local, text: '发布\r\n验收\n\n回归\r\u2028\u2029完成' }], [])
    for (const options of [undefined, { preserveLineBreaks: false }]) {
      expect(dayNotesMarkdown(rows, options)).toBe('# 每日备注\n\n- 2026-12-28 发布 验收 回归 完成\n')
      expect(dayNotesPlainText(rows, options)).toBe('每日备注\n\n2026-12-28 发布 验收 回归 完成\n')
    }
    for (const options of [filters, { ...filters, preserveLineBreaks: false }]) {
      expect(dayNotesMarkdown(rows, options)).toBe(`# 每日备注\n${description}\n\n- 2026-12-28 发布 验收 回归 完成\n`)
      expect(dayNotesPlainText(rows, options)).toBe(`每日备注\n${description}\n\n2026-12-28 发布 验收 回归 完成\n`)
    }
  })

  it('单行备注打开后仍保留原有空格，两种格式都与关闭时相同', () => {
    const rows = getDayNoteRows([{ ...local, text: '发布  完成' }], [])
    expect(dayNotesMarkdown(rows, preserve)).toBe(dayNotesMarkdown(rows))
    expect(dayNotesPlainText(rows, preserve)).toBe(dayNotesPlainText(rows))
  })

  it.each(['\n', '\r\n', '\r', '\u2028', '\u2029'])('每个 %j 换一行，只有 Markdown 缩进续行和空行', separator => {
    const text = ['发布', '验收', '', '回归'].join(separator)
    const rows = getDayNoteRows([{ ...local, text }], [])
    expect(dayNotesMarkdown(rows, preserve)).toBe('# 每日备注\n\n- 2026-12-28 发布\n  验收\n  \n  回归\n')
    expect(dayNotesPlainText(rows, preserve)).toBe('每日备注\n\n2026-12-28 发布\n验收\n\n回归\n')
  })

  it('混合换行保留连续空行和原有缩进，筛选说明只写一次，下一天从行首开始', () => {
    const rows = getDayNoteRows([
      { ...local, text: '发布  \r\n\n\u2028  验收\r\t回归\u2029完成' },
      { ...local, day: '2026-12-25', text: '发布计划' },
    ], [])
    const options = { ...filters, ...preserve }
    expect(dayNotesMarkdown(rows, options)).toBe(
      `# 每日备注\n${description}\n\n- 2026-12-28 发布  \n  \n  \n    验收\n  \t回归\n  完成\n- 2026-12-25 发布计划\n`,
    )
    expect(dayNotesPlainText(rows, options)).toBe(
      `每日备注\n${description}\n\n2026-12-28 发布  \n\n\n  验收\n\t回归\n完成\n2026-12-25 发布计划\n`,
    )
  })

  it('打开后空列表仍不导出标题和筛选说明', () => {
    const options = { ...filters, ...preserve }
    expect(dayNotesMarkdown([], options)).toBe('')
    expect(dayNotesPlainText([], options)).toBe('')
  })
})

describe('每日备注按备注分段导出', () => {
  const range = { start: '2026-12-25', end: day }
  const query = '  发布  '
  const rows = [
    { dayKey: day, preview: '发布 验收 回归', text: '发布\r\n验收\n\n回归' },
    { dayKey: '2026-12-25', preview: '发布计划', text: '发布计划' },
  ]

  it('省略分段选项和显式关闭都沿用原来的单行或保留换行格式', () => {
    for (const options of [
      undefined, { separateByNote: false }, { preserveLineBreaks: false },
      { preserveLineBreaks: false, separateByNote: false },
    ]) {
      expect(dayNotesMarkdown(rows, options)).toBe('# 每日备注\n\n- 2026-12-28 发布 验收 回归\n- 2026-12-25 发布计划\n')
      expect(dayNotesPlainText(rows, options)).toBe('每日备注\n\n2026-12-28 发布 验收 回归\n2026-12-25 发布计划\n')
    }
    for (const options of [{ preserveLineBreaks: true }, { preserveLineBreaks: true, separateByNote: false }]) {
      expect(dayNotesMarkdown(rows, options)).toBe('# 每日备注\n\n- 2026-12-28 发布\n  验收\n  \n  回归\n- 2026-12-25 发布计划\n')
      expect(dayNotesPlainText(rows, options)).toBe('每日备注\n\n2026-12-28 发布\n验收\n\n回归\n2026-12-25 发布计划\n')
    }
  })

  it.each([false, true])('保留换行为 %s 时都按传入顺序分段，保留原文空格和内部空行，只去掉段尾换行', preserveLineBreaks => {
    const mixed = [
      { dayKey: '2026-12-26', preview: '预览', text: '  开始  \r\n\t中间  一行 \r下一行\n\n\u2028末行  \u2029\r\n' },
      rows[1]!,
      { dayKey: day, preview: '预览', text: '发布\u2028验收\u2029回归\r\r\n\n' },
    ]
    const options = { separateByNote: true, preserveLineBreaks }
    const expected = '每日备注\n\n2026-12-26\n  开始  \n\t中间  一行 \n下一行\n\n\n末行  \n\n' +
      '2026-12-25\n发布计划\n\n2026-12-28\n发布\n验收\n回归\n'
    expect(dayNotesMarkdown(mixed, options)).toBe('# ' + expected)
    expect(dayNotesPlainText(mixed, options)).toBe(expected)
  })

  it('只有预览的旧行也能与带原文的行一起分段，末尾恰好一个换行', () => {
    const legacy = [rows[0]!, { dayKey: '2026-12-25', preview: '  发布  计划  ' }]
    const expected = '每日备注\n\n2026-12-28\n发布\n验收\n\n回归\n\n2026-12-25\n  发布  计划  \n'
    expect(dayNotesMarkdown(legacy, { separateByNote: true })).toBe('# ' + expected)
    expect(dayNotesPlainText(legacy, { separateByNote: true })).toBe(expected)
  })

  it.each([
    { filters: { range }, description: '范围：2026-12-25 ~ 2026-12-28' },
    { filters: { query }, description: '查找：发布' },
    { filters: { range, query }, description: '范围：2026-12-25 ~ 2026-12-28；查找：发布' },
  ])('分段时在标题下保留一行「$description」', ({ filters, description }) => {
    const options = { ...filters, separateByNote: true }
    const expected = '每日备注\n' + description + '\n\n2026-12-28\n发布\n验收\n\n回归\n\n2026-12-25\n发布计划\n'
    expect(dayNotesMarkdown(rows, options)).toBe('# ' + expected)
    expect(dayNotesPlainText(rows, options)).toBe(expected)
  })

  it('分段时空列表也不输出标题、说明或换行', () => {
    const options = { separateByNote: true, preserveLineBreaks: true, range, query }
    expect(dayNotesMarkdown([], options)).toBe('')
    expect(dayNotesPlainText([], options)).toBe('')
  })
})

describe('每日备注全文高亮', () => {
  it.each([
    { query: '甲', before: '', after: '\r\n\n乙\r\n丙' },
    { query: '乙', before: '甲\r\n\n', after: '\r\n丙' },
    { query: '丙', before: '甲\r\n\n乙\r\n', after: '' },
  ])('紧贴换行的「$query」不带入相邻换行，末尾不丢字', ({ query, before, after }) => {
    const note = { ...local, text: '甲\r\n\n乙\r\n丙' }
    const expected = [
      { text: before, match: false },
      { text: query, match: true },
      { text: after, match: false },
    ].filter(part => part.text)
    expect(splitDayNoteHighlight(note, query)).toEqual(expected)
    expect(singleLineNote(note)).toBe('甲 乙 丙')
    expect(splitDayNoteHighlight(note, query)).toEqual(expected)
  })

  it('跨换行的重叠命中在预览中合并，原文高亮延伸到末尾', () => {
    const text = 'aaaa\r\n\naaaa\n\naaaa'
    expect(splitDayNoteHighlight({ ...local, text: '前缀\r\n' + text }, 'aaaa aaaa')).toEqual([
      { text: '前缀\r\n', match: false },
      { text, match: true },
    ])
  })

  it('预览里同样的空格分别还原成换行和普通空格', () => {
    const note = Object.freeze({ ...local, text: '准备 API\r\n出差，Api 出差中' })
    expect(splitDayNoteHighlight(note, ' api 出差 ')).toEqual([
      { text: '准备 ', match: false },
      { text: 'API\r\n出差', match: true },
      { text: '，', match: false },
      { text: 'Api 出差', match: true },
      { text: '中', match: false },
    ])
  })

  it.each([
    { text: '准备 API 和 api', query: 'Api', matches: ['API', 'api'] },
    { text: '甲\n乙', query: '甲 乙', matches: ['甲\n乙'] },
    { text: '甲\r\n\n乙\u2028\u2029丙', query: '甲 乙 丙', matches: ['甲\r\n\n乙\u2028\u2029丙'] },
    { text: '🚀\r\n\nAPI\r\n🚀\n\nApi', query: '🚀 api', matches: ['🚀\r\n\nAPI', '🚀\n\nApi'] },
    { text: '前\r\n🚀İ\n\n后', query: '🚀i\u0307', matches: ['🚀İ'] },
    { text: '甲 \r\n乙', query: '甲 乙', matches: [] },
    { text: '原文\r\n不变', query: '', matches: [] },
    { text: '原文\n\n不变', query: '  ', matches: [] },
  ])('在 $text 中查找「$query」不改变原文', ({ text, query, matches }) => {
    const parts = splitDayNoteHighlight({ ...local, text }, query)
    expect(parts.map(part => part.text).join('')).toBe(text)
    expect(parts.filter(part => part.match).map(part => part.text)).toEqual(matches)
  })
})

describe('每日备注行数', () => {
  it('空字符串为 0 行', () => {
    expect(dayNoteLineCount('')).toBe(0)
  })

  it.each([
    { name: '单行', text: '完成联调', lines: 1 },
    { name: '只有空格和制表符', text: ' \t　', lines: 1 },
    { name: '其他控制字符不换行', text: '甲\v乙\f丙\u0085丁', lines: 1 },
    { name: 'LF', text: '甲\n乙', lines: 2 },
    { name: 'CRLF 只算一次', text: '甲\r\n乙', lines: 2 },
    { name: 'CR', text: '甲\r乙', lines: 2 },
    { name: 'U+2028', text: '甲\u2028乙', lines: 2 },
    { name: 'U+2029', text: '甲\u2029乙', lines: 2 },
    { name: '混合分隔符', text: '甲\r\n乙\r丙\n丁\u2028戊\u2029己', lines: 6 },
    { name: '连续内部空行', text: '甲\r\n\n\u2028乙', lines: 4 },
    { name: '开头换行', text: '\n甲', lines: 2 },
    { name: '末尾换行', text: '甲\n', lines: 2 },
    { name: '只有一个换行', text: '\r\n', lines: 2 },
  ])('$name 计为 $lines 行，与保留换行的备注段落一致', ({ text, lines }) => {
    const count = dayNoteLineCount(text)
    expect(count).toBe(lines)
    const paragraph = formatNoteParagraph({ ...local, text }, { preserveLineBreaks: true })
    expect(count).toBe(paragraph.split('\n').length)
  })
})

describe('每日备注全文展开条件', () => {
  it.each(['\n', '\r', '\r\n', '\u2028', '\u2029'])('短备注中间有 %j 就可展开', separator => {
    expect(canExpandDayNote('发布' + separator + '验收')).toBe(true)
  })

  it('短单行及纯空白不可展开，长单行可展开', () => {
    expect(canExpandDayNote('发布 验收')).toBe(false)
    expect(canExpandDayNote(' \t\n　')).toBe(false)
    expect(canExpandDayNote('A'.repeat(200))).toBe(true)
  })

  it.each(['字', '🚀'])('按 Unicode 码点计数，18 个「%s」不展开，第 19 个才展开', char => {
    const limit = char.repeat(18)
    expect(canExpandDayNote(limit)).toBe(false)
    expect(canExpandDayNote(limit + char)).toBe(true)
  })

  it('首尾空白和换行不计入判断，保留内部换行', () => {
    expect(canExpandDayNote('　\r\n' + '字'.repeat(18) + '\u2028\t')).toBe(false)
    expect(canExpandDayNote('　' + '字'.repeat(19) + '  ')).toBe(true)
    expect(canExpandDayNote('  发布\n验收　')).toBe(true)
  })
})

describe('每日备注总览', () => {
  function entry(id: string, createdAt: number): Entry {
    return { id, text: id, tags: ['开发'], createdAt, updatedAt: createdAt }
  }

  it('只保留每日最新的非空内容，同一时刻取第一条，不改动原文和输入顺序', () => {
    const notes = Object.freeze([
      Object.freeze({ ...local, text: '发布\r\n\n验收\u2028完成' }),
      { ...local, text: '同一时刻' },
      { ...local, text: '旧版', updatedAt: 1 },
      { ...local, day: '2026-12-29', text: ' \t\n　' },
      { ...local, day: '2026-12-27', text: '早期版本' },
      { day: '2026-12-27', text: '最新版本', updatedAt: 3 },
    ])
    const before = notes.map(note => ({ ...note }))
    expect(getDayNoteRows(notes, [])).toEqual([
      { dayKey: day, text: '发布\r\n\n验收\u2028完成', preview: '发布 验收 完成', count: null },
      { dayKey: '2026-12-27', text: '最新版本', preview: '最新版本', count: null },
    ])
    expect(notes).toEqual(before)
  })

  it('只在最新备注的单行预览中查找，忽略首尾空白和大小写，内部空格和标点按字面匹配', () => {
    const rows = getDayNoteRows([
      { ...local, text: '旧版 Beta', updatedAt: 1 },
      { ...local, text: '验收 WorkLog\r\n\nRC.1\u2028发布' },
      { ...local, day: '2026-12-27', text: 'LOG  RC.1' },
      { ...local, day: '2026-12-26', text: 'log 临时 rc.1' },
      { ...local, day: '2026-12-25', text: 'log RCX1' },
    ], [])
    expect(filterDayNoteRows(rows, ' \tLoG rC.1　')).toEqual([rows[0]])
    expect(filterDayNoteRows(rows, '1 发布')).toEqual([rows[0]])
    expect(filterDayNoteRows(rows, 'log  rc.1')).toEqual([rows[1]])
    for (const query of ['log\nrc', 'log 发布', 'Beta', day, '当前时间线无记录']) {
      expect(filterDayNoteRows(rows, query)).toEqual([])
    }
  })

  it.each(['newest', 'oldest'] as const)('过滤保留 %s 的日键顺序和条数，清空或全空白恢复全部', order => {
    const now = new Date(2026, 11, 28, 12).getTime()
    const rows = getDayNoteRows([
      { ...local, text: '联调' },
      { ...local, day: '2026-12-27', text: '发布' },
      { ...local, day: '2026-12-26', text: '前端联调' },
    ], groupByDay([entry('发布', now)], now), order)
    const before = rows.map(row => ({ ...row }))
    expect(filterDayNoteRows(rows, '联调')).toEqual([before[0], before[2]])
    expect(filterDayNoteRows(rows, '发布').map(row => row.dayKey)).toEqual(['2026-12-27'])
    for (const query of ['', ' \t\n　']) expect(filterDayNoteRows(rows, query)).toEqual(before)
    expect(rows).toEqual(before)
  })

  it('按本地午夜分组计数，排序只看日键，不跟随时间线顺序或更新时间', () => {
    const midnight = new Date(2027, 0, 1).getTime()
    const groups = groupByDay([
      entry('跨年前', midnight - 1), entry('跨年后', midnight), entry('继续', midnight + 1),
      entry('没有备注', new Date(2027, 0, 2).getTime()),
    ], midnight, 'oldest')
    const notes = [
      { day: '2026-12-31', text: '年末', updatedAt: midnight + 1 },
      { day: '2027-01-01', text: '元旦', updatedAt: midnight },
      local,
    ]
    const newest = [
      { dayKey: '2027-01-01', text: '元旦', preview: '元旦', count: 2 },
      { dayKey: '2026-12-31', text: '年末', preview: '年末', count: 1 },
      { dayKey: day, text: local.text, preview: local.text, count: null },
    ]
    expect(getDayNoteRows(notes, groups)).toEqual(newest)
    expect(getDayNoteRows(notes, groups, 'oldest')).toEqual([...newest].reverse())
    expect(groups.map(group => group.key)).toEqual(['2026-12-31', '2027-01-01', '2027-01-02'])
    expect(getDayNoteRows([], groups)).toEqual([])
  })

  it('复制单条只拼接日期、换行和原文，只有备注的日期也保留换行、空行和缩进', () => {
    const now = new Date(2026, 11, 28, 12).getTime()
    const rows = getDayNoteRows([
      { ...local, text: '发布\n验收' },
      { ...local, day: '2026-12-27', text: '计划\r\n\r\n  复盘' },
      { ...local, day: '2026-12-26', text: '出差' },
    ], groupByDay([entry('发布', now)], now))
    expect(rows.map(row => row.count)).toEqual([1, null, null])
    expect(rows.map(dayNoteRowPlainText)).toEqual([
      '2026-12-28\n发布\n验收',
      '2026-12-27\n计划\r\n\r\n  复盘',
      '2026-12-26\n出差',
    ])
  })

  it('默认从新到旧导出最新单行预览，包含只有备注的日期，不附加条数和提示', () => {
    const now = new Date(2026, 11, 28, 23, 55).getTime()
    const rows = Object.freeze(getDayNoteRows([
      { ...local, text: '旧版', updatedAt: 1 },
      { ...local, day: '2026-12-27', text: '只有备注\n#计划' },
      { ...local, text: '  发布\r\n\n验收\u2028完成\u2029复盘  ' },
    ], groupByDay([entry('发布', now)], now)))
    expect(rows.map(row => row.count)).toEqual([1, null])
    expect(dayNotesMarkdown(rows)).toBe(
      '# 每日备注\n\n- 2026-12-28 发布 验收 完成 复盘\n- 2026-12-27 只有备注 #计划\n',
    )
    expect(dayNotesPlainText(rows)).toBe(
      '每日备注\n\n2026-12-28 发布 验收 完成 复盘\n2026-12-27 只有备注 #计划\n',
    )
  })

  it('从早到晚查找后，两种格式都只按原顺序导出匹配的日期', () => {
    const rows = getDayNoteRows([
      { ...local, text: '联调\n验收' },
      { ...local, day: '2026-12-27', text: '未发布' },
      { ...local, day: '2026-12-26', text: '前端联调' },
    ], [], 'oldest')
    const matches = filterDayNoteRows(rows, ' 联调 ')
    expect(dayNotesMarkdown(matches)).toBe('# 每日备注\n\n- 2026-12-26 前端联调\n- 2026-12-28 联调 验收\n')
    expect(dayNotesPlainText(matches)).toBe('每日备注\n\n2026-12-26 前端联调\n2026-12-28 联调 验收\n')
  })

  it('查找无匹配时没有可导出的内容', () => {
    const rows = filterDayNoteRows(getDayNoteRows([local], []), '未命中')
    expect(rows).toEqual([])
    expect(dayNotesMarkdown(rows)).toBe('')
    expect(dayNotesPlainText(rows)).toBe('')
  })

  it('搜索、标签和日期筛选只影响可见条数，备注命中的空分组仍有跳转目标', () => {
    const now = new Date(2026, 11, 28, 12).getTime()
    const entries = [entry('联调', now), entry('评审', now)]
    const notes = [local, { day: '2026-12-27', text: '联调计划', updatedAt: now }]
    function rows(filters: SearchFilters) {
      const visible = applyFilters(entries, filters)
      const hits = matchingDayNotes(notes, filters)
      return getDayNoteRows(notes, groupByDay(visible, now, 'newest', hits.keys()))
    }
    const search = { query: '联调', tag: null }
    expect(rows(search)).toEqual([
      { dayKey: day, text: local.text, preview: local.text, count: 1 },
      { dayKey: '2026-12-27', text: '联调计划', preview: '联调计划', count: 0 },
    ])
    for (const filter of [{ tag: '会议' }, { dayKey: '2026-12-26' }, { query: '未命中' }]) {
      expect(rows({ ...search, ...filter })).toEqual([
        { dayKey: day, text: local.text, preview: local.text, count: null },
        { dayKey: '2026-12-27', text: '联调计划', preview: '联调计划', count: null },
      ])
    }
  })
})
