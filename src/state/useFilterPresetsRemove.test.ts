import { createElement, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { normalizeFilterPreset, serializeFilterPresets, type FilterPreset } from '../domain/filterPresets'
import { FILTER_PRESETS_STORAGE_KEY } from '../storage/filterPresets'
import { useFilterPresets, type UseFilterPresets } from './useFilterPresets'

function preset(id: string, name: string) {
  return normalizeFilterPreset({ id, name, filter: { query: name, tag: null } })
}

const target = preset('a', '计划')
const review = preset('b', '复盘')
const list = preset('c', '清单')
const added = preset('d', '草稿')

function session(initial: FilterPreset[]) {
  const data: { raw: string | null } = { raw: serializeFilterPresets(initial) }
  const getItem = vi.fn(() => data.raw)
  const setItem = vi.fn((_key: string, value: string) => { data.raw = value })
  const storage = { getItem, setItem }

  // 每步操作后重新渲染同一个 hook，直接改 data.raw 模拟尚未收到通知的跨页写入。
  function run(...steps: ((api: UseFilterPresets) => void)[]) {
    let current!: UseFilterPresets
    function Probe() {
      const [index, setIndex] = useState(0)
      current = useFilterPresets(storage)
      const step = steps[index]
      if (step) {
        step(current)
        setIndex(index + 1)
      }
      return null
    }
    renderToStaticMarkup(createElement(Probe))
    return current.presets
  }
  return { data, getItem, setItem, run }
}

describe('useFilterPresets.remove', () => {
  it('按 id 删除最新版本，保留其他页面的新增、改名、条件修改和顺序', () => {
    const app = session([target, review, list])
    const renamed = { ...review, name: '阶段复盘' }
    const changed = { ...list, filter: { ...list.filter, pinnedOnly: true, excludeQuery: '过期' } }
    const expected = [changed, added, renamed]
    const presets = app.run(api => {
      app.data.raw = serializeFilterPresets([changed, { ...target, name: '新计划' }, added, renamed])
      expect(api.remove(target.id)).toEqual({ ok: true, presets: expected })
    })
    expect(presets).toEqual(expected)
    expect(app.setItem).toHaveBeenCalledExactlyOnceWith(FILTER_PRESETS_STORAGE_KEY, serializeFilterPresets(expected))
    expect(JSON.parse(app.data.raw!)).toEqual(expected)
  })

  it('目标已在其他页面删除时同步最新列表，原样保留存储且不写入', () => {
    const app = session([target, review])
    const latest = [added, { ...review, name: '新复盘' }]
    const raw = JSON.stringify(latest, null, 2)
    const presets = app.run(api => {
      app.data.raw = raw
      expect(api.remove(target.id)).toEqual({ ok: true, presets: latest })
    })
    expect(presets).toEqual(latest)
    expect(app.setItem).not.toHaveBeenCalled()
    expect(app.data.raw).toBe(raw)
  })

  it('其他页面已清空存储时同步空列表，不重新创建存储键', () => {
    const app = session([target])
    const presets = app.run(api => {
      app.data.raw = null
      expect(api.remove(target.id)).toEqual({ ok: true, presets: [] })
    })
    expect(presets).toEqual([])
    expect(app.setItem).not.toHaveBeenCalled()
    expect(app.data.raw).toBeNull()
  })

  it.each([
    ['损坏的 JSON', '[{'],
    ['非数组', JSON.stringify(target)],
    ['重复 id', JSON.stringify([target, review, { ...added, id: review.id }])],
    ['无法解析的项', JSON.stringify([target, { id: 'bad', filter: null }])],
    ['序列化会丢弃的字段', JSON.stringify([target, { ...review, filter: { ...review.filter, extra: 1 } }])],
  ])('遇到%s拒绝覆盖，修复后可重试', (_reason, raw) => {
    const app = session([target, review])
    const presets = app.run(
      api => {
        app.data.raw = raw
        expect(api.remove(target.id)).toEqual({ ok: false, error: 'storage-failed', presets: [target, review] })
      },
      api => {
        expect(api.presets).toEqual([target, review])
        expect(app.setItem).not.toHaveBeenCalled()
        expect(app.data.raw).toBe(raw)
        app.data.raw = serializeFilterPresets([added, target])
        expect(api.remove(target.id)).toEqual({ ok: true, presets: [added] })
      },
    )
    expect(presets).toEqual([added])
    expect(app.data.raw).toBe(serializeFilterPresets([added]))
  })

  it('读取抛错时保留本页列表，重试时重新读取其他页面的新增项', () => {
    const app = session([target])
    const latest = serializeFilterPresets([target, added])
    const presets = app.run(
      api => {
        app.data.raw = latest
        app.getItem.mockImplementationOnce(() => { throw new Error('读取失败') })
        expect(api.remove(target.id)).toEqual({ ok: false, error: 'storage-failed', presets: [target] })
      },
      api => {
        expect(api.presets).toEqual([target])
        expect(app.data.raw).toBe(latest)
        expect(app.setItem).not.toHaveBeenCalled()
        expect(api.remove(target.id).ok).toBe(true)
      },
    )
    expect(presets).toEqual([added])
    expect(app.data.raw).toBe(serializeFilterPresets([added]))
  })

  it('写入抛错时显示删除前的最新列表，重试保留此后的改名', () => {
    const app = session([target])
    const latest = serializeFilterPresets([added, target])
    const renamed = { ...added, name: '新草稿' }
    const presets = app.run(
      api => {
        app.data.raw = latest
        app.setItem.mockImplementationOnce(() => { throw new Error('写入失败') })
        expect(api.remove(target.id)).toEqual({ ok: false, error: 'storage-failed', presets: [added, target] })
      },
      api => {
        expect(api.presets).toEqual([added, target])
        expect(app.data.raw).toBe(latest)
        expect(app.setItem).toHaveBeenCalledOnce()
        app.data.raw = serializeFilterPresets([renamed, target])
        expect(api.remove(target.id).ok).toBe(true)
      },
    )
    expect(presets).toEqual([renamed])
    expect(app.data.raw).toBe(serializeFilterPresets([renamed]))
  })

  it('删除最后一个筛选时写入空数组', () => {
    const app = session([target])
    const presets = app.run(api => {
      expect(api.remove(target.id)).toEqual({ ok: true, presets: [] })
    })
    expect(presets).toEqual([])
    expect(app.setItem).toHaveBeenCalledExactlyOnceWith(FILTER_PRESETS_STORAGE_KEY, '[]')
    expect(app.data.raw).toBe('[]')
  })
})
