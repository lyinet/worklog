import { describe, expect, it, vi } from 'vitest'
import { DAY_NOTES_STORAGE_KEY, loadDayNotes, saveDayNotes, tryLoadDayNotes } from './dayNotes'

const note = { day: '2026-12-28', text: '出差\n发布', updatedAt: 42 }

function storageWith(raw: string | null) {
  return {
    getItem: vi.fn(() => raw),
    setItem: vi.fn((_key: string, value: string) => { raw = value }),
  }
}

describe('每日备注存储', () => {
  it('写入指定键，重新加载保留换行和更新时间，清除后仍为空', () => {
    const storage = storageWith(null)
    const extra = { ...note, extra: true }
    expect(saveDayNotes([extra], storage)).toBe(true)
    expect(storage.setItem).toHaveBeenCalledWith('worklog.dayNotes.v1', JSON.stringify([note]))
    expect(loadDayNotes(storage)).toEqual([note])
    expect(storage.getItem).toHaveBeenCalledWith(DAY_NOTES_STORAGE_KEY)
    expect(saveDayNotes([], storage)).toBe(true)
    expect(loadDayNotes(storage)).toEqual([])
  })

  it.each([null, '', '{', 'null', '{}', 'true'])('缺失或损坏的 %s 视为空', raw => {
    expect(loadDayNotes(storageWith(raw))).toEqual([])
  })

  it('同日只读最新备注，坏项逐条跳过', () => {
    const next = { ...note, day: '2026-12-29' }
    const raw = JSON.stringify([
      null, 1, [], {}, { ...note, day: '2026-02-30' },
      { ...note, text: '旧的', updatedAt: 1 }, { ...note, text: '  出差\n发布  ' },
      { ...note, day: '2026-12-30', text: 1 }, { ...note, day: '2026-12-30', text: ' \n' },
      { ...note, day: '2026-12-30', text: '长'.repeat(201) },
      { ...note, day: '2026-12-30', updatedAt: '1' }, next,
    ])
    expect(loadDayNotes(storageWith(raw))).toEqual([note, next])
    expect(loadDayNotes(storageWith('[{"day":"2026-12-30","text":"无穷","updatedAt":1e999}]'))).toEqual([])
  })

  it('存储不可用时读取为空，合并能区分读取失败，写入返回失败', () => {
    const fail = () => { throw new Error('存储不可用') }
    const storage = { getItem: fail, setItem: fail }
    expect(loadDayNotes(storage)).toEqual([])
    expect(tryLoadDayNotes(storage)).toBeNull()
    expect(saveDayNotes([note], storage)).toBe(false)
  })
})
