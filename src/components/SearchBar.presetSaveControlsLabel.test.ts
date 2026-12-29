import { describe, expect, it } from 'vitest'
import { normalizeFilterPreset } from '../domain/filterPresets'
import { EMPTY_FILTERS, type SearchFilters } from '../domain/search'
import { click, controls, session } from './SearchBar.preset.testUtils'

const morning = { ...EMPTY_FILTERS, query: '晨光' }
const morningConditions = '关键词 "晨光"'

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#x27;')
}

type View = ReturnType<typeof controls>

function expectSaveEntry(view: View, conditions: string) {
  const label = `保存当前筛选（${conditions}）`
  const button = view.buttons.get(label)
  expect(button?.props['aria-label']).toBe(label)
  expect(button?.props.children).toBe('保存当前筛选')
}

function expectNamingInput(view: View, conditions: string) {
  expect(view.value(`常用筛选名称（${conditions}）`)).toBe('')
}

describe('搜索栏保存常用筛选控件和反馈名称', () => {
  it('单一条件的入口带条件，保留可见文字和按文字点击能力', () => {
    const app = session([], morning)
    app.open(
      view => {
        const label = `保存当前筛选（${morningConditions}）`
        const button = view.buttons.get(label)
        expect(button?.props['aria-label']).toBe(label)
        expect(button?.props.children).toBe('保存当前筛选')
        expect(view.buttons.get('保存当前筛选')).toBe(button)
        view.click('保存当前筛选')
      },
      view => {
        expect(view.value(`常用筛选名称（${morningConditions}）`)).toBe('')
        expect(view.value('常用筛选名称')).toBe('')
      },
    )
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('多个条件组合时入口和名称输入框使用完整条件文字', () => {
    const filters: SearchFilters = {
      ...morning,
      excludeQuery: '薄雾',
      tags: ['松树', '芦苇'],
      tagMatchMode: 'all',
      dateRange: 'thisWeek',
      pinnedOnly: true,
    }
    const conditions = '关键词 "晨光" · 排除：薄雾 · #松树 + #芦苇（满足全部） · 本周 · 仅看置顶'
    const app = session([], filters)
    app.open(
      click(`保存当前筛选（${conditions}）`),
      view => {
        expect(view.buttons.has(`保存常用筛选（${conditions}）`)).toBe(true)
        expect(view.value(`常用筛选名称（${conditions}）`)).toBe('')
      },
    )
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('各类单项条件和组合条件都出现在入口及名称输入框中', () => {
    const cases: Array<{ filters: SearchFilters; conditions: string }> = [
      { filters: { ...EMPTY_FILTERS, excludeQuery: '薄雾' }, conditions: '排除：薄雾' },
      {
        filters: { ...EMPTY_FILTERS, tags: ['松树', '芦苇'], tagMatchMode: 'any' },
        conditions: '#松树 / #芦苇（满足任意）',
      },
      {
        filters: { ...EMPTY_FILTERS, tags: ['松树', '芦苇'], tagMatchMode: 'all' },
        conditions: '#松树 + #芦苇（满足全部）',
      },
      { filters: { ...EMPTY_FILTERS, dateRange: 'thisWeek' }, conditions: '本周' },
      { filters: { ...EMPTY_FILTERS, dayKey: '2026-03-03' }, conditions: '2026-03-03' },
      {
        filters: { ...EMPTY_FILTERS, customRange: { start: '2026-03-01', end: '2026-03-07' } },
        conditions: '2026-03-01 ~ 2026-03-07',
      },
      { filters: { ...EMPTY_FILTERS, pinnedOnly: true }, conditions: '仅看置顶' },
      { filters: { ...EMPTY_FILTERS, untaggedOnly: true }, conditions: '无标签' },
      {
        filters: {
          ...EMPTY_FILTERS, excludeQuery: '薄雾', tags: ['松树', '芦苇'], tagMatchMode: 'all',
          customRange: { start: '2026-03-01', end: '2026-03-07' }, pinnedOnly: true,
        },
        conditions: '排除：薄雾 · #松树 + #芦苇（满足全部） · 2026-03-01 ~ 2026-03-07 · 仅看置顶',
      },
    ]
    for (const { filters, conditions } of cases) {
      const app = session([], filters)
      app.open(
        view => {
          expectSaveEntry(view, conditions)
          view.click(`保存当前筛选（${conditions}）`)
        },
        view => {
          expectNamingInput(view, conditions)
          expect(view.buttons.get(`保存常用筛选（${conditions}）`)).toBeDefined()
        },
      )
      expect(app.setItem).not.toHaveBeenCalled()
    }
  })

  it('无效自选日期时入口禁用，改为有效日期后恢复', () => {
    const app = session([{
      id: 'spring', name: '早春', filter: { ...EMPTY_FILTERS, customRange: { start: '2026-03-01', end: '2026-03-07' } },
    }], { ...EMPTY_FILTERS, dateRange: 'thisWeek' })
    app.open(
      view => {
        view.click('自选日期')
      },
      view => {
        const conditions = '自选日期（无效）'
        const button = view.buttons.get(`保存当前筛选（${conditions}）`)
        expect(button?.props.disabled).toBe(true)
        expect(button?.props['aria-label']).toBe(`保存当前筛选（${conditions}）`)
        view.click('应用常用筛选：早春（2026-03-01 ~ 2026-03-07）')
      },
      view => {
        const button = view.buttons.get('保存当前筛选（2026-03-01 ~ 2026-03-07）')
        expect(button?.props.disabled).toBe(false)
        view.click('保存当前筛选')
      },
      view => expect(view.value('常用筛选名称（2026-03-01 ~ 2026-03-07）')).toBe(''),
    )
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('特殊字符、中文、表情和括号在静态名称及失败提示中正确转义', () => {
    const query = `<松> & "湖" '🌲'（晨光）`
    const filters: SearchFilters = { ...EMPTY_FILTERS, query }
    const conditions = `关键词 ${JSON.stringify(query)}`
    const escaped = escapeHtml(conditions)
    const app = session([], filters)
    const entryHtml = app.open()
    expect(entryHtml).toContain(`aria-label="保存当前筛选（${escaped}）"`)
    const namingHtml = app.open(click(`保存当前筛选（${conditions}）`), click('保存'))
    expect(namingHtml).toContain(`aria-label="常用筛选名称（${escaped}）"`)
    expect(namingHtml).toContain(escapeHtml(`请输入名称（${conditions}）`))
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('命名期间条件变化会更新输入框和失败提示，清空全部条件会结束命名', () => {
    const initial: SearchFilters = { ...EMPTY_FILTERS, query: '晨光', excludeQuery: '薄雾', tags: ['松树'] }
    const app = session([], initial)
    app.open(
      click('保存当前筛选'),
      click('保存'),
      view => {
        expect(view.messages).toEqual(['请输入名称（关键词 "晨光" · 排除：薄雾 · #松树）'])
        view.change('搜索记录或标签', '湖畔')
      },
      view => {
        const conditions = '关键词 "湖畔" · 排除：薄雾 · #松树'
        expect(view.messages).toEqual([`请输入名称（${conditions}）`])
        expect(view.value(`常用筛选名称（${conditions}）`)).toBe('')
        view.click('无标签')
      },
      view => {
        const conditions = '关键词 "湖畔" · 排除：薄雾 · 无标签'
        expect(view.messages).toEqual([`请输入名称（${conditions}）`])
        expect(view.value(`常用筛选名称（${conditions}）`)).toBe('')
        view.change('排除', '')
      },
      view => {
        const conditions = '关键词 "湖畔" · 无标签'
        expect(view.messages).toEqual([`请输入名称（${conditions}）`])
        expect(view.value(`常用筛选名称（${conditions}）`)).toBe('')
        view.click('清空全部筛选')
      },
      view => {
        expect(view.value('常用筛选名称')).toBeUndefined()
        expect(view.messages).toEqual([])
        expect(view.buttons.has('保存当前筛选')).toBe(false)
      },
    )
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('名称为空、重名、重复筛选、达到上限和写入失败都保留带条件的草稿提示，成功后清除', () => {
    const empty = session([], morning)
    empty.open(
      click('保存当前筛选'), click('保存'),
      view => {
        expect(view.messages).toEqual(['请输入名称（关键词 "晨光"）'])
        expect(view.value('常用筛选名称')).toBe('')
        view.change('常用筛选名称', '林间')
      },
      view => view.click('保存'),
      view => {
        expect(view.messages).toEqual([])
        expect(view.value('常用筛选名称')).toBeUndefined()
      },
    )

    const duplicateName = session([
      normalizeFilterPreset({ id: 'lake', name: '林间', filter: { query: '湖畔', tag: null } }),
    ], morning)
    duplicateName.open(
      click('保存当前筛选'),
      view => view.change('常用筛选名称', '林间'),
      click('保存'),
      view => {
        expect(view.messages).toEqual(['名称已存在（关键词 "晨光"）'])
        expect(view.value('常用筛选名称')).toBe('林间')
        view.change('常用筛选名称', '林间二')
      },
      view => view.click('保存'),
      view => expect(view.messages).toEqual([]),
    )

    const duplicateFilter = session([
      normalizeFilterPreset({ id: 'morning', name: '林间', filter: morning }),
    ], morning)
    duplicateFilter.open(
      click('保存当前筛选'),
      view => view.change('常用筛选名称', '湖畔'),
      click('保存'),
      view => {
        expect(view.messages).toEqual(['筛选已保存（关键词 "晨光"）'])
        expect(view.value('常用筛选名称')).toBe('湖畔')
        view.change('搜索记录或标签', '湖畔')
      },
      view => view.click('保存'),
      view => expect(view.messages).toEqual([]),
    )

    const full = Array.from({ length: 20 }, (_, index) => normalizeFilterPreset({
      id: `full-${index}`, name: `林间${index}`, filter: { query: `湖畔${index}`, tag: null },
    }))
    const limit = session(full, morning)
    limit.open(
      click('保存当前筛选'),
      view => view.change('常用筛选名称', '林间新'),
      click('保存'),
      view => {
        expect(view.messages).toEqual(['最多保存 20 个（关键词 "晨光"）'])
        expect(view.value('常用筛选名称')).toBe('林间新')
        view.sync(full.slice(0, 1))
      },
      view => view.click('保存'),
      view => {
        expect(view.messages).toEqual([])
        expect(view.value('常用筛选名称')).toBeUndefined()
      },
    )

    const storage = session([], morning)
    storage.setItem.mockImplementationOnce(() => { throw new Error('写入失败') })
    storage.open(
      click('保存当前筛选'),
      view => view.change('常用筛选名称', '林间写入'),
      click('保存'),
      view => {
        expect(view.messages).toEqual(['保存失败（关键词 "晨光"）'])
        expect(view.value('常用筛选名称')).toBe('林间写入')
      },
      view => view.click('保存'),
      view => {
        expect(view.messages).toEqual([])
        expect(view.value('常用筛选名称')).toBeUndefined()
      },
    )
  })

  it('Enter 保存失败显示带条件提示，IME 组合中的 Enter 不保存', () => {
    const app = session([], morning)
    app.open(
      click('保存当前筛选'),
      view => {
        view.keyDown('常用筛选名称', 'Enter', true)
        expect(view.messages).toEqual([])
        expect(view.value('常用筛选名称')).toBe('')
        view.keyDown('常用筛选名称', 'Enter', false, 229)
        expect(view.messages).toEqual([])
        expect(app.setItem).not.toHaveBeenCalled()
        view.keyDown('常用筛选名称', 'Enter')
      },
      view => {
        expect(view.messages).toEqual(['请输入名称（关键词 "晨光"）'])
        expect(view.value('常用筛选名称')).toBe('')
        view.change('常用筛选名称', '林间')
      },
      view => view.keyDown('常用筛选名称', 'Enter'),
      view => {
        expect(view.messages).toEqual([])
        expect(view.value('常用筛选名称')).toBeUndefined()
      },
    )
    expect(app.setItem).toHaveBeenCalledOnce()
  })

  it('取消后重新打开时输入框名称跟随重新打开时的条件', () => {
    const app = session([], morning)
    app.open(
      click('保存当前筛选'),
      view => view.click('取消'),
      view => view.change('搜索记录或标签', '湖畔'),
      view => {
        expect(view.buttons.has('保存当前筛选（关键词 "湖畔"）')).toBe(true)
        view.click('保存当前筛选')
      },
      view => {
        expect(view.value('常用筛选名称（关键词 "湖畔"）')).toBe('')
        expect(view.value('常用筛选名称（关键词 "晨光"）')).toBeUndefined()
      },
    )
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('空名称保存失败时提示带条件，命名区保持打开', () => {
    const app = session([], morning)
    const html = app.open(
      click('保存当前筛选'),
      click('保存'),
      view => {
        expect(view.messages).toEqual([`请输入名称（${morningConditions}）`])
        expect(view.value('常用筛选名称')).toBe('')
        expect(view.buttons.get(`保存常用筛选（${morningConditions}）`)).toBeDefined()
      },
    )
    expect(html).toMatch(/<p role="status" class="[^"]*min-w-0[^"]*\[overflow-wrap:anywhere\][^"]*">/)
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('管理面板的关闭、返回和查找清除名称保持面板级语义', () => {
    const presets = [{ id: 'grove', name: '林间', filter: { ...EMPTY_FILTERS, query: '晨光' } }]

    const titleClose = session(presets)
    titleClose.manage(view => {
      expect(view.buttons.get('关闭')?.props.children).toBe('关闭')
      expect(view.buttons.get('关闭')?.props['aria-label']).toBeUndefined()
      view.click('关闭')
    })
    expect(titleClose.setItem).not.toHaveBeenCalled()

    const backdropClose = session(presets)
    backdropClose.manage(view => {
      const button = view.buttons.get('关闭常用筛选管理')
      expect(button?.props['aria-label']).toBe('关闭常用筛选管理')
      view.click('关闭常用筛选管理')
    })
    expect(backdropClose.setItem).not.toHaveBeenCalled()

    const returnButton = session(presets)
    returnButton.manage(view => {
      expect(returnButton.setItem).not.toHaveBeenCalled()
      expect(view.buttons.get('返回')?.props.children).toBe('返回')
      expect(view.buttons.get('返回')?.props['aria-label']).toBeUndefined()
      view.click('返回')
    })
    expect(returnButton.setItem).not.toHaveBeenCalled()

    const clearQuery = session(presets)
    clearQuery.manage(
      view => view.change('查找筛选', '晨'),
      view => {
        const button = view.buttons.get('清除查找')
        expect(button?.props['aria-label']).toBe('清除查找')
        view.click('清除查找')
      },
      view => expect(view.value('查找筛选')).toBe(''),
    )
    expect(clearQuery.setItem).not.toHaveBeenCalled()

    const noMatchClear = session(presets)
    noMatchClear.manage(
      view => view.change('查找筛选', '湖畔'),
      view => {
        const button = view.buttons.get('清除查找')
        expect(button?.props.children).toBe('清除查找')
        expect(button?.props['aria-label']).toBeUndefined()
        view.click('清除查找')
      },
    )
    expect(noMatchClear.setItem).not.toHaveBeenCalled()
  })

  it('渲染和打开命名区不写存储', () => {
    const app = session([], morning)
    app.open()
    expect(app.setItem).not.toHaveBeenCalled()
    app.open(click('保存当前筛选'), view => {
      expect(view.value('常用筛选名称')).toBe('')
    })
    expect(app.setItem).not.toHaveBeenCalled()
  })
})
