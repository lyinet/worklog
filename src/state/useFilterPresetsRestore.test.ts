import { createElement, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import {
  normalizeFilterPreset,
  serializeFilterPresets,
  type DeletedFilterPreset,
  type FilterPreset,
} from '../domain/filterPresets'
import { FILTER_PRESETS_STORAGE_KEY, type FilterPresetStorage } from '../storage/filterPresets'
import { useFilterPresets, type UseFilterPresets } from './useFilterPresets'

function preset(id: string): FilterPreset {
  return normalizeFilterPreset({ id, name: '筛选' + id, filter: { query: id, tag: null } })
}

const a = preset('a')
const b = preset('b')
const c = preset('c')
const latest = normalizeFilterPreset({
  id: b.id,
  name: '跨月复盘',
  filter: {
    query: '进度', excludeQuery: '草稿', pinnedOnly: true,
    tag: '计划', tags: ['计划', '复盘'], tagMatchMode: 'all',
    customRange: { start: '2026-03-28', end: '2026-04-03' },
  },
})
const full = Array.from({ length: 20 }, (_, i) => preset(String(i)))

function memory(initial: FilterPreset[]) {
  let raw: string | null = serializeFilterPresets(initial)
  return {
    get raw() { return raw },
    set raw(value: string | null) { raw = value },
    getItem: vi.fn(() => raw),
    setItem: vi.fn((_key: string, value: string) => { raw = value }),
  }
}

// 每一步在上次操作触发的重新渲染后执行，允许在两步之间模拟其他页面写入。
function run(storage: FilterPresetStorage, ...steps: ((api: UseFilterPresets) => void)[]) {
  function Probe() {
    const api = useFilterPresets(storage)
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

describe('常用筛选删除和恢复', () => {
  it('记录删除时最新的完整版本和位置，两次写入都保留其他页面的增改和排序', () => {
    const store = memory([a, b, c])
    const editedA = { ...a, name: '新计划' }
    const editedC = { ...c, filter: { ...c.filter, pinnedOnly: true } }
    const d = preset('d')
    const e = preset('e')
    let deleted!: DeletedFilterPreset
    run(store,
      api => {
        store.raw = serializeFilterPresets([c, d, latest, editedA])
        const result = api.removeWithUndo(b.id)
        expect(result).toStrictEqual({
          ok: true, presets: [c, d, editedA], deleted: { preset: latest, index: 2 },
        })
        deleted = result.deleted!
        expect(store.setItem).toHaveBeenCalledExactlyOnceWith(
          FILTER_PRESETS_STORAGE_KEY, serializeFilterPresets([c, d, editedA]),
        )
      },
      api => {
        expect(api.presets).toEqual([c, d, editedA])
        store.raw = serializeFilterPresets([editedA, e, d, editedC])
        expect(api.restore(deleted)).toStrictEqual({
          ok: true, preset: latest, presets: [editedA, e, latest, d, editedC],
        })
      },
      api => {
        expect(api.presets).toStrictEqual([editedA, e, latest, d, editedC])
        expect(store.raw).toBe(serializeFilterPresets(api.presets))
      },
    )
  })

  it('另一页已删除目标时返回失败，刷新列表且不产生撤销记录或写入', () => {
    const store = memory([a, b])
    run(store,
      api => {
        store.raw = serializeFilterPresets([c, a])
        expect(api.removeWithUndo(b.id)).toEqual({ ok: false, error: 'not-found', presets: [c, a] })
      },
      api => expect(api.presets).toEqual([c, a]),
    )
    expect(store.setItem).not.toHaveBeenCalled()
  })

  it('存储键消失表示列表为空，删除不写入，恢复只插回目标', () => {
    const store = memory([a, b, c])
    run(store,
      api => {
        store.raw = null
        expect(api.removeWithUndo(a.id)).toEqual({ ok: false, error: 'not-found', presets: [] })
      },
      api => {
        expect(api.presets).toEqual([])
        expect(api.restore({ preset: b, index: 1 }).ok).toBe(true)
      },
      api => expect(api.presets).toEqual([b]),
    )
    expect(store.setItem).toHaveBeenCalledExactlyOnceWith(FILTER_PRESETS_STORAGE_KEY, serializeFilterPresets([b]))
  })

  it('满额时同步列表，腾出位置后恢复第 20 个，重复恢复不再写入', () => {
    const store = memory([a])
    const deleted = { preset: b, index: 1 }
    run(store,
      api => {
        store.raw = serializeFilterPresets(full)
        expect(api.restore(deleted)).toEqual({ ok: false, error: 'restore-limit-reached', presets: full })
        expect(store.setItem).not.toHaveBeenCalled()
      },
      api => {
        expect(api.presets).toEqual(full)
        store.raw = serializeFilterPresets(full.slice(1))
        expect(api.restore(deleted).ok).toBe(true)
      },
      api => {
        expect(api.presets).toEqual([full[1], b, ...full.slice(2)])
        expect(api.restore(deleted).ok).toBe(false)
        expect(store.raw).toBe(serializeFilterPresets(api.presets))
      },
    )
    expect(store.setItem).toHaveBeenCalledTimes(1)
  })

  it('同 id、同名或标签倒序的等价筛选都不覆盖，冲突解除后可重试', () => {
    const reversed = { ...latest.filter, tag: '复盘', tags: ['复盘', '计划'] }
    for (const other of [{ ...c, id: latest.id }, { ...c, name: latest.name }, { ...c, filter: reversed }]) {
      const store = memory([a])
      const deleted = { preset: latest, index: 1 }
      const raw = serializeFilterPresets([other, a])
      run(store,
        api => {
          store.raw = raw
          expect(api.restore(deleted)).toEqual({ ok: false, error: 'restore-duplicate', presets: [other, a] })
          expect(store.raw).toBe(raw)
          expect(store.setItem).not.toHaveBeenCalled()
        },
        api => {
          expect(api.presets).toEqual([other, a])
          store.raw = serializeFilterPresets([a])
          expect(api.restore(deleted).ok).toBe(true)
        },
        api => expect(api.presets).toStrictEqual([a, latest]),
      )
      expect(store.raw).toBe(serializeFilterPresets([a, latest]))
    }
  })

  it('旧单标签筛选可补齐默认字段，任意层对象字段顺序不影响删除和恢复', () => {
    const legacy = { filter: { tag: '复盘', query: '进度' }, name: '旧筛选', id: 'old' }
    const expected = normalizeFilterPreset(legacy)
    const range = { end: '2026-04-03', start: '2026-03-28' }
    const reordered = { filter: { customRange: range, ...b.filter }, name: b.name, id: b.id }
    const store = memory([])
    let deleted!: DeletedFilterPreset
    run(store,
      api => {
        store.raw = JSON.stringify([legacy, reordered])
        deleted = api.removeWithUndo(legacy.id).deleted!
        expect(deleted).toEqual({ preset: expected, index: 0 })
        expect(deleted.preset.filter.tags).toEqual(['复盘'])
        expect(store.raw).toBe(serializeFilterPresets([reordered]))
      },
      api => {
        store.raw = JSON.stringify([reordered, { id: 'a', name: a.name, filter: { query: 'a' } }])
        expect(api.restore(deleted).ok).toBe(true)
      },
      api => expect(api.presets).toEqual([expected, reordered, a]),
    )
    expect(store.raw).toBe(serializeFilterPresets([expected, reordered, a]))
  })
})

function checkRetry(failure: 'read' | 'write' | ((items: FilterPreset[]) => string)) {
  for (const action of ['删除', '恢复']) {
    const removing = action === '删除'
    const before = removing ? [a, b] : [a]
    const after = removing ? [a] : [a, b]
    const mutate = (api: UseFilterPresets) => removing
      ? api.removeWithUndo(b.id)
      : api.restore({ preset: b, index: 1 })
    const store = memory(before)
    const valid = store.raw
    run(store,
      api => {
        if (failure === 'read') store.getItem.mockImplementationOnce(() => { throw new Error('读取失败') })
        else if (failure === 'write') store.setItem.mockImplementationOnce(() => { throw new Error('空间不足') })
        else store.raw = failure(before)
        const raw = store.raw
        expect(mutate(api), action).toEqual({ ok: false, error: 'storage-failed', presets: before })
        expect(store.raw).toBe(raw)
        expect(store.setItem).toHaveBeenCalledTimes(failure === 'write' ? 1 : 0)
      },
      api => {
        expect(api.presets).toEqual(before)
        store.raw = valid
        expect(mutate(api), action).toEqual(removing
          ? { ok: true, presets: after, deleted: { preset: b, index: 1 } }
          : { ok: true, presets: after, preset: b })
      },
      api => expect(api.presets).toEqual(after),
    )
    expect(store.raw).toBe(serializeFilterPresets(after))
  }
}

describe('删除和恢复失败后重试', () => {
  it('读取异常、JSON 损坏或顶层不是数组时保留原值', () => {
    checkRetry('read')
    checkRetry(() => '{bad')
    checkRetry(() => '{}')
  })

  it('跳过坏项、重复 id 或截断超额项时拒绝写回', () => {
    checkRetry(items => JSON.stringify([...items, { ...c, filter: null }]))
    checkRetry(items => JSON.stringify([...items, { ...c, id: a.id }]))
    checkRetry(items => JSON.stringify([...items, ...full]))
  })

  it('额外字段或规范化会丢失的字段值也阻止写回', () => {
    checkRetry(items => JSON.stringify([...items, { ...c, extra: true }]))
    checkRetry(items => JSON.stringify([...items, { ...c, filter: { ...c.filter, future: '保留' } }]))
    checkRetry(items => JSON.stringify([...items, { ...c, filter: { ...c.filter, tags: ['甲', '甲'] } }]))
    const customRange = { start: '2026-01-01', end: '2026-01-02', extra: true }
    checkRetry(items => JSON.stringify([...items, { ...c, filter: { ...c.filter, customRange } }]))
  })

  it('写入抛错不发布删除或恢复结果，重试成功后才更新列表', () => {
    checkRetry('write')
  })
})

describe('管理器中的后续操作', () => {
  it('删除后重命名、恢复后移动，均保留其他页面最新内容和顺序', () => {
    const store = memory([a, b, c])
    const changed = { ...a, filter: { ...a.filter, pinnedOnly: true } }
    const renamed = { ...changed, name: '调整后' }
    const d = preset('d')
    let deleted!: DeletedFilterPreset
    run(store,
      api => { deleted = api.removeWithUndo(b.id).deleted! },
      api => {
        store.raw = serializeFilterPresets([c, changed, d])
        expect(api.rename(a.id, renamed.name).ok).toBe(true)
        expect(store.raw).toBe(serializeFilterPresets([c, renamed, d]))
      },
      api => {
        expect(api.presets).toEqual([c, renamed, d])
        expect(api.restore(deleted).presets).toEqual([c, b, renamed, d])
      },
      api => {
        store.raw = serializeFilterPresets([renamed, d, latest, c])
        expect(api.move(b.id, 'up').ok).toBe(true)
        expect(store.raw).toBe(serializeFilterPresets([renamed, latest, d, c]))
      },
      api => expect(api.presets).toEqual([renamed, latest, d, c]),
    )
  })

  it('其他页面删除目标后重命名不复活它，有损数据下移动不覆盖存储', () => {
    const store = memory([a, b, c])
    run(store,
      api => {
        store.raw = serializeFilterPresets([c, a])
        expect(api.rename(b.id, '新名称').error).toBe('not-found')
      },
      api => {
        expect(api.presets).toEqual([c, a])
        const raw = JSON.stringify([c, a, { ...b, extra: true }])
        store.raw = raw
        expect(api.move(a.id, 'up').error).toBe('storage-failed')
        expect(store.raw).toBe(raw)
      },
    )
    expect(store.setItem).not.toHaveBeenCalled()
  })
})
