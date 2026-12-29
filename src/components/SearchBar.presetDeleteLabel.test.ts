import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { EMPTY_FILTERS, type SearchFilters } from '../domain/search'
import { SearchBar } from './SearchBar'
import { buttonLabels, click, controls, session } from './SearchBar.preset.testUtils'

function renderChip(filter: Partial<SearchFilters>) {
  const onAction = vi.fn(() => ({ ok: true, presets: [] }))
  let buttons!: ReturnType<typeof controls>['buttons']
  function Probe() {
    const view = SearchBar({
      inputRef: null, filters: EMPTY_FILTERS, tags: [], entries: [], reviewOrder: 'newest', totalCount: 0,
      hasActiveFilter: false,
      presets: [{ id: 'garden', name: '花园', filter: { query: '', tag: null, ...filter } }],
      onChange: onAction, onClearFilters: onAction, onApplyPreset: onAction,
      onSavePreset: onAction, onDeletePreset: onAction, onRestorePreset: onAction,
      onManagePresets: onAction,
    })
    buttons = controls(view, EMPTY_FILTERS).buttons
    return view
  }
  renderToStaticMarkup(createElement(Probe))
  expect(onAction).not.toHaveBeenCalled()
  return buttons
}

function deleteLabels(view: ReturnType<typeof controls>) {
  return buttonLabels(view.buttons).filter(label => label.startsWith('删除常用筛选：'))
}

const cases: { name: string; filter: Partial<SearchFilters>; conditions: string }[] = [
  { name: '空条件', filter: {}, conditions: '无筛选条件' },
  { name: '关键词', filter: { query: ' 春天 ' }, conditions: '关键词 "春天"' },
  { name: '排除', filter: { excludeQuery: ' 雨天 ' }, conditions: '排除：雨天' },
  { name: '旧数据仅有 tag', filter: { tag: '松树' }, conditions: '#松树' },
  { name: '单标签', filter: { tags: ['草地'] }, conditions: '#草地' },
  {
    name: '多标签任意',
    filter: { tags: ['松树', '草地'], tagMatchMode: 'any' },
    conditions: '#松树 / #草地（满足任意）',
  },
  {
    name: '多标签全部',
    filter: { tags: ['松树', '草地'], tagMatchMode: 'all' },
    conditions: '#松树 + #草地（满足全部）',
  },
  { name: '日期范围', filter: { dateRange: 'thisWeek' }, conditions: '本周' },
  { name: '指定日期', filter: { dayKey: '2026-04-05' }, conditions: '2026-04-05' },
  {
    name: '自选日期',
    filter: { customRange: { start: '2026-04-05', end: '2026-04-08' } },
    conditions: '2026-04-05 ~ 2026-04-08',
  },
  {
    name: '无效自选日期',
    filter: { customRange: { start: '2026-04-08', end: '2026-04-05' } },
    conditions: '自选日期（无效）',
  },
  { name: '仅看置顶', filter: { pinnedOnly: true }, conditions: '仅看置顶' },
  { name: '无标签', filter: { untaggedOnly: true }, conditions: '无标签' },
  {
    name: '组合条件',
    filter: { query: '春天', excludeQuery: '雨天', tags: ['草地'], dateRange: 'lastMonth', pinnedOnly: true },
    conditions: '关键词 "春天" · 排除：雨天 · #草地 · 上月 · 仅看置顶',
  },
]

describe('搜索栏常用筛选的删除按钮', () => {
  it.each(cases)('$name 时删除和应用按钮读出相同条件，删除按钮仍显示叉号', ({ filter, conditions }) => {
    const buttons = renderChip(filter)
    const label = `删除常用筛选：花园（${conditions}）`
    const remove = buttons.get(label)
    expect(remove?.props['aria-label']).toBe(label)
    expect(buttons.get('花园')?.props['aria-label']).toBe(`应用常用筛选：花园（${conditions}）`)
    expect(remove?.props.children.type).toBe('span')
    expect(remove?.props.children.props['aria-hidden']).toBe('true')
    expect(remove?.props.children.props.children).toBe('×')
  })

  it('静态 HTML 转义名称和关键词中的特殊字符，保留中文和表情', () => {
    const name = `<春> & "花" '🌷'`
    const query = `<叶> & "风" '🍃'`
    const app = session([{ id: 'spring', name, filter: { query, tag: null } }])
    const html = app.open()
    const escapedName = '&lt;春&gt; &amp; &quot;花&quot; &#x27;🌷&#x27;'
    const escapedQuery = String.raw`&quot;&lt;叶&gt; &amp; \&quot;风\&quot; &#x27;🍃&#x27;&quot;`
    expect(html).toContain(`aria-label="删除常用筛选：${escapedName}（关键词 ${escapedQuery}）"`)
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('渲染多个筛选时按顺序保留完整名称且不写存储', () => {
    const app = session([
      {
        id: 'grove', name: '林间（春）',
        filter: { query: '', tag: '松树', tags: ['松树', '草地'], tagMatchMode: 'any' },
      },
      { id: 'lake', name: '湖畔', filter: { query: '水面', tag: null } },
    ])
    app.open(view => {
      expect(view.names).toEqual(['林间（春）', '湖畔'])
      expect(view.buttons.has('删除常用筛选：林间（春）（#松树 / #草地（满足任意））')).toBe(true)
      expect(view.buttons.has('删除常用筛选：湖畔（关键词 "水面"）')).toBe(true)
    })
    expect(app.setItem).not.toHaveBeenCalled()
  })
})

describe('常用筛选变化后搜索栏的删除按钮', () => {
  const grove = { id: 'grove', name: '林间', filter: { query: '', tag: '松树' } }
  const lake = { id: 'lake', name: '湖畔', filter: { query: '水面', tag: null } }
  const groveLabel = '删除常用筛选：林间（#松树）'
  const lakeLabel = '删除常用筛选：湖畔（关键词 "水面"）'

  it('搜索栏和管理面板的删除按钮都保留带括号的完整名称和条件', () => {
    const named = { ...grove, name: '林间（清晨(小雨)）' }
    const app = session([named, lake])
    app.open(click('管理常用筛选'), view => {
      const manager = view.manager()
      expect(deleteLabels(manager)).toEqual(['删除常用筛选：林间（清晨(小雨)）（#松树）', lakeLabel])
      expect(manager.names).toEqual([])
      expect(view.names).toEqual([named.name, lake.name])
      expect(deleteLabels(view)).toEqual(['删除常用筛选：林间（清晨(小雨)）（#松树）', lakeLabel])
    })
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('重命名时保留原条件，撤销后恢复原名称', () => {
    const app = session([grove])
    app.open(
      click('管理常用筛选'),
      view => view.manager().click('重命名常用筛选：林间（#松树）'),
      view => view.manager().change('重命名常用筛选：林间（#松树）', '山林'),
      view => {
        expect(deleteLabels(view)).toEqual([groveLabel])
        expect(app.setItem).not.toHaveBeenCalled()
        view.manager().click('保存')
      },
      view => {
        expect(deleteLabels(view)).toEqual(['删除常用筛选：山林（#松树）'])
        expect(app.setItem).toHaveBeenCalledTimes(1)
        view.manager().click('撤销')
      },
      view => expect(deleteLabels(view)).toEqual([groveLabel]),
    )
    expect(app.setItem).toHaveBeenCalledTimes(2)
  })

  it('用当前搜索更新后读出新条件，撤销后恢复原条件', () => {
    const current = { ...EMPTY_FILTERS, query: '微风', pinnedOnly: true }
    const app = session([grove], current)
    app.open(
      click('管理常用筛选'),
      view => view.manager().click('重命名常用筛选：林间（#松树）'),
      view => view.manager().click('用当前搜索更新：林间（#松树）'),
      view => {
        expect(deleteLabels(view)).toEqual([groveLabel])
        expect(app.setItem).not.toHaveBeenCalled()
        view.manager().click('更新')
      },
      view => {
        expect(deleteLabels(view)).toEqual(['删除常用筛选：林间（关键词 "微风" · 仅看置顶）'])
        expect(app.setItem).toHaveBeenCalledTimes(1)
        view.manager().click('撤销')
      },
      view => expect(deleteLabels(view)).toEqual([groveLabel]),
    )
    expect(app.setItem).toHaveBeenCalledTimes(2)
  })

  it('同步标签改名后只替换条件中的标签', () => {
    const app = session([grove])
    app.open(
      view => {
        expect(deleteLabels(view)).toEqual([groveLabel])
        view.sync([{ ...grove, filter: { ...grove.filter, tag: '杉树' } }])
      },
      view => expect(deleteLabels(view)).toEqual(['删除常用筛选：林间（#杉树）']),
    )
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('同步其他标签页的改动后按新顺序读出最新名称和条件', () => {
    const app = session([grove, lake])
    app.open(
      view => {
        expect(deleteLabels(view)).toEqual([groveLabel, lakeLabel])
        view.sync([{ ...lake, name: '溪边', filter: { query: '流水', tag: null } }, grove])
      },
      view => {
        expect(view.names).toEqual(['溪边', '林间'])
        expect(deleteLabels(view)).toEqual(['删除常用筛选：溪边（关键词 "流水"）', groveLabel])
      },
    )
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('删除中间一项不改变其余按钮，撤销后在原位置读出原条件', () => {
    const rain = { id: 'rain', name: '湖畔（雨）', filter: { ...lake.filter, pinnedOnly: true } }
    const rainLabel = '删除常用筛选：湖畔（雨）（关键词 "水面" · 仅看置顶）'
    const app = session([grove, rain, lake])
    app.open(
      view => {
        expect(deleteLabels(view)).toEqual([groveLabel, rainLabel, lakeLabel])
        expect(app.setItem).not.toHaveBeenCalled()
        view.click(rainLabel)
      },
      view => {
        expect(view.names).toEqual(['林间', '湖畔'])
        expect(deleteLabels(view)).toEqual([groveLabel, lakeLabel])
        expect(app.setItem).toHaveBeenCalledTimes(1)
        view.click('撤销')
      },
      view => {
        expect(view.names).toEqual(['林间', '湖畔（雨）', '湖畔'])
        expect(deleteLabels(view)).toEqual([groveLabel, rainLabel, lakeLabel])
      },
    )
    expect(app.setItem).toHaveBeenCalledTimes(2)
  })
})
