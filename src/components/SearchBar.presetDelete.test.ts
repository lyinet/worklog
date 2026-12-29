import { Children, createElement, isValidElement, useState, type JSX, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { normalizeFilterPreset, serializeFilterPresets, type FilterPreset } from '../domain/filterPresets'
import { EMPTY_FILTERS, hasActiveFilters, mergeSearchFilters, type SearchFilters } from '../domain/search'
import { useFilterPresets, type UseFilterPresets } from '../state/useFilterPresets'
import { FilterPresetManagerSheet } from './FilterPresetManagerSheet'
import { SearchBar } from './SearchBar'

function controls(view: JSX.Element, filters: SearchFilters) {
  const inputs = new Map<string, JSX.Element>()
  const buttons = new Map<string, JSX.Element>()
  const messages: string[] = []
  const names: string[] = []
  function visit(nodes: ReactNode) {
    Children.forEach(nodes, node => {
      if (!isValidElement<{ children?: ReactNode; role?: string; 'aria-label'?: string }>(node)) return
      const { children, role, 'aria-label': label } = node.props
      if ((role === 'status' || role === 'alert') && typeof children === 'string') messages.push(children)
      if (node.type === 'input' && label) inputs.set(label, node)
      if (node.type === 'button') {
        const name = label ?? children
        if (typeof name === 'string') buttons.set(name, node)
        if (label?.startsWith('删除常用筛选 ')) names.push(label.slice('删除常用筛选 '.length))
      }
      visit(children)
    })
  }
  visit(view)
  const siblings = Children.toArray(view.props.children)
  const row = siblings.findIndex(node =>
    isValidElement<{ 'aria-label'?: string }>(node) && node.props['aria-label'] === '常用筛选',
  )
  const below = row >= 0 ? siblings[row + 1] : null
  const feedback = isValidElement<{ role?: string; children?: ReactNode }>(below) &&
    below.type === 'p' && below.props.role === 'status' ? below.props.children : undefined

  return {
    filters, names, buttons, messages, feedback, hasRow: row >= 0,
    value: (label: string) => inputs.get(label)?.props.value,
    click(label: string) {
      const button = buttons.get(label)
      if (!button || button.props.disabled) throw new Error('无法点击 ' + label)
      button.props.onClick()
    },
    change(label: string, value: string) {
      const input = inputs.get(label)
      if (!input) throw new Error('没有输入框 ' + label)
      input.props.onChange({ target: { value } })
    },
  }
}

type Step = (view: ReturnType<typeof controls>) => void
type View = (api: UseFilterPresets, filters: SearchFilters, setFilters: (next: SearchFilters) => void) => JSX.Element

function session(initial: FilterPreset[], initialFilters = EMPTY_FILTERS) {
  const data = { raw: serializeFilterPresets(initial) }
  const getItem = vi.fn(() => data.raw)
  const setItem = vi.fn((_key: string, value: string) => { data.raw = value })
  const storage = { getItem, setItem }

  // 每次打开使用同一份存储，一次打开内保留筛选、组件和 hook 的状态。
  function run(render: View, steps: Step[]) {
    function Probe() {
      const [index, setIndex] = useState(0)
      const [filters, setFilters] = useState(initialFilters)
      const api = useFilterPresets(storage)
      const view = render(api, filters, setFilters)
      const step = steps[index]
      if (step) {
        step(controls(view, filters))
        setIndex(index + 1)
      }
      return view
    }
    return renderToStaticMarkup(createElement(Probe))
  }
  function open(...steps: Step[]) {
    return run((api, filters, setFilters) => SearchBar({
      inputRef: null, filters, tags: [], entries: [], reviewOrder: 'newest', totalCount: 0,
      hasActiveFilter: hasActiveFilters(filters),
      onChange: changes => setFilters(mergeSearchFilters(filters, changes)),
      onClearFilters: () => setFilters(EMPTY_FILTERS),
      presets: api.presets, onApplyPreset: setFilters, onSavePreset: api.create, onDeletePreset: api.remove,
    }), steps)
  }
  function manage(...steps: Step[]) {
    return run(api => FilterPresetManagerSheet({
      presets: api.presets, onClose: () => {}, onRename: api.rename, onMove: api.move,
      onDelete: api.removeWithUndo, onRestore: api.restore,
    }), steps)
  }
  return { data, getItem, setItem, open, manage }
}

const target = normalizeFilterPreset({
  id: 'a', name: '计划',
  filter: { query: '整理', excludeQuery: '完成', tag: '清单', dateRange: 'thisWeek', pinnedOnly: true },
})
const review = normalizeFilterPreset({ id: 'b', name: '复盘', filter: { query: '总结', tag: null } })
const added = normalizeFilterPreset({ id: 'c', name: '草稿', filter: { query: '待写', tag: null } })
const click = (label: string): Step => view => view.click(label)
const remove = click('删除常用筛选 计划')

describe('搜索栏删除常用筛选', () => {
  it('点击旧标签的删除按钮后按最新顺序显示其他页面新增和修改的筛选', () => {
    const archive = normalizeFilterPreset({ id: 'd', name: '归档', filter: { query: '已整理', tag: null } })
    const app = session([target, review, archive])
    const changed = { ...review, name: '阶段复盘', filter: { ...review.filter, untaggedOnly: true } }
    app.open(
      view => {
        expect(view.names).toEqual(['计划', '复盘', '归档'])
        app.data.raw = serializeFilterPresets([archive, added, changed, target])
        remove(view)
      },
      view => {
        expect(view.names).toEqual(['归档', '草稿', '阶段复盘'])
        expect(view.filters).toEqual(EMPTY_FILTERS)
        expect(view.messages).toEqual([])
        view.click('阶段复盘')
      },
      view => expect(view.filters).toEqual(changed.filter),
    )
    expect(app.data.raw).toBe(serializeFilterPresets([archive, added, changed]))
    expect(app.setItem).toHaveBeenCalledOnce()
  })

  it('重试前其他页面已删除目标时移除旧标签、同步列表并清除错误，不再写入', () => {
    const app = session([target, review])
    const latest = serializeFilterPresets([added])
    app.open(
      view => {
        app.getItem.mockImplementationOnce(() => { throw new Error('读取失败') })
        remove(view)
      },
      view => {
        expect(view.feedback).toBe('保存失败')
        app.data.raw = latest
        remove(view)
      },
      view => {
        expect(view.names).toEqual(['草稿'])
        expect(view.messages).toEqual([])
      },
    )
    expect(app.setItem).not.toHaveBeenCalled()
    expect(app.data.raw).toBe(latest)
  })

  it.each(['JSON 损坏', '数据有损', '读取失败', '写入失败'])('%s时在标签行下方提示，恢复后可再次点击删除', fault => {
    const app = session([target, review])
    const valid = app.data.raw
    const raw = fault === 'JSON 损坏' ? '[{' : fault === '数据有损' ? JSON.stringify([target, review, review]) : valid
    app.open(
      view => {
        app.data.raw = raw
        if (fault === '读取失败') app.getItem.mockImplementationOnce(() => { throw new Error('无法读取') })
        if (fault === '写入失败') app.setItem.mockImplementationOnce(() => { throw new Error('无法写入') })
        remove(view)
      },
      view => {
        expect(view.names).toEqual(['计划', '复盘'])
        expect(view.feedback).toBe('保存失败')
        expect(view.messages).toEqual(['保存失败'])
        expect(app.data.raw).toBe(raw)
        expect(app.setItem).toHaveBeenCalledTimes(fault === '写入失败' ? 1 : 0)
        app.data.raw = valid
        remove(view)
      },
      view => {
        expect(view.names).toEqual(['复盘'])
        expect(view.messages).toEqual([])
      },
    )
    expect(app.data.raw).toBe(serializeFilterPresets([review]))
  })

  it('应用后删除最后一个筛选，保留搜索输入、排除词和全部筛选条件', () => {
    const app = session([target])
    app.open(
      click('计划'),
      view => {
        expect(view.buttons.get('计划')?.props['aria-pressed']).toBe(true)
        remove(view)
      },
      view => {
        expect(view.names).toEqual([])
        expect(view.value('搜索记录或标签')).toBe('整理')
        expect(view.value('排除')).toBe('完成')
        expect(view.filters).toEqual(target.filter)
        expect(view.buttons.has('保存当前筛选')).toBe(true)
        expect(view.messages).toEqual([])
      },
    )
    expect(app.data.raw).toBe('[]')
  })

  it('尚无常用筛选时也显示保存失败，草稿保留，保存成功清除提示', () => {
    const app = session([], review.filter)
    app.setItem.mockImplementationOnce(() => { throw new Error('写入失败') })
    app.open(
      click('保存当前筛选'),
      view => view.change('常用筛选名称', '每周总结'),
      click('保存'),
      view => {
        expect(view.feedback).toBe('保存失败')
        expect(view.value('常用筛选名称')).toBe('每周总结')
        expect(app.data.raw).toBe('[]')
        view.click('保存')
      },
      view => {
        expect(view.names).toEqual(['每周总结'])
        expect(view.messages).toEqual([])
        expect(view.value('常用筛选名称')).toBeUndefined()
      },
    )
    expect(JSON.parse(app.data.raw)).toMatchObject([{ name: '每周总结', filter: review.filter }])
  })

  it('开始保存清除删除失败提示，取消保存清除名称校验提示', () => {
    const app = session([target], review.filter)
    app.setItem.mockImplementationOnce(() => { throw new Error('写入失败') })
    app.open(
      remove,
      view => {
        expect(view.feedback).toBe('保存失败')
        view.click('保存当前筛选')
      },
      view => {
        expect(view.messages).toEqual([])
        view.click('保存')
      },
      view => {
        expect(view.feedback).toBe('请输入名称')
        view.click('取消')
      },
      view => {
        expect(view.messages).toEqual([])
        expect(view.buttons.has('保存当前筛选')).toBe(true)
        expect(view.names).toEqual(['计划'])
      },
    )
    expect(app.data.raw).toBe(serializeFilterPresets([target]))
  })

  it('删除同名筛选清除重名提示，保留正在输入的名称和筛选条件供再次保存', () => {
    const app = session([target], review.filter)
    app.open(
      click('保存当前筛选'),
      view => view.change('常用筛选名称', '计划'),
      click('保存'),
      view => {
        expect(view.feedback).toBe('名称已存在')
        remove(view)
      },
      view => {
        expect(view.messages).toEqual([])
        expect(view.names).toEqual([])
        expect(view.value('常用筛选名称')).toBe('计划')
        expect(view.filters).toEqual(review.filter)
        view.click('保存')
      },
      view => {
        expect(view.names).toEqual(['计划'])
        expect(view.messages).toEqual([])
      },
    )
    expect(JSON.parse(app.data.raw)).toMatchObject([{ name: '计划', filter: review.filter }])
  })

  it('保存失败后清空唯一的搜索条件，标签行和提示一起隐藏', () => {
    const app = session([], review.filter)
    app.open(
      click('保存当前筛选'),
      click('保存'),
      view => {
        expect(view.feedback).toBe('请输入名称')
        view.click('清空全部筛选')
      },
      view => {
        expect(view.hasRow).toBe(false)
        expect(view.messages).toEqual([])
        expect(view.value('常用筛选名称')).toBeUndefined()
      },
    )
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('搜索栏删除后管理面板仍提示目标不存在，正常删除仍可撤销', () => {
    const app = session([target, review, added])
    app.open(remove)
    app.manage(
      view => {
        expect(view.buttons.has('删除常用筛选：计划')).toBe(false)
        app.data.raw = serializeFilterPresets([added])
        view.click('删除常用筛选：复盘')
      },
      view => {
        expect(view.messages).toEqual(['常用筛选不存在'])
        expect(view.buttons.has('撤销')).toBe(false)
        expect(app.setItem).toHaveBeenCalledOnce()
        view.click('删除常用筛选：草稿')
      },
      view => {
        expect(view.messages).toEqual(['已删除筛选：草稿'])
        expect(app.data.raw).toBe('[]')
        view.click('撤销')
      },
      view => {
        expect(view.messages).toEqual([])
        expect(view.buttons.has('删除常用筛选：草稿')).toBe(true)
      },
    )
    expect(app.data.raw).toBe(serializeFilterPresets([added]))
  })
})
