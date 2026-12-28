import { createElement, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { SnippetMutationResult } from '../domain/snippets'
import { loadSnippets, type SnippetStorage } from '../storage/snippets'
import { useSnippets, type UseSnippets } from './useSnippets'

function runMutation(storage: SnippetStorage, mutate: (api: UseSnippets) => SnippetMutationResult) {
  let outcome: SnippetMutationResult | undefined
  let current: UseSnippets | undefined

  function Probe() {
    const snippets = useSnippets(storage)
    const [done, setDone] = useState(false)
    current = snippets
    if (!done) {
      outcome = mutate(snippets)
      setDone(true)
    }
    return null
  }

  renderToStaticMarkup(createElement(Probe))
  return { outcome, current: current! }
}

function renderAfterReload(storage: SnippetStorage) {
  function Probe() {
    const { snippets, reload } = useSnippets(storage)
    const [done, setDone] = useState(false)
    if (!done) {
      reload()
      setDone(true)
    }
    return snippets.map((snippet) => snippet.label).join()
  }
  return renderToStaticMarkup(createElement(Probe))
}

describe('useSnippets', () => {
  it('导入后重新读取已保存的片段，刷新内存时不重复写入', () => {
    const imported = { id: 's', label: '站会', body: '进度', createdAt: 1, updatedAt: 2 }
    const storage = {
      getItem: vi.fn().mockReturnValueOnce(null).mockReturnValue(JSON.stringify([imported])),
      setItem: vi.fn(),
    }
    expect(renderAfterReload(storage)).toBe('站会')
    expect(storage.setItem).not.toHaveBeenCalled()
  })

  it.each([
    { name: '读取抛错', read: () => { throw new Error('读取失败') } },
    { name: 'JSON 损坏', read: () => '{bad' },
    { name: '顶层不是数组', read: () => '{}' },
  ])('reload 遇到$name时保留内存里的片段', ({ read }) => {
    const local = { id: 'a', label: '本机', body: '内容', createdAt: 1, updatedAt: 2 }
    const storage = {
      getItem: vi.fn(read).mockReturnValueOnce(JSON.stringify([local])),
      setItem: vi.fn(),
    }
    expect(renderAfterReload(storage)).toBe('本机')
    expect(storage.getItem).toHaveBeenCalledTimes(2)
    expect(storage.setItem).not.toHaveBeenCalled()
  })

  it('写入失败返回 storage-failed，内存状态保持不变', () => {
    const storage: SnippetStorage = {
      getItem: () => null,
      setItem: () => { throw new Error('配额超限') },
    }
    const result = runMutation(storage, ({ add }) => add({ body: '测试片段' }))
    expect(result.outcome).toMatchObject({ ok: false, error: 'storage-failed' })
    expect(result.outcome?.snippets).toEqual([])
    expect(result.current.snippets).toEqual([])
  })
})

describe('useSnippets.move', () => {
  const a = { id: 'a', label: '站会', body: '进度', createdAt: 1, updatedAt: 1 }
  const b = { id: 'b', label: '计划', body: '明天', createdAt: 2, updatedAt: 2 }
  const c = { id: 'c', label: '总结', body: '今天', createdAt: 3, updatedAt: 3 }

  it('连续移动基于最新顺序，重新挂载后从原存储键读取手动顺序', () => {
    const values = new Map([['worklog.snippets.v1', JSON.stringify([a, b, c])]])
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: vi.fn((key: string, value: string) => { values.set(key, value) }),
    }
    const { current } = runMutation(storage, ({ move }) => {
      move('c', 'up')
      return move('c', 'up')
    })
    expect(storage.setItem).toHaveBeenLastCalledWith('worklog.snippets.v1', JSON.stringify([c, a, b]))
    expect(current.snippets).toEqual([c, a, b])
    expect(loadSnippets(storage)).toEqual([c, a, b])

    function FreshMount() {
      return useSnippets(storage).snippets.map((item) => item.id).join(',')
    }
    expect(renderToStaticMarkup(createElement(FreshMount))).toBe('c,a,b')
    expect(storage.setItem).toHaveBeenCalledTimes(2)
  })

  it('越界和未知 id 不写存储也不报错', () => {
    const storage = { getItem: () => JSON.stringify([a, b]), setItem: vi.fn() }
    const unchanged = { ok: true, snippets: [a, b] }
    const { outcome, current } = runMutation(storage, ({ move }) => {
      expect(move('a', 'up')).toEqual(unchanged)
      expect(move('b', 'down')).toEqual(unchanged)
      return move('missing', 'down')
    })
    expect(outcome).toEqual(unchanged)
    expect(current.snippets).toEqual([a, b])
    expect(storage.setItem).not.toHaveBeenCalled()
  })

  it('移动写入失败时返回 storage-failed，内存和存储保持原顺序', () => {
    const storage = {
      getItem: () => JSON.stringify([a, b]),
      setItem: () => { throw new Error('配额超限') },
    }
    const { outcome, current } = runMutation(storage, ({ move }) => move('a', 'down'))
    expect(outcome).toEqual({ ok: false, error: 'storage-failed', snippets: [a, b] })
    expect(current.snippets).toEqual([a, b])
    expect(loadSnippets(storage)).toEqual([a, b])
  })
})
