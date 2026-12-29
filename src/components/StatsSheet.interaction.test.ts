import {
  Children, createElement, isValidElement, useEffect, useRef, useState,
  type ComponentProps, type JSX, type ReactNode,
} from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../App'
import { createFilterPreset, isPresetActive, presetToFilters } from '../domain/filterPresets'
import { applyFilters, EMPTY_FILTERS } from '../domain/search'
import { computeStats } from '../domain/stats'
import type { Entry } from '../domain/types'
import * as entriesState from '../state/useEntries'
import { MenuSheet } from './MenuSheet'
import { SearchBar } from './SearchBar'
import { StatsSheet } from './StatsSheet'
import { TopBar } from './TopBar'

vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof import('react')>()
  return {
    ...react,
    useState: vi.fn(react.useState),
    useRef: vi.fn(react.useRef),
    useEffect: vi.fn(react.useEffect),
  }
})

const now = new Date(2026, 4, 6, 12).getTime()

function record(id: string, day: string, ...tags: string[]): Entry {
  const createdAt = new Date(day + 'T12:00:00').getTime()
  return { id, text: '测试记录 ' + id, tags, createdAt, updatedAt: createdAt }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(now)
  vi.stubGlobal('window', { location: { search: '' }, setTimeout, clearTimeout })
  vi.stubGlobal('requestAnimationFrame', vi.fn())
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

// 和 EntryToSnippetSheet 一样，从实际 JSX 取事件。仅在展开面板子树时替代
// hooks，每次挂载各自保留状态，App 的重新渲染仍由 React 驱动。
function mountSheet(props: ComponentProps<typeof StatsSheet>) {
  const state: unknown[] = []
  function render() {
    let index = 0
    const buttons = new Map<string, JSX.Element>()
    const inputs = new Map<string, JSX.Element>()
    const text: string[] = []
    function visit(nodes: ReactNode) {
      Children.forEach(nodes, child => {
        if (typeof child === 'string' || typeof child === 'number') text.push(String(child))
        if (!isValidElement<{ children?: ReactNode; 'aria-label'?: string }>(child)) return
        if (typeof child.type === 'function') {
          const elementProps = child.props
          const component = child.type as (props: typeof elementProps) => ReactNode
          visit(component(elementProps))
        } else if (child.type === 'label') {
          const [label, input] = Children.toArray(child.props.children)
          if (typeof label === 'string' && isValidElement<{ type: string }>(input)
            && input.type === 'input' && input.props.type === 'date') {
            inputs.set(label, input)
          }
        } else if (child.type === 'button') {
          const label = child.props['aria-label'] ?? child.props.children
          if (typeof label === 'string') {
            const backdrop = label === '关闭' && child.props.children == null
            buttons.set(backdrop ? '背景' : label, child)
          }
        } else {
          visit(child.props.children)
        }
      })
    }
    vi.mocked(useState).mockImplementation((initial?: unknown) => {
      const slot = index++
      if (!(slot in state)) state[slot] = initial
      return [state[slot], (value: unknown) => {
        state[slot] = typeof value === 'function' ? value(state[slot]) : value
      }]
    })
    vi.mocked(useRef).mockImplementation((initial: unknown) => ({ current: initial }))
    vi.mocked(useEffect).mockImplementation(() => {})
    try {
      const dialog = StatsSheet(props)
      visit(dialog)
      return { dialog, buttons, inputs, text }
    } finally {
      vi.mocked(useState).mockReset()
      vi.mocked(useRef).mockReset()
      vi.mocked(useEffect).mockReset()
    }
  }
  function button(label: string) {
    const control = render().buttons.get(label)
    if (!control) throw new Error('未找到统计按钮 ' + label)
    return control.props
  }
  function dateInput(label: string) {
    const input = render().inputs.get(label)
    if (!input) throw new Error('未找到日期输入框 ' + label)
    return input.props
  }
  return {
    button,
    click: (label: string) => button(label).onClick(),
    labels: () => [...render().buttons.keys()],
    text: () => render().text,
    dateInput,
    dates: () => ({ start: dateInput('开始日期').value, end: dateInput('结束日期').value }),
    changeDate: (label: string, value: string) => dateInput(label).onChange({ target: { value } }),
    updateEntries(entries: Entry[]) {
      props = { ...props, entries, stats: computeStats(entries) }
    },
    escape() {
      const preventDefault = vi.fn()
      render().dialog.props.onCancel({ preventDefault })
      expect(preventDefault).toHaveBeenCalledOnce()
    },
  }
}

function openSheet(entries: Entry[], snapshot = now) {
  return mountSheet({ stats: computeStats(entries, snapshot), entries, onSearch: vi.fn(), onClose: vi.fn() })
}

const manyTags = Array.from({ length: 10 }, (_, i) => 'tag' + i)
const many = [record('many', '2026-05-06', ...manyTags), record('plain', '2026-05-05')]

describe('标签分布控件', () => {
  it('默认全部且只显示前八，展开和收起不影响无标签行', () => {
    const sheet = openSheet(many)
    const rows = () => sheet.labels().filter(label => label.startsWith('查看 #'))
    const all = manyTags.map(tag => '查看 #' + tag + ' 的 1 条记录')
    expect(sheet.button('全部')['aria-pressed']).toBe(true)
    expect(rows()).toEqual(all.slice(0, 8))
    expect(sheet.labels()).toContain('查看 1 条无标签记录')
    expect(sheet.button('显示全部 10 个标签')['aria-expanded']).toBe(false)
    sheet.click('显示全部 10 个标签')
    expect(rows()).toEqual(all)
    expect(sheet.button('收起')['aria-expanded']).toBe(true)
    sheet.click('收起')
    expect(rows()).toEqual(all.slice(0, 8))
    expect(sheet.labels()).toContain('查看 1 条无标签记录')
  })

  it('从展开状态切换到同样超过八个标签的范围会折叠，切回来仍折叠', () => {
    const sheet = openSheet(many)
    for (const label of ['本周', '本月', '全部']) {
      sheet.click('显示全部 10 个标签')
      sheet.click(label)
      expect(sheet.button(label)['aria-pressed']).toBe(true)
      expect(sheet.labels()).not.toContain('查看 #tag8 的 1 条记录')
      expect(sheet.labels()).toContain('显示全部 10 个标签')
    }
  })

  it('正好八个标签没有展开按钮，也没有无标签行', () => {
    const sheet = openSheet([record('eight', '2026-05-06', ...manyTags.slice(0, 8))])
    const labels = sheet.labels()
    expect(labels.filter(label => label.startsWith('查看 #'))).toHaveLength(8)
    expect(labels.join(' ')).not.toMatch(/显示全部|收起|无标签/)
  })

  it('区分只有无标签记录、只有标签记录和没有记录的范围', () => {
    const sheet = openSheet([
      record('plain', '2026-04-03'), record('also-plain', '2026-04-12'),
      record('tagged', '2026-05-01', 'a'),
    ])
    sheet.click('上月')
    expect(sheet.labels()).toContain('查看 2 条无标签记录')
    expect(sheet.text()).not.toContain('这段时间没有记录')
    sheet.click('本月')
    expect(sheet.labels()).toContain('查看 #a 的 1 条记录')
    expect(sheet.labels().join(' ')).not.toContain('无标签')
    sheet.click('本周')
    expect(sheet.text()).toContain('这段时间没有记录')
    expect(sheet.labels().join(' ')).not.toMatch(/查看 #|无标签|显示全部/)
  })
})

describe('自选日期标签分布', () => {
  const invalidMessage = '请选择有效日期，结束日期不能早于开始日期。'

  it.each([
    ['2026-05-06T00:00:00.000', '2026-05-01', '2026-05-06', '2026-05-07'],
    ['2026-05-31T23:59:59.999', '2026-05-01', '2026-05-31', '2026-06-01'],
    ['2025-12-31T23:59:59.999', '2025-12-01', '2025-12-31', '2026-01-01'],
  ])('时钟已到次日，仍按本地快照 %s 初始化月初至今天', (snapshot, start, end, next) => {
    vi.setSystemTime(new Date(next + 'T00:00:00'))
    const sheet = openSheet([
      record('first', start, 'a'), record('last', end, 'a'), record('next', next, 'a'),
    ], new Date(snapshot).getTime())
    expect(sheet.button('全部')['aria-pressed']).toBe(true)
    expect(sheet.labels()).toContain('查看 #a 的 3 条记录')
    sheet.click('自选日期')
    expect(sheet.button('自选日期')['aria-pressed']).toBe(true)
    expect(sheet.dates()).toEqual({ start, end })
    expect(sheet.labels()).toContain('查看 #a 的 2 条记录')
  })

  it.each([
    ['开始日期', ''],
    ['结束日期', ''],
    ['开始日期', '2026-02-29'],
    ['开始日期', '1900-02-29'],
    ['开始日期', '2026-02-30'],
    ['开始日期', '2026-5-01'],
    ['结束日期', '2026/05/06'],
    ['开始日期', '2026-05-07'],
  ])('%s 为「%s」时保留输入，隐藏所有行，修正后恢复', (field, value) => {
    const sheet = openSheet(many)
    sheet.click('自选日期')
    sheet.click('显示全部 10 个标签')
    const original = sheet.dates()
    const key = field === '开始日期' ? 'start' : 'end'
    sheet.changeDate(field, value)
    expect(sheet.dates()).toEqual({ ...original, [key]: value })
    expect(sheet.dateInput(field)['aria-invalid']).toBe(true)
    expect(sheet.text()).toContain(invalidMessage)
    expect(sheet.text()).not.toContain('这段时间没有记录')
    expect(sheet.labels().join(' ')).not.toMatch(/查看 #|无标签|显示全部|收起/)

    sheet.changeDate(field, original[key])
    expect(sheet.dateInput(field)['aria-invalid']).toBe(false)
    expect(sheet.text()).not.toContain(invalidMessage)
    expect(sheet.labels()).toContain('查看 #tag0 的 1 条记录')
    expect(sheet.labels()).toContain('查看 1 条无标签记录')
    expect(sheet.button('显示全部 10 个标签')['aria-expanded']).toBe(false)
  })

  it('允许先把结束日期选到上月，再把开始日期改成同一天', () => {
    const sheet = openSheet([...many, record('apr', '2026-04-30', 'apr')])
    sheet.click('自选日期')
    // 原生日期选择器会禁用 min 之前的日期，直接触发 onChange 无法模拟该限制。
    expect(sheet.dateInput('结束日期').min).toBeUndefined()
    sheet.changeDate('结束日期', '2026-04-30')
    expect(sheet.dates()).toEqual({ start: '2026-05-01', end: '2026-04-30' })
    expect(sheet.text()).toContain(invalidMessage)
    sheet.changeDate('开始日期', '2026-04-30')
    expect(sheet.text()).not.toContain(invalidMessage)
    expect(sheet.labels()).toContain('查看 #apr 的 1 条记录')
    expect(sheet.labels().join(' ')).not.toMatch(/#tag|无标签/)
  })

  it('区分有效空范围和只有无标签记录的范围', () => {
    const sheet = openSheet(many)
    sheet.click('自选日期')
    sheet.changeDate('结束日期', '2026-05-04')
    expect(sheet.text()).toContain('这段时间没有记录')
    expect(sheet.text()).not.toContain(invalidMessage)
    expect(sheet.labels().join(' ')).not.toMatch(/查看 #|无标签|显示全部/)
    sheet.changeDate('结束日期', '2026-05-05')
    expect(sheet.text()).not.toContain('这段时间没有记录')
    expect(sheet.labels()).toContain('查看 1 条无标签记录')
    expect(sheet.labels().join(' ')).not.toMatch(/查看 #|显示全部/)
  })

  it('修改开始日期、结束日期或切换预设，即使标签数没变也折叠', () => {
    const sheet = openSheet(many)
    sheet.click('自选日期')
    for (const change of [
      () => sheet.changeDate('开始日期', '2026-05-02'),
      () => sheet.changeDate('结束日期', '2026-05-07'),
      () => sheet.click('本周'),
    ]) {
      sheet.click('显示全部 10 个标签')
      expect(sheet.labels()).toContain('查看 #tag9 的 1 条记录')
      change()
      expect(sheet.button('显示全部 10 个标签')['aria-expanded']).toBe(false)
      expect(sheet.labels()).not.toContain('查看 #tag9 的 1 条记录')
    }
  })

  it('跨月更新记录时，未编辑的日期和标签一起跟随新快照', () => {
    const entries = [record('may', '2026-05-31', 'may')]
    const sheet = openSheet(entries, new Date(2026, 4, 31, 23, 59, 59, 999).getTime())
    sheet.click('自选日期')
    vi.setSystemTime(new Date(2026, 5, 1))
    expect(sheet.dates()).toEqual({ start: '2026-05-01', end: '2026-05-31' })
    expect(sheet.labels()).toContain('查看 #may 的 1 条记录')
    sheet.updateEntries([...entries, record('jun', '2026-06-01', 'jun')])
    expect(sheet.dates()).toEqual({ start: '2026-06-01', end: '2026-06-01' })
    expect(sheet.labels()).toContain('查看 #jun 的 1 条记录')
    expect(sheet.labels()).not.toContain('查看 #may 的 1 条记录')
  })

  it('已编辑的日期跨月保留，按最新记录重新计数', () => {
    const entries = [record('old', '2026-05-05', 'a')]
    const sheet = openSheet(entries)
    sheet.click('自选日期')
    sheet.changeDate('开始日期', '2026-05-05')
    expect(sheet.labels()).toContain('查看 #a 的 1 条记录')
    vi.setSystemTime(new Date(2026, 5, 1))
    sheet.updateEntries([
      ...entries, record('added', '2026-05-06', 'a'), record('outside', '2026-06-01', 'a'),
    ])
    expect(sheet.dates()).toEqual({ start: '2026-05-05', end: '2026-05-06' })
    expect(sheet.labels()).toContain('查看 #a 的 2 条记录')
  })

  it('自选上月单日不影响连续天数、周月对比、热力图和预设', () => {
    const sheet = openSheet([
      record('apr', '2026-04-30', 'a'), record('yesterday', '2026-05-05', 'a'),
      record('today', '2026-05-06', 'a'),
    ])
    const summary = () => {
      const text = sheet.text()
      return text.slice(0, text.indexOf('标签分布'))
    }
    const before = summary()
    expect(before[before.indexOf('连续天数') - 1]).toBe('2')
    expect(before[before.indexOf('本周条数') - 1]).toBe('2')
    expect(before[before.indexOf('比上周') - 1]).toBe('+100%')
    expect(before).toContain('比上月多 1 条（+100%）')
    expect(before.join('')).toContain('最近 30 天共 3 条')
    sheet.click('自选日期')
    sheet.changeDate('开始日期', '2026-04-30')
    sheet.changeDate('结束日期', '2026-04-30')
    expect(sheet.labels()).toContain('查看 #a 的 1 条记录')
    expect(summary()).toEqual(before)
    expect(sheet.labels()).toContain('查看 2026-05-06 的 1 条记录')
    for (const [label, count] of [['本周', 2], ['本月', 2], ['上月', 1], ['全部', 3]] as const) {
      sheet.click(label)
      expect(sheet.labels()).toContain(`查看 #a 的 ${count} 条记录`)
    }
  })
})

function propsOf<P>(app: JSX.Element, component: (props: P) => ReactNode): P {
  for (const child of Children.toArray(app.props.children)) {
    if (isValidElement<P>(child) && child.type === component) return child.props
  }
  throw new Error('未找到组件 ' + component.name)
}

function expectClosed(app: JSX.Element) {
  const children = Children.toArray(app.props.children)
  expect(children.some(child => isValidElement(child) && child.type === StatsSheet)).toBe(false)
}

// 逐步调用 App 传给各组件的回调，每一步都读取 React 更新后的 JSX。
function runApp(entries: Entry[], ...steps: ((app: JSX.Element) => void)[]) {
  const useEntries = entriesState.useEntries
  vi.spyOn(entriesState, 'useEntries').mockImplementation(store => ({
    ...useEntries(store), status: 'ready' as const, entries,
  }))
  function Probe() {
    const [step, setStep] = useState(0)
    const app = App()
    steps[step]!(app)
    if (step + 1 < steps.length) setStep(step + 1)
    return null
  }
  renderToStaticMarkup(createElement(Probe))
}

function drill(entries: Entry[], select: (sheet: ReturnType<typeof mountSheet>) => void) {
  let result!: ComponentProps<typeof SearchBar>
  const previous = {
    query: '旧关键词', excludeQuery: '测试记录', pinnedOnly: true,
    tags: ['旧一', '旧二'], tagMatchMode: 'all' as const, dayKey: '2025-10-01',
  }
  runApp(entries,
    app => propsOf(app, TopBar).onToggleSearch(),
    app => propsOf(app, SearchBar).onChange(previous),
    app => {
      const search = propsOf(app, SearchBar)
      expect(search.filters).toMatchObject(previous)
      expect(search.entries).toHaveLength(0)
      propsOf(app, MenuSheet).onOpenStats()
    },
    app => select(mountSheet(propsOf(app, StatsSheet))),
    app => {
      expectClosed(app)
      result = propsOf(app, SearchBar)
      expect(result.hasActiveFilter).toBe(true)
      result.onClearFilters()
    },
    app => {
      const cleared = propsOf(app, SearchBar)
      expect(cleared.hasActiveFilter).toBe(false)
      expect(cleared.filters).toEqual(EMPTY_FILTERS)
      expect(cleared.entries).toEqual(entries)
    },
  )
  return result
}

const dates = [
  '2026-03-10', '2026-04-30', '2026-05-01', '2026-05-06',
  '2026-05-10', '2026-05-11', '2026-06-01',
]
const records = dates.flatMap(day => [
  record('tag-' + day, day, 'a', 'b', 'a'),
  record('plain-' + day, day),
  record('named-' + day, day, '无标签'),
])

describe.each([
  { label: '全部', days: dates, customRange: undefined },
  { label: '本周', days: ['2026-05-06', '2026-05-10'], customRange: { start: '2026-05-04', end: '2026-05-10' } },
  {
    label: '本月', days: ['2026-05-01', '2026-05-06', '2026-05-10', '2026-05-11'],
    customRange: { start: '2026-05-01', end: '2026-05-31' },
  },
  { label: '上月', days: ['2026-04-30'], customRange: { start: '2026-04-01', end: '2026-04-30' } },
  {
    label: '自选日期', days: ['2026-04-30', '2026-05-01', '2026-05-06', '2026-05-10'],
    customRange: { start: '2026-04-30', end: '2026-05-10' },
  },
])('App 钻取 $label', ({ label, days, customRange }) => {
  it.each([
    { name: '#a', prefix: 'tag-', tag: 'a' },
    { name: '无标签', prefix: 'plain-', tag: null },
    { name: '#无标签', prefix: 'named-', tag: '无标签' },
  ])('按 $name 打开对应记录并替换全部旧筛选', ({ prefix, tag }) => {
    const search = drill(records, sheet => {
      if (label !== '全部') sheet.click(label)
      if (label === '自选日期' && customRange) {
        sheet.changeDate('开始日期', customRange.start)
        sheet.changeDate('结束日期', customRange.end)
      }
      sheet.click(tag === null ? `查看 ${days.length} 条无标签记录` : `查看 #${tag} 的 ${days.length} 条记录`)
    })
    expect(search.filters).toEqual({
      ...EMPTY_FILTERS, tag, tags: tag === null ? [] : [tag], untaggedOnly: tag === null, customRange,
    })
    expect(search.entries.map(entry => entry.id)).toEqual(days.map(day => prefix + day))
    const html = renderToStaticMarkup(createElement(SearchBar, search))
    expect(html).toContain('aria-label="清空全部筛选"')
    if (customRange) {
      expect(html).toMatch(/aria-pressed="true"[^>]*>自选日期<\/button>/)
      expect(html).toContain(`value="${customRange.start}"`)
      expect(html).toContain(`value="${customRange.end}"`)
    } else {
      expect(html).toMatch(/aria-pressed="true"[^>]*>全部<\/button>/)
      expect(html).not.toContain('type="date"')
    }
  })
})

it('全时间标签筛选能保存为常用筛选，恢复后仍无日期限制', () => {
  const search = drill(records, sheet => sheet.click('查看 #a 的 7 条记录'))
  const saved = createFilterPreset([], '全部记录中的标签', search.filters, { makeId: () => 'one' })
  expect(saved.ok).toBe(true)
  const preset = saved.preset!
  expect(preset.filter).not.toHaveProperty('customRange')
  expect(isPresetActive(preset, search.filters)).toBe(true)
  expect(applyFilters(records, presetToFilters(preset))).toEqual(search.entries)
})

it.each(['上月', '自选日期'])('标签范围为%s时热力图仍只钻取精确日', range => {
  const search = drill(records, sheet => {
    sheet.click(range)
    if (range === '自选日期') sheet.changeDate('结束日期', '2026-05-01')
    sheet.click('查看 2026-05-06 的 3 条记录')
  })
  expect(search.filters).toEqual({ ...EMPTY_FILTERS, dayKey: '2026-05-06' })
  expect(search.entries.map(entry => entry.id)).toEqual(['tag-2026-05-06', 'plain-2026-05-06', 'named-2026-05-06'])
})

const closeCases = ['本周', '自选日期'].flatMap(range =>
  ['关闭', '背景', 'Escape', '钻取'].map(action => ({ range, action })),
)

it.each(closeCases)('$range 经 $action 后卸载，再打开恢复全部、日期和折叠', ({ range, action }) => {
  runApp(many,
    app => propsOf(app, MenuSheet).onOpenStats(),
    app => {
      const sheet = mountSheet(propsOf(app, StatsSheet))
      sheet.click(range)
      if (range === '自选日期') {
        sheet.changeDate('开始日期', '2026-05-06')
        sheet.changeDate('结束日期', '2026-05-08')
        expect(sheet.dates()).toEqual({ start: '2026-05-06', end: '2026-05-08' })
      }
      sheet.click('显示全部 10 个标签')
      expect(sheet.button(range)['aria-pressed']).toBe(true)
      expect(sheet.button('收起')['aria-expanded']).toBe(true)
      if (action === 'Escape') sheet.escape()
      else if (action === '钻取') sheet.click('查看 #tag9 的 1 条记录')
      else sheet.click(action)
    },
    app => {
      expectClosed(app)
      expect(propsOf(app, TopBar).searching).toBe(action === '钻取')
      if (action === '钻取') expect(propsOf(app, SearchBar).filters.tag).toBe('tag9')
      vi.setSystemTime(new Date(2026, 4, 7))
      propsOf(app, MenuSheet).onOpenStats()
    },
    app => {
      const sheet = mountSheet(propsOf(app, StatsSheet))
      expect(sheet.button('全部')['aria-pressed']).toBe(true)
      expect(sheet.button(range)['aria-pressed']).toBe(false)
      expect(sheet.button('显示全部 10 个标签')['aria-expanded']).toBe(false)
      expect(sheet.labels()).not.toContain('查看 #tag9 的 1 条记录')
      sheet.click('自选日期')
      expect(sheet.dates()).toEqual({ start: '2026-05-01', end: '2026-05-07' })
    },
  )
})

it.each([
  { label: '本周', ids: ['sun'], start: '2026-05-25', end: '2026-05-31' },
  { label: '本月', ids: ['may', 'sun'], start: '2026-05-01', end: '2026-05-31' },
  { label: '上月', ids: ['apr'], start: '2026-04-01', end: '2026-04-30' },
  { label: '自选日期', ids: ['may', 'sun'], start: '2026-05-01', end: '2026-05-31' },
])('面板打开后跨过周一和月初，钻取 $label 沿用面板显示的日期', ({ label, ids, start, end }) => {
  vi.setSystemTime(new Date(2026, 4, 31, 23, 59, 59, 999))
  const entries = [
    record('apr', '2026-04-30', 'a'), record('may', '2026-05-01', 'a'),
    record('sun', '2026-05-31', 'a'), record('mon', '2026-06-01', 'a'),
  ]
  const search = drill(entries, sheet => {
    sheet.click(label)
    if (label === '自选日期') expect(sheet.dates()).toEqual({ start, end })
    const row = sheet.button(`查看 #a 的 ${ids.length} 条记录`)
    vi.setSystemTime(new Date(2026, 5, 1))
    row.onClick()
  })
  expect(search.filters.customRange).toEqual({ start, end })
  expect(search.entries.map(entry => entry.id)).toEqual(ids)
})
