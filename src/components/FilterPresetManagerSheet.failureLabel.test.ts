import { createElement, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { normalizeFilterPreset, serializeFilterPresets, type FilterPresetMutationResult } from '../domain/filterPresets'
import { EMPTY_FILTERS } from '../domain/search'
import { FilterPresetManagerSheet } from './FilterPresetManagerSheet'
import { click, controls, session } from './SearchBar.preset.testUtils'

const garden = normalizeFilterPreset({ id: 'garden', name: '花园（东）', filter: { query: '花（春）', tag: null } })
const lake = normalizeFilterPreset({ id: 'lake', name: '湖畔', filter: { query: '水面', tag: null } })
const gardenLabel = '花园（东）（关键词 "花（春）"）'
const lakeLabel = '湖畔（关键词 "水面"）'

describe('常用筛选管理面板的失败提示', () => {
  it('删除目标已消失时仍显示点击行的名称和条件，保留上一条撤销', () => {
    const app = session([lake, garden])
    app.manage(
      click(`删除常用筛选：${lakeLabel}`),
      view => {
        app.data.raw = serializeFilterPresets([])
        view.click(`删除常用筛选：${gardenLabel}`)
      },
      view => {
        expect(view.messages).toEqual([`已删除筛选：${lakeLabel}`, `常用筛选不存在：${gardenLabel}`])
        expect(view.buttons.has(`撤销删除：${lakeLabel}`)).toBe(true)
      },
    )
  })

  it('标签改名同步后，列表显示新标签，删除失败提示仍显示原标签', () => {
    const grove = normalizeFilterPreset({ id: 'grove', name: '林间', filter: { query: '', tag: '松树' } })
    const app = session([grove])
    app.manage(
      view => {
        app.setItem.mockImplementationOnce(() => { throw new Error('不可写') })
        view.click('删除常用筛选：林间（#松树）')
      },
      view => {
        expect(view.messages).toEqual(['保存失败：林间（#松树）'])
        view.sync([{ ...grove, filter: { ...grove.filter, tag: '青松', tags: ['青松'] } }])
      },
      view => {
        expect(view.buttons.has('删除常用筛选：林间（#青松）')).toBe(true)
        expect(view.messages).toEqual(['保存失败：林间（#松树）'])
      },
    )
  })

  it('删除其他行失败后直接保存重命名，保存失败提示改为指向编辑中的筛选', () => {
    const app = session([lake, garden])
    app.manage(
      click(`重命名常用筛选：${lakeLabel}`),
      view => view.change(`重命名常用筛选：${lakeLabel}`, '小湖'),
      view => {
        app.setItem.mockImplementationOnce(() => { throw new Error('不可写') })
        view.click(`删除常用筛选：${gardenLabel}`)
      },
      view => {
        expect(view.messages).toEqual([`保存失败：${gardenLabel}`])
        app.setItem.mockImplementationOnce(() => { throw new Error('不可写') })
        view.click('保存')
      },
      view => {
        expect(app.setItem).toHaveBeenCalledTimes(2)
        expect(view.messages).toEqual([`保存失败：${lakeLabel}`])
      },
    )
  })

  it('下移写入失败使用点击行，后续同步不改提示，上移成功后清除', () => {
    const app = session([garden, lake])
    app.manage(
      view => {
        app.data.raw = serializeFilterPresets([{ ...garden, name: '花圃' }, lake])
        app.setItem.mockImplementationOnce(() => { throw new Error('不可写') })
        view.click(`下移常用筛选：${gardenLabel}`)
      },
      view => {
        expect(view.messages).toEqual([`保存失败：${gardenLabel}`])
        view.sync([lake, { ...garden, name: '草地', filter: { ...garden.filter, query: '草' } }])
      },
      view => {
        expect(view.messages).toEqual([`保存失败：${gardenLabel}`])
        view.click('上移常用筛选：草地（关键词 "草"）')
      },
      view => expect(view.messages).toEqual([]),
    )
  })

  it('上移写入失败显示被移动行的名称和条件，保留原顺序', () => {
    const app = session([garden, lake])
    app.manage(
      view => {
        app.setItem.mockImplementationOnce(() => { throw new Error('不可写') })
        view.click(`上移常用筛选：${lakeLabel}`)
      },
      view => {
        expect(app.setItem).toHaveBeenCalledOnce()
        expect(app.setItem.mock.calls[0]?.[1]).toBe(serializeFilterPresets([lake, garden]))
        expect(app.data.raw).toBe(serializeFilterPresets([garden, lake]))
        expect(view.messages).toEqual([`保存失败：${lakeLabel}`])
      },
    )
  })

  it('撤销删除读取失败显示被删筛选，重试成功后清除提示和撤销条', () => {
    const app = session([lake])
    app.manage(
      click(`删除常用筛选：${lakeLabel}`),
      view => {
        app.getItem.mockImplementationOnce(() => { throw new Error('不可读') })
        view.click(`撤销删除：${lakeLabel}`)
      },
      view => {
        expect(view.messages).toEqual([`已删除筛选：${lakeLabel}`, `保存失败：${lakeLabel}`])
        view.click(`撤销删除：${lakeLabel}`)
      },
      view => expect(view.messages).toEqual([]),
    )
  })

  it('满额时撤销删除显示实际删除的快照，即使点击时列表尚未同步', () => {
    const app = session([lake])
    const latest = normalizeFilterPreset({ id: lake.id, name: '池边', filter: { query: '', tag: '荷叶' } })
    const full = Array.from({ length: 20 }, (_, index) => normalizeFilterPreset({
      id: `path-${index}`, name: `小径${index}`, filter: { query: `石阶${index}`, tag: null },
    }))
    app.manage(
      view => {
        app.data.raw = serializeFilterPresets([latest])
        view.click(`删除常用筛选：${lakeLabel}`)
      },
      view => view.sync(full),
      click('撤销删除：池边（#荷叶）'),
      view => {
        expect(view.messages).toEqual(['已删除筛选：池边（#荷叶）', '最多保存 20 个常用筛选，无法恢复：池边（#荷叶）'])
        expect(app.setItem).toHaveBeenCalledOnce()
      },
    )
  })

  it('撤销重命名冲突显示重命名成功时的名称和条件', () => {
    const app = session([lake])
    const renamedLabel = '小湖（关键词 "水面"）'
    app.manage(
      click(`重命名常用筛选：${lakeLabel}`),
      view => view.change(`重命名常用筛选：${lakeLabel}`, '小湖'),
      click('保存'),
      view => view.sync([{ ...lake, name: '湖心' }]),
      click(`撤销重命名：${renamedLabel}`),
      view => expect(view.messages).toEqual([
        `已重命名筛选：${renamedLabel}`, `这个筛选已变化，无法撤销：${renamedLabel}`,
      ]),
    )
  })

  it('撤销更新写入失败显示更新后的条件', () => {
    const app = session([lake], { ...EMPTY_FILTERS, query: '涟漪' })
    const updatedLabel = '湖畔（关键词 "涟漪"）'
    app.manage(
      click(`重命名常用筛选：${lakeLabel}`),
      click(`用当前搜索更新：${lakeLabel}`),
      click('更新'),
      view => {
        app.setItem.mockImplementationOnce(() => { throw new Error('不可写') })
        view.click(`撤销更新：${updatedLabel}`)
      },
      view => expect(view.messages).toEqual([`已更新筛选：${updatedLabel}`, `保存失败：${updatedLabel}`]),
    )
  })

  it('删除空条件筛选失败时显示无筛选条件，错误段落允许长串换行', () => {
    const presets = [{ ...lake, filter: EMPTY_FILTERS }]
    const fail = (): FilterPresetMutationResult => ({ ok: false, presets, error: 'storage-failed' })
    function Probe() {
      const [clicked, setClicked] = useState(false)
      const dialog = FilterPresetManagerSheet({
        presets, onClose: () => {}, onRename: fail, onMove: fail, onDelete: fail, onRestore: fail,
      })
      if (!clicked) {
        controls(dialog, EMPTY_FILTERS).click('删除常用筛选：湖畔（无筛选条件）')
        setClicked(true)
      }
      return dialog
    }
    const html = renderToStaticMarkup(createElement(Probe))
    expect(html).toContain('保存失败：湖畔（无筛选条件）')
    const classes = html.match(/<p role="alert" class="([^"]*)"/)?.[1]?.split(' ')
    expect(classes).toEqual(expect.arrayContaining(['min-w-0', '[overflow-wrap:anywhere]']))
  })
})
