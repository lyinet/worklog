import { Children, createElement, isValidElement, useState, type JSX, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { Snippet } from '../domain/snippets'
import { useSnippets, type UseSnippets } from '../state/useSnippets'
import { SnippetManagerSheet } from './SnippetManagerSheet'

const a = { id: 'a', label: '计划', body: '列出步骤', createdAt: 1, updatedAt: 2 }
const b = { id: 'b', label: '检查', body: '校对\n复查', createdAt: 3, updatedAt: 4 }
const c = { id: 'c', label: '总结', body: '记录结果', createdAt: 5, updatedAt: 6 }

function controls(dialog: JSX.Element) {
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
      if (role === 'status') statuses.push(Children.toArray(children).join(''))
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
    query: fields.get('查找片段')?.props.value,
    hasUndo: buttons.has('撤销'),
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

type Step = (view: ReturnType<typeof controls>) => void

// 同一次打开中由 React 保留 hook 状态。每步都从当前 JSX 取事件，调用真实的片段读写动作。
function session(initial: Snippet[]) {
  let raw = JSON.stringify(initial)
  const getItem = vi.fn(() => raw)
  const setItem = vi.fn((_key: string, value: string) => { raw = value })
  const storage = { getItem, setItem }
  const onClose = vi.fn()
  const onRestore = vi.fn<UseSnippets['restore']>()
  function open(...steps: Step[]) {
    function Probe() {
      const [index, setIndex] = useState(0)
      const api = useSnippets(storage)
      const dialog = SnippetManagerSheet({
        snippets: api.snippets, onAdd: api.add, onUpdate: api.update, onMove: api.move,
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
    open, onClose, onRestore, setItem,
    saved: () => JSON.parse(raw) as Snippet[],
    otherTab(items: Snippet[]) { raw = JSON.stringify(items) },
    failOnce(action: string) {
      const fail = () => { throw new Error('存储不可用') }
      if (action === '读取') getItem.mockImplementationOnce(fail)
      else setItem.mockImplementationOnce(fail)
    },
  }
}

const click = (label: string): Step => view => view.click(label)
const remove = (snippet: Snippet) => click('删除片段：' + snippet.label)
const undo = click('撤销')

describe('常用片段管理器撤销删除', () => {
  it('按查找结果删除，提示和恢复用最新名称和完整列表位置，查找内容不变', () => {
    const app = session([a, b, c])
    const latest = { ...b, label: '检查清单', body: '新内容\n第二行', updatedAt: 12 }
    app.open(
      view => view.change('查找片段', ' 检查 '),
      view => {
        expect(view.rows).toEqual(['片段：检查'])
        app.otherTab([c, a, latest])
        remove(b)(view)
      },
      view => {
        expect(view.statuses).toEqual(['已删除片段：检查清单'])
        expect(view.text).toContain('没有匹配的片段')
        expect(view.query).toBe(' 检查 ')
        undo(view)
      },
      view => {
        expect(view.query).toBe(' 检查 ')
        expect(view.rows).toEqual(['片段：检查清单'])
        expect(view.hasUndo).toBe(false)
      },
    )
    expect(app.saved()).toEqual([c, a, latest])
  })

  it('删掉最后一个长名称片段后仍能撤销，空列表也保留查找框', () => {
    const long = { ...a, label: 'X'.repeat(48) }
    const app = session([long])
    app.open(
      view => view.change('查找片段', 'xx'),
      remove(long),
      view => {
        expect(view.text).toContain('还没有常用片段')
        expect(view.statuses).toEqual(['已删除片段：' + long.label])
        expect(view.query).toBe('xx')
        expect(app.saved()).toEqual([])
        undo(view)
      },
      view => {
        expect(view.query).toBe('xx')
        expect(view.rows).toEqual(['片段：' + long.label])
        expect(view.hasUndo).toBe(false)
      },
    )
    expect(app.saved()).toEqual([long])
  })

  it('只保留最近一次删除，旧按钮和重复点击都不能重复提交', () => {
    const app = session([a, b])
    let oldUndo!: () => void
    app.open(
      remove(a),
      view => {
        expect(view.statuses).toEqual(['已删除片段：计划'])
        oldUndo = () => undo(view)
        remove(b)(view)
      },
      view => {
        expect(view.statuses).toEqual(['已删除片段：检查'])
        oldUndo()
        expect(app.onRestore).not.toHaveBeenCalled()
        undo(view)
        undo(view)
      },
      view => expect(view.hasUndo).toBe(false),
    )
    expect(app.onRestore).toHaveBeenCalledExactlyOnceWith({ snippet: b, index: 0 })
    expect(app.saved()).toEqual([b])
    expect(app.setItem).toHaveBeenCalledTimes(3)
  })

  it('编辑、移动和新增其他片段都保留撤销，恢复不覆盖这些改动', () => {
    const app = session([a, b, c])
    app.open(
      remove(b),
      click('编辑片段：计划'),
      view => view.change('编辑片段内容：计划', '调整步骤'),
      click('保存'),
      click('上移片段：总结'),
      view => view.change('片段内容', '新增内容'),
      view => view.submit(),
      undo,
    )
    expect(app.saved()).toEqual([
      c, b, expect.objectContaining({ id: a.id, body: '调整步骤' }),
      expect.objectContaining({ body: '新增内容' }),
    ])
  })

  it.each(['返回菜单', 'Escape', '关闭常用片段'])('从「%s」关闭再打开，撤销失效', (action) => {
    const app = session([a, b])
    let oldUndo!: () => void
    app.open(remove(a), view => {
      expect(view.hasUndo).toBe(true)
      oldUndo = () => undo(view)
      if (action === 'Escape') view.escape()
      else view.click(action)
    })
    expect(app.onClose).toHaveBeenCalledOnce()
    app.open(view => {
      expect(view.hasUndo).toBe(false)
      expect(view.statuses).toEqual([])
      expect(view.rows).toEqual(['片段：检查'])
      oldUndo()
      expect(app.onRestore).not.toHaveBeenCalled()
    })
  })

  it.each([
    {
      reason: '满额', error: '最多保存 30 个片段，无法恢复',
      latest: Array.from({ length: 30 }, (_, i) => ({ ...c, id: String(i), body: '内容' + i, label: '名称' + i })),
    },
    { reason: '同 id', error: '已有相同片段，无法恢复', latest: [{ ...c, id: b.id }] },
    { reason: '同正文', error: '已有相同片段，无法恢复', latest: [{ ...c, body: ' ' + b.body + '\n' }] },
  ])('$reason 时提示冲突并显示最新片段，解除后可重试', ({ error, latest }) => {
    const app = session([b])
    app.open(
      remove(b),
      view => {
        app.otherTab(latest)
        undo(view)
      },
      view => {
        expect(view.alerts).toEqual([error])
        expect(view.rows).toEqual(latest.map(item => '片段：' + item.label))
        expect(view.statuses).toEqual(['已删除片段：检查'])
        expect(app.saved()).toEqual(latest)
        expect(app.setItem).toHaveBeenCalledOnce()
        app.otherTab([c])
        undo(view)
      },
      view => {
        expect(view.alerts).toEqual([])
        expect(view.hasUndo).toBe(false)
      },
    )
    expect(app.saved()).toEqual([b, c])
  })

  it('首次删除写入失败时没有撤销提示，重试成功后吸顶背景覆盖面板留白', () => {
    const app = session([a])
    app.failOnce('写入')
    const html = app.open(remove(a), view => {
      expect(view.alerts).toEqual(['保存失败，请检查设备存储'])
      expect(view.statuses).toEqual([])
      expect(view.hasUndo).toBe(false)
      expect(view.rows).toEqual(['片段：计划'])
      remove(a)(view)
    })
    expect(html).toContain('已删除片段：计划')
    expect(html).not.toContain('role="alert"')
    const sticky = html.match(/class="(sticky [^"]*)"/)?.[1]?.split(' ')
    expect(sticky).toEqual(expect.arrayContaining(['top-0', '-mx-4', 'px-4', 'py-3', 'bg-[#131315]']))
  })

  describe.each([
    { action: '读取', error: '读取常用片段失败，请检查本地数据' },
    { action: '写入', error: '保存失败，请检查设备存储' },
  ])('$action 失败', ({ action, error }) => {
    it('后续删除失败不替换前一次成功删除的提示', () => {
      const app = session([a, b])
      app.open(
        remove(a),
        view => {
          app.failOnce(action)
          remove(b)(view)
        },
        view => {
          expect(view.alerts).toEqual([error])
          expect(view.statuses).toEqual(['已删除片段：计划'])
          expect(view.rows).toEqual(['片段：检查'])
          undo(view)
        },
      )
      expect(app.saved()).toEqual([a, b])
    })

    it('撤销失败保持未恢复状态，再次点击后恢复', () => {
      const app = session([a, b])
      app.open(
        remove(b),
        view => {
          app.failOnce(action)
          undo(view)
        },
        view => {
          expect(view.alerts).toEqual([error])
          expect(view.statuses).toEqual(['已删除片段：检查'])
          expect(view.rows).toEqual(['片段：计划'])
          expect(app.saved()).toEqual([a])
          undo(view)
        },
        view => {
          expect(view.alerts).toEqual([])
          expect(view.hasUndo).toBe(false)
          expect(view.rows).toEqual(['片段：计划', '片段：检查'])
        },
      )
      expect(app.saved()).toEqual([a, b])
    })
  })
})
