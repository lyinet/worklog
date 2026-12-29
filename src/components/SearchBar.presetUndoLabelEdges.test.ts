import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import {
  mergeFilterPresets, normalizeFilterPreset, serializeFilterPresets, syncFilterPresetsOnTagRename,
} from '../domain/filterPresets'
import { EMPTY_FILTERS } from '../domain/search'
import { SearchBar } from './SearchBar'
import { click, controls, session } from './SearchBar.preset.testUtils'

const grove = normalizeFilterPreset({ id: 'grove', name: '林间', filter: { query: '', tag: '松树' } })
const lake = normalizeFilterPreset({ id: 'lake', name: '湖畔', filter: { query: '', tag: '芦苇' } })
const removeGrove = click('删除常用筛选：林间（#松树）')
const removeLake = click('删除常用筛选：湖畔（#芦苇）')
const groveUndo = '撤销删除常用筛选：林间（#松树）'
const groveMessage = '已删除筛选：林间（#松树）'

function expectButton(view: ReturnType<typeof controls>, text: string, label: string) {
  const button = view.buttons.get(label)
  expect(button?.props['aria-label']).toBe(label)
  expect(button?.props.children).toBe(text)
  expect(view.buttons.get(text)).toBe(button)
}

describe('搜索栏删除失败时的筛选条件', () => {
  it('跨页改成同名后写入失败，提示使用最新快照，撤销仍指向上次删除', () => {
    const app = session([grove, lake])
    const latest = { ...lake, name: '林间', filter: { query: '', tag: '荷花' } }
    const other = { id: 'hill', name: '山坡', filter: { query: '', tag: '草地' } }
    const failed = '删除失败：林间（#荷花）'
    app.open(
      removeGrove,
      view => {
        app.data.raw = serializeFilterPresets([latest, other])
        app.setItem.mockImplementationOnce(() => { throw new Error('写入失败') })
        removeLake(view)
      },
      view => {
        expect(view.feedback).toBe(failed)
        expect(view.messages).toEqual([failed, groveMessage])
        expectButton(view, '撤销', groveUndo)
        expect(view.buttons.has('删除常用筛选：林间（#荷花）')).toBe(true)
        view.sync([other, latest])
      },
      view => {
        expect(view.messages).toEqual([failed, groveMessage])
        view.sync(syncFilterPresetsOnTagRename([other, latest], '荷花', '白荷'))
      },
      view => {
        expect(view.buttons.has('删除常用筛选：林间（#白荷）')).toBe(true)
        expect(view.messages).toEqual([groveMessage])
        view.sync([latest])
      },
      view => {
        expect(view.messages).toEqual([groveMessage])
        expectButton(view, '撤销', groveUndo)
      },
    )
    expect(app.setItem).toHaveBeenCalledTimes(2)
  })

  it('取消命名保留删除失败提示，打开管理面板清除提示，关闭后仍能撤销上次删除', () => {
    const app = session([grove, lake], { query: '晨光', tag: null })
    const failed = '删除失败：湖畔（#芦苇）'
    app.open(
      removeGrove, click('保存当前筛选'),
      view => view.change('常用筛选名称', '清晨'),
      view => {
        app.setItem.mockImplementationOnce(() => { throw new Error('写入失败') })
        removeLake(view)
      },
      view => {
        expect(view.value('常用筛选名称')).toBe('清晨')
        expect(view.messages).toEqual([failed, groveMessage])
        view.click('取消')
      },
      view => {
        expect(view.value('常用筛选名称')).toBeUndefined()
        expect(view.messages).toEqual([failed, groveMessage])
        expectButton(view, '撤销', groveUndo)
        view.click('管理常用筛选')
      },
      view => {
        expect(view.messages).toEqual([])
        expect(view.buttons.has('撤销')).toBe(false)
        expect(view.manager().messages).toEqual([])
        view.manager().click('关闭')
      },
      view => {
        expect(view.messages).toEqual([groveMessage])
        expectButton(view, '撤销', groveUndo)
        view.click(groveUndo)
      },
      view => {
        expect(view.names).toEqual(['林间', '湖畔'])
        expect(view.messages).toEqual([])
      },
    )
    expect(app.onRestore).toHaveBeenCalledExactlyOnceWith({ preset: grove, index: 0 })
  })

  it('读取失败时完整显示括号和长条件，特殊字符按文本转义并允许换行', () => {
    const name = '林间（春）<&>'
    const mist = '雾'.repeat(80)
    const excludeQuery = `小雨（${mist}）& "露" <叶>`
    const label = `${name}（排除：${excludeQuery}）`
    const app = session([{ ...grove, name, filter: { query: '', tag: null, excludeQuery } }], lake.filter)
    const html = app.open(
      view => {
        app.getItem.mockImplementationOnce(() => { throw new Error('读取失败') })
        view.click('删除常用筛选：' + label)
      },
      view => {
        expect(view.messages).toEqual(['删除失败：' + label])
        expect(view.buttons.has('撤销')).toBe(false)
      },
    )
    expect(html).toMatch(/<p role="status" class="[^"]*min-w-0[^"]*\[overflow-wrap:anywhere\][^"]*">删除失败：/)
    expect(html).toContain(`>删除失败：林间（春）&lt;&amp;&gt;（排除：小雨（${mist}）&amp; &quot;露&quot; &lt;叶&gt;）</p>`)
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('直接传入空条件筛选时，删除按钮和失败提示都使用无筛选条件', () => {
    const presets = [{ id: 'plain', name: '原野', filter: EMPTY_FILTERS }]
    const onDeletePreset = vi.fn((_id: string) => ({ ok: false, presets }))
    function Probe() {
      const search = SearchBar({
        inputRef: null, filters: EMPTY_FILTERS, tags: [], entries: [], reviewOrder: 'newest', totalCount: 0,
        hasActiveFilter: false, presets, onChange: vi.fn(), onClearFilters: vi.fn(), onDeletePreset,
      })
      const view = controls(search, EMPTY_FILTERS)
      if (!onDeletePreset.mock.calls.length) view.click('删除常用筛选：原野（无筛选条件）')
      return search
    }
    const html = renderToStaticMarkup(createElement(Probe))
    expect(html).toContain('>删除失败：原野（无筛选条件）</p>')
    expect(onDeletePreset).toHaveBeenCalledExactlyOnceWith('plain')
  })
})

describe('搜索栏撤销按钮和提示使用同一次删除的快照', () => {
  it('连续删除时按第二次实际删除的名称和条件替换，写入失败后可按原标签重试', () => {
    const app = session([grove, lake])
    const latest = normalizeFilterPreset({
      ...lake, name: '湖畔（秋）', filter: { query: '晨光（浅）', tag: null },
    })
    const label = '湖畔（秋）（关键词 "晨光（浅）"）'
    const undo = '撤销删除常用筛选：' + label
    app.open(
      removeGrove,
      view => {
        expectButton(view, '撤销', groveUndo)
        app.data.raw = serializeFilterPresets([latest])
        removeLake(view)
      },
      view => {
        expect(view.buttons.has(groveUndo)).toBe(false)
        expect(view.messages).toEqual(['已删除筛选：' + label])
        expectButton(view, '撤销', undo)
        app.setItem.mockImplementationOnce(() => { throw new Error('写入失败') })
        view.click(undo)
      },
      view => {
        expect(view.messages).toEqual(['已删除筛选：' + label, '恢复失败：' + label])
        expectButton(view, '撤销', undo)
        view.click(undo)
      },
      view => {
        expect(view.messages).toEqual([])
        expect(view.buttons.has(undo)).toBe(false)
        expect(view.buttons.has('删除常用筛选：' + label)).toBe(true)
      },
    )
    expect(app.onRestore).toHaveBeenLastCalledWith({ preset: latest, index: 0 })
    expect(app.data.raw).toBe(serializeFilterPresets([latest]))
  })

  it('导入完整快照后同时清除撤销按钮和提示，撤回导入也不会重现', () => {
    const app = session([grove, lake])
    app.open(
      removeGrove,
      view => {
        expect(view.messages).toEqual([groveMessage])
        expectButton(view, '撤销', groveUndo)
        view.sync(mergeFilterPresets([lake], [grove]).merged)
      },
      view => {
        expect(view.names).toEqual(['湖畔', '林间'])
        expect(view.messages).toEqual([])
        expect(view.buttons.has(groveUndo)).toBe(false)
        expect(view.buttons.has('撤销')).toBe(false)
        view.sync([lake])
      },
      view => {
        expect(view.names).toEqual(['湖畔'])
        expect(view.messages).toEqual([])
        expect(view.buttons.has('撤销')).toBe(false)
      },
    )
    expect(app.setItem).toHaveBeenCalledOnce()
  })

  it('同名、标签顺序不同但条件等价、已满 20 个时保留原标签，解除冲突后可恢复', () => {
    const pair = normalizeFilterPreset({ ...grove, filter: { query: '', tag: '松树', tags: ['松树', '草地'] } })
    const equivalent = { ...lake, filter: { query: '', tag: '草地', tags: ['草地', '松树'] } }
    const full = Array.from({ length: 20 }, (_, i) => ({
      id: 'hill' + i, name: '山坡' + i, filter: { query: '山峰' + i, tag: null },
    }))
    const label = '林间（#松树 / #草地（满足任意））'
    const undo = '撤销删除常用筛选：' + label
    const message = '已删除筛选：' + label
    const app = session([pair])
    app.open(
      click('删除常用筛选：' + label),
      view => view.sync([{ ...lake, name: pair.name }]), click(undo),
      view => {
        expect(view.messages).toEqual([message, '已有相同筛选，无法恢复：' + label])
        expectButton(view, '撤销', undo)
        view.sync([equivalent])
      },
      click(undo),
      view => {
        expect(view.messages).toEqual([message, '已有相同筛选，无法恢复：' + label])
        expectButton(view, '撤销', undo)
        view.sync(full)
      },
      click(undo),
      view => {
        expect(view.messages).toEqual([message, '最多保存 20 个常用筛选，无法恢复：' + label])
        expectButton(view, '撤销', undo)
        expect(app.setItem).toHaveBeenCalledOnce()
        view.sync([])
      },
      view => {
        expect(view.messages).toEqual([message])
        view.click(undo)
      },
      view => {
        expect(view.messages).toEqual([])
        expect(view.buttons.has(undo)).toBe(false)
        expect(view.buttons.has('删除常用筛选：' + label)).toBe(true)
      },
    )
    expect(app.setItem).toHaveBeenCalledTimes(2)
  })
})

describe('管理面板的编辑按钮与撤销条', () => {
  it('排序保留撤销重命名，查找隐藏编辑行后确认更新会切换到撤销更新', () => {
    const app = session([grove, lake], { query: '', tag: null, pinnedOnly: true })
    const rename = '重命名常用筛选：林间（#松树）'
    const previous = '撤销重命名：松林（#松树）'
    const updated = '撤销更新：湖畔（仅看置顶）'
    app.manage(
      click(rename), view => view.change(rename, '松林'), click('保存重命名：林间（#松树）'),
      click('下移常用筛选：松林（#松树）'),
      view => {
        expect(view.messages).toEqual(['已重命名筛选：松林（#松树）'])
        expectButton(view, '撤销', previous)
        view.click('上移常用筛选：松林（#松树）')
      },
      click('重命名常用筛选：湖畔（#芦苇）'),
      view => view.change('查找筛选', '松林'),
      view => {
        expectButton(view, '撤销', previous)
        expectButton(view, '取消', '取消重命名：湖畔（#芦苇）')
        expectButton(view, '保存', '保存重命名：湖畔（#芦苇）')
        expect(view.buttons.get('下移常用筛选：松林（#松树）')?.props.disabled).toBe(true)
        view.click('用当前搜索更新：湖畔（#芦苇）')
      },
      view => {
        expectButton(view, '取消', '取消更新：湖畔（更新为：仅看置顶）')
        expectButton(view, '更新', '更新常用筛选：湖畔（更新为：仅看置顶）')
        view.click('更新')
      },
      view => {
        expect(view.messages).toEqual(['已更新筛选：湖畔（仅看置顶）'])
        expectButton(view, '撤销', updated)
        expect(view.buttons.has(previous)).toBe(false)
        expect(view.buttons.has('删除常用筛选：湖畔（仅看置顶）')).toBe(false)
        view.click(updated)
      },
      view => {
        expect(view.value('查找筛选')).toBe('松林')
        expect(view.buttons.has(updated)).toBe(false)
        expect(view.messages).toEqual([])
      },
    )
    expect(app.setItem).toHaveBeenCalledTimes(5)
  })

  it('标签改名后保留预览目标，合并移除编辑项后退回原草稿并保留另一项的撤销', () => {
    const hill = normalizeFilterPreset({ id: 'hill', name: '山坡', filter: { query: '', tag: '草地' } })
    const app = session([grove, lake, hill], { query: '晨雾', tag: null })
    const renamed = syncFilterPresetsOnTagRename([grove, lake], {
      kind: 'rename', sourceTag: '芦苇', targetTag: '蒲草', affectedCount: 1,
    })
    const edit = '重命名常用筛选：湖畔（#芦苇）'
    const undo = '撤销删除：山坡（#草地）'
    const html = app.manage(
      click('删除常用筛选：山坡（#草地）'),
      click(edit), view => view.change(edit, '湖边'),
      click('用当前搜索更新：湖畔（#芦苇）'),
      view => view.sync(renamed),
      view => {
        expectButton(view, '取消', '取消更新：湖畔（更新为：关键词 "晨雾"）')
        expectButton(view, '更新', '更新常用筛选：湖畔（更新为：关键词 "晨雾"）')
        expect(view.buttons.get('更新')?.props.disabled).toBe(true)
        expectButton(view, '撤销', undo)
        view.sync(syncFilterPresetsOnTagRename(renamed, '蒲草', '松树'))
      },
      view => {
        expect(view.buttons.has('更新')).toBe(false)
        expect(view.value(edit)).toBe('湖边')
        expectButton(view, '取消', '取消重命名：湖畔（#芦苇）')
        expectButton(view, '保存', '保存重命名：湖畔（#芦苇）')
        expect(view.buttons.get('保存')?.props.disabled).toBe(true)
        expect(view.messages).toEqual(['已删除筛选：山坡（#草地）', '这个筛选已变化，请取消后重新编辑：湖畔（#芦苇）'])
        expectButton(view, '撤销', undo)
      },
    )
    expect(html).toContain('aria-label="常用筛选：林间（#松树）"')
    expect(html).not.toContain('aria-label="常用筛选：湖畔')
    expect(app.setItem).toHaveBeenCalledOnce()
  })

  it('导入占用已删名称时撤销仍读出删除时的条件，撤回导入后可以重试', () => {
    const app = session([grove, lake])
    const incoming = normalizeFilterPreset({ id: 'path', name: '林间', filter: { query: '', tag: '石径' } })
    const undo = '撤销删除：林间（#松树）'
    app.manage(
      removeGrove,
      view => view.sync(mergeFilterPresets([lake], [incoming]).merged),
      click(undo),
      view => {
        expect(view.buttons.has('删除常用筛选：林间（#石径）')).toBe(true)
        expect(view.messages).toEqual([groveMessage, '已有相同筛选，无法恢复：林间（#松树）'])
        expectButton(view, '撤销', undo)
        view.sync([lake])
      },
      click(undo),
      view => {
        expect(view.buttons.has('删除常用筛选：林间（#松树）')).toBe(true)
        expect(view.messages).toEqual([])
        expect(view.buttons.has(undo)).toBe(false)
      },
    )
    expect(app.data.raw).toBe(serializeFilterPresets([grove, lake]))
    expect(app.setItem).toHaveBeenCalledTimes(2)
  })
})
