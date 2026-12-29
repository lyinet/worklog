import { Children, createElement, isValidElement, useState, type JSX, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { normalizeFilterPreset, serializeFilterPresets, type FilterPreset } from '../domain/filterPresets'
import { describeSearchConditions } from '../domain/summary'
import { useFilterPresets, type UseFilterPresets } from '../state/useFilterPresets'
import { FilterPresetManagerSheet } from './FilterPresetManagerSheet'
import { addButtonAlias } from './SearchBar.preset.testUtils'

function controls(dialog: JSX.Element) {
  const buttons = new Map<string, JSX.Element>()
  const inputs = new Map<string, JSX.Element>()
  const statuses: string[] = []
  const alerts: string[] = []
  const rows: string[] = []
  const text: string[] = []
  function visit(nodes: ReactNode) {
    Children.forEach(nodes, node => {
      if (typeof node === 'string') text.push(node)
      if (!isValidElement<{ children?: ReactNode; role?: string; 'aria-label'?: string }>(node)) return
      const { children, role, 'aria-label': label } = node.props
      if (role === 'status') statuses.push(Children.toArray(children).join(''))
      if (role === 'alert') alerts.push(Children.toArray(children).join(''))
      if (node.type === 'li' && label) rows.push(label)
      if (node.type === 'input' && label) inputs.set(label, node)
      if (node.type === 'button') {
        const name = label ?? children
        if (typeof name === 'string') buttons.set(name, node)
        addButtonAlias(buttons, node)
      }
      visit(children)
    })
  }
  visit(dialog)
  return {
    statuses, alerts, rows, text,
    query: inputs.get('查找筛选')?.props.value,
    hasUndo: buttons.has('撤销'),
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
    escape() {
      const preventDefault = vi.fn()
      dialog.props.onCancel({ preventDefault })
      expect(preventDefault).toHaveBeenCalledOnce()
    },
  }
}

type Step = (view: ReturnType<typeof controls>) => void

// 每次打开重新挂载。一次打开内保留组件和 hook 状态，逐步触发当前控件上的真实事件。
function session(initial: FilterPreset[]) {
  let raw = serializeFilterPresets(initial)
  const getItem = vi.fn(() => raw)
  const setItem = vi.fn((_key: string, value: string) => { raw = value })
  const storage = { getItem, setItem }
  const onClose = vi.fn()
  const onRestore = vi.fn<UseFilterPresets['restore']>()
  function open(...steps: Step[]) {
    function Probe() {
      const [index, setIndex] = useState(0)
      const api = useFilterPresets(storage)
      const dialog = FilterPresetManagerSheet({
        presets: api.presets, onClose, onRename: api.rename, onUndoRename: api.undoRename, onMove: api.move,
        onDelete: api.removeWithUndo, onRestore: onRestore.mockImplementation(api.restore),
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
    open, onClose, onRestore, getItem, setItem,
    saved: () => JSON.parse(raw) as FilterPreset[],
    otherTab(items: FilterPreset[]) { raw = serializeFilterPresets(items) },
  }
}

function preset(id: string, name: string) {
  return normalizeFilterPreset({ id, name, filter: { query: id, tag: null } })
}

const a = preset('a', '计划')
const b = preset('b', '复盘')
const c = preset('c', '清单')
const click = (label: string): Step => view => view.click(label)
const presetLabel = (item: FilterPreset) => `${item.name}（${describeSearchConditions(item.filter) ?? '无筛选条件'}）`
const remove = (item: FilterPreset) => click('删除常用筛选：' + presetLabel(item))
const undo = click('撤销')

describe('常用筛选管理器撤销删除', () => {
  it('查找结果按最新名称提示，恢复到完整列表中的位置，保留查找原文', () => {
    const app = session([a, b, c])
    const latest = { ...b, name: '阶段复盘' }
    app.open(
      view => view.change('查找筛选', ' 复盘 '),
      view => {
        expect(view.rows).toEqual(['常用筛选：复盘（关键词 "b"）'])
        app.otherTab([c, a, latest])
        remove(b)(view)
      },
      view => {
        expect(view.statuses).toEqual(['已删除筛选：阶段复盘（关键词 "b"）'])
        expect(view.text).toContain('没有匹配的常用筛选')
        expect(view.query).toBe(' 复盘 ')
        undo(view)
      },
      view => {
        expect(view.rows).toEqual(['常用筛选：阶段复盘（关键词 "b"）'])
        expect(view.query).toBe(' 复盘 ')
        expect(view.hasUndo).toBe(false)
      },
    )
    expect(app.onRestore).toHaveBeenCalledExactlyOnceWith({ preset: latest, index: 2 })
    expect(app.saved()).toEqual([c, a, latest])
  })

  it('删除最后一个长名称筛选后空列表仍显示查找词和撤销按钮', () => {
    const long = preset('long', 'X'.repeat(24))
    const app = session([long])
    app.open(
      view => view.change('查找筛选', 'xx'),
      remove(long),
      view => {
        expect(view.text).toContain('还没有常用筛选')
        expect(view.statuses).toEqual(['已删除筛选：' + presetLabel(long)])
        expect(view.query).toBe('xx')
        expect(app.saved()).toEqual([])
        undo(view)
      },
      view => {
        expect(view.query).toBe('xx')
        expect(view.rows).toEqual(['常用筛选：' + presetLabel(long)])
        expect(view.hasUndo).toBe(false)
      },
    )
    expect(app.saved()).toEqual([long])
  })

  it('连续删除仅可撤销最后一次，旧回调和重复点击不会提交', () => {
    const app = session([a, b])
    let oldUndo!: () => void
    app.open(
      remove(a),
      view => {
        expect(view.statuses).toEqual(['已删除筛选：计划（关键词 "a"）'])
        oldUndo = () => undo(view)
        remove(b)(view)
      },
      view => {
        expect(view.statuses).toEqual(['已删除筛选：复盘（关键词 "b"）'])
        oldUndo()
        expect(app.onRestore).not.toHaveBeenCalled()
        undo(view)
        undo(view)
      },
      view => expect(view.hasUndo).toBe(false),
    )
    expect(app.onRestore).toHaveBeenCalledExactlyOnceWith({ preset: b, index: 0 })
    expect(app.setItem).toHaveBeenCalledTimes(3)
    expect(app.saved()).toEqual([b])
  })

  it('返回、Escape 和点击背景都会使旧回调失效，重新打开没有撤销', () => {
    for (const action of ['返回', 'Escape', '关闭常用筛选管理']) {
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
        expect(view.rows).toEqual(['常用筛选：复盘（关键词 "b"）'])
        oldUndo()
        expect(app.onRestore).not.toHaveBeenCalled()
      })
    }
  })

  it('删除替换重命名提示，移动其他筛选保留删除撤销，恢复后仍可操作', () => {
    const app = session([a, b, c])
    app.open(
      click('重命名常用筛选：计划（关键词 "a"）'),
      view => view.change('重命名常用筛选：计划（关键词 "a"）', '新计划'),
      click('保存'),
      remove(b),
      view => {
        expect(view.statuses).toEqual(['已删除筛选：复盘（关键词 "b"）'])
        view.click('上移常用筛选：清单（关键词 "c"）')
      },
      view => {
        expect(view.rows).toEqual(['常用筛选：清单（关键词 "c"）', '常用筛选：新计划（关键词 "a"）'])
        undo(view)
      },
      click('下移常用筛选：复盘（关键词 "b"）'),
      click('重命名常用筛选：复盘（关键词 "b"）'),
      view => view.change('重命名常用筛选：复盘（关键词 "b"）', '新复盘'),
      click('保存'),
      view => {
        expect(view.hasUndo).toBe(true)
        expect(view.statuses).toEqual(['已重命名筛选：新复盘（关键词 "b"）'])
      },
    )
    expect(app.saved()).toEqual([c, { ...a, name: '新计划' }, { ...b, name: '新复盘' }])
  })

  it('满额和重复时显示准确原因及最新列表，解除冲突后可重试', () => {
    const full = Array.from({ length: 20 }, (_, index) => preset(String(index), '筛选' + index))
    for (const { items, message } of [
      { items: full, message: '最多保存 20 个常用筛选，无法恢复' },
      { items: [{ ...c, name: b.name }], message: '已有相同筛选，无法恢复' },
    ]) {
      const app = session([b])
      app.open(
        remove(b),
        view => {
          app.otherTab(items)
          undo(view)
        },
        view => {
          expect(view.alerts).toEqual([`${message}：复盘（关键词 "b"）`])
          expect(view.statuses).toEqual(['已删除筛选：复盘（关键词 "b"）'])
          expect(view.rows).toEqual(items.map(item => '常用筛选：' + presetLabel(item)))
          expect(app.saved()).toEqual(items)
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
    }
  })

  it('首次删除写入失败没有撤销，重试后提示吸顶且长名称允许换行', () => {
    const app = session([a])
    app.setItem.mockImplementationOnce(() => { throw new Error('空间不足') })
    const html = app.open(remove(a), view => {
      expect(view.alerts).toEqual(['保存失败：计划（关键词 "a"）'])
      expect(view.statuses).toEqual([])
      expect(view.hasUndo).toBe(false)
      expect(view.rows).toEqual(['常用筛选：计划（关键词 "a"）'])
      remove(a)(view)
    })
    expect(html).toContain('已删除筛选：计划（关键词 &quot;a&quot;）')
    expect(html).not.toContain('role="alert"')
    expect(html).toContain('[overflow-wrap:anywhere]')
    const sticky = html.match(/class="(sticky [^"]*)"/)?.[1]?.split(' ')
    expect(sticky).toEqual(expect.arrayContaining(['top-0', '-mx-4', 'bg-[#131315]']))
  })

  it('后续删除写入失败或目标已消失都保留上次成功删除的撤销', () => {
    const app = session([a, b, c])
    app.open(
      remove(a),
      view => {
        app.setItem.mockImplementationOnce(() => { throw new Error('空间不足') })
        remove(b)(view)
      },
      view => {
        expect(view.alerts).toEqual(['保存失败：复盘（关键词 "b"）'])
        expect(view.statuses).toEqual(['已删除筛选：计划（关键词 "a"）'])
        expect(app.saved()).toEqual([b, c])
        app.otherTab([c])
        remove(b)(view)
      },
      view => {
        expect(view.alerts).toEqual(['常用筛选不存在：复盘（关键词 "b"）'])
        expect(view.statuses).toEqual(['已删除筛选：计划（关键词 "a"）'])
        expect(view.rows).toEqual(['常用筛选：清单（关键词 "c"）'])
        undo(view)
      },
    )
    expect(app.saved()).toEqual([a, c])
  })

  it('撤销读取和写入先后失败时保留未恢复状态，重试成功后清除提示', () => {
    const app = session([a, b])
    const verifyFailure: Step = view => {
      expect(view.alerts).toEqual(['保存失败：复盘（关键词 "b"）'])
      expect(view.statuses).toEqual(['已删除筛选：复盘（关键词 "b"）'])
      expect(view.rows).toEqual(['常用筛选：计划（关键词 "a"）'])
      expect(app.saved()).toEqual([a])
    }
    app.open(
      remove(b),
      view => {
        app.getItem.mockImplementationOnce(() => { throw new Error('读取失败') })
        undo(view)
      },
      view => {
        verifyFailure(view)
        app.setItem.mockImplementationOnce(() => { throw new Error('空间不足') })
        undo(view)
      },
      view => {
        verifyFailure(view)
        undo(view)
      },
      view => {
        expect(view.alerts).toEqual([])
        expect(view.statuses).toEqual([])
        expect(view.hasUndo).toBe(false)
        expect(view.rows).toEqual(['常用筛选：计划（关键词 "a"）', '常用筛选：复盘（关键词 "b"）'])
      },
    )
    expect(app.saved()).toEqual([a, b])
  })

  it('删除时另一页移除了重命名目标，Escape 先取消草稿，关闭后撤销失效', () => {
    const app = session([a, b, c])
    app.open(
      click('重命名常用筛选：计划（关键词 "a"）'),
      view => {
        app.otherTab([b, c])
        remove(b)(view)
      },
      view => {
        expect(view.rows).toEqual(['常用筛选：清单（关键词 "c"）'])
        expect(view.alerts).toEqual(['这个筛选已变化，请取消后重新编辑：计划（关键词 "a"）'])
        expect(view.hasUndo).toBe(true)
        view.escape()
      },
      view => {
        expect(app.onClose).not.toHaveBeenCalled()
        expect(view.alerts).toEqual([])
        expect(view.hasUndo).toBe(true)
        view.escape()
        undo(view)
      },
    )
    expect(app.onClose).toHaveBeenCalledOnce()
    expect(app.onRestore).not.toHaveBeenCalled()
  })
})
