import { describe, expect, it } from 'vitest'
import { mergeDayNotes, singleLineNote, storedDayNote, updateDayNote } from './dayNotes'
import type { DayNote } from './types'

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
