import { Children, createElement, isValidElement, useState, type JSX, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, vi } from 'vitest'
import type { Snippet } from '../domain/snippets'
import { useSnippets, type UseSnippets } from '../state/useSnippets'
import { SnippetManagerSheet } from './SnippetManagerSheet'

export function controls(dialog: JSX.Element) {
  const buttons = new Map<string, JSX.Element>()
  const fields = new Map<string, JSX.Element>()
  const statuses: string[] = []
  const alerts: string[] = []
  const rows: string[] = []
  const text: string[] = []
  let form!: JSX.Element
  function visit(nodes: ReactNode) {
    Children.forEach(nodes, node => {
      if (typeof node === 'string') text.push(node)
      if (!isValidElement<{ children?: ReactNode; role?: string; 'aria-label'?: string }>(node)) return
      const { children, role, 'aria-label': label } = node.props
      if (role === 'status' && children != null) statuses.push(Children.toArray(children).join(''))
      if (role === 'alert') alerts.push(Children.toArray(children).join(''))
      if (node.type === 'li' && label) rows.push(label)
      if (node.type === 'button') {
        const name = label ?? children
        if (typeof name === 'string') buttons.set(name, node)
      }
      if ((node.type === 'input' || node.type === 'textarea') && label) fields.set(label, node)
      if (node.type === 'form') form = node
      visit(children)
    })
  }
  visit(dialog)
  return {
    statuses, alerts, rows, text,
    buttonLabels: [...buttons.keys()],
    query: fields.get('查找片段')?.props.value,
    hasUndo: buttons.has('撤销'),
    hasEditUndo: buttons.has('撤销修改'),
    disabled: (name: string) => buttons.get(name)?.props.disabled,
    value: (label: string) => fields.get(label)?.props.value,
    click(label: string) {
      const button = buttons.get(label)
      if (!button || button.props.disabled) throw new Error('无法点击 ' + label)
      button.props.onClick()
    },
    change(label: string, value: string) {
      const field = fields.get(label)
      if (!field) throw new Error('没有输入框 ' + label)
      field.props.onChange({ target: { value } })
    },
    submit() { form.props.onSubmit({ preventDefault: vi.fn() }) },
    escape() {
      const preventDefault = vi.fn()
      dialog.props.onCancel({ preventDefault })
      expect(preventDefault).toHaveBeenCalledOnce()
    },
  }
}

export type Step = (view: ReturnType<typeof controls>) => void

// 同一次打开中由 React 保留 hook 状态。每步都从当前 JSX 取事件，调用真实的片段读写动作。
export function session(initial: Snippet[]) {
  let raw = JSON.stringify(initial)
  const getItem = vi.fn(() => raw)
  const setItem = vi.fn((_key: string, value: string) => { raw = value })
  const storage = { getItem, setItem }
  const onClose = vi.fn()
  const onRestore = vi.fn<UseSnippets['restore']>()
  const onUndoEdit = vi.fn<UseSnippets['undoEdit']>()
  const reload = vi.fn<UseSnippets['reload']>()
  function open(...steps: Step[]) {
    function Probe() {
      const [index, setIndex] = useState(0)
      const api = useSnippets(storage)
      reload.mockImplementation(api.reload)
      const dialog = SnippetManagerSheet({
        snippets: api.snippets, onAdd: api.add, onUpdate: api.update, onMove: api.move,
        readCopyDraft: api.readCopyDraft, onUndoEdit: onUndoEdit.mockImplementation(api.undoEdit),
        onDelete: api.remove, onRestore: onRestore.mockImplementation(api.restore), onClose,
      })
      const step = steps[index]
      if (step) {
        step(controls(dialog))
        setIndex(index + 1)
      }
      return dialog
    }
    return renderToStaticMarkup(createElement(Probe))
  }
  return {
    open, reload, onClose, onRestore, onUndoEdit, setItem,
    get raw() { return raw },
    set raw(value: string) { raw = value },
    saved: () => JSON.parse(raw) as Snippet[],
    otherTab(items: Snippet[]) { raw = JSON.stringify(items) },
    failOnce(action: string) {
      const fail = () => { throw new Error('存储不可用') }
      if (action === '读取') getItem.mockImplementationOnce(fail)
      else setItem.mockImplementationOnce(fail)
    },
  }
}

export const click = (label: string): Step => view => view.click(label)
