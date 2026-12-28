import { createElement, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { FilterPreset } from '../domain/filterPresets'
import { type SearchFilters } from '../domain/search'
import { FILTER_PRESETS_STORAGE_KEY, loadFilterPresets, type FilterPresetStorage } from '../storage/filterPresets'
import { useFilterPresets, type UseFilterPresets } from './useFilterPresets'

const activeFilter: SearchFilters = { query: '联调', tag: null }

function rawPreset(id: string, name: string): FilterPreset {
  return { id, name, filter: { query: id, tag: null } }
}

function memoryStorage(initial: readonly FilterPreset[]) {
  const values = new Map([[FILTER_PRESETS_STORAGE_KEY, JSON.stringify(initial)]])
  const setItem = vi.fn((key: string, value: string) => values.set(key, value))
  const storage: FilterPresetStorage = {
    getItem: (key) => values.get(key) ?? null,
    setItem,
  }
  return { storage, values, setItem }
}

function runMutation(
  storage: FilterPresetStorage,
  mutate: (api: UseFilterPresets) => ReturnType<UseFilterPresets['create']>,
) {
  let outcome: ReturnType<UseFilterPresets['create']> | undefined
  let current: UseFilterPresets | undefined

  function Probe() {
    const presets = useFilterPresets(storage)
    const [done, setDone] = useState(false)
    current = presets
    if (!done) {
      outcome = mutate(presets)
      setDone(true)
    }
    return null
  }

  renderToStaticMarkup(createElement(Probe))
  return { outcome, current: current! }
}

function renderAfterReload(storage: FilterPresetStorage) {
  function Probe() {
    const { presets, reload } = useFilterPresets(storage)
    const [done, setDone] = useState(false)
    if (!done) {
      reload()
      setDone(true)
    }
    return presets.map((preset) => preset.name).join()
  }
  return renderToStaticMarkup(createElement(Probe))
}

describe('useFilterPresets', () => {
  it('保存后写入 localStorage 形状，重新加载能读回', () => {
    const values = new Map<string, string>()
    const storage: FilterPresetStorage = {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => { values.set(key, value) },
    }
    const result = runMutation(storage, ({ create }) => create('联调', activeFilter))
    expect(result.outcome?.ok).toBe(true)
    expect(values.get(FILTER_PRESETS_STORAGE_KEY)).toMatch(/"name":"联调"/)
    expect(renderAfterReload(storage)).toBe('联调')
    expect(loadFilterPresets(storage)).toHaveLength(1)
  })

  it('已有今年预设时可另存去年，从本地存储读回后保留两个时间范围', () => {
    const { storage } = memoryStorage([
      { id: 'this-year', name: '今年', filter: { query: '', tag: null, dateRange: 'thisYear' } },
    ])
    const result = runMutation(storage, ({ create }) => create('去年', {
      query: '', tag: null, dateRange: 'lastYear',
    }))
    expect(result.outcome?.ok).toBe(true)
    expect(loadFilterPresets(storage).map(({ filter }) => filter.dateRange)).toEqual(['thisYear', 'lastYear'])
  })

  it.each([
    ['非法 JSON', '{bad'],
    ['顶层不是数组', '{}'],
  ])('%s 当作空列表且不覆盖原内容', (_name, raw) => {
    const storage = { getItem: vi.fn(() => raw), setItem: vi.fn() }
    function Probe() {
      return String(useFilterPresets(storage).presets.length)
    }
    expect(renderToStaticMarkup(createElement(Probe))).toBe('0')
    expect(storage.setItem).not.toHaveBeenCalled()
    expect(storage.getItem()).toBe(raw)
  })

  it('读取抛错或 storage 不可用时返回空列表', () => {
    const throwing = { getItem: () => { throw new Error('读取失败') }, setItem: vi.fn() }
    function ThrowingProbe() {
      return String(useFilterPresets(throwing).presets.length)
    }
    expect(renderToStaticMarkup(createElement(ThrowingProbe))).toBe('0')
    expect(renderToStaticMarkup(createElement(() => String(useFilterPresets().presets.length)))).toBe('0')
  })

  it('写入失败返回 storage-failed，内存状态保持不变', () => {
    const storage: FilterPresetStorage = {
      getItem: () => null,
      setItem: () => { throw new Error('配额超限') },
    }
    const result = runMutation(storage, ({ create }) => create('联调', activeFilter))
    expect(result.outcome).toMatchObject({ ok: false, error: 'storage-failed', presets: [] })
    expect(result.current.presets).toEqual([])
  })

  it('rename 成功后写入存储，重新加载读回新名称', () => {
    const { storage, values } = memoryStorage([rawPreset('a', '旧名称'), rawPreset('b', '第二项')])
    const result = runMutation(storage, ({ rename }) => rename('a', ' 新名称 '))
    expect(result.outcome).toMatchObject({ ok: true })
    expect(values.get(FILTER_PRESETS_STORAGE_KEY)).toContain('"name":"新名称"')
    expect(renderAfterReload(storage)).toBe('新名称,第二项')
  })

  it.each([
    ['重名', '第二项', 'duplicate-name'],
    ['空白', '   ', 'empty-name'],
  ])('rename %s 失败时存储不变', (_label, name, error) => {
    const initial = [rawPreset('a', '旧名称'), rawPreset('b', '第二项')]
    const { storage, values, setItem } = memoryStorage(initial)
    const raw = values.get(FILTER_PRESETS_STORAGE_KEY)
    const result = runMutation(storage, ({ rename }) => rename('a', name))
    expect(result.outcome).toMatchObject({ ok: false, error, presets: initial })
    expect(setItem).not.toHaveBeenCalled()
    expect(values.get(FILTER_PRESETS_STORAGE_KEY)).toBe(raw)
  })

  it('move 成功后写入存储，重新加载顺序一致', () => {
    const { storage, values } = memoryStorage([rawPreset('a', '第一项'), rawPreset('b', '第二项'), rawPreset('c', '第三项')])
    const result = runMutation(storage, ({ move }) => move('b', 'down'))
    expect(result.outcome).toMatchObject({ ok: true })
    expect(values.get(FILTER_PRESETS_STORAGE_KEY)).toMatch(/"id":"a".*"id":"c".*"id":"b"/)
    expect(renderAfterReload(storage)).toBe('第一项,第三项,第二项')
  })

  it('move 在边界不写入', () => {
    for (const [id, direction] of [['a', 'up'], ['c', 'down']] as const) {
      const initial = [rawPreset('a', '第一项'), rawPreset('b', '第二项'), rawPreset('c', '第三项')]
      const { storage, setItem } = memoryStorage(initial)
      const result = runMutation(storage, ({ move }) => move(id, direction))
      expect(result.outcome).toMatchObject({ ok: true, presets: initial })
      expect(setItem).not.toHaveBeenCalled()
    }
  })

  it('rename 写入失败返回 storage-failed 且内存不变', () => {
    const initial = [rawPreset('a', '旧名称'), rawPreset('b', '第二项')]
    const raw = JSON.stringify(initial)
    const storage: FilterPresetStorage = {
      getItem: () => raw,
      setItem: () => { throw new Error('配额超限') },
    }
    const result = runMutation(storage, ({ rename }) => rename('a', '新名称'))
    expect(result.outcome).toMatchObject({ ok: false, error: 'storage-failed', presets: initial })
    expect(result.current.presets.map(({ name }) => name)).toEqual(['旧名称', '第二项'])
  })

  it('move 写入失败返回 storage-failed 且内存不变', () => {
    const initial = [rawPreset('a', '第一项'), rawPreset('b', '第二项')]
    const raw = JSON.stringify(initial)
    const storage: FilterPresetStorage = {
      getItem: () => raw,
      setItem: () => { throw new Error('配额超限') },
    }
    const result = runMutation(storage, ({ move }) => move('a', 'down'))
    expect(result.outcome).toMatchObject({ ok: false, error: 'storage-failed', presets: initial })
    expect(result.current.presets.map(({ id }) => id)).toEqual(['a', 'b'])
  })

  it('删除写入失败时回滚内存和存储', () => {
    const saved = {
      id: 'saved', name: '联调', filter: activeFilter,
    }
    const raw = JSON.stringify([saved])
    const storage: FilterPresetStorage = {
      getItem: () => raw,
      setItem: () => { throw new Error('配额超限') },
    }
    const result = runMutation(storage, ({ remove }) => remove('saved'))
    expect(result.outcome).toMatchObject({ ok: false, error: 'storage-failed', presets: [saved] })
    expect(result.current.presets).toHaveLength(1)
    expect(storage.getItem(FILTER_PRESETS_STORAGE_KEY)).toBe(raw)
  })
})
