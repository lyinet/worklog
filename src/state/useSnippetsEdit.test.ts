import { createElement, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { EditedSnippet, Snippet } from '../domain/snippets'
import { SNIPPETS_STORAGE_KEY, type SnippetStorage } from '../storage/snippets'
import { useSnippets, type UseSnippets } from './useSnippets'

const a = { id: 'a', label: '计划', body: '列出步骤', createdAt: 1, updatedAt: 2 }
const b = { id: 'b', label: '清单', body: '准备\n检查', createdAt: 3, updatedAt: 4 }
const c = { id: 'c', label: '总结', body: '记录结果', createdAt: 5, updatedAt: 6 }
const draft = { label: '复查', body: '重新检查' }
const saved = { ...b, ...draft, updatedAt: 10 }
const edit = { before: b, after: saved }

function memory(initial: Snippet[]) {
  let raw = JSON.stringify(initial)
  return {
    get raw() { return raw },
    set raw(value: string) { raw = value },
    getItem: vi.fn(() => raw),
    setItem: vi.fn((_key: string, value: string) => { raw = value }),
  }
}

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

describe('保存和撤销片段前重读最新列表', () => {
  it('两次操作之间允许移动目标，保留另一页对其他片段的增删、修改和排序', () => {
    const store = memory([a, b, c])
    const revised = { ...a, body: '调整步骤', updatedAt: 9 }
    const extra = { ...c, id: 'd', body: '补充说明' }
    const next = { ...extra, label: '补充', updatedAt: 11 }
    const added = { ...c, id: 'e', body: '待办' }
    let edited!: EditedSnippet
    run(store,
      api => {
        store.raw = JSON.stringify([b, extra, revised])
        const result = api.update(b.id, draft, api.snippets[1]!)
        expect(result.edited).toEqual({ before: b, after: { ...saved, updatedAt: expect.any(Number) } })
        edited = result.edited!
        expect(store.setItem).toHaveBeenCalledExactlyOnceWith(
          SNIPPETS_STORAGE_KEY, JSON.stringify([edited.after, extra, revised]),
        )
      },
      api => {
        expect(api.snippets).toEqual([edited.after, extra, revised])
        store.raw = JSON.stringify([added, next, edited.after])
        const restored = api.undoEdit(edited)
        expect(restored.snippet!.updatedAt).toBeGreaterThan(edited.after.updatedAt)
        expect(restored.snippets).toEqual([added, next, { ...b, updatedAt: restored.snippet!.updatedAt }])
      },
      api => {
        expect(api.snippets).toEqual([added, next, { ...b, updatedAt: expect.any(Number) }])
        expect(store.raw).toBe(JSON.stringify(api.snippets))
        expect(api.undoEdit(edited).error).toBe('undo-edit-conflict')
      },
    )
    expect(store.setItem).toHaveBeenCalledTimes(2)
  })

  it('只移动目标时，保存和撤销均按当前位置替换', () => {
    const store = memory([a, b, c])
    let edited!: EditedSnippet
    run(store,
      api => {
        store.raw = JSON.stringify([b, a, c])
        edited = api.update(b.id, draft, b).edited!
        expect(store.raw).toBe(JSON.stringify([edited.after, a, c]))
      },
      api => {
        store.raw = JSON.stringify([a, c, edited.after])
        expect(api.undoEdit(edited).ok).toBe(true)
      },
      api => {
        expect(api.snippets).toEqual([a, c, { ...b, updatedAt: expect.any(Number) }])
        expect(store.raw).toBe(JSON.stringify(api.snippets))
      },
    )
  })

  it('规范化后无变化仍刷新最新顺序，不写入也不生成撤销', () => {
    const store = memory([a, b])
    run(store, api => {
      store.raw = JSON.stringify([b, c, a])
      expect(api.update(b.id, { label: b.label + ' ', body: '\n' + b.body }, b)).toEqual({
        ok: true, snippet: b, snippets: [b, c, a],
      })
    }, api => expect(api.snippets).toEqual([b, c, a]))
    expect(store.setItem).not.toHaveBeenCalled()
  })

  it.each([
    { reason: '修改', latest: [c, saved] },
    { reason: '删除', latest: [c] },
  ])('目标被$reason 后原样保存也报告冲突并刷新列表', ({ latest }) => {
    const store = memory([a, b])
    run(store, api => {
      store.raw = JSON.stringify(latest)
      expect(api.update(b.id, b, b)).toEqual({ ok: false, error: 'edit-conflict', snippets: latest })
    }, api => expect(api.snippets).toEqual(latest))
    expect(store.setItem).not.toHaveBeenCalled()
    expect(store.raw).toBe(JSON.stringify(latest))
  })

  it.each([
    { reason: '目标已改', latest: [a, { ...saved, updatedAt: 11 }], error: 'undo-edit-conflict' },
    { reason: '目标已删', latest: [a], error: 'undo-edit-conflict' },
    { reason: '原正文重复', latest: [{ ...c, body: ' ' + b.body + '\n' }, saved], error: 'restore-duplicate' },
  ])('撤销时$reason 则保留原始存储并刷新列表', ({ latest, error }) => {
    const store = memory([saved])
    const current = latest.map(item => ({ ...item, body: item.body.trim() }))
    run(store, api => {
      store.raw = JSON.stringify(latest)
      expect(api.undoEdit(edit)).toEqual({ ok: false, error, snippets: current })
    }, api => expect(api.snippets).toEqual(current))
    expect(store.setItem).not.toHaveBeenCalled()
    expect(store.raw).toBe(JSON.stringify(latest))
  })
})

describe.each(['保存', '撤销'])('片段编辑%s失败和重试', action => {
  const saving = action === '保存'
  const before = saving ? b : saved
  const after = saving ? saved : b
  const mutate = (api: UseSnippets) => saving ? api.update(b.id, draft, b) : api.undoEdit(edit)

  it.each([
    { reason: '读取抛错', raw: null },
    { reason: 'JSON 损坏', raw: '[' },
    { reason: '无效时间', raw: JSON.stringify([before, { ...c, createdAt: null }]) },
    { reason: '重复 id', raw: JSON.stringify([before, { ...c, id: before.id }]) },
  ])('$reason 时不发布残缺数据，重试读取修复后的最新列表', ({ raw }) => {
    const store = memory([a, before])
    run(store,
      api => {
        if (raw === null) store.getItem.mockImplementationOnce(() => { throw new Error('读取失败') })
        else store.raw = raw
        expect(mutate(api)).toEqual({ ok: false, error: 'storage-read-failed', snippets: [a, before] })
        expect(store.raw).toBe(raw ?? JSON.stringify([a, before]))
        expect(store.setItem).not.toHaveBeenCalled()
      },
      api => {
        expect(api.snippets).toEqual([a, before])
        store.raw = JSON.stringify([before, c])
        expect(mutate(api).ok).toBe(true)
      },
      api => {
        expect(api.snippets).toEqual([{ ...after, updatedAt: expect.any(Number) }, c])
        expect(store.setItem).toHaveBeenCalledExactlyOnceWith(SNIPPETS_STORAGE_KEY, JSON.stringify(api.snippets))
      },
    )
  })

  it('写入失败只展示最新已存版本，重试后再发布修改', () => {
    const store = memory([a, before])
    store.setItem.mockImplementationOnce(() => { throw new Error('写入失败') })
    run(store,
      api => {
        store.raw = JSON.stringify([c, before])
        expect(mutate(api)).toEqual({ ok: false, error: 'storage-failed', snippets: [c, before] })
        expect(store.raw).toBe(JSON.stringify([c, before]))
      },
      api => {
        expect(api.snippets).toEqual([c, before])
        expect(mutate(api).ok).toBe(true)
      },
      api => {
        expect(api.snippets).toEqual([c, { ...after, updatedAt: expect.any(Number) }])
        expect(store.raw).toBe(JSON.stringify(api.snippets))
      },
    )
    expect(store.setItem).toHaveBeenCalledTimes(2)
  })
})
