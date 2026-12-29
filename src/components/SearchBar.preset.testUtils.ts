import { Children, createElement, isValidElement, useState, type JSX, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { vi } from 'vitest'
import { serializeFilterPresets, type FilterPreset } from '../domain/filterPresets'
import { EMPTY_FILTERS, hasActiveFilters, mergeSearchFilters, type SearchFilters } from '../domain/search'
import { useFilterPresets, type UseFilterPresets } from '../state/useFilterPresets'
import { FilterPresetManagerSheet } from './FilterPresetManagerSheet'
import { SearchBar } from './SearchBar'

const actionNames = new Set(['取消', '保存', '更新', '撤销', '保存当前筛选'])

export function addButtonAlias(buttons: Map<string, JSX.Element>, button: JSX.Element) {
  const { children, 'aria-label': label } = button.props
  if (label && typeof children === 'string' && actionNames.has(children) && !buttons.has(children)) {
    buttons.set(children, button)
  }
}

export function buttonLabels(buttons: Map<string, JSX.Element>): string[] {
  const labels: string[] = []
  for (const [key, button] of buttons) {
    const label = button.props['aria-label']
    if (label && key !== label && buttons.get(label) === button) continue
    labels.push(key)
  }
  return labels
}

export function controls(view: JSX.Element, filters: SearchFilters) {
  const inputs = new Map<string, JSX.Element>()
  const buttons = new Map<string, JSX.Element>()
  const messages: string[] = []
  const names: string[] = []
  function visit(nodes: ReactNode, parentIsSpan = false) {
    // 只配对同一 span 下的应用和删除按钮，名称和条件都可能含括号。
    let chipName: string | undefined
    Children.forEach(nodes, node => {
      if (!isValidElement<{ children?: ReactNode; role?: string; 'aria-label'?: string }>(node)) return
      const { children, role, 'aria-label': label } = node.props
      if ((role === 'status' || role === 'alert') && typeof children === 'string') messages.push(children)
      if (node.type === 'input' && label) {
        inputs.set(label, node)
        if (label.startsWith('常用筛选名称（') && !inputs.has('常用筛选名称')) {
          inputs.set('常用筛选名称', node)
        }
      }
      if (node.type === 'button') {
        const name = label ?? children
        if (typeof name === 'string') buttons.set(name, node)
        addButtonAlias(buttons, node)
        if (label?.startsWith('应用常用筛选：') && typeof children === 'string') {
          if (parentIsSpan) chipName = children
          if (!buttons.has(children)) buttons.set(children, node)
        }
        if (chipName !== undefined && label?.startsWith('删除常用筛选：')) {
          names.push(chipName)
        }
      }
      visit(children, node.type === 'span')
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
    keyDown(label: string, key: string, isComposing = false, keyCode = 0) {
      const input = inputs.get(label)
      if (!input) throw new Error('没有输入框 ' + label)
      const event = {
        key, keyCode, nativeEvent: { isComposing },
        preventDefault: vi.fn(), stopPropagation: vi.fn(),
      }
      input.props.onKeyDown(event)
      return event
    },
  }
}

type Controls = ReturnType<typeof controls>
type Step = (view: Controls & {
  manager: () => Controls
  sync: (presets: FilterPreset[]) => void
}) => void

export function session(initial: FilterPreset[], initialFilters = EMPTY_FILTERS) {
  const data = { raw: serializeFilterPresets(initial) }
  const getItem = vi.fn(() => data.raw)
  const setItem = vi.fn((_key: string, value: string) => { data.raw = value })
  const storage = { getItem, setItem }
  const onRestore = vi.fn<UseFilterPresets['restore']>()

  // 每次打开使用同一份存储，一次打开内保留筛选、组件和 hook 的状态。
  function run(steps: Step[], manageOnly = false) {
    function Probe() {
      const [index, setIndex] = useState(0)
      const [filters, setFilters] = useState(initialFilters)
      const [managerOpen, setManagerOpen] = useState(manageOnly)
      const api = useFilterPresets(storage)
      // 两个组件共用同一个 hook。每步调用顺序固定，只有打开面板才暴露它的控件。
      const search = SearchBar({
        inputRef: null, filters, tags: [], entries: [], reviewOrder: 'newest', totalCount: 0,
        hasActiveFilter: hasActiveFilters(filters),
        onChange: changes => setFilters(mergeSearchFilters(filters, changes)),
        onClearFilters: () => setFilters(EMPTY_FILTERS),
        presets: api.presets, onApplyPreset: setFilters, onSavePreset: api.create,
        onDeletePreset: api.removeWithUndo, onRestorePreset: onRestore.mockImplementation(api.restore),
        presetManagerOpen: managerOpen, onManagePresets: () => setManagerOpen(true),
      })
      const manager = FilterPresetManagerSheet({
        presets: api.presets, filters, onClose: () => setManagerOpen(false),
        onRename: api.rename, onUndoRename: api.undoRename, onMove: api.move,
        onUpdate: api.update, onUndoUpdate: api.undoUpdate,
        onDelete: api.removeWithUndo, onRestore: api.restore,
      })
      const view = manageOnly ? manager : search
      const step = steps[index]
      if (step) {
        step({
          ...controls(view, filters),
          manager() {
            if (!managerOpen) throw new Error('常用筛选管理未打开')
            return controls(manager, filters)
          },
          sync(presets) {
            data.raw = serializeFilterPresets(presets)
            api.reload()
          },
        })
        setIndex(index + 1)
      }
      return view
    }
    return renderToStaticMarkup(createElement(Probe))
  }
  function open(...steps: Step[]) {
    return run(steps)
  }
  function manage(...steps: Step[]) {
    return run(steps, true)
  }
  return { data, getItem, setItem, onRestore, open, manage }
}

export const click = (label: string): Step => view => view.click(label)
