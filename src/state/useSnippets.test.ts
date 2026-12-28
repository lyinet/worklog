import { createElement, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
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

describe('useSnippets', () => {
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
