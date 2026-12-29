import { describe, expect, it } from 'vitest'
import { editEntry, snapshotEdit, toggleEntryPin, trackEditWrites, undoEditInEntries } from './entries'
import { mergeEntries } from './import'
import type { Entry } from './types'

const start = new Date(2026, 4, 6, 9, 12, 34, 567).getTime()
const later = new Date(2026, 4, 6, 11).getTime()
const tomorrow = new Date(2026, 4, 7, 8).getTime()
const original: Entry = {
  id: 'paper', text: '设计纸船 #BLUE\n试航 #湖畔', tags: ['blue', '湖畔'],
  createdAt: start, updatedAt: start + 10,
}

describe('编辑撤销快照', () => {
  it.each([
    ['只改文字', '新稿 #green', start],
    ['只改时间', original.text, later],
    ['只跨天', original.text, tomorrow],
    ['同时改文字和日期', '新稿 #green', tomorrow],
  ] as const)('%s 后恢复原文、派生标签和精确时间', (_, text, createdAt) => {
    const edited = editEntry(original, text, later, createdAt)
    const change = snapshotEdit(original, edited)
    const other = { ...edited, id: 'kite' }
    const result = undoEditInEntries([other, edited], change, tomorrow + 1)
    expect(result.writes).toStrictEqual([{
      ...original, tags: ['blue', '湖畔'], updatedAt: tomorrow + 1,
    }])
    expect(result.next).toStrictEqual([other, result.writes[0]])
    expect(result.next[0]).toBe(other)
    expect(edited.text).toBe(text.trim())
    expect(edited.createdAt).toBe(createdAt)
  })

  it('保留旧记录首尾空白，从原文重新提取标签', () => {
    const before = { ...original, text: '  原稿 #BLUE  ', tags: ['过期标签'] }
    const after = editEntry(before, '新稿', later)
    const { writes } = undoEditInEntries([after], snapshotEdit(before, after), tomorrow)
    expect(writes).toStrictEqual([{ ...before, tags: ['blue'], updatedAt: tomorrow }])
  })

  it('修剪后文字相同、时间不变时不创建快照', () => {
    expect(snapshotEdit(original, editEntry(original, '  ' + original.text + '  ', later, start))).toBeNull()
  })

  it.each([
    ['同一毫秒', start, later, later],
    ['时钟回拨', start, later, start - 1],
    ['改到未来', start, tomorrow, later],
    ['恢复未来时间', tomorrow, start, later],
  ] as const)('%s 时撤销比编辑和置顶版本都新，合并备份不会重放编辑', (_, beforeTime, afterTime, now) => {
    const before = { ...original, createdAt: beforeTime, updatedAt: beforeTime }
    const edited = editEntry(before, '放风筝', later, afterTime)
    const pinned = toggleEntryPin(edited, now)
    const change = trackEditWrites(snapshotEdit(before, edited)!, [pinned], [edited])
    const restored = undoEditInEntries([pinned], change, now).writes[0]!
    expect(restored.pinned).toBe(true)
    expect(restored.updatedAt).toBeGreaterThan(edited.updatedAt)
    expect(restored.updatedAt).toBeGreaterThan(pinned.updatedAt)
    expect(restored.updatedAt).toBeGreaterThanOrEqual(beforeTime)
    expect(mergeEntries([restored], [edited, pinned]).merged).toStrictEqual([restored])
    expect(mergeEntries([pinned], [restored]).merged).toStrictEqual([restored])
  })

  const edited = editEntry(original, '试飞 #kite', later)
  const change = snapshotEdit(original, edited)!

  it.each([
    ['正文', { text: '新路线' }],
    ['标签', { tags: ['新的标签'] }],
    ['时间', { createdAt: start + 1 }],
    ['版本', { updatedAt: later + 1 }],
    ['置顶来源不明', { pinned: true }],
    ['删除标记', { deleteAfter: 0 }],
  ] satisfies [string, Partial<Entry>][])('发现%s变化时不写回，即使其他字段相同', (_, patch) => {
    const all = [{ ...edited, ...patch }]
    const result = undoEditInEntries(all, change, tomorrow)
    expect(result.writes).toEqual([])
    expect(result.next).toBe(all)
  })

  it('只认可从预期版本写出的置顶，其他记录的写入不改变快照', () => {
    const pinned = toggleEntryPin(edited, later)
    expect(trackEditWrites(change, [{ ...pinned, id: 'kite' }])).toBe(change)
    expect(trackEditWrites(change, [pinned])).toBeNull()
    expect(trackEditWrites(change, [pinned], [original])).toBeNull()
    expect(trackEditWrites(change, [{ ...pinned, text: '替换' }], [edited])).toBeNull()
    expect(trackEditWrites(change, [pinned], [edited])?.expected).toStrictEqual(pinned)
  })
})
