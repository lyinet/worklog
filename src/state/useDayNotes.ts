import { useMemo, useRef, useState } from 'react'
import { indexDayNotes, parseDayNoteCopyInput, updateDayNote } from '../domain/dayNotes'
import type { DayNote } from '../domain/types'
import { loadDayNotes, saveDayNotes, tryLoadDayNotes, type DayNoteStorage } from '../storage/dayNotes'

/** 时间线和备份共用会话里的备注，写入失败后不能用旧的持久化值覆盖。 */
export function useDayNotes() {
  const [state, setState] = useState(() => ({ notes: loadDayNotes(), unsaved: false }))
  const current = useRef(state)

  const actions = useMemo(() => {
    function publish(notes: DayNote[], unsaved: boolean) {
      current.current = { notes, unsaved }
      setState(current.current)
    }

    function read() {
      const { notes, unsaved } = current.current
      return unsaved ? notes : tryLoadDayNotes() ?? notes
    }

    function write(notes: DayNote[]) {
      publish(notes, !saveDayNotes(notes))
    }

    function save(day: string, text: string, expected: string | null): string | null | { existing: string }
    function save(day: string, text: string): string | null
    function save(day: string, text: string, expected?: string | null) {
      const notes = read()
      // 新增传 null，替换传用户确认的原文。另一页可能在确认期间写入同一天。
      if (expected !== undefined) {
        const existing = indexDayNotes(notes).get(day)?.text
        if (existing?.trim() && existing !== expected) {
          publish(notes, current.current.unsaved)
          return { existing }
        }
      }
      const result = updateDayNote(notes, day, text, Date.now())
      if ('error' in result) return result.error
      write(result.notes)
      return null
    }

    function readCopySource(day: string) {
      return read().find(note => note.day === day)?.text
    }

    function copy(sourceDay: string, day: string, text: string, expected: DayNote | null) {
      const input = parseDayNoteCopyInput(sourceDay, day, text)
      if ('error' in input) return input.error
      const notes = read()
      const existing = notes.find(note => note.day === day)
      // 确认期间只返回目标的最新版本。刷新整个列表可能让取消后要回到的编辑行消失。
      if (existing?.day !== expected?.day || existing?.text !== expected?.text ||
        existing?.updatedAt !== expected?.updatedAt) {
        return existing ? { existing } : '目标备注已删除，请重新保存。'
      }
      const result = updateDayNote(notes, day, input.text, Date.now())
      if ('error' in result) return result.error
      write(result.notes)
      return null
    }

    function restore(snapshot: readonly DayNote[]) {
      const notes = read()
      const existing = new Set(notes.map(note => note.day))
      const missing = snapshot.filter(note => !existing.has(note.day))
      if (missing.length) write([...notes, ...missing])
      else publish(notes, current.current.unsaved)
    }

    // 导入合并和撤回也要看到尚未写入的编辑。仅在实际写回成功后取消会话回退。
    const backupStorage: DayNoteStorage = {
      getItem(key) {
        const { notes, unsaved } = current.current
        return unsaved ? JSON.stringify(notes) : globalThis.localStorage.getItem(key)
      },
      setItem(key, value) {
        globalThis.localStorage.setItem(key, value)
      },
    }

    function syncAfterBackup(saved?: DayNote[]) {
      if (saved) publish(saved, false)
      else if (!current.current.unsaved) {
        const notes = tryLoadDayNotes()
        if (notes) publish(notes, false)
      }
    }

    return { read, save, readCopySource, copy, write, restore, backupStorage, syncAfterBackup }
  }, [])

  return { ...state, actions }
}
