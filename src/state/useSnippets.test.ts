import { createElement, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { SnippetMutationResult } from '../domain/snippets'
import type { SnippetStorage } from '../storage/snippets'
import { useSnippets, type UseSnippets } from './useSnippets'

function runAdd(storage: SnippetStorage) {
  let outcome: SnippetMutationResult | undefined
  let current: UseSnippets | undefined

  function Probe() {
    const snippets = useSnippets(storage)
    const [done, setDone] = useState(false)
    current = snippets
    if (!done) {
      outcome = snippets.add({ body: '测试片段' })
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
    const result = runAdd(storage)
    expect(result.outcome).toMatchObject({ ok: false, error: 'storage-failed' })
    expect(result.outcome?.snippets).toEqual([])
    expect(result.current.snippets).toEqual([])
  })
})
