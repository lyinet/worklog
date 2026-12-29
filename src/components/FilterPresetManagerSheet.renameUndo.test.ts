import { Children, createElement, isValidElement, useState, type JSX, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { normalizeFilterPreset, serializeFilterPresets, type FilterPreset } from '../domain/filterPresets'
import { describeSearchConditions } from '../domain/summary'
import { useFilterPresets, type UseFilterPresets } from '../state/useFilterPresets'
import { FilterPresetManagerSheet } from './FilterPresetManagerSheet'
import { addButtonAlias } from './SearchBar.preset.testUtils'

const target = normalizeFilterPreset({
  id: 'review', name: '复盘', filter: { query: '进度', tag: '甲', tags: ['甲', '乙'] },
})
const renamed = { ...target, name: '总结' }
const other = normalizeFilterPreset({ id: 'plan', name: '计划', filter: { query: '安排', tag: null } })
const active = { query: ' 待办 ', tag: null, untaggedOnly: true, dayKey: '2028-03-01' }
const query = ' 复盘  '
const targetConditions = '关键词 "进度" · #甲 / #乙（满足任意）'
const updatedConditions = '关键词 "待办" · 2028-03-01 · 无标签'
const status = `已重命名筛选：总结（${targetConditions}）`

function controls(dialog: JSX.Element) {
  const buttons = new Map<string, JSX.Element>()
  const rows: string[] = []
  const statuses: string[] = []
  const alerts: string[] = []
  const fields: { search?: JSX.Element; name?: JSX.Element } = {}
  function visit(nodes: ReactNode) {
    Children.forEach(nodes, node => {
      if (!isValidElement<{ children?: ReactNode; role?: string; 'aria-label'?: string }>(node)) return
      const { role, children, 'aria-label': label } = node.props
      if (role === 'status') statuses.push(String(children))
      if (role === 'alert') alerts.push(String(children))
      if (node.type === 'li' && label) rows.push(label)
      if (node.type === 'button') {
        buttons.set(label ?? String(children), node)
        addButtonAlias(buttons, node)
      }
      if (node.type === 'input' && label === '查找筛选') fields.search = node
      if (node.type === 'input' && label?.startsWith('重命名常用筛选：')) fields.name = node
      visit(children)
    })
  }
  visit(dialog)
  return {
    rows, statuses, alerts, query: fields.search?.props.value, draft: fields.name?.props.value,
    hasUndo: buttons.has('撤销'),
    saveDisabled: buttons.get('保存')?.props.disabled,
    click(label: string) {
      const button = buttons.get(label)
      if (!button || button.props.disabled) throw new Error('按钮不可用 ' + label)
      button.props.onClick()
    },
    search() { fields.search!.props.onChange({ target: { value: query } }) },
    type(value: string) { fields.name!.props.onChange({ target: { value } }) },
    escape() { dialog.props.onCancel({ preventDefault: vi.fn() }) },
  }
}

type View = ReturnType<typeof controls>
type Step = (view: View) => void
const click = (label: string): Step => view => view.click(label)
const presetLabel = (item: FilterPreset) => `${item.name}（${describeSearchConditions(item.filter) ?? '无筛选条件'}）`
const edit = (item: FilterPreset) => click('重命名常用筛选：' + presetLabel(item))
const type = (name: string): Step => view => view.type(name)
const save = click('保存')
const cancel = click('取消')
const preview = (item: FilterPreset) => click('用当前搜索更新：' + presetLabel(item))
const remove = click('删除常用筛选：计划（关键词 "安排"）')
const undo = click('撤销')
const rename = [edit(target), type(' 总结 '), save]

function expectCleared(view: View) {
  expect(view.hasUndo).toBe(false)
  expect(view.statuses).toEqual([])
  expect(view.alerts).toEqual([])
}

// 每一步都操作当前渲染的控件，重新打开时重新挂载管理器。
function session() {
  let raw = serializeFilterPresets([target, other])
  const getItem = vi.fn(() => raw)
  const setItem = vi.fn((_key: string, value: string) => { raw = value })
  const storage = { getItem, setItem }
  const filters = structuredClone(active)
  const onClose = vi.fn()
  const undoRename = vi.fn<UseFilterPresets['undoRename']>()
  function open(...steps: Step[]) {
    function Probe() {
      const [index, setIndex] = useState(0)
      const api = useFilterPresets(storage)
      const dialog = FilterPresetManagerSheet({
        presets: api.presets, filters, onClose, onMove: api.move,
        onRename: api.rename, onUndoRename: undoRename.mockImplementation(api.undoRename),
        onUpdate: api.update, onUndoUpdate: api.undoUpdate,
        onDelete: api.removeWithUndo, onRestore: api.restore,
      })
      const step = steps[index]
      if (step) {
        step(controls(dialog))
        setIndex(index + 1)
      }
      return dialog
    }
    renderToStaticMarkup(createElement(Probe))
  }
  return {
    open, onClose, undoRename, filters, getItem, setItem,
    stored: () => JSON.parse(raw) as FilterPreset[],
    otherTab(items: FilterPreset[]) { raw = serializeFilterPresets(items) },
  }
}

describe('管理器撤销常用筛选重命名', () => {
  it('改名后不再匹配仍可撤销，恢复匹配并保留两处搜索，重复点击只写一次', () => {
    const app = session()
    app.open(
      view => view.search(), ...rename,
      view => {
        expect(view.draft).toBeUndefined()
        expect(view.rows).toEqual([])
        expect(view.query).toBe(query)
        expect(view.statuses).toEqual([status])
        expect(app.stored()).toStrictEqual([renamed, other])
        undo(view)
        undo(view)
      },
      view => {
        expectCleared(view)
        expect(view.query).toBe(query)
        expect(view.rows).toEqual([`常用筛选：复盘（${targetConditions}）`])
      },
    )
    expect(app.undoRename).toHaveBeenCalledExactlyOnceWith({ before: target, after: renamed })
    expect(app.setItem).toHaveBeenCalledTimes(2)
    expect(app.stored()).toStrictEqual([target, other])
    expect(app.filters).toStrictEqual(active)
  })

  it('连续改名只撤销最后一次，提示用截断后的名称，旧按钮失效', () => {
    const app = session()
    let previous!: View
    app.open(
      ...rename,
      view => {
        previous = view
        edit(renamed)(view)
      },
      type('长'.repeat(30)), save,
      view => {
        expect(view.statuses).toEqual([`已重命名筛选：${'长'.repeat(23)}…（${targetConditions}）`])
        undo(previous)
        expect(app.undoRename).not.toHaveBeenCalled()
        undo(view)
      },
      expectCleared,
    )
    expect(app.stored()).toStrictEqual([renamed, other])
    expect(app.setItem).toHaveBeenCalledTimes(3)
  })

  it('重命名、更新、删除、再次重命名依次替换提示，撤销只还原最后的名称', () => {
    const app = session()
    const previous: View[] = []
    app.open(
      ...rename,
      view => {
        expect(view.statuses).toEqual([status])
        previous.push(view)
        edit(renamed)(view)
      },
      preview(renamed), click('更新'),
      view => {
        expect(view.statuses).toEqual([`已更新筛选：总结（${updatedConditions}）`])
        previous.push(view)
        remove(view)
      },
      view => {
        expect(view.statuses).toEqual(['已删除筛选：计划（关键词 "安排"）'])
        previous.push(view)
        edit({ ...renamed, filter: active })(view)
      },
      type('月报'), save,
      view => {
        expect(view.statuses).toEqual([`已重命名筛选：月报（${updatedConditions}）`])
        const reads = app.getItem.mock.calls.length
        previous.forEach(undo)
        expect(app.getItem).toHaveBeenCalledTimes(reads)
        undo(view)
      },
      expectCleared,
    )
    expect(app.stored()).toStrictEqual([normalizeFilterPreset({ ...renamed, filter: active })])
    expect(app.filters).toStrictEqual(active)
    expect(app.setItem).toHaveBeenCalledTimes(5)
  })

  it('取消更新预览后仍能保存和撤销，过期的保存和取消不会清掉另一个草稿', () => {
    const app = session()
    let previous!: View
    app.open(
      edit(target), type(renamed.name),
      view => {
        previous = view
        preview(target)(view)
      },
      view => {
        save(previous)
        expect(app.setItem).not.toHaveBeenCalled()
        view.escape()
      },
      view => {
        expect(view.draft).toBe(renamed.name)
        save(view)
      },
      edit(other), type('保留草稿'),
      () => {
        save(previous)
        cancel(previous)
      },
      view => {
        expect(view.statuses).toEqual([status])
        expect(view.draft).toBe('保留草稿')
        undo(view)
      },
      view => {
        expectCleared(view)
        expect(view.draft).toBe('保留草稿')
      },
    )
    expect(app.stored()).toStrictEqual([target, other])
  })

  it('返回、关闭、Escape 和背景关闭均使旧撤销失效，重新打开没有提示', () => {
    for (const action of ['返回', '关闭', 'Escape', '关闭常用筛选管理']) {
      const app = session()
      let previous!: View
      app.open(...rename, view => {
        previous = view
        expect(view.statuses).toEqual([status])
        if (action === 'Escape') view.escape()
        else view.click(action)
      })
      expect(app.onClose).toHaveBeenCalledOnce()
      app.open(view => {
        expectCleared(view)
        undo(previous)
      })
      expect(app.undoRename).not.toHaveBeenCalled()
      expect(app.stored()).toStrictEqual([renamed, other])
    }
  })
})

describe('撤销冲突和失败后的操作', () => {
  it('目标被改名、改条件、删除或原名称被占用时显示对应原因，解除冲突可重试', () => {
    const conflict = '这个筛选已变化，无法撤销'
    const changed = { ...renamed, filter: { ...renamed.filter, pinnedOnly: true } }
    for (const { latest, message } of [
      { latest: [{ ...renamed, name: '周报' }, other], message: conflict },
      { latest: [changed], message: conflict },
      { latest: [], message: conflict },
      { latest: [renamed, { ...other, name: target.name }], message: '已有相同筛选，无法恢复' },
    ]) {
      const app = session()
      app.open(
        view => view.search(), ...rename,
        view => {
          app.otherTab(latest)
          undo(view)
        },
        view => {
          expect(view.statuses).toEqual([status])
          expect(view.alerts).toEqual([`${message}：${renamed.name}（${targetConditions}）`])
          expect(view.query).toBe(query)
          expect(app.stored()).toStrictEqual(latest)
          expect(app.setItem).toHaveBeenCalledOnce()
          app.otherTab([other, renamed])
          undo(view)
        },
        view => {
          expectCleared(view)
          expect(view.query).toBe(query)
          expect(view.rows).toEqual([`常用筛选：复盘（${targetConditions}）`])
        },
      )
      expect(app.stored()).toStrictEqual([other, target])
      expect(app.filters).toStrictEqual(active)
    }
  })

  it('读取和写入先后失败都保留保存失败提示与撤销入口，重试成功清除两者', () => {
    const app = session()
    function expectFailure(view: View) {
      expect(view.alerts).toEqual([`保存失败：${renamed.name}（${targetConditions}）`])
      expect(view.statuses).toEqual([status])
      expect(app.stored()).toStrictEqual([renamed, other])
    }
    app.open(
      ...rename,
      view => {
        app.getItem.mockImplementationOnce(() => { throw new Error('读取失败') })
        undo(view)
      },
      view => {
        expectFailure(view)
        app.setItem.mockImplementationOnce(() => { throw new Error('空间不足') })
        undo(view)
      },
      view => {
        expectFailure(view)
        undo(view)
      },
      expectCleared,
    )
    expect(app.stored()).toStrictEqual([target, other])
    expect(app.undoRename).toHaveBeenCalledTimes(3)
  })

  it('后续重名、写失败、取消、未变化和编辑冲突均保留改名撤销与冲突草稿', () => {
    const app = session()
    const changed = { ...other, name: '新计划' }
    let oldSave!: View
    app.open(
      ...rename, edit(other), type(renamed.name), save,
      view => {
        expect(view.alerts).toEqual(['名称已存在：计划（关键词 "安排"）'])
        expect(view.statuses).toEqual([status])
        view.type('初稿')
        app.setItem.mockImplementationOnce(() => { throw new Error('空间不足') })
      },
      save,
      view => {
        expect(view.alerts).toEqual(['保存失败：计划（关键词 "安排"）'])
        expect(view.draft).toBe('初稿')
        expect(view.statuses).toEqual([status])
        cancel(view)
      },
      edit(other), type(' 计划 '), save,
      view => {
        expect(view.statuses).toEqual([status])
        expect(view.draft).toBeUndefined()
        edit(other)(view)
      },
      type('定稿'),
      view => {
        oldSave = view
        app.otherTab([renamed, changed])
        save(view)
      },
      view => {
        expect(view.saveDisabled).toBe(true)
        expect(view.alerts).toEqual(['这个筛选已变化，请取消后重新编辑：计划（关键词 "安排"）'])
        expect(view.statuses).toEqual([status])
        save(oldSave)
        undo(view)
      },
      view => {
        expect(view.draft).toBe('定稿')
        expect(view.saveDisabled).toBe(true)
        expect(view.hasUndo).toBe(false)
        expect(view.alerts).toEqual(['这个筛选已变化，请取消后重新编辑：计划（关键词 "安排"）'])
      },
    )
    expect(app.stored()).toStrictEqual([target, changed])
    expect(app.setItem).toHaveBeenCalledTimes(3)
  })

  it('撤销失败后移动其他行保留提示，成功删除或改名替换提示并可单独撤销', () => {
    const changed = { ...renamed, name: '月报' }
    for (const action of ['删除', '重命名']) {
      const app = session()
      let previous!: View
      app.open(
        ...rename,
        view => {
          app.otherTab([changed, other])
          undo(view)
        },
        view => {
          expect(view.alerts).toEqual([`这个筛选已变化，无法撤销：${renamed.name}（${targetConditions}）`])
          view.click('上移常用筛选：计划（关键词 "安排"）')
        },
        view => {
          expect(view.alerts).toEqual([])
          expect(view.statuses).toEqual([status])
          expect(view.rows).toEqual(['常用筛选：计划（关键词 "安排"）', `常用筛选：月报（${targetConditions}）`])
          previous = view
        },
        ...(action === '删除' ? [remove] : [edit(other), type('新计划'), save]),
        view => {
          expect(view.statuses).toEqual([action === '删除'
            ? '已删除筛选：计划（关键词 "安排"）'
            : '已重命名筛选：新计划（关键词 "安排"）'])
          undo(previous)
          expect(app.undoRename).toHaveBeenCalledOnce()
          undo(view)
        },
        expectCleared,
      )
      expect(app.stored()).toStrictEqual([other, changed])
    }
  })
})
