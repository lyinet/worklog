import { createElement, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import {
  normalizeFilterPreset, serializeFilterPresets, syncFilterPresetsOnTagRename, type FilterPresetMutationResult,
} from '../domain/filterPresets'
import { EMPTY_FILTERS } from '../domain/search'
import { FilterPresetManagerSheet } from './FilterPresetManagerSheet'
import { click, controls, session } from './SearchBar.preset.testUtils'

const pond = normalizeFilterPreset({ id: 'pond', name: '池塘', filter: { query: '荷花', tag: null } })
const pine = normalizeFilterPreset({ id: 'pine', name: '松林', filter: { query: '', tag: '青松' } })
const brook = normalizeFilterPreset({ id: 'brook', name: '溪边', filter: { query: '', tag: '柳树' } })
const pondLabel = '池塘（关键词 "荷花"）'
const pineLabel = '松林（#青松）'
const brookLabel = '溪边（#柳树）'
const editPond = `重命名常用筛选：${pondLabel}`
const editPine = `重命名常用筛选：${pineLabel}`

describe('常用筛选管理面板的失败提示与草稿', () => {
  it('重命名失败后继续输入清除提示，取消再打开时恢复原名', () => {
    const app = session([pond, pine])
    app.manage(
      click(editPond), view => view.change(editPond, '  '), click('保存'),
      view => {
        expect(view.messages).toEqual([`请输入名称：${pondLabel}`])
        view.change(editPond, pine.name)
      },
      view => {
        expect(view.messages).toEqual([])
        view.click('保存')
      },
      view => {
        expect(view.messages).toEqual([`名称已存在：${pondLabel}`])
        view.click('取消')
      },
      view => {
        expect(view.messages).toEqual([])
        view.click(editPond)
      },
      view => {
        expect(view.value(editPond)).toBe(pond.name)
        expect(view.messages).toEqual([])
      },
    )
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('更新保存时发现别处改名，原名恢复和取消预览后仍须取消冲突草稿', () => {
    const app = session([pond], pine.filter)
    const conflict = `这个筛选已变化，请取消后重新编辑：${pondLabel}`
    app.manage(
      click(editPond), view => view.change(editPond, '小池'), click(`用当前搜索更新：${pondLabel}`),
      view => {
        app.data.raw = serializeFilterPresets([{ ...pond, name: '荷塘' }])
        view.click('更新')
      },
      view => {
        expect(view.messages).toEqual([conflict])
        expect(view.buttons.get('更新')?.props.disabled).toBe(true)
        view.sync([pond])
      },
      view => {
        expect(view.messages).toEqual([conflict])
        view.click('取消')
      },
      view => {
        expect(view.messages).toEqual([conflict])
        expect(view.value(editPond)).toBe('小池')
        expect(view.buttons.get('保存')?.props.disabled).toBe(true)
        view.click('取消')
      },
      view => {
        expect(view.messages).toEqual([])
        view.click(editPond)
      },
      view => {
        expect(view.value(editPond)).toBe(pond.name)
        expect(view.buttons.get('保存')?.props.disabled).toBe(false)
      },
    )
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('查找时禁用两个排序方向，切换匹配行不改变删除失败的对象，清除查找并排序成功后提示消失', () => {
    const app = session([pine, pond, brook])
    app.manage(
      view => view.change('查找筛选', '荷花'),
      view => {
        expect(view.buttons.get(`上移常用筛选：${pondLabel}`)?.props.disabled).toBe(true)
        expect(view.buttons.get(`下移常用筛选：${pondLabel}`)?.props.disabled).toBe(true)
        app.setItem.mockImplementationOnce(() => { throw new Error('不可写') })
        view.click(`删除常用筛选：${pondLabel}`)
      },
      view => {
        expect(view.messages).toEqual([`保存失败：${pondLabel}`])
        view.change('查找筛选', '柳树')
      },
      view => {
        expect(view.buttons.has(`删除常用筛选：${pondLabel}`)).toBe(false)
        expect(view.buttons.has(`删除常用筛选：${brookLabel}`)).toBe(true)
        expect(view.messages).toEqual([`保存失败：${pondLabel}`])
        view.click('清除查找')
      },
      view => {
        expect(view.messages).toEqual([`保存失败：${pondLabel}`])
        view.click(`上移常用筛选：${pondLabel}`)
      },
      view => expect(view.messages).toEqual([]),
    )
  })
})

describe('常用筛选管理面板重新载入后的失败提示', () => {
  it('导入同条件筛选后撤销删除失败，撤回导入后保留删除快照并可重试', () => {
    const app = session([pond, pine])
    const imported = { ...pond, id: 'lotus', name: '荷塘' }
    const messages = [`已删除筛选：${pondLabel}`, `已有相同筛选，无法恢复：${pondLabel}`]
    app.manage(
      click(`删除常用筛选：${pondLabel}`),
      view => view.sync([pine, imported]),
      click(`撤销删除：${pondLabel}`),
      view => {
        expect(view.messages).toEqual(messages)
        expect(view.buttons.has('删除常用筛选：荷塘（关键词 "荷花"）')).toBe(true)
        view.sync([pine])
      },
      view => {
        expect(view.messages).toEqual(messages)
        view.click(`撤销删除：${pondLabel}`)
      },
      view => {
        expect(view.messages).toEqual([])
        expect(view.buttons.has('撤销')).toBe(false)
        expect(view.buttons.has(editPond)).toBe(true)
      },
    )
  })

  it('查找隐藏导入项后仍可尝试更新，撤回导入后保留草稿、冲突和失败提示', () => {
    const app = session([pond], brook.filter)
    const html = app.manage(
      view => view.sync([pond, pine]),
      click(editPine), view => view.change(editPine, '山林'), click(`用当前搜索更新：${pineLabel}`),
      view => view.change('查找筛选', '荷花'),
      view => {
        expect(view.messages).toEqual([])
        app.setItem.mockImplementationOnce(() => { throw new Error('不可写') })
        view.click('更新')
      },
      view => {
        expect(view.messages).toEqual([`保存失败：${pineLabel}`])
        view.sync([pond])
      },
      view => {
        expect(view.messages).toEqual([`这个筛选已变化，请取消后重新编辑：${pineLabel}`, `保存失败：${pineLabel}`])
        expect(view.value(editPine)).toBe('山林')
        expect(view.buttons.get('保存')?.props.disabled).toBe(true)
        expect(view.buttons.has('更新')).toBe(false)
      },
    )
    expect(html).toContain('匹配 1 / 1 个常用筛选')
  })

  it('标签合并移除编辑目标后，冲突和另一行删除失败分别保留原标签', () => {
    const app = session([brook, pine])
    app.manage(
      click(editPine), view => view.change(editPine, '山林'),
      view => {
        app.setItem.mockImplementationOnce(() => { throw new Error('不可写') })
        view.click(`删除常用筛选：${brookLabel}`)
      },
      view => {
        expect(view.messages).toEqual([`保存失败：${brookLabel}`])
        view.sync(syncFilterPresetsOnTagRename([brook, pine], '柳树', '青松'))
      },
      view => {
        expect(view.messages).toEqual([`这个筛选已变化，请取消后重新编辑：${pineLabel}`, `保存失败：${brookLabel}`])
        expect(view.buttons.has('删除常用筛选：溪边（#青松）')).toBe(true)
        expect(view.value(editPine)).toBe('山林')
        expect(view.buttons.get('保存')?.props.disabled).toBe(true)
        view.click('取消')
      },
      view => expect(view.messages).toEqual([]),
    )
  })

  it('更新后标签改名导致撤销冲突，撤销条和提示都用更新成功时的条件', () => {
    const app = session([pond], pine.filter)
    const updatedLabel = '池塘（#青松）'
    app.manage(
      click(editPond), click(`用当前搜索更新：${pondLabel}`), click('更新'),
      view => view.sync(syncFilterPresetsOnTagRename([{ ...pond, filter: pine.filter }], '青松', '松树')),
      click(`撤销更新：${updatedLabel}`),
      view => {
        expect(view.buttons.has('删除常用筛选：池塘（#松树）')).toBe(true)
        expect(view.messages).toEqual([`已更新筛选：${updatedLabel}`, `这个筛选已变化，无法撤销：${updatedLabel}`])
        expect(view.buttons.get(`撤销更新：${updatedLabel}`)?.props.disabled).toBe(false)
      },
    )
  })
})

describe('常用筛选管理面板的提示文字', () => {
  it('撤销重命名写入失败时，保留新名称和条件中的括号与特殊字符', () => {
    const app = session([{ ...pond, filter: { ...pond.filter, query: '荷（白）<叶>&花' } }])
    const edit = '重命名常用筛选：池塘（关键词 "荷（白）<叶>&花"）'
    const renamedLabel = '池（北）<春>&夏（关键词 "荷（白）<叶>&花"）'
    const html = app.manage(
      click(edit), view => view.change(edit, '池（北）<春>&夏'), click('保存'),
      view => {
        app.setItem.mockImplementationOnce(() => { throw new Error('不可写') })
        view.click(`撤销重命名：${renamedLabel}`)
      },
      view => {
        expect(view.messages).toEqual([`已重命名筛选：${renamedLabel}`, `保存失败：${renamedLabel}`])
        expect(view.buttons.has(`撤销重命名：${renamedLabel}`)).toBe(true)
      },
    )
    expect(html).toContain('>保存失败：池（北）&lt;春&gt;&amp;夏（关键词 &quot;荷（白）&lt;叶&gt;&amp;花&quot;）</p>')
  })

  it('冲突提示回退到无筛选条件，两条提示都允许长名称和长条件换行', () => {
    const name = '松林'.repeat(40)
    const query = '荷花'.repeat(80)
    // 存储载入时会跳过空条件，直接传入编辑目标。
    const empty = { ...pine, name, filter: EMPTY_FILTERS }
    const long = { ...pond, filter: { ...pond.filter, query } }
    const fail = (): FilterPresetMutationResult => ({ ok: false, presets: [empty, long], error: 'storage-failed' })
    function Probe() {
      const [missing, setMissing] = useState(false)
      const dialog = FilterPresetManagerSheet({
        presets: missing ? [long] : [empty, long], initialRenamingId: empty.id, onClose: () => {},
        onRename: fail, onMove: fail, onDelete: fail, onRestore: fail,
      })
      if (!missing) {
        controls(dialog, EMPTY_FILTERS).click(`删除常用筛选：池塘（关键词 "${query}"）`)
        setMissing(true)
      }
      return dialog
    }
    const html = renderToStaticMarkup(createElement(Probe))
    expect(html).toContain(`>这个筛选已变化，请取消后重新编辑：${name}（无筛选条件）</p>`)
    expect(html).toContain(`>保存失败：池塘（关键词 &quot;${query}&quot;）</p>`)
    const alerts = Array.from(html.matchAll(/<p role="alert" class="([^"]*)"/g))
    expect(alerts).toHaveLength(2)
    for (const alert of alerts) {
      expect(alert[1]?.split(' ')).toEqual(expect.arrayContaining(['min-w-0', '[overflow-wrap:anywhere]']))
    }
  })
})
