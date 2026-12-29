import { createElement, useEffect, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  normalizeFilterPreset, serializeFilterPresets, type FilterPreset, type UpdatedFilterPreset,
} from '../domain/filterPresets'
import { FILTER_PRESETS_STORAGE_KEY, type FilterPresetStorage } from '../storage/filterPresets'
import { useFilterPresets, type UseFilterPresets } from './useFilterPresets'

vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof import('react')>()
  return { ...react, useEffect: vi.fn(react.useEffect) }
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

function item(id: string) {
  return normalizeFilterPreset({ id, name: '筛选' + id, filter: { query: id, tag: null } })
}

const a = item('a')
const b = item('b')
const before = normalizeFilterPreset({
  id: 'review', name: '复盘',
  filter: {
    query: '进度', excludeQuery: '草稿', pinnedOnly: true,
    tag: '计划', tags: ['计划', '复盘'], tagMatchMode: 'all',
    customRange: { start: '2028-02-29', end: '2028-03-03' },
  },
})
const after = normalizeFilterPreset({
  ...before,
  filter: { query: '进度', tag: null, untaggedOnly: true, dayKey: '2028-03-01' },
})
const reversed = { ...before.filter, tags: ['复盘', '计划'], tag: '复盘' }
const updated = { before, after }

function memory(initial: FilterPreset[]) {
  let raw: string | null = serializeFilterPresets(initial)
  return {
    get raw() { return raw },
    set raw(value: string | null) { raw = value },
    getItem: vi.fn(() => raw),
    setItem: vi.fn((_key: string, value: string) => { raw = value }),
  }
}

function run(storage: FilterPresetStorage | undefined, ...steps: ((api: UseFilterPresets) => void)[]) {
  function Probe() {
    const [index, setIndex] = useState(0)
    const api = useFilterPresets(storage)
    const step = steps[index]
    if (step) {
      step(api)
      setIndex(index + 1)
    }
    return null
  }
  renderToStaticMarkup(createElement(Probe))
}

describe('常用筛选更新与撤销的持久化', () => {
  it('两次都重读最新顺序，保留其他页面的新增、改名、修改条件和删除', () => {
    const store = memory([a, before])
    const renamed = { ...a, name: '新计划' }
    const changed = { ...b, filter: { ...b.filter, dateRange: 'lastWeek' as const } }
    let receipt!: UpdatedFilterPreset
    run(store,
      api => {
        store.raw = serializeFilterPresets([before, b, renamed])
        const result = api.update(before, after.filter)
        expect(result).toStrictEqual({ ok: true, presets: [after, b, renamed], preset: after, updated })
        expect(store.setItem).toHaveBeenCalledExactlyOnceWith(
          FILTER_PRESETS_STORAGE_KEY, serializeFilterPresets([after, b, renamed]),
        )
        receipt = result.updated!
      },
      api => {
        expect(api.presets).toStrictEqual([after, b, renamed])
        store.raw = serializeFilterPresets([changed, after])
        expect(api.undoUpdate(receipt)).toStrictEqual({ ok: true, presets: [changed, before], preset: before })
      },
      api => expect(api.presets).toStrictEqual([changed, before]),
    )
    expect(store.raw).toBe(serializeFilterPresets([changed, before]))
    expect(store.setItem).toHaveBeenCalledTimes(2)
  })

  it('等价、重复、空条件和无效区间都不写入，列表仍同步到最新顺序', () => {
    const store = memory([before, a])
    run(store,
      api => {
        store.raw = serializeFilterPresets([a, before])
        expect(api.update(before, reversed)).toStrictEqual({
          ok: false, presets: [a, before], error: 'unchanged-filter',
        })
      },
      api => {
        expect(api.presets).toEqual([a, before])
        expect(api.update(a, reversed).error).toBe('duplicate-filter')
        expect(api.update(a, { query: '', tag: null }).error).toBe('empty-filter')
        expect(api.update(a, {
          ...after.filter, customRange: { start: '2028-02-29', end: '' },
        }).error).toBe('invalid-range')
      },
    )
    expect(store.setItem).not.toHaveBeenCalled()
  })

  it('预览后目标改名、条件改变或删除都拒绝更新，显示最新列表', () => {
    for (const target of [
      { ...before, name: '不同名称' },
      { ...before, filter: { ...before.filter, excludeQuery: '搁置' } },
      { ...before, filter: reversed },
      null,
    ]) {
      const store = memory([before])
      const latest = target ? [b, target] : [b]
      run(store,
        api => {
          store.raw = serializeFilterPresets(latest)
          expect(api.update(before, after.filter)).toStrictEqual({
            ok: false, presets: latest, error: target ? 'update-conflict' : 'not-found',
          })
        },
        api => expect(api.presets).toStrictEqual(latest),
      )
      expect(store.setItem).not.toHaveBeenCalled()
      expect(store.raw).toBe(serializeFilterPresets(latest))
    }
  })

  it('撤销保护新版本和占用原条件的其他项，冲突解除后能重试', () => {
    const changed = { ...after, filter: { ...after.filter, dayKey: '2028-03-02' } }
    for (const { latest, error } of [
      { latest: [a, { ...after, name: '另一个名称' }], error: 'undo-update-conflict' },
      { latest: [changed], error: 'undo-update-conflict' },
      { latest: [], error: 'not-found' },
      { latest: [{ ...b, filter: reversed }, after], error: 'restore-duplicate' },
    ]) {
      const store = memory([after])
      run(store,
        api => {
          store.raw = serializeFilterPresets(latest)
          expect(api.undoUpdate(updated)).toStrictEqual({ ok: false, presets: latest, error })
        },
        api => {
          expect(api.presets).toStrictEqual(latest)
          expect(store.setItem).not.toHaveBeenCalled()
          expect(store.raw).toBe(serializeFilterPresets(latest))
          store.raw = serializeFilterPresets([b, after])
          expect(api.undoUpdate(updated).ok).toBe(true)
        },
        api => expect(api.presets).toStrictEqual([b, before]),
      )
      expect(store.raw).toBe(serializeFilterPresets([b, before]))
    }
  })

  it('旧版单标签可补齐默认值，字段顺序不同的嵌套对象可以更新和撤销', () => {
    const legacy = { filter: { tag: '任务', query: '清单' }, name: '旧筛选', id: 'old' }
    const old = normalizeFilterPreset(legacy)
    const customRange = { end: '2028-03-03', start: '2028-02-29' }
    const reordered = { filter: { ...before.filter, customRange }, name: before.name, id: before.id }
    const store = memory([])
    store.raw = JSON.stringify([legacy, reordered])
    let receipt!: UpdatedFilterPreset
    run(store,
      api => {
        expect(api.presets).toStrictEqual([old, before])
        receipt = api.update(old, after.filter).updated!
        expect(receipt.before).toStrictEqual(old)
      },
      api => {
        const { dayKey, ...rest } = after.filter
        store.raw = JSON.stringify([reordered, { filter: { dayKey, ...rest }, name: old.name, id: old.id }])
        expect(api.undoUpdate(receipt).ok).toBe(true)
      },
      api => expect(api.presets).toStrictEqual([before, old]),
    )
    expect(store.raw).toBe(serializeFilterPresets([before, old]))
  })
})

const operations = [
  { from: before, to: after, apply: (api: UseFilterPresets) => api.update(before, after.filter) },
  { from: after, to: before, apply: (api: UseFilterPresets) => api.undoUpdate(updated) },
]

describe('常用筛选存储保护', () => {
  it('更新和撤销读取失败不写入，写入失败只同步写前列表，重试才发布结果', () => {
    for (const { from, to, apply } of operations) {
      const store = memory([from])
      const latest = serializeFilterPresets([a, from])
      run(store,
        api => {
          store.raw = latest
          store.getItem.mockImplementationOnce(() => { throw new Error('读取失败') })
          expect(apply(api)).toStrictEqual({ ok: false, presets: [from], error: 'storage-failed' })
          expect(store.setItem).not.toHaveBeenCalled()
        },
        api => {
          expect(api.presets).toEqual([from])
          store.setItem.mockImplementationOnce(() => { throw new Error('写入失败') })
          expect(apply(api)).toStrictEqual({ ok: false, presets: [a, from], error: 'storage-failed' })
          expect(store.raw).toBe(latest)
        },
        api => {
          expect(api.presets).toEqual([a, from])
          expect(apply(api).ok).toBe(true)
        },
        api => expect(api.presets).toEqual([a, to]),
      )
      expect(store.raw).toBe(serializeFilterPresets([a, to]))
    }
  })

  it('JSON 损坏、坏项、重复 id 和规范化会丢失的字段阻止更新与撤销', () => {
    for (const { from, apply } of operations) {
      const store = memory([from])
      run(store, api => {
        for (const raw of [
          '{', '{}', JSON.stringify([from, null]), JSON.stringify([from, from]),
          JSON.stringify([from, { ...a, filter: { ...a.filter, unknown: '保留' } }]),
          JSON.stringify([from, { ...a, filter: { ...a.filter, tags: ['甲', '甲'] } }]),
        ]) {
          store.raw = raw
          expect(apply(api)).toStrictEqual({ ok: false, presets: [from], error: 'storage-failed' })
          expect(store.raw).toBe(raw)
        }
      })
      expect(store.setItem).not.toHaveBeenCalled()
    }
  })
})

function browserStore() {
  const store = memory([before])
  const events = new EventTarget()
  vi.stubGlobal('localStorage', store)
  vi.stubGlobal('window', events)
  function notify(key: string | null, storageArea: FilterPresetStorage = store) {
    events.dispatchEvent(Object.assign(new Event('storage'), { key, storageArea, newValue: '[]' }))
  }
  return { store, notify }
}

// 服务端渲染不执行 effect，手动挂载 hook 注册的真实监听器并保留清理函数。
function mountListener() {
  const cleanup = vi.mocked(useEffect).mock.lastCall?.[0]()
  if (typeof cleanup !== 'function') throw new Error('没有注册跨页监听')
  return cleanup
}

describe('跨页同步常用筛选', () => {
  it('重复挂载只监听一次，忽略无关键和其他存储，响应写入和清空，卸载后停止读取', () => {
    const { store, notify } = browserStore()
    let unmount!: () => void
    run(undefined,
      api => {
        expect(api.presets).toEqual([before])
        const firstUnmount = mountListener()
        firstUnmount()
        unmount = mountListener()
        store.getItem.mockClear()
        store.raw = serializeFilterPresets([a, after])
        notify('unrelated')
        notify(FILTER_PRESETS_STORAGE_KEY, memory([]))
        notify(null, memory([]))
        expect(store.getItem).not.toHaveBeenCalled()
        notify(FILTER_PRESETS_STORAGE_KEY)
        expect(store.getItem).toHaveBeenCalledOnce()
      },
      api => {
        expect(api.presets).toStrictEqual([a, after])
        store.raw = null
        notify(null)
      },
      api => {
        expect(api.presets).toEqual([])
        unmount()
        store.raw = serializeFilterPresets([a])
        notify(FILTER_PRESETS_STORAGE_KEY)
        expect(store.getItem).toHaveBeenCalledTimes(2)
      },
      api => expect(api.presets).toEqual([]),
    )
    expect(store.setItem).not.toHaveBeenCalled()
  })

  it('事件重读失败或有损时保留当前列表，后续删除存储键仍能同步', () => {
    const { store, notify } = browserStore()
    let unmount!: () => void
    run(undefined,
      () => {
        unmount = mountListener()
        store.raw = JSON.stringify([a, { ...b, extra: true }])
        notify(FILTER_PRESETS_STORAGE_KEY)
      },
      api => {
        expect(api.presets).toEqual([before])
        store.getItem.mockImplementationOnce(() => { throw new Error('不可读') })
        notify(FILTER_PRESETS_STORAGE_KEY)
      },
      api => {
        expect(api.presets).toEqual([before])
        store.raw = null
        notify(FILTER_PRESETS_STORAGE_KEY)
      },
      api => expect(api.presets).toEqual([]),
    )
    unmount()
    expect(store.setItem).not.toHaveBeenCalled()
  })
})
