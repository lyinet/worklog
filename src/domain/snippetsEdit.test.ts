import { describe, expect, it } from 'vitest'
import { MAX_SNIPPETS, mergeSnippets, undoSnippetEdit, updateSnippet } from './snippets'

const original = Object.freeze({
  id: 'a', label: '检查单', body: '准备材料\n\n  核对数量', createdAt: 10, updatedAt: 20,
})
const other = Object.freeze({ id: 'b', label: '计划', body: '列步骤', createdAt: 11, updatedAt: 12 })
const list = Object.freeze([other, original])
const draft = { label: '新清单', body: '整理\n  第一步\n\n第二步' }

describe('编辑片段和撤销修改', () => {
  it.each([
    { name: '只改名称', label: draft.label, body: original.body },
    { name: '只改多行正文', label: original.label, body: draft.body },
    { name: '同时改名称和正文', ...draft },
  ])('$name，保存规范化快照，撤销仅恢复目标的名称和正文', ({ label, body }) => {
    const input = Object.freeze({ label: ' ' + label, body: body + '\n' })
    const result = updateSnippet(list, original.id, input, { original, now: 30 })
    const after = { ...original, label, body, updatedAt: 30 }
    expect(result).toEqual({
      ok: true, snippet: after, snippets: [other, after], edited: { before: original, after },
    })
    const edit = Object.freeze(result.edited!)
    expect(edit.before).not.toBe(original)
    expect(edit.after).not.toBe(result.snippet)
    Object.freeze(edit.before)
    Object.freeze(edit.after)
    Object.freeze(result.snippet)
    const restored = undoSnippetEdit(Object.freeze(result.snippets), edit, { now: 40 })
    const expected = { ...original, updatedAt: 40 }
    expect(restored).toEqual({ ok: true, snippet: expected, snippets: [other, expected] })
    expect(restored.snippets[0]).toBe(other)
    expect(result.snippets).toEqual([other, after])
  })

  it.each([
    { name: '时钟相同', savedAt: 50, now: 50 },
    { name: '时钟回拨', savedAt: 50, now: 25 },
    { name: '保存时间在未来', savedAt: 4_000_000_000_000, now: 1_800_000_000_000 },
  ])('$name，撤销后双向合并旧备份都以恢复版本为准', ({ savedAt, now }) => {
    const saved = updateSnippet(list, original.id, draft, { original, now: savedAt })
    const restored = undoSnippetEdit(saved.snippets, saved.edited!, { now })
    expect(restored.snippet).toEqual({ ...original, updatedAt: savedAt + 1 })
    expect(mergeSnippets(restored.snippets, saved.snippets).merged).toEqual(restored.snippets)
    expect(mergeSnippets(saved.snippets, restored.snippets).merged).toEqual(restored.snippets)
  })

  it('时钟回拨后继续编辑，旧备份中的已撤销修改仍不能覆盖新内容', () => {
    const saved = updateSnippet(list, original.id, draft, { original, now: 100 })
    const restored = undoSnippetEdit(saved.snippets, saved.edited!, { now: 60 })
    const next = updateSnippet(restored.snippets, original.id, { body: '再次修改' }, {
      original: restored.snippet, now: 70,
    })
    expect(next.snippet!.updatedAt).toBeGreaterThan(restored.snippet!.updatedAt)
    expect(mergeSnippets(next.snippets, saved.snippets).merged).toEqual(next.snippets)
    expect(mergeSnippets(saved.snippets, next.snippets).merged).toEqual(next.snippets)
  })

  it('空名称回退到首行且正文只变了首尾空白，复用当前版本并省略撤销快照', () => {
    const current = { ...original, label: '准备材料' }
    const result = updateSnippet([current], current.id, { label: ' ', body: '\n' + current.body + ' ' }, {
      original: { ...current }, now: 90,
    })
    expect(result).toEqual({ ok: true, snippet: current, snippets: [current] })
    expect(result.snippets[0]).toBe(current)
  })

  it.each([
    { field: '名称', change: { label: '另一名称' } },
    { field: '正文', change: { body: '另一正文' } },
    { field: '创建时间', change: { createdAt: 15 } },
    { field: '更新时间', change: { updatedAt: 80 } },
  ])('仅$field 变化也优先于草稿校验和撤销时的正文查重', ({ change }) => {
    const latest = [{ ...original, ...change }, other]
    for (const input of [original, { body: ' ' }, { body: other.body }]) {
      expect(updateSnippet(latest, original.id, input, { original })).toEqual({
        ok: false, error: 'edit-conflict', snippets: latest,
      })
    }
    const { edited } = updateSnippet(list, original.id, draft, { original, now: 30 })
    const changed = [{ ...edited!.after, ...change }, { ...other, body: original.body }]
    expect(undoSnippetEdit(changed, edited!)).toEqual({
      ok: false, error: 'undo-edit-conflict', snippets: changed,
    })
  })

  it('目标已被同内容不同 id 的片段替代，不能保存或撤销', () => {
    const replaced = [{ ...original, id: 'c' }]
    expect(updateSnippet(replaced, original.id, draft, { original }).error).toBe('edit-conflict')
    const { edited } = updateSnippet(list, original.id, draft, { original, now: 30 })
    expect(undoSnippetEdit([{ ...edited!.after, id: 'c' }], edited!).error).toBe('undo-edit-conflict')
  })

  it('满 30 条时仍在目标的当前位置撤销，不增加条目', () => {
    const { edited } = updateSnippet(list, original.id, draft, { original, now: 30 })
    const others = Array.from({ length: MAX_SNIPPETS - 1 }, (_, i) => ({
      ...other, id: String(i), body: '正文' + i,
    }))
    const result = undoSnippetEdit([edited!.after, ...others], edited!, { now: 40 })
    expect(result.ok).toBe(true)
    expect(result.snippets).toEqual([{ ...original, updatedAt: 40 }, ...others])
  })
})
