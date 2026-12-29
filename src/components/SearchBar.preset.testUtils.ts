import { Children, createElement, isValidElement, useState, type JSX, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { vi } from 'vitest'
import { serializeFilterPresets, type FilterPreset } from '../domain/filterPresets'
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

export function session(initial: FilterPreset[], initialFilters = EMPTY_FILTERS) {
  const data = { raw: serializeFilterPresets(initial) }
  const getItem = vi.fn(() => data.raw)
  const setItem = vi.fn((_key: string, value: string) => { data.raw = value })
  const storage = { getItem, setItem }
  const onRestore = vi.fn<UseFilterPresets['restore']>()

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
      presets: api.presets, onApplyPreset: setFilters, onSavePreset: api.create,
      onDeletePreset: api.removeWithUndo, onRestorePreset: onRestore.mockImplementation(api.restore),
    }), steps)
  }
  function manage(...steps: Step[]) {
    return run(api => FilterPresetManagerSheet({
      presets: api.presets, onClose: () => {}, onRename: api.rename, onMove: api.move,
      onDelete: api.removeWithUndo, onRestore: api.restore,
    }), steps)
  }
  return { data, getItem, setItem, onRestore, open, manage }
}

export const click = (label: string): Step => view => view.click(label)
