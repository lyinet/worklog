import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { normalizeFilterPreset, type FilterPreset } from '../domain/filterPresets'
import { EMPTY_FILTERS } from '../domain/search'
import { describeSearchConditions } from '../domain/summary'
import { SearchBar } from './SearchBar'
import { click, controls, session } from './SearchBar.preset.testUtils'

function presetLabel(preset: FilterPreset): string {
  return `${preset.name}（${describeSearchConditions(preset.filter) ?? '无筛选条件'}）`
}

function deletedMessage(preset: FilterPreset): string {
  return `已删除筛选：${presetLabel(preset)}`
}

function remove(preset: FilterPreset) {
  return click(`删除常用筛选：${presetLabel(preset)}`)
}

describe('搜索栏删除撤销条件标识边界', () => {
  it('名称和条件含括号且很长时撤销条使用完整条件并允许换行', () => {
    const long = normalizeFilterPreset({
      id: 'long',
      name: '林间（清晨（小雨））'.repeat(3),
      filter: {
        query: '晨'.repeat(80),
        tag: '松树',
        tags: ['松树', '草地'],
        tagMatchMode: 'all',
      },
    })
    const html = session([long]).open(remove(long))
    expect(html.replaceAll('&quot;', '"')).toContain(deletedMessage(long))
    expect(html).toMatch(/<p role="status" class="[^\"]*min-w-0[^\"]*\[overflow-wrap:anywhere\][^\"]*">已删除筛选/)
    expect(html).toMatch(/<button[^>]*class="[^\"]*shrink-0[^\"]*">撤销<\/button>/)
  })

  it('没有条件的静态筛选标签回退为无筛选条件', () => {
    const empty = normalizeFilterPreset({
      id: 'empty', name: '空白（记录）', filter: { query: '', tag: null },
    })
    const onAction = vi.fn(() => ({ ok: true, presets: [] }))
    let buttons!: ReturnType<typeof controls>['buttons']
    function Probe() {
      const view = SearchBar({
        inputRef: null, filters: EMPTY_FILTERS, tags: [], entries: [], reviewOrder: 'newest', totalCount: 0,
        hasActiveFilter: false, presets: [empty], onChange: onAction, onClearFilters: onAction,
        onApplyPreset: onAction, onSavePreset: onAction, onDeletePreset: onAction,
        onRestorePreset: onAction, onManagePresets: onAction,
      })
      buttons = controls(view, EMPTY_FILTERS).buttons
      return view
    }
    renderToStaticMarkup(createElement(Probe))
    expect(buttons.has(`删除常用筛选：${presetLabel(empty)}`)).toBe(true)
    expect(onAction).not.toHaveBeenCalled()
  })

  it('连续删除只保留最后一个删除快照，撤销后恢复对应标签和顺序', () => {
    const first = normalizeFilterPreset({ id: 'first', name: '林间', filter: { query: '', tag: '松树' } })
    const second = normalizeFilterPreset({
      id: 'second', name: '湖畔（雨）', filter: { query: '水面', tag: null, pinnedOnly: true },
    })
    const app = session([first, second])
    app.open(
      remove(first),
      view => {
        remove(second)(view)
      },
      view => {
        expect(view.names).toEqual([])
        expect(view.messages).toEqual([deletedMessage(second)])
        view.click('撤销')
      },
      view => {
        expect(view.names).toEqual(['湖畔（雨）'])
        expect(view.buttons.has(`删除常用筛选：${presetLabel(second)}`)).toBe(true)
        expect(view.messages).toEqual([])
      },
    )
    expect(app.onRestore).toHaveBeenCalledExactlyOnceWith({ preset: second, index: 0 })
  })

  it('列表替换后同一 ID 的名称和条件按新数据重载，撤回导入后恢复原标签', () => {
    const original = normalizeFilterPreset({ id: 'same', name: '原记录', filter: { query: '晨光', tag: null } })
    const imported = normalizeFilterPreset({
      id: 'same', name: '新记录（备份）', filter: { query: '', tag: '青松' },
    })
    const app = session([original])
    app.open(
      view => {
        expect(view.buttons.has(`删除常用筛选：${presetLabel(original)}`)).toBe(true)
        view.sync([imported])
      },
      view => {
        expect(view.names).toEqual([imported.name])
        expect(view.buttons.has(`删除常用筛选：${presetLabel(imported)}`)).toBe(true)
        expect(view.buttons.has(`删除常用筛选：${presetLabel(original)}`)).toBe(false)
        view.sync([original])
      },
      view => {
        expect(view.names).toEqual([original.name])
        expect(view.buttons.has(`删除常用筛选：${presetLabel(original)}`)).toBe(true)
      },
    )
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('标签同步改变条件后标签使用新条件，撤销条仍保留删除时的旧条件', () => {
    const original = normalizeFilterPreset({ id: 'tagged', name: '林间', filter: { query: '', tag: '松树' } })
    const renamed = normalizeFilterPreset({
      id: original.id, name: original.name, filter: { query: '', tag: '青松' },
    })
    const app = session([original])
    app.open(
      remove(original),
      view => {
        view.sync([renamed])
      },
      view => {
        expect(view.buttons.has(`删除常用筛选：${presetLabel(renamed)}`)).toBe(true)
        expect(view.messages).toEqual([deletedMessage(original)])
        view.sync([])
      },
      view => {
        expect(view.messages).toEqual([deletedMessage(original)])
        view.click('撤销')
      },
      view => {
        expect(view.names).toEqual([original.name])
        expect(view.buttons.has(`删除常用筛选：${presetLabel(original)}`)).toBe(true)
        expect(view.messages).toEqual([])
      },
    )
  })
})

describe('管理面板条件标识边界', () => {
  const original = normalizeFilterPreset({ id: 'grove', name: '林间', filter: { query: '', tag: '松树' } })
  const renamed = { ...original, name: '林间（清晨）' }
  const current = { query: '晨雾', tag: null, pinnedOnly: true }
  const originalLabel = `林间（#松树）`
  const renameOriginal = `重命名常用筛选：${originalLabel}`
  const updateOriginal = `用当前搜索更新：${originalLabel}`

  it('重命名、更新、删除和撤销反馈都跟随对应条件', () => {
    const app = session([original], current)
    const renamedLabel = `${renamed.name}（#松树）`
    const updatedLabel = '林间（关键词 "晨雾" · 仅看置顶）'
    const html = app.manage(
      click(renameOriginal),
      view => {
        expect(view.value(renameOriginal)).toBe(original.name)
        view.change(renameOriginal, renamed.name)
        view.click('保存')
      },
      view => {
        expect(view.messages).toEqual([`已重命名筛选：${renamedLabel}`])
        expect(view.buttons.has(`重命名常用筛选：${renamedLabel}`)).toBe(true)
        view.click('撤销')
      },
      view => {
        expect(view.messages).toEqual([])
        view.click(renameOriginal)
      },
      view => view.click(updateOriginal),
      view => view.click('更新'),
      view => {
        expect(view.messages).toEqual([`已更新筛选：${updatedLabel}`])
        expect(view.buttons.has(`重命名常用筛选：${updatedLabel}`)).toBe(true)
        view.click('撤销')
      },
      view => {
        expect(view.messages).toEqual([])
        expect(view.buttons.has(renameOriginal)).toBe(true)
        view.click(`删除常用筛选：${originalLabel}`)
      },
      view => {
        expect(view.messages).toEqual([`已删除筛选：${originalLabel}`])
        view.click('撤销')
      },
      view => {
        expect(view.messages).toEqual([])
        expect(view.buttons.has(`删除常用筛选：${originalLabel}`)).toBe(true)
      },
    )
    expect(html).toContain(`aria-label="常用筛选：${originalLabel}"`)
  })

  it('查找筛选只保留命中行，移动按钮标签仍带条件', () => {
    const lake = normalizeFilterPreset({ id: 'lake', name: '湖畔', filter: { query: '水面', tag: null } })
    const hill = normalizeFilterPreset({
      id: 'hill', name: '山坡',
      filter: { query: '', tag: '松树', tags: ['松树', '草地'], tagMatchMode: 'all' },
    })
    const groveLabel = '常用筛选：林间（#松树）'
    const hillLabel = '常用筛选：山坡（#松树 + #草地（满足全部））'
    const app = session([lake, original, hill])
    const html = app.manage(
      view => view.change('查找筛选', '#松树'),
      view => {
        expect(view.buttons.has(`删除${groveLabel}`)).toBe(true)
        expect(view.buttons.has(`删除${hillLabel}`)).toBe(true)
        expect(view.buttons.has('删除常用筛选：湖畔（关键词 "水面"）')).toBe(false)
        expect(view.buttons.get(`上移${groveLabel}`)?.props.disabled).toBe(true)
        view.change('查找筛选', '')
      },
      view => view.click(`上移${groveLabel}`),
      view => expect(view.buttons.has(`下移${groveLabel}`)).toBe(true),
    )
    expect(html).toContain(`aria-label="${groveLabel}"`)
    expect(html).toContain(`aria-label="${hillLabel}"`)
  })

  it('恢复遇到相同条件时保留带条件的撤销提示，冲突解除后可重试', () => {
    const app = session([original])
    const conflict = normalizeFilterPreset({ id: 'other', name: '另一项', filter: original.filter })
    app.open(
      remove(original),
      view => view.sync([conflict]),
      view => view.click('撤销'),
      view => {
        expect(view.messages).toEqual([
          deletedMessage(original), `已有相同筛选，无法恢复：${presetLabel(original)}`,
        ])
        expect(view.buttons.has('撤销')).toBe(true)
        view.sync([])
      },
      view => {
        expect(view.messages).toEqual([deletedMessage(original)])
        view.click('撤销')
      },
      view => {
        expect(view.names).toEqual([original.name])
        expect(view.messages).toEqual([])
      },
    )
  })
})
