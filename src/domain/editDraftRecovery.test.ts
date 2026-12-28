import { describe, expect, it } from 'vitest'
import type { Entry } from './types'
import { decideEditDraftRecovery } from './editDraftRecovery'

const entry: Entry = {
  id: 'entry-1', text: '原文\r\n第二行', tags: [], createdAt: 1, updatedAt: 1,
}

describe('编辑草稿启动恢复判断', () => {
  it('缺少草稿时不处理', () => {
    expect(decideEditDraftRecovery(null, [entry])).toEqual({ kind: 'none' })
  })

  it.each([
    { entryId: 'missing', text: '修改' },
    { entryId: 'entry-1', text: '原文\n第二行' },
  ])('记录不存在或草稿已等于保存内容时删除草稿 %#', (draft) => {
    expect(decideEditDraftRecovery(draft, [entry])).toEqual({ kind: 'drop' })
  })

  it('记录可见且文本不同则恢复', () => {
    expect(decideEditDraftRecovery({ entryId: 'entry-1', text: '修改' }, [entry])).toEqual({
      kind: 'restore', entryId: 'entry-1', text: '修改',
    })
  })

  it('只改时间也恢复，时间改回原值后丢弃', () => {
    const draft = { entryId: entry.id, text: '原文\n第二行', createdAt: 100 }
    expect(decideEditDraftRecovery(draft, [entry])).toStrictEqual({ kind: 'restore', ...draft })
    expect(decideEditDraftRecovery({ ...draft, createdAt: entry.createdAt }, [entry]))
      .toEqual({ kind: 'drop' })
  })

  it('记录被筛选隐藏时保留草稿，不恢复界面', () => {
    expect(decideEditDraftRecovery(
      { entryId: 'entry-1', text: '修改' },
      [entry],
      new Set(),
    )).toEqual({ kind: 'none' })
  })

  it('墓碑记录直接删除草稿', () => {
    expect(decideEditDraftRecovery(
      { entryId: 'entry-1', text: '修改' },
      [{ ...entry, deleteAfter: 10 }],
    )).toEqual({ kind: 'drop' })
  })
})
