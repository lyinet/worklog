import { createElement, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import {
  normalizeFilterPreset, serializeFilterPresets, type FilterPreset, type UpdatedFilterPreset,
} from '../domain/filterPresets'
import { FILTER_PRESETS_STORAGE_KEY, type FilterPresetStorage } from '../storage/filterPresets'
import { useFilterPresets, type UseFilterPresets } from './useFilterPresets'

const before = normalizeFilterPreset({
  id: 'review', name: '复盘', filter: { query: '进度', tag: '甲', tags: ['甲', '乙', '丙'] },
})
const after = { ...before, name: '周复盘' }
const renamed = { before, after }
const other = normalizeFilterPreset({ id: 'plan', name: '计划', filter: { query: '任务', tag: null } })
const added = normalizeFilterPreset({ id: 'list', name: '清单', filter: { query: '材料', tag: null } })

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

describe('重读最新存储撤销重命名', () => {
  it('使用保存时返回的快照，保留跨页换序、新增、修改、删除和旧版单标签', () => {
    const removed = { ...added, id: 'old', name: '旧清单' }
    const store = memory([before, removed, other])
    const changed = { ...other, name: '新计划', filter: { ...other.filter, pinnedOnly: true } }
    const legacy = { ...added, filter: { query: '材料', tag: '待办' } }
    const expected = [changed, normalizeFilterPreset(legacy), before]
    let receipt!: UpdatedFilterPreset
    run(store,
      api => {
        receipt = api.rename(before.id, ' 周复盘 ', before).renamed!
        expect(receipt).toStrictEqual(renamed)
      },
      api => {
        expect(api.presets).toStrictEqual([after, removed, other])
        store.raw = JSON.stringify([changed, legacy, after])
        expect(api.undoRename(receipt)).toStrictEqual({ ok: true, presets: expected, preset: before })
      },
      api => expect(api.presets).toStrictEqual(expected),
    )
    expect(store.setItem).toHaveBeenCalledTimes(2)
    expect(store.setItem).toHaveBeenLastCalledWith(FILTER_PRESETS_STORAGE_KEY, serializeFilterPresets(expected))
  })

  it('冲突只同步最新列表，目标和原名称恢复可用后可以重试', () => {
    const reordered = { ...after, filter: { ...after.filter, tags: ['甲', '丙', '乙'] } }
    for (const { items, error } of [
      { items: [added], error: 'undo-update-conflict' },
      { items: [added, { ...after, name: '月复盘' }], error: 'undo-update-conflict' },
      { items: [reordered], error: 'undo-update-conflict' },
      { items: [{ ...other, name: before.name }, after], error: 'restore-duplicate' },
    ]) {
      const store = memory([after, other])
      run(store,
        api => {
          store.raw = serializeFilterPresets(items)
          expect(api.undoRename(renamed)).toStrictEqual({ ok: false, presets: items, error })
        },
        api => {
          expect(api.presets).toStrictEqual(items)
          expect(store.setItem).not.toHaveBeenCalled()
          expect(store.raw).toBe(serializeFilterPresets(items))
          store.raw = serializeFilterPresets([added, after])
          expect(api.undoRename(renamed).ok).toBe(true)
        },
        api => expect(api.presets).toStrictEqual([added, before]),
      )
      expect(store.raw).toBe(serializeFilterPresets([added, before]))
    }
  })

  it('读取抛错或 JSON 损坏不覆盖存储，重试重读修复后的内容', () => {
    const store = memory([after])
    const failed = { ok: false, presets: [after], error: 'storage-failed' }
    run(store,
      api => {
        store.getItem.mockImplementationOnce(() => { throw new Error('读取失败') })
        expect(api.undoRename(renamed)).toStrictEqual(failed)
        expect(store.raw).toBe(serializeFilterPresets([after]))
        store.raw = '[{'
        expect(api.undoRename(renamed)).toStrictEqual(failed)
        expect(store.raw).toBe('[{')
      },
      api => {
        expect(store.setItem).not.toHaveBeenCalled()
        expect(api.presets).toStrictEqual([after])
        store.raw = serializeFilterPresets([other, after])
        expect(api.undoRename(renamed).ok).toBe(true)
      },
      api => expect(api.presets).toStrictEqual([other, before]),
    )
    expect(store.raw).toBe(serializeFilterPresets([other, before]))
  })

  it('坏项、重复 id、额外字段或标签去重造成数据丢失时拒写，修复后可撤销', () => {
    const store = memory([after])
    run(store,
      api => {
        for (const item of [
          null, { ...other, filter: null }, { ...other, id: after.id }, { ...other, extra: '保留' },
          { ...other, filter: { ...other.filter, extra: '保留' } },
          { ...other, filter: { ...other.filter, tag: '甲', tags: ['甲', '甲'] } },
        ]) {
          const raw = JSON.stringify([after, item])
          store.raw = raw
          expect(api.undoRename(renamed)).toStrictEqual({ ok: false, presets: [after], error: 'storage-failed' })
          expect(store.raw).toBe(raw)
        }
      },
      api => {
        expect(store.setItem).not.toHaveBeenCalled()
        expect(api.presets).toStrictEqual([after])
        store.raw = serializeFilterPresets([after, added])
        expect(api.undoRename(renamed).ok).toBe(true)
      },
      api => expect(api.presets).toStrictEqual([before, added]),
    )
    expect(store.raw).toBe(serializeFilterPresets([before, added]))
  })

  it('写入失败只同步写前版本，再试保留此后新增的筛选', () => {
    const store = memory([after])
    const latest = [other, after]
    run(store,
      api => {
        store.raw = serializeFilterPresets(latest)
        store.setItem.mockImplementationOnce(() => { throw new Error('空间不足') })
        expect(api.undoRename(renamed)).toStrictEqual({ ok: false, presets: latest, error: 'storage-failed' })
        expect(store.raw).toBe(serializeFilterPresets(latest))
      },
      api => {
        expect(api.presets).toStrictEqual(latest)
        store.raw = serializeFilterPresets([added, ...latest])
        expect(api.undoRename(renamed).ok).toBe(true)
      },
      api => expect(api.presets).toStrictEqual([added, other, before]),
    )
    expect(store.setItem).toHaveBeenCalledTimes(2)
    expect(store.raw).toBe(serializeFilterPresets([added, other, before]))
  })
})
