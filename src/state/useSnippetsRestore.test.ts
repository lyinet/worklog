import { createElement, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { DeletedSnippet, Snippet } from '../domain/snippets'
import { SNIPPETS_STORAGE_KEY, type SnippetStorage } from '../storage/snippets'
import { useSnippets, type UseSnippets } from './useSnippets'

const a = { id: 'a', label: '计划', body: '列出步骤', createdAt: 1, updatedAt: 2 }
const b = { id: 'b', label: '检查', body: '校对\n复查', createdAt: 3, updatedAt: 4 }
const c = { id: 'c', label: '总结', body: '记录结果', createdAt: 5, updatedAt: 6 }
const full = Array.from({ length: 30 }, (_, i) => ({ ...c, id: String(i), body: '内容' + i }))

function memory(initial: Snippet[]) {
  let raw = JSON.stringify(initial)
  return {
    get raw() { return raw },
    set raw(value: string) { raw = value },
    getItem: vi.fn(() => raw),
    setItem: vi.fn((_key: string, value: string) => { raw = value }),
  }
}

// 每步都读取上一步触发重渲染后的列表，允许在操作之间模拟其他页面写入。
function run(storage: SnippetStorage, ...steps: ((api: UseSnippets) => void)[]) {
  function Probe() {
    const api = useSnippets(storage)
    const [index, setIndex] = useState(0)
    const step = steps[index]
    if (step) {
      step(api)
      setIndex(index + 1)
    }
    return null
  }
  renderToStaticMarkup(createElement(Probe))
}

describe('片段删除和恢复前重读', () => {
  it('保存最新版本和索引，两次操作均保留另一页的新增、编辑和移动', () => {
    const store = memory([a, b, c])
    const latest = { ...b, label: '新清单', body: '第一行\n\n  第二行', updatedAt: 17 }
    const editedA = { ...a, body: '调整步骤', updatedAt: 18 }
    const editedC = { ...c, body: '补充结果', updatedAt: 19 }
    const d = { ...a, id: 'd', body: '新内容' }
    const e = { ...a, id: 'e', body: '再添一项' }
    let deleted!: DeletedSnippet
    run(store,
      api => {
        store.raw = JSON.stringify([c, d, latest, editedA])
        const result = api.remove(b.id)
        expect(result.deleted).toEqual({ snippet: latest, index: 2 })
        deleted = result.deleted!
        expect(store.setItem).toHaveBeenCalledExactlyOnceWith(
          SNIPPETS_STORAGE_KEY, JSON.stringify([c, d, editedA]),
        )
      },
      api => {
        expect(api.snippets).toEqual([c, d, editedA])
        store.raw = JSON.stringify([editedA, e, d, editedC])
        expect(api.restore(deleted)).toEqual({
          ok: true, snippet: latest, snippets: [editedA, e, latest, d, editedC],
        })
      },
      api => {
        expect(api.snippets).toEqual([editedA, e, latest, d, editedC])
        expect(store.raw).toBe(JSON.stringify(api.snippets))
        expect(store.setItem).toHaveBeenCalledTimes(2)
      },
    )
  })

  it('另一页已删除目标时刷新列表，不写回也不生成撤销信息', () => {
    const store = memory([a, b])
    run(store,
      api => {
        store.raw = JSON.stringify([c, a])
        expect(api.remove(b.id)).toEqual({ ok: false, snippets: [c, a], error: 'not-found' })
      },
      api => expect(api.snippets).toEqual([c, a]),
    )
    expect(store.setItem).not.toHaveBeenCalled()
  })

  it.each([
    { reason: '满额', raw: full, current: full, error: 'restore-limit-reached' },
    { reason: '同 id', raw: [{ ...c, id: b.id }], current: [{ ...c, id: b.id }], error: 'restore-duplicate' },
    { reason: '同正文', raw: [{ ...c, body: b.body }], current: [{ ...c, body: b.body }], error: 'restore-duplicate' },
    {
      reason: '去除首尾空白后同正文', raw: [{ ...c, body: ' \n' + b.body + '\t ' }],
      current: [{ ...c, body: b.body }], error: 'restore-duplicate',
    },
  ])('恢复遇到「$reason」时显示最新列表，原始存储保持不变', ({ raw, current, error }) => {
    const store = memory([a])
    run(store,
      api => {
        store.raw = JSON.stringify(raw)
        expect(api.restore({ snippet: b, index: 1 })).toEqual({ ok: false, snippets: current, error })
      },
      api => expect(api.snippets).toEqual(current),
    )
    expect(store.setItem).not.toHaveBeenCalled()
    expect(store.raw).toBe(JSON.stringify(raw))
  })

  it('另一页腾出一个位置后恢复至 30 个，重复请求不再写入', () => {
    const store = memory(full)
    const deleted = { snippet: b, index: 29 }
    run(store,
      api => {
        store.raw = JSON.stringify(full.slice(1))
        expect(api.restore(deleted).ok).toBe(true)
      },
      api => {
        expect(api.snippets).toEqual([...full.slice(1), b])
        expect(api.restore(deleted).ok).toBe(false)
      },
    )
    expect(store.setItem).toHaveBeenCalledExactlyOnceWith(
      SNIPPETS_STORAGE_KEY, JSON.stringify([...full.slice(1), b]),
    )
  })
})

describe.each(['删除', '恢复'])('片段%s失败和重试', (action) => {
  const removing = action === '删除'
  const before = removing ? [a, b] : [a]
  const after = removing ? [a] : [a, b]
  const mutate = (api: UseSnippets) => removing ? api.remove(b.id) : api.restore({ snippet: b, index: 1 })

  it.each([
    { reason: '读取抛错', raw: null },
    { reason: 'JSON 损坏', raw: '{bad' },
    { reason: '顶层非数组', raw: '{}' },
    { reason: '混入无效项', raw: JSON.stringify([...before, { ...c, updatedAt: null }]) },
    { reason: '重复 id', raw: JSON.stringify([...before, { ...c, id: a.id }]) },
    { reason: '解析后正文重复', raw: JSON.stringify([...before, { ...c, body: ' ' + a.body }]) },
    { reason: '超出存储上限', raw: JSON.stringify([...full, b]) },
  ])('$reason 时不写入或发布残缺列表，修复后能重试', ({ raw }) => {
    const store = memory(before)
    const valid = store.raw
    run(store,
      api => {
        if (raw === null) store.getItem.mockImplementationOnce(() => { throw new Error('读取失败') })
        else store.raw = raw
        expect(mutate(api)).toEqual({ ok: false, error: 'storage-read-failed', snippets: before })
        expect(store.raw).toBe(raw ?? valid)
        expect(store.setItem).not.toHaveBeenCalled()
      },
      api => {
        expect(api.snippets).toEqual(before)
        store.raw = valid
        expect(mutate(api).ok).toBe(true)
      },
      api => expect(api.snippets).toEqual(after),
    )
    expect(store.setItem).toHaveBeenCalledExactlyOnceWith(SNIPPETS_STORAGE_KEY, JSON.stringify(after))
  })

  it('写入抛错时只展示已保存的列表，重试成功后再更新', () => {
    const store = memory(before)
    store.setItem.mockImplementationOnce(() => { throw new Error('存储已满') })
    run(store,
      api => {
        expect(mutate(api)).toEqual({ ok: false, error: 'storage-failed', snippets: before })
        expect(store.raw).toBe(JSON.stringify(before))
      },
      api => {
        expect(api.snippets).toEqual(before)
        expect(mutate(api).ok).toBe(true)
      },
      api => expect(api.snippets).toEqual(after),
    )
    expect(store.raw).toBe(JSON.stringify(after))
    expect(store.setItem).toHaveBeenCalledTimes(2)
  })
})
