import { describe, expect, it } from 'vitest'
import { deleteSnippet, filterSnippets, restoreSnippet, type Snippet } from './snippets'

const first = Object.freeze({ id: 'a', label: '计划', body: '列出步骤', createdAt: 101, updatedAt: 103 })
const middle = Object.freeze({
  id: 'b', label: '检查单', body: 'Check\n\n  第一行\n第二行', createdAt: 201, updatedAt: 209,
})
const last = Object.freeze({ id: 'c', label: '总结', body: '记录结果', createdAt: 301, updatedAt: 307 })
const list = Object.freeze([first, middle, last])

describe('删除和恢复常用片段', () => {
  it.each([
    { position: '首项', index: 0, snippet: first, remaining: [middle, last] },
    { position: '中间项', index: 1, snippet: middle, remaining: [first, last] },
    { position: '末项', index: 2, snippet: last, remaining: [first, middle] },
  ])('$position 原位恢复，完整保留字段且不改动输入', ({ snippet, index, remaining }) => {
    const removed = deleteSnippet(list, snippet.id)
    expect(removed).toEqual({ ok: true, snippets: remaining, deleted: { snippet, index } })
    const current = Object.freeze(removed.snippets)
    const restored = restoreSnippet(current, removed.deleted!)
    expect(restored).toEqual({ ok: true, snippets: list, snippet })
    expect(restored.snippets).not.toBe(list)
    expect(current).toEqual(remaining)
  })

  it('查找只命中中间项，记录的仍是完整列表索引', () => {
    const matches = filterSnippets(list, ' check ')
    expect(matches).toEqual([middle])
    const removed = deleteSnippet(list, matches[0]!.id)
    expect(removed.deleted?.index).toBe(1)
    expect(restoreSnippet(removed.snippets, removed.deleted!).snippets).toEqual(list)
  })

  it('列表缩短到原索引之前时追加到末尾，不补回其他已删项', () => {
    const removed = deleteSnippet(list, last.id)
    expect(restoreSnippet([middle], removed.deleted!).snippets).toEqual([middle, last])
  })

  it('29 个时可恢复第 30 个，满额时保持现有列表', () => {
    const items: Snippet[] = Array.from({ length: 30 }, (_, i) => ({
      ...first, id: String(i), body: '内容' + i,
    }))
    const deleted = { snippet: middle, index: 0 }
    expect(restoreSnippet(items.slice(1), deleted).snippets).toEqual([middle, ...items.slice(1)])
    expect(restoreSnippet(Object.freeze(items), deleted)).toEqual({
      ok: false, error: 'restore-limit-reached', snippets: items,
    })
  })

  it.each([
    { field: 'id', other: { ...first, id: middle.id } },
    { field: '正文', other: { ...first, body: middle.body } },
  ])('$field 相同即拒绝恢复，不比较更新时间', ({ other }) => {
    expect(restoreSnippet([other], { snippet: middle, index: 0 })).toEqual({
      ok: false, error: 'restore-duplicate', snippets: [other],
    })
  })

  it.each([
    { field: '大小写', body: middle.body.toLowerCase() },
    { field: '首尾空白', body: ' ' + middle.body + ' ' },
  ])('直接比较已有正文时保留「$field」差别', ({ body }) => {
    const other = { ...first, body }
    expect(restoreSnippet([other], { snippet: middle, index: 1 }).snippets).toEqual([other, middle])
  })
})
