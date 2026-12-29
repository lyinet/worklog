import { createElement, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { Snippet } from '../domain/snippets'
import { SNIPPETS_STORAGE_KEY, type SnippetStorage } from '../storage/snippets'
import { useSnippets, type UseSnippets } from './useSnippets'

const source = { id: 'a', label: '清单', body: '检查', createdAt: 1, updatedAt: 2 }
const latest = { ...source, label: '新清单', body: '检查  材料\n\n  整理', updatedAt: 5 }
const other = { ...source, id: 'b', label: '记录', body: '记录结果' }
const extra = { ...source, id: 'c', label: '补充', body: '补充内容' }
const latestDraft = { ok: true, draft: { label: '新清单（副本）', body: latest.body } }

function memory(initial: Snippet[]) {
  let raw = JSON.stringify(initial)
  return {
    getItem: vi.fn((_key: string): string | null => raw),
    setItem: vi.fn((_key: string, value: string) => { raw = value }),
    otherTab(items: Snippet[]) { raw = JSON.stringify(items) },
    saved: () => JSON.parse(raw) as Snippet[],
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

describe('useSnippets.readCopyDraft', () => {
  it('按 id 重读其他页面移动和修改后的来源，重复预填不写入', () => {
    const store = memory([source, other])
    run(store, api => {
      const first = api.readCopyDraft(source.id)
      expect(first).toEqual({ ok: true, draft: { label: '清单（副本）', body: '检查' } })
      if (first.ok) first.draft.body = '未提交的修改'
      store.otherTab([other, latest])
      expect(api.readCopyDraft(source.id)).toEqual(latestDraft)
      expect(store.getItem).toHaveBeenLastCalledWith(SNIPPETS_STORAGE_KEY)
    })
    expect(store.saved()).toEqual([other, latest])
    expect(store.setItem).not.toHaveBeenCalled()
  })

  it.each([null, JSON.stringify([other])])('来源被删除时不使用内存中的旧片段（%s）', raw => {
    const store = memory([source])
    run(store, api => {
      store.getItem.mockReturnValueOnce(raw)
      expect(api.readCopyDraft(source.id)).toEqual({ ok: false, error: 'not-found' })
    })
    expect(store.setItem).not.toHaveBeenCalled()
  })

  it.each([
    { reason: '读取抛错', read: () => { throw new Error('无法读取') } },
    { reason: 'JSON 损坏', read: () => '{' },
    { reason: '顶层不是数组', read: () => '{}' },
    { reason: '来源有效但另有坏项', read: () => JSON.stringify([latest, { ...other, body: 1 }]) },
    { reason: '来源本身损坏', read: () => JSON.stringify([other, { ...latest, id: null }]) },
    { reason: '重复 id', read: () => JSON.stringify([source, latest]) },
  ])('$reason 时报告读取失败，存储恢复后可以重试', ({ read }) => {
    const store = memory([source])
    run(store, api => {
      store.getItem.mockImplementationOnce(read)
      expect(api.readCopyDraft(source.id)).toEqual({ ok: false, error: 'storage-read-failed' })
      store.otherTab([latest])
      expect(api.readCopyDraft(source.id)).toEqual(latestDraft)
    })
    expect(store.setItem).not.toHaveBeenCalled()
  })

  it('已满 30 个时仍可预填，修改正文后提交才报满额', () => {
    const items = Array.from({ length: 29 }, (_, i) => ({ ...other, id: String(i), body: '内容' + i }))
    const store = memory([...items, latest])
    run(store, api => {
      const result = api.readCopyDraft(source.id)
      expect(result).toEqual(latestDraft)
      if (!result.ok) throw new Error('未生成草稿')
      expect(api.add({ ...result.draft, body: '新内容' }).error).toBe('limit-reached')
    })
    expect(store.setItem).not.toHaveBeenCalled()
  })
})

describe('复制后的列表写入', () => {
  it('保存来源编辑时保留其他页面的新片段、顺序和修改', () => {
    const store = memory([source, other])
    const edited = { ...other, body: '已整理', updatedAt: 10 }
    run(store, api => {
      expect(api.readCopyDraft(source.id).ok).toBe(true)
      store.otherTab([extra, edited, source])
      expect(api.update(source.id, { label: '清单', body: '修订' }).ok).toBe(true)
    }, api => {
      expect(api.snippets).toEqual([extra, edited, { ...source, body: '修订', updatedAt: expect.any(Number) }])
      expect(store.saved()).toEqual(api.snippets)
    })
    expect(store.setItem).toHaveBeenCalledOnce()
  })

  it('保存来源编辑时不会重新创建已在另一页删除的片段', () => {
    const store = memory([source, other])
    run(store, api => {
      expect(api.readCopyDraft(source.id).ok).toBe(true)
      store.otherTab([other])
      expect(api.update(source.id, { body: '未保存的编辑' }).error).toBe('not-found')
    })
    expect(store.setItem).not.toHaveBeenCalled()
  })

  it('预填后移动片段不会把刚读到的新正文和新片段覆盖掉', () => {
    const store = memory([source, other])
    run(store, api => {
      store.otherTab([latest, other])
      expect(api.readCopyDraft(source.id)).toEqual(latestDraft)
      store.otherTab([extra, latest, other])
      expect(api.move(source.id, 'down').ok).toBe(true)
    }, api => {
      expect(api.snippets).toEqual([extra, other, latest])
      expect(store.saved()).toEqual(api.snippets)
    })
  })

  it.each(['保存', '移动'])('读取到残缺列表时阻止%s', action => {
    const store = memory([source, other])
    run(store, api => {
      store.getItem.mockReturnValueOnce(JSON.stringify([source, null]))
      const result = action === '保存'
        ? api.update(source.id, { body: '修订' })
        : api.move(source.id, 'down')
      expect(result).toEqual({ ok: false, error: 'storage-read-failed', snippets: [source, other] })
    })
    expect(store.setItem).not.toHaveBeenCalled()
  })
})
