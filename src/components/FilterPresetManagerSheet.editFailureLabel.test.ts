import { createElement, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import {
  normalizeFilterPreset, serializeFilterPresets, syncFilterPresetsOnTagRename, type FilterPresetMutationResult,
} from '../domain/filterPresets'
import { EMPTY_FILTERS } from '../domain/search'
import { FilterPresetManagerSheet } from './FilterPresetManagerSheet'
import { click, controls, session } from './SearchBar.preset.testUtils'

const grove = normalizeFilterPreset({ id: 'grove', name: '林间', filter: { query: '', tag: '松树' } })
const lake = normalizeFilterPreset({ id: 'lake', name: '湖畔', filter: { query: '涟漪', tag: null } })
const garden = normalizeFilterPreset({
  id: 'garden', name: '花园（东）<春>&夏', filter: { query: '花（红）<叶>&果', tag: null },
})
const gardenLabel = '花园（东）<春>&夏（关键词 "花（红）<叶>&果"）'
const escapedGardenLabel = '花园（东）&lt;春&gt;&amp;夏（关键词 &quot;花（红）&lt;叶&gt;&amp;果&quot;）'
const current = { ...EMPTY_FILTERS, query: '晨雾' }
const label = '林间（#松树）'
const rename = `重命名常用筛选：${label}`
const preview = click(`用当前搜索更新：${label}`)
const conflict = `这个筛选已变化，请取消后重新编辑：${label}`

describe('常用筛选管理面板的编辑失败提示', () => {
  it.each([
    { draft: '  ', message: '请输入名称' },
    { draft: lake.name, message: '名称已存在' },
  ])('重命名提示「$message」时显示原筛选并保留输入，切换编辑后清除提示', ({ draft, message }) => {
    const app = session([grove, lake])
    app.manage(
      click(rename), view => view.change(rename, draft), click('保存'),
      view => {
        expect(view.messages).toEqual([`${message}：${label}`])
        expect(view.value(rename)).toBe(draft)
        view.click('重命名常用筛选：湖畔（关键词 "涟漪"）')
      },
      view => expect(view.messages).toEqual([]),
    )
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('重命名写入失败显示原名和条件，保留草稿供重试', () => {
    const app = session([grove])
    app.setItem.mockImplementationOnce(() => { throw new Error('不可写') })
    app.manage(
      click(rename), view => view.change(rename, '松林'), click('保存'),
      view => {
        expect(view.messages).toEqual([`保存失败：${label}`])
        expect(view.value(rename)).toBe('松林')
        view.click('保存')
      },
      view => expect(view.messages).toEqual(['已重命名筛选：松林（#松树）']),
    )
    expect(app.setItem).toHaveBeenCalledTimes(2)
  })

  it('重命名写入失败时完整显示名称和关键词中的括号与特殊字符', () => {
    const app = session([garden])
    const edit = `重命名常用筛选：${gardenLabel}`
    app.setItem.mockImplementationOnce(() => { throw new Error('不可写') })
    const html = app.manage(
      click(edit), view => view.change(edit, '花圃'), click('保存'),
      view => expect(view.messages).toEqual([`保存失败：${gardenLabel}`]),
    )
    expect(html).toContain(`>保存失败：${escapedGardenLabel}</p>`)
  })

  it('重命名写入失败后成功删除另一项，清除失败提示并保留改名草稿', () => {
    const app = session([grove, lake])
    app.setItem.mockImplementationOnce(() => { throw new Error('不可写') })
    app.manage(
      click(rename), view => view.change(rename, '松林'), click('保存'),
      view => {
        expect(view.messages).toEqual([`保存失败：${label}`])
        view.click('删除常用筛选：湖畔（关键词 "涟漪"）')
      },
      view => {
        expect(view.messages).toEqual(['已删除筛选：湖畔（关键词 "涟漪"）'])
        expect(view.value(rename)).toBe('松林')
      },
    )
  })

  it('更新写入失败显示更新前的条件，保留预览供重试', () => {
    const app = session([grove], current)
    app.setItem.mockImplementationOnce(() => { throw new Error('不可写') })
    app.manage(
      click(rename), preview, click('更新'),
      view => {
        expect(view.messages).toEqual([`保存失败：${label}`])
        view.click('更新常用筛选：林间（更新为：关键词 "晨雾"）')
      },
      view => expect(view.messages).toEqual(['已更新筛选：林间（关键词 "晨雾"）']),
    )
    expect(app.setItem).toHaveBeenCalledTimes(2)
  })

  it('更新写入失败后保留预览，取消预览即清除提示，再取消编辑丢弃草稿', () => {
    const app = session([grove], current)
    app.setItem.mockImplementationOnce(() => { throw new Error('不可写') })
    app.manage(
      click(rename), view => view.change(rename, '松林'), preview, click('更新'),
      view => {
        expect(view.messages).toEqual([`保存失败：${label}`])
        expect(view.buttons.get('更新')?.props.disabled).toBe(false)
        view.click('取消更新：林间（更新为：关键词 "晨雾"）')
      },
      view => {
        expect(view.messages).toEqual([])
        expect(view.value(rename)).toBe('松林')
        view.click(`取消重命名：${label}`)
      },
      view => {
        expect(view.messages).toEqual([])
        expect(view.value(rename)).toBeUndefined()
      },
    )
    expect(app.setItem).toHaveBeenCalledOnce()
  })

  it('更新条件未变化时显示原筛选，取消预览后恢复改名草稿', () => {
    const app = session([grove], grove.filter)
    app.manage(
      click(rename), view => view.change(rename, '松林'), preview, click('更新'),
      view => {
        expect(view.messages).toEqual([`筛选条件未变化：${label}`])
        view.click('取消')
      },
      view => {
        expect(view.messages).toEqual([])
        expect(view.value(rename)).toBe('松林')
      },
    )
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('空条件筛选重命名失败时显示无筛选条件', () => {
    const presets = [{ ...grove, filter: EMPTY_FILTERS }]
    const fail = (): FilterPresetMutationResult => ({ ok: false, presets, error: 'storage-failed' })
    function Probe() {
      const [saved, setSaved] = useState(false)
      const dialog = FilterPresetManagerSheet({
        presets, initialRenamingId: grove.id, onClose: () => {},
        onRename: fail, onMove: fail, onDelete: fail, onRestore: fail,
      })
      if (!saved) {
        controls(dialog, EMPTY_FILTERS).click('保存')
        setSaved(true)
      }
      return dialog
    }
    expect(renderToStaticMarkup(createElement(Probe))).toContain('保存失败：林间（无筛选条件）')
  })
})

describe('常用筛选管理面板的编辑冲突提示', () => {
  it('预览中别处改名，编辑器单独显示现名，冲突提示保留原名和条件中的特殊字符', () => {
    const app = session([garden], current)
    const html = app.manage(
      click(`重命名常用筛选：${gardenLabel}`), click(`用当前搜索更新：${gardenLabel}`),
      view => view.sync([{ ...garden, name: '花圃' }]),
      view => {
        expect(view.messages).toEqual([`这个筛选已变化，请取消后重新编辑：${gardenLabel}`])
        expect(view.buttons.get('更新')?.props.disabled).toBe(true)
      },
    )
    expect(html).toContain('>现名：花圃</p>')
    expect(html).toContain(`>这个筛选已变化，请取消后重新编辑：${escapedGardenLabel}</p>`)
  })

  it('保存重命名发现冲突后再同步标签改名，列表更新但提示仍使用编辑快照', () => {
    const app = session([grove])
    const renamed = { ...grove, name: '林地' }
    const html = app.manage(
      click(rename), view => view.change(rename, '松林'),
      view => {
        app.data.raw = serializeFilterPresets([renamed])
        view.click('保存')
      },
      view => {
        expect(view.messages).toEqual([conflict])
        view.sync(syncFilterPresetsOnTagRename([renamed], '松树', '青松'))
      },
      view => {
        expect(view.messages).toEqual([conflict])
        expect(view.value('重命名常用筛选：林地（#松树）')).toBe('松林')
        expect(view.buttons.get('保存')?.props.disabled).toBe(true)
      },
    )
    expect(html).toContain('aria-label="常用筛选：林地（#青松）"')
    expect(html).toContain('>现名：林地</p>')
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('重命名时别处改名，提示保留原名并禁用保存', () => {
    const app = session([grove])
    app.manage(
      click(rename), view => view.change(rename, '松林'),
      view => view.sync([{ ...grove, name: '树林' }]),
      view => {
        expect(view.messages).toEqual([conflict])
        expect(view.value('重命名常用筛选：树林（#松树）')).toBe('松林')
        expect(view.buttons.get('保存')?.props.disabled).toBe(true)
      },
    )
  })

  it('更新预览中别处改条件，提示保留原条件并禁用更新', () => {
    const app = session([grove], current)
    app.manage(
      click(rename), preview,
      view => view.sync([{ ...grove, filter: lake.filter }]),
      view => {
        expect(view.messages).toEqual([conflict])
        expect(view.buttons.get('更新')?.props.disabled).toBe(true)
      },
    )
  })

  it('预览目标被删除后仍显示原名和条件，并保留改名草稿', () => {
    const app = session([grove], current)
    app.manage(
      click(rename), view => view.change(rename, '松林'), preview,
      view => view.sync([]),
      view => {
        expect(view.messages).toEqual([conflict])
        expect(view.value(rename)).toBe('松林')
        expect(view.buttons.get('保存')?.props.disabled).toBe(true)
        expect(view.buttons.has('更新')).toBe(false)
      },
    )
  })
})
