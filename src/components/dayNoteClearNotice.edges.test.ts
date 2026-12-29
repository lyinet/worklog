import { expect, it, vi } from 'vitest'
import { restoreClearedDayNote } from '../domain/dayNotes'
import type { DayNote } from '../domain/types'
import { showDayNoteClearNotice } from './dayNoteClearNotice'

const source = { day: '2026-04-08', text: '画了一片叶子', updatedAt: 12 }

function notices() {
  const pending: { current: DayNote | null } = { current: null }
  const setNotice = vi.fn<Parameters<typeof showDayNoteClearNotice>[2]>()
  const restore = vi.fn((note: DayNote) => {
    const result = restoreClearedDayNote([], note)
    return 'error' in result ? result.error : null
  })
  function clear(note: DayNote) {
    const index = setNotice.mock.calls.length
    showDayNoteClearNotice(note, pending, setNotice, restore)
    const undo = setNotice.mock.calls[index]?.[0]?.undo
    if (!undo) throw new Error('未提供撤销操作')
    return undo
  }
  return { clear, setNotice, restore }
}

it('更新时间无效时保留错误原文，重复撤销不再恢复或替换提示', () => {
  const { clear, setNotice, restore } = notices()
  const undo = clear({ ...source, updatedAt: Number.NaN })
  undo()
  expect(setNotice).toHaveBeenLastCalledWith({ message: '更新时间无效。' })
  undo()
  expect(restore).toHaveBeenCalledOnce()
  expect(setNotice).toHaveBeenCalledTimes(2)
})

it('日期无效时保留领域校验原因，提示末尾不拼接空日期', () => {
  const { clear, setNotice } = notices()
  const invalid = { ...source, day: '' }
  const result = restoreClearedDayNote([], invalid)
  if (!('error' in result)) throw new Error('空日期应当无法恢复')
  const undo = clear(invalid)
  undo()
  expect(setNotice).toHaveBeenLastCalledWith({ message: result.error })
})

it('同日同内容再次清除时旧按钮失效，新按钮只恢复一次并移除提示', () => {
  const { clear, setNotice, restore } = notices()
  const previous = clear(source)
  const latest = { ...source }
  const current = clear(latest)
  previous()
  expect(restore).not.toHaveBeenCalled()
  expect(setNotice).toHaveBeenCalledTimes(2)
  current()
  current()
  expect(restore).toHaveBeenCalledOnce()
  expect(restore.mock.calls[0]?.[0]).toBe(latest)
  expect(setNotice).toHaveBeenCalledTimes(3)
  expect(setNotice).toHaveBeenLastCalledWith(null)
})
