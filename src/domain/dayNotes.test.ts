import { describe, expect, it } from 'vitest'
import { getDayNoteRows, mergeDayNotes, singleLineNote, storedDayNote, updateDayNote } from './dayNotes'
import { groupByDay } from './grouping'
import { applyFilters, matchingDayNotes, type SearchFilters } from './search'
import type { DayNote, Entry } from './types'

const day = '2026-12-28'
const local = { day, text: '出差', updatedAt: 2 }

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
      { dayKey: day, preview: '发布 验收 完成', count: null },
      { dayKey: '2026-12-27', preview: '最新版本', count: null },
    ])
    expect(notes).toEqual(before)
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
      { dayKey: '2027-01-01', preview: '元旦', count: 2 },
      { dayKey: '2026-12-31', preview: '年末', count: 1 },
      { dayKey: day, preview: local.text, count: null },
    ]
    expect(getDayNoteRows(notes, groups)).toEqual(newest)
    expect(getDayNoteRows(notes, groups, 'oldest')).toEqual([...newest].reverse())
    expect(groups.map(group => group.key)).toEqual(['2026-12-31', '2027-01-01', '2027-01-02'])
    expect(getDayNoteRows([], groups)).toEqual([])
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
      { dayKey: day, preview: local.text, count: 1 },
      { dayKey: '2026-12-27', preview: '联调计划', count: 0 },
    ])
    for (const filter of [{ tag: '会议' }, { dayKey: '2026-12-26' }, { query: '未命中' }]) {
      expect(rows({ ...search, ...filter })).toEqual([
        { dayKey: day, preview: local.text, count: null },
        { dayKey: '2026-12-27', preview: '联调计划', count: null },
      ])
    }
  })
})
