import { createElement, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import {
  normalizeFilterPreset, serializeFilterPresets, type FilterPreset,
} from '../domain/filterPresets'
import { FILTER_PRESETS_STORAGE_KEY, type FilterPresetStorage } from '../storage/filterPresets'
import { useFilterPresets, type UseFilterPresets } from './useFilterPresets'

function item(id: string) {
  return normalizeFilterPreset({ id, name: '筛选' + id, filter: { query: id, tag: null } })
}

const target = item('甲')
const other = item('乙')
const added = item('丙')
const draft = { query: '材料', tag: '计划', tags: ['计划', '待办'] }
const rename = (api: UseFilterPresets) => api.rename(target.id, '复盘', target)
const create = (api: UseFilterPresets) => api.create('清单', draft)

function memory(initial: FilterPreset[]) {
  let raw = serializeFilterPresets(initial)
  return {
    get raw() { return raw },
    set raw(value: string) { raw = value },
    getItem: vi.fn(() => raw),
    setItem: vi.fn((_key: string, value: string) => { raw = value }),
  }
}

function run(storage: FilterPresetStorage, ...steps: ((api: UseFilterPresets) => void)[]) {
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

describe('重命名和创建常用筛选时重读存储', () => {
  it('重命名跟随最新位置，保留跨页新增、改名和条件变化', () => {
    const store = memory([target, other])
    const changed = { ...other, name: '进展', filter: { ...other.filter, pinnedOnly: true } }
    const expected = [changed, added, { ...target, name: '复盘' }]
    run(store,
      api => {
        store.raw = serializeFilterPresets([changed, added, target])
        expect(rename(api).presets).toStrictEqual(expected)
      },
      api => expect(api.presets).toStrictEqual(expected),
    )
    expect(store.setItem).toHaveBeenCalledExactlyOnceWith(FILTER_PRESETS_STORAGE_KEY, serializeFilterPresets(expected))
  })

  it('目标改名、条件改变或消失时不写入，失败后同步最新列表', () => {
    for (const latest of [
      [added, { ...target, name: '复盘' }],
      [{ ...target, filter: { ...target.filter, pinnedOnly: true } }, added],
      [added],
    ]) {
      const store = memory([target, other])
      run(store,
        api => {
          store.raw = serializeFilterPresets(latest)
          expect(rename(api)).toStrictEqual({ ok: false, error: 'update-conflict', presets: latest })
        },
        api => expect(api.presets).toStrictEqual(latest),
      )
      expect(store.setItem).not.toHaveBeenCalled()
      expect(store.raw).toBe(serializeFilterPresets(latest))
    }
  })

  it('未改名和新名称被另一页占用时均不写入，仍显示最新顺序', () => {
    const store = memory([target])
    const latest = [{ ...added, name: '复盘' }, target]
    run(store,
      api => {
        store.raw = serializeFilterPresets(latest)
        expect(api.rename(target.id, ' 筛选甲 ', target)).toStrictEqual({ ok: true, presets: latest, preset: target })
      },
      api => {
        expect(api.presets).toStrictEqual(latest)
        expect(rename(api).error).toBe('duplicate-name')
      },
    )
    expect(store.setItem).not.toHaveBeenCalled()
  })

  it('创建追加到另一页保存的列表末尾，不复活已删除项，保留旧版单标签', () => {
    const store = memory([target, other])
    const legacy = { id: 'old', name: '历史', filter: { tag: '甲', query: '旧记录' } }
    const expected = [added, normalizeFilterPreset(legacy), target]
    run(store,
      api => {
        store.raw = JSON.stringify([added, legacy, target])
        const result = create(api)
        expect(result.ok).toBe(true)
        expect(result.preset?.id).toBeTruthy()
        expected.push(normalizeFilterPreset({ id: result.preset!.id, name: '清单', filter: draft }))
        expect(result.presets).toStrictEqual(expected)
      },
      api => expect(api.presets).toStrictEqual(expected),
    )
    expect(store.setItem).toHaveBeenCalledExactlyOnceWith(FILTER_PRESETS_STORAGE_KEY, serializeFilterPresets(expected))
  })

  it('连续创建按每次最新列表检查上限、重名和等价条件', () => {
    const store = memory([target])
    const full = Array.from({ length: 20 }, (_, i) => item(String(i)))
    const occupied = [target, { ...added, name: '清单' }]
    const duplicate = [normalizeFilterPreset({
      ...other, filter: { ...draft, tag: '待办', tags: ['待办', '计划'] },
    })]
    run(store,
      api => {
        store.raw = serializeFilterPresets(full)
        expect(create(api)).toStrictEqual({ ok: false, error: 'limit-reached', presets: full })
      },
      api => {
        expect(api.presets).toStrictEqual(full)
        store.raw = serializeFilterPresets(occupied)
        expect(create(api)).toStrictEqual({ ok: false, error: 'duplicate-name', presets: occupied })
      },
      api => {
        expect(api.presets).toStrictEqual(occupied)
        store.raw = serializeFilterPresets(duplicate)
        expect(create(api)).toStrictEqual({ ok: false, error: 'duplicate-filter', presets: duplicate })
      },
      api => expect(api.presets).toStrictEqual(duplicate),
    )
    expect(store.setItem).not.toHaveBeenCalled()
    expect(store.raw).toBe(serializeFilterPresets(duplicate))
  })

  it('两种操作在读取失败、JSON 损坏或规范化会丢数据时都拒绝覆盖', () => {
    for (const apply of [rename, create]) {
      const store = memory([target])
      const failure = { ok: false, presets: [target], error: 'storage-failed' }
      run(store,
        api => {
          store.getItem.mockImplementationOnce(() => { throw new Error('无法读取') })
          expect(apply(api)).toStrictEqual(failure)
          for (const raw of [
            '{', '{}', JSON.stringify([target, null]), JSON.stringify([target, target]),
            JSON.stringify([target, { ...other, filter: { ...other.filter, extra: '保留' } }]),
          ]) {
            store.raw = raw
            expect(apply(api)).toStrictEqual(failure)
            expect(store.raw).toBe(raw)
          }
        },
        api => expect(api.presets).toStrictEqual([target]),
      )
      expect(store.setItem).not.toHaveBeenCalled()
    }
  })

  it('两种操作写失败后只同步写前版本，重试仍保留此后新增的行', () => {
    for (const apply of [rename, create]) {
      const store = memory([target])
      const latest = [other, target]
      run(store,
        api => {
          store.raw = serializeFilterPresets(latest)
          store.setItem.mockImplementationOnce(() => { throw new Error('无法写入') })
          expect(apply(api)).toStrictEqual({ ok: false, presets: latest, error: 'storage-failed' })
          expect(store.raw).toBe(serializeFilterPresets(latest))
        },
        api => {
          expect(api.presets).toStrictEqual(latest)
          store.raw = serializeFilterPresets([added, ...latest])
          expect(apply(api).ok).toBe(true)
        },
        api => {
          expect(api.presets.slice(0, 2)).toStrictEqual([added, other])
          expect(api.presets.at(-1)?.name).toBe(apply === rename ? '复盘' : '清单')
          expect(store.raw).toBe(serializeFilterPresets(api.presets))
        },
      )
      expect(store.setItem).toHaveBeenCalledTimes(2)
    }
  })
})
