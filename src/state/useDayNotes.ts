import { useMemo, useRef, useState } from 'react'
import { indexDayNotes, parseDayNoteCopyInput, restoreClearedDayNote, updateDayNote } from '../domain/dayNotes'
import type { DayNote } from '../domain/types'
import { loadDayNotes, saveDayNotes, tryLoadDayNotes, type DayNoteStorage } from '../storage/dayNotes'

/** 时间线和备份共用会话里的备注，写入失败后不能用旧的持久化值覆盖。 */
export function useDayNotes() {
  const [state, setState] = useState(() => ({ notes: loadDayNotes(), unsaved: false }))
  const current = useRef(state)

  const actions = useMemo(() => {
    // 单日写入失败时记住该日第一次改动前的值，区分未落盘的清除和另一页的新备注。
    const pendingDays = new Map<string, DayNote | undefined>()
    let mergeOnRetry = false

    function publish(notes: DayNote[], unsaved: boolean) {
      if (!unsaved) {
        pendingDays.clear()
        mergeOnRetry = false
      }
      current.current = { notes, unsaved }
      setState(current.current)
    }

    function read(mode: 'normal' | 'clear' = 'normal') {
      const { notes, unsaved } = current.current
      if (!unsaved) return tryLoadDayNotes() ?? notes
      if (!pendingDays.size || (mode === 'normal' && !mergeOnRetry)) return notes
      const latest = tryLoadDayNotes()
      if (!latest) return notes

      // 清除、撤销和失败后的重试只沿用改动过的日期，其他日期跟随本机最新值。
      const merged = indexDayNotes(latest)
      const session = indexDayNotes(notes)
      for (const [day, before] of pendingDays) {
        const note = session.get(day)
        const saved = merged.get(day)
        if (note) merged.set(day, note)
        else if (saved?.text === before?.text && saved?.updatedAt === before?.updatedAt) merged.delete(day)
      }
      return [...merged.values()]
    }

    // 合并后重新出现的日期来自另一页。采纳它时取消待写入的清除，
    // 否则下次读取会把这个版本当成本页尚未写入的编辑。
    function discardSupersededClears(merged: readonly DayNote[]) {
      const session = indexDayNotes(current.current.notes)
      for (const { day } of merged) {
        if (!session.has(day)) pendingDays.delete(day)
      }
    }

    function refresh(notes: DayNote[]) {
      if (!pendingDays.size) return publish(notes, current.current.unsaved)
      discardSupersededClears(notes)
      publish(notes, pendingDays.size > 0)
    }

    function write(notes: DayNote[], change?: { day: string; before: readonly DayNote[]; mergeOnRetry?: boolean }) {
      const unsaved = !saveDayNotes(notes)
      if (unsaved && !change) {
        // 整批写入失败仍以完整会话为准。
        pendingDays.clear()
        mergeOnRetry = false
      } else if (unsaved && change && (!current.current.unsaved || pendingDays.size)) {
        if (pendingDays.size) discardSupersededClears(change.before)
        if (!pendingDays.has(change.day)) {
          pendingDays.set(change.day, change.before.find(note => note.day === change.day))
        }
        if (change.mergeOnRetry) mergeOnRetry = true
      }
      publish(notes, unsaved)
    }

    function save(day: string, text: string, expected: string | null): string | null | { existing: string }
    function save(day: string, text: string): string | null
    function save(day: string, text: string, expected?: string | null) {
      const notes = read()
      // 新增传 null，替换传用户确认的原文。另一页可能在确认期间写入同一天。
      if (expected !== undefined) {
        const existing = indexDayNotes(notes).get(day)?.text
        if (existing?.trim() && existing !== expected) {
          refresh(notes)
          return { existing }
        }
      }
      const result = updateDayNote(notes, day, text, Date.now())
      if ('error' in result) return result.error
      write(result.notes, { day, before: notes })
      return null
    }

    function clear(day: string) {
      const notes = read('clear')
      const cleared = notes.find(note => note.day === day)
      if (!cleared) {
        refresh(notes)
        return null
      }
      write(notes.filter(note => note.day !== day), { day, before: notes, mergeOnRetry: true })
      return cleared
    }

    function undoClear(cleared: DayNote) {
      const notes = read('clear')
      const result = restoreClearedDayNote(notes, cleared)
      if ('error' in result) {
        refresh(notes)
        return result.error
      }
      write(result.notes, { day: cleared.day, before: notes, mergeOnRetry: true })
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
      write(result.notes, { day, before: notes })
      return null
    }

    function restore(snapshot: readonly DayNote[]) {
      const notes = read()
      const existing = new Set(notes.map(note => note.day))
      const missing = snapshot.filter(note => !existing.has(note.day))
      if (missing.length) write([...notes, ...missing])
      else refresh(notes)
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

    return { read, save, clear, undoClear, readCopySource, copy, write, restore, backupStorage, syncAfterBackup }
  }, [])

  return { ...state, actions }
}
