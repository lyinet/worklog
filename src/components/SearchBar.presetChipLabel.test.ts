import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { normalizeFilterPreset } from '../domain/filterPresets'
import { EMPTY_FILTERS, hasActiveFilters, type SearchFilters } from '../domain/search'
import { SearchBar } from './SearchBar'
import { click, controls, session } from './SearchBar.preset.testUtils'

type Buttons = ReturnType<typeof controls>['buttons']

function expectChip(buttons: Buttons, name: string, conditions: string) {
  const label = `应用常用筛选：${name}（${conditions}）`
  const apply = buttons.get(label)
  expect(apply?.props['aria-label']).toBe(label)
  expect(apply?.props.title).toBe(conditions)
  expect(apply?.props.children).toBe(name)
  expect(buttons.get(name)).toBe(apply)
}

function renderChips(filter: Partial<SearchFilters>, filters = EMPTY_FILTERS) {
  const onAction = vi.fn(() => ({ ok: true, presets: [] }))
  let buttons!: Buttons
  function Probe() {
    const view = SearchBar({
      inputRef: null, filters, tags: [], entries: [], reviewOrder: 'newest', totalCount: 0,
      hasActiveFilter: hasActiveFilters(filters),
      presets: [{ id: 'plan', name: '计划', filter: { query: '', tag: null, ...filter } }],
      onChange: onAction, onClearFilters: onAction, onApplyPreset: onAction,
      onSavePreset: onAction, onDeletePreset: onAction, onRestorePreset: onAction,
      onManagePresets: onAction,
    })
    buttons = controls(view, filters).buttons
    return view
  }
  const html = renderToStaticMarkup(createElement(Probe))
  return { buttons, html, onAction }
}

const cases: { name: string; filter: Partial<SearchFilters>; conditions: string }[] = [
  { name: '空条件', filter: {}, conditions: '无筛选条件' },
  { name: '关键词', filter: { query: '草稿' }, conditions: '关键词 "草稿"' },
  { name: '仅排除', filter: { excludeQuery: ' 已完成 ' }, conditions: '排除：已完成' },
  { name: '旧数据仅有 tag', filter: { tag: '随笔' }, conditions: '#随笔' },
  { name: '单标签', filter: { tags: ['阅读'] }, conditions: '#阅读' },
  {
    name: '多标签任意',
    filter: { tags: ['阅读', '练习'], tagMatchMode: 'any' },
    conditions: '#阅读 / #练习（满足任意）',
  },
  {
    name: '多标签全部',
    filter: { tags: ['阅读', '练习'], tagMatchMode: 'all' },
    conditions: '#阅读 + #练习（满足全部）',
  },
  { name: '日期范围', filter: { dateRange: 'lastMonth' }, conditions: '上月' },
  { name: '指定日期', filter: { dayKey: '2026-05-12' }, conditions: '2026-05-12' },
  {
    name: '自选日期',
    filter: { customRange: { start: '2026-05-12', end: '2026-05-16' } },
    conditions: '2026-05-12 ~ 2026-05-16',
  },
  {
    name: '无效自选日期',
    filter: { customRange: { start: '2026-05-16', end: '2026-05-12' } },
    conditions: '自选日期（无效）',
  },
  { name: '仅看置顶', filter: { pinnedOnly: true }, conditions: '仅看置顶' },
  { name: '无标签', filter: { untaggedOnly: true }, conditions: '无标签' },
  {
    name: '组合条件',
    filter: { query: '草稿', excludeQuery: '完成', tags: ['阅读'], dateRange: 'thisYear', pinnedOnly: true },
    conditions: '关键词 "草稿" · 排除：完成 · #阅读 · 今年 · 仅看置顶',
  },
]

describe('搜索栏常用筛选的应用按钮', () => {
  it.each(cases)('$name 的无障碍名称和提示包含筛选条件', ({ filter, conditions }) => {
    const { buttons } = renderChips(filter)
    expectChip(buttons, '计划', conditions)
  })

  it('小于号、& 和引号在名称和提示中保留为文本，输出 HTML 时正确转义', () => {
    const { buttons, html } = renderChips({ query: '<草稿> & "练习"' })
    const conditions = String.raw`关键词 "<草稿> & \"练习\""`
    const escaped = String.raw`关键词 &quot;&lt;草稿&gt; &amp; \&quot;练习\&quot;&quot;`
    expectChip(buttons, '计划', conditions)
    expect(html).toContain(`aria-label="应用常用筛选：计划（${escaped}）"`)
    expect(html).toContain(`title="${escaped}"`)
  })

  it('仅当当前条件匹配时按下，删除按钮的无障碍名称包含条件且仍显示叉号', () => {
    const filter = { ...EMPTY_FILTERS, query: '草稿' }
    const { buttons } = renderChips(filter)
    expect(buttons.get('计划')?.props['aria-pressed']).toBe(false)
    expect(renderChips(filter, filter).buttons.get('计划')?.props['aria-pressed']).toBe(true)
    const remove = buttons.get('删除常用筛选：计划（关键词 "草稿"）')
    expect(remove?.props['aria-label']).toBe('删除常用筛选：计划（关键词 "草稿"）')
    expect(remove?.props.title).toBeUndefined()
    expect(remove?.props.children.props.children).toBe('×')
  })

  it('渲染不触发回调或写入存储', () => {
    const storage = { setItem: vi.fn(), removeItem: vi.fn(), clear: vi.fn() }
    vi.stubGlobal('localStorage', storage)
    try {
      const { buttons, onAction } = renderChips({ query: '草稿' })
      expect(buttons.has('计划')).toBe(true)
      expect(onAction).not.toHaveBeenCalled()
      expect(storage.setItem).not.toHaveBeenCalled()
      expect(storage.removeItem).not.toHaveBeenCalled()
      expect(storage.clear).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('常用筛选变化后搜索栏的应用按钮', () => {
  const plan = normalizeFilterPreset({ id: 'a', name: '计划', filter: { query: '', tag: '阅读' } })
  const draft = normalizeFilterPreset({ id: 'b', name: '计划一', filter: { query: '草稿', tag: null } })
  const pinned = normalizeFilterPreset({
    id: 'c', name: '计划二', filter: { query: '草稿', tag: null, pinnedOnly: true },
  })

  it('管理面板重命名后显示新名称并保留条件', () => {
    session([plan]).open(
      click('管理常用筛选'),
      view => view.manager().click('重命名常用筛选：计划（#阅读）'),
      view => view.manager().change('重命名常用筛选：计划（#阅读）', '读书计划'),
      view => view.manager().click('保存'),
      view => view.manager().click('关闭'),
      view => {
        expect(view.buttons.has('应用常用筛选：计划（#阅读）')).toBe(false)
        expectChip(view.buttons, '读书计划', '#阅读')
      },
    )
  })

  it('用当前搜索更新后，名称和提示都改用新条件', () => {
    const current = { ...EMPTY_FILTERS, query: '草稿', pinnedOnly: true }
    session([plan], current).open(
      view => {
        expectChip(view.buttons, '计划', '#阅读')
        view.click('管理常用筛选')
      },
      view => view.manager().click('重命名常用筛选：计划（#阅读）'),
      view => view.manager().click('用当前搜索更新：计划（#阅读）'),
      view => view.manager().click('更新'),
      view => view.manager().click('关闭'),
      view => {
        expectChip(view.buttons, '计划', '关键词 "草稿" · 仅看置顶')
        expect(view.buttons.get('计划')?.props['aria-pressed']).toBe(true)
      },
    )
  })

  it('同步标签改名后，条件文字使用新标签', () => {
    const renamed = normalizeFilterPreset({ ...plan, filter: { query: '', tag: '摘录' } })
    const app = session([plan])
    app.open(
      view => {
        expectChip(view.buttons, '计划', '#阅读')
        view.sync([renamed])
      },
      view => expectChip(view.buttons, '计划', '#摘录'),
    )
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('相近名称分别说明各自条件，按完整名称应用时只有目标按钮按下', () => {
    const app = session([plan, draft, pinned])
    app.open(
      view => {
        expectChip(view.buttons, '计划', '#阅读')
        expectChip(view.buttons, '计划一', '关键词 "草稿"')
        expectChip(view.buttons, '计划二', '关键词 "草稿" · 仅看置顶')
        view.click('应用常用筛选：计划一（关键词 "草稿"）')
      },
      view => {
        expect(view.buttons.get('计划')?.props['aria-pressed']).toBe(false)
        expect(view.buttons.get('计划一')?.props['aria-pressed']).toBe(true)
        expect(view.buttons.get('计划二')?.props['aria-pressed']).toBe(false)
      },
    )
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('撤销删除后在原位置恢复按钮的无障碍名称和提示', () => {
    session([plan, draft, pinned]).open(
      click('删除常用筛选：计划一（关键词 "草稿"）'),
      view => {
        expect(view.names).toEqual(['计划', '计划二'])
        expect(view.buttons.has('应用常用筛选：计划一（关键词 "草稿"）')).toBe(false)
        view.click('撤销')
      },
      view => {
        expect(view.names).toEqual(['计划', '计划一', '计划二'])
        expectChip(view.buttons, '计划一', '关键词 "草稿"')
      },
    )
  })

  it.each(['管理', '管理常用筛选'])('筛选名为「%s」时不覆盖管理按钮的索引', name => {
    // 管理按钮显示「管理」，controls 用其 aria-label「管理常用筛选」建索引。
    session([{ ...plan, name }]).open(
      view => {
        const manage = view.buttons.get('管理常用筛选')
        const apply = view.buttons.get(`应用常用筛选：${name}（#阅读）`)
        expect(manage?.props.children).toBe('管理')
        expect(manage?.props.title).toBeUndefined()
        expect(apply?.props.children).toBe(name)
        expect(apply).not.toBe(manage)
        view.click('管理常用筛选')
      },
      view => expect(view.manager().buttons.has(`重命名常用筛选：${name}（#阅读）`)).toBe(true),
    )
  })
})
