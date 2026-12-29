import { Children, createElement, isValidElement, useState, type JSX, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { normalizeFilterPreset, serializeFilterPresets, type FilterPreset } from '../domain/filterPresets'
import type { SearchFilters } from '../domain/search'
import { describeSearchConditions } from '../domain/summary'
import { useFilterPresets, type UseFilterPresets } from '../state/useFilterPresets'
import { FilterPresetManagerSheet } from './FilterPresetManagerSheet'
import { addButtonAlias } from './SearchBar.preset.testUtils'

const target = normalizeFilterPreset({
  id: 'review', name: '复盘',
  filter: { query: '待办', tag: null, dayKey: '2028-03-01', dateRange: 'lastMonth', untaggedOnly: true },
})
const other = normalizeFilterPreset({ id: 'plan', name: '计划', filter: { query: '安排', tag: null } })
const active: SearchFilters = {
  query: ' 进展 ', excludeQuery: '草稿', tag: '甲', tags: ['甲', '乙'], tagMatchMode: 'any',
  customRange: { start: '2028-02-29', end: '2028-03-03' }, pinnedOnly: true,
}
const saved = normalizeFilterPreset({ ...target, filter: active })
const query = '  复盘 '
const presetLabel = (item: FilterPreset) => `${item.name}（${describeSearchConditions(item.filter) ?? '无筛选条件'}）`
const renameLabel = '重命名常用筛选：' + presetLabel(target)
const previewLabel = '用当前搜索更新：' + presetLabel(target)
const updateStatus = '已更新筛选：' + presetLabel(saved)
const deleteStatus = '已删除筛选：计划（关键词 "安排"）'

function controls(dialog: JSX.Element) {
  const buttons = new Map<string, JSX.Element>()
  const inputs = new Map<string, JSX.Element>()
  const conditions: string[] = []
  const statuses: string[] = []
  const alerts: string[] = []
  const rows: string[] = []
  function visit(nodes: ReactNode) {
    Children.forEach(nodes, node => {
      if (!isValidElement<{ children?: ReactNode; role?: string; 'aria-label'?: string }>(node)) return
      const { children, role, 'aria-label': label } = node.props
      if (node.type === 'dt' || node.type === 'dd') conditions.push(String(children))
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
    conditions, statuses, alerts, rows,
    query: inputs.get('查找筛选')?.props.value,
    value: (name: string) => inputs.get(name)?.props.value,
    has: (name: string) => buttons.has(name),
    click(name: string) {
      const button = buttons.get(name)
      if (!button || button.props.disabled) throw new Error('按钮不可用 ' + name)
      button.props.onClick()
    },
    change(name: string, value: string) {
      const input = inputs.get(name)
      if (!input) throw new Error('没有输入框 ' + name)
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
const click = (label: string): Step => view => view.click(label)
const search: Step = view => view.change('查找筛选', query)
const edit = click(renameLabel)
const preview = click(previewLabel)
const confirm = click('更新')
const editSaved = click('重命名常用筛选：' + presetLabel(saved))
const previewSaved = click('用当前搜索更新：' + presetLabel(saved))
const remove = click('删除常用筛选：计划（关键词 "安排"）')
const undo = click('撤销')

// 同一次打开保留真实 hook 和管理器状态，每步从重新渲染的 JSX 触发控件事件。
function session(filters = structuredClone(active)) {
  let raw = serializeFilterPresets([target, other])
  const getItem = vi.fn(() => raw)
  const setItem = vi.fn((_key: string, value: string) => { raw = value })
  const storage = { getItem, setItem }
  const onClose = vi.fn()
  const update = vi.fn<UseFilterPresets['update']>()
  const undoUpdate = vi.fn<UseFilterPresets['undoUpdate']>()
  const restore = vi.fn<UseFilterPresets['restore']>()
  function open(...steps: Step[]) {
    function Probe() {
      const [index, setIndex] = useState(0)
      const api = useFilterPresets(storage)
      const dialog = FilterPresetManagerSheet({
        presets: api.presets, filters, onClose, onRename: api.rename, onMove: api.move,
        onUpdate: update.mockImplementation(api.update), onUndoUpdate: undoUpdate.mockImplementation(api.undoUpdate),
        onDelete: api.removeWithUndo, onRestore: restore.mockImplementation(api.restore),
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
    open, filters, getItem, setItem, onClose, update, undoUpdate, restore,
    stored: () => JSON.parse(raw) as FilterPreset[],
    otherTab(items: FilterPreset[]) { raw = serializeFilterPresets(items) },
  }
}

describe('用当前搜索更新常用筛选', () => {
  it('从重命名进入预览，取消和 Escape 都返回原草稿，旧确认按钮失效', () => {
    const app = session()
    let oldConfirm!: () => void
    app.open(
      search, edit,
      view => {
        expect(view.has(previewLabel)).toBe(true)
        view.change(renameLabel, '改名草稿')
      },
      preview,
      view => {
        expect(view.conditions).toEqual([
          '当前条件', '关键词 "待办" · 上月 · 2028-03-01 · 无标签',
          '更新为', '关键词 "进展" · 排除：草稿 · #甲 / #乙（满足任意） · 2028-02-29 ~ 2028-03-03 · 仅看置顶',
        ])
        expect(view.has('保存')).toBe(false)
        oldConfirm = () => confirm(view)
        view.click('取消')
      },
      view => {
        expect(view.value(renameLabel)).toBe('改名草稿')
        preview(view)
      },
      view => {
        oldConfirm()
        view.escape()
      },
      view => {
        expect(view.query).toBe(query)
        expect(view.value(renameLabel)).toBe('改名草稿')
        expect(view.conditions).toEqual([])
        expect(view.has(previewLabel)).toBe(true)
      },
    )
    expect(app.onClose).not.toHaveBeenCalled()
    expect(app.update).not.toHaveBeenCalled()
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('确认只保存条件，关闭编辑区，重复确认和撤销各写入一次，保留两处搜索', () => {
    const app = session()
    app.open(
      search, edit, view => view.change(renameLabel, '不保存的名称'), preview,
      view => {
        expect(app.setItem).not.toHaveBeenCalled()
        confirm(view)
        confirm(view)
      },
      view => {
        expect(view.statuses).toEqual([updateStatus])
        expect(view.has('撤销')).toBe(true)
        expect(view.has('重命名常用筛选：' + presetLabel(saved))).toBe(true)
        expect(view.has(previewLabel)).toBe(false)
        expect(view.has('用当前搜索更新：' + presetLabel(saved))).toBe(false)
        expect(view.query).toBe(query)
        expect(app.stored()).toStrictEqual([saved, other])
        undo(view)
        undo(view)
      },
      view => {
        expect(view.query).toBe(query)
        expect(view.statuses).toEqual([])
        expect(view.has('撤销')).toBe(false)
      },
    )
    expect(app.update).toHaveBeenCalledExactlyOnceWith(target, active)
    expect(app.undoUpdate).toHaveBeenCalledExactlyOnceWith({ before: target, after: saved })
    expect(app.stored()).toStrictEqual([target, other])
    expect(app.filters).toStrictEqual(active)
    expect(app.setItem).toHaveBeenCalledTimes(2)
  })

  it('预览打开后搜索对象及嵌套字段变化，仍按打开时的快照提交', () => {
    const app = session()
    const html = app.open(
      edit, preview,
      () => {
        app.filters.query = '另一个关键词'
        app.filters.tags!.reverse()
        app.filters.customRange!.end = '2028-04-01'
      },
      view => {
        expect(view.conditions[3]).toContain('#甲 / #乙（满足任意） · 2028-02-29 ~ 2028-03-03')
        confirm(view)
      },
    )
    expect(app.update).toHaveBeenCalledExactlyOnceWith(target, active)
    expect(app.stored()).toStrictEqual([saved, other])
    expect(html).toContain('sticky top-0')
    expect(html).toContain(updateStatus.replaceAll('"', '&quot;'))
  })

  it('空条件和无效日期都显示预览与具体错误，取消后不写入', () => {
    for (const { filter, description, message } of [
      { filter: { query: '', tag: null }, description: '无筛选条件', message: '请先设置筛选' },
      {
        filter: { ...active, customRange: { start: '', end: '2028-03-03' } },
        description: '自选日期（无效）', message: '请选择有效日期',
      },
    ]) {
      const app = session(filter)
      app.open(edit, preview, confirm, view => {
        expect(view.conditions[3]).toContain(description)
        expect(view.alerts).toEqual([`${message}：${presetLabel(target)}`])
        expect(view.has('撤销')).toBe(false)
        view.click('取消')
      }, view => expect(view.alerts).toEqual([]))
      expect(app.setItem).not.toHaveBeenCalled()
    }
  })
})

describe('管理器共用一次撤销', () => {
  it('同一筛选连续更新两次，提示名称相同也只能从最新回调退回上一版', () => {
    const app = session()
    let oldUndo!: () => void
    const latest = { ...saved, filter: { ...saved.filter, query: '记录' } }
    app.open(
      edit, preview, confirm,
      view => {
        expect(view.statuses).toEqual([updateStatus])
        oldUndo = () => undo(view)
        app.filters.query = '记录'
        editSaved(view)
      },
      previewSaved, confirm,
      view => {
        expect(view.statuses).toEqual(['已更新筛选：' + presetLabel(latest)])
        expect(app.stored()).toStrictEqual([latest, other])
        oldUndo()
        expect(app.undoUpdate).not.toHaveBeenCalled()
        undo(view)
      },
      view => expect(view.has('撤销')).toBe(false),
    )
    expect(app.undoUpdate).toHaveBeenCalledExactlyOnceWith({ before: saved, after: latest })
    expect(app.stored()).toStrictEqual([saved, other])
  })

  it('先删除再更新，写入失败和取消保留删除提示，更新成功后旧撤销失效', () => {
    const app = session()
    let restoreOld!: () => void
    app.open(
      remove,
      view => {
        expect(view.statuses).toEqual([deleteStatus])
        restoreOld = () => undo(view)
        edit(view)
      },
      preview,
      view => {
        app.setItem.mockImplementationOnce(() => { throw new Error('空间不足') })
        confirm(view)
      },
      view => {
        expect(view.alerts).toEqual([`保存失败：${presetLabel(target)}`])
        expect(view.statuses).toEqual([deleteStatus])
        expect(view.has('更新')).toBe(true)
        view.click('取消')
      },
      view => {
        expect(view.statuses).toEqual([deleteStatus])
        preview(view)
      },
      confirm,
      view => {
        expect(view.statuses).toEqual([updateStatus])
        restoreOld()
        expect(app.restore).not.toHaveBeenCalled()
        undo(view)
      },
      view => expect(view.has('撤销')).toBe(false),
    )
    expect(app.stored()).toStrictEqual([target])
  })

  it('先更新再删除，只恢复删除的筛选，旧更新撤销和重复点击无效', () => {
    const app = session()
    let undoOld!: () => void
    app.open(
      edit, preview, confirm,
      view => {
        undoOld = () => undo(view)
        remove(view)
      },
      view => {
        expect(view.statuses).toEqual([deleteStatus])
        undoOld()
        expect(app.undoUpdate).not.toHaveBeenCalled()
        undo(view)
        undo(view)
      },
      view => expect(view.has('撤销')).toBe(false),
    )
    expect(app.restore).toHaveBeenCalledOnce()
    expect(app.stored()).toStrictEqual([saved, other])
  })

  it('条件未变化不写入，删除失败也不替换之前的更新撤销', () => {
    const app = session()
    let deleteLabel = ''
    app.open(
      edit, preview, confirm, editSaved, previewSaved, confirm,
      view => {
        expect(app.setItem).toHaveBeenCalledOnce()
        expect(view.alerts).toEqual([`筛选条件未变化：${presetLabel(saved)}`])
        expect(view.statuses).toEqual([updateStatus])
        view.click('取消')
      },
      click('取消'),
      view => {
        app.setItem.mockImplementationOnce(() => { throw new Error('不可写') })
        remove({
          ...view,
          click(label: string) {
            deleteLabel = label.slice('删除常用筛选：'.length)
            return view.click(label)
          },
        })
      },
      view => {
        expect(view.alerts).toEqual([`保存失败：${deleteLabel}`])
        expect(view.statuses).toEqual([updateStatus])
        undo(view)
      },
    )
    expect(app.stored()).toStrictEqual([target, other])
  })

  it('更新读取失败可在预览重试，撤销读写失败和跨页冲突都可在提示条重试', () => {
    const app = session()
    const failRead = () => app.getItem.mockImplementationOnce(() => { throw new Error('不可读') })
    const renamed = { ...saved, name: '其他名称' }
    const updatedLabel = updateStatus.slice('已更新筛选：'.length)
    const checkFailure: Step = view => {
      expect(view.alerts).toEqual([`保存失败：${updatedLabel}`])
      expect(view.statuses).toEqual([updateStatus])
      expect(view.query).toBe(query)
      expect(app.stored()).toStrictEqual([saved, other])
    }
    app.open(
      search, edit, preview,
      view => {
        failRead()
        confirm(view)
      },
      view => {
        expect(view.alerts).toEqual([`保存失败：${presetLabel(target)}`])
        expect(view.has('撤销')).toBe(false)
        expect(view.conditions).toContain('更新为')
        confirm(view)
      },
      view => {
        expect(view.alerts).toEqual([])
        failRead()
        undo(view)
      },
      view => {
        checkFailure(view)
        app.setItem.mockImplementationOnce(() => { throw new Error('不可写') })
        undo(view)
      },
      view => {
        checkFailure(view)
        app.otherTab([renamed, other])
        undo(view)
      },
      view => {
        expect(view.alerts).toEqual([`这个筛选已变化，无法撤销：${updatedLabel}`])
        expect(view.statuses).toEqual([updateStatus])
        expect(app.stored()).toStrictEqual([renamed, other])
        app.otherTab([other, saved])
        undo(view)
      },
      view => {
        expect(view.alerts).toEqual([])
        expect(view.has('撤销')).toBe(false)
        expect(view.query).toBe(query)
      },
    )
    expect(app.stored()).toStrictEqual([other, target])
  })
})

describe('预览期间的列表变化与关闭', () => {
  it('跨页改名后目标不再匹配查找，保留预览，取消后能看到最新名称', () => {
    const app = session()
    const renamed = { ...target, name: '总结' }
    app.open(
      search, edit, preview,
      view => {
        app.otherTab([other, renamed])
        confirm(view)
      },
      view => {
        expect(view.rows).toEqual([])
        expect(view.query).toBe(query)
        expect(view.alerts).toEqual([`这个筛选已变化，请取消后重新编辑：${presetLabel(target)}`])
        expect(view.conditions).toContain('更新为')
        view.click('取消')
      },
      view => {
        expect(view.conditions).toEqual([])
        expect(view.value('重命名常用筛选：' + presetLabel(renamed))).toBe('总结')
        expect(view.query).toBe(query)
        view.click('取消')
      },
      view => expect(view.rows).toEqual([]),
    )
    expect(app.setItem).not.toHaveBeenCalled()
    expect(app.stored()).toStrictEqual([other, renamed])
  })

  it('跨页删除目标后退出失效预览，Escape 先取消重命名草稿再关闭', () => {
    const app = session()
    app.open(
      search, edit, view => view.change(renameLabel, '改名草稿'), preview,
      view => {
        app.otherTab([other])
        confirm(view)
      },
      view => {
        expect(view.alerts).toEqual([`这个筛选已变化，请取消后重新编辑：${presetLabel(target)}`])
        expect(view.conditions).toEqual([])
        expect(view.value(renameLabel)).toBe('改名草稿')
        expect(view.has('取消')).toBe(true)
        expect(view.query).toBe(query)
        view.escape()
      },
      view => {
        expect(app.onClose).not.toHaveBeenCalled()
        expect(view.alerts).toEqual([])
        expect(view.has('取消')).toBe(false)
        expect(view.query).toBe(query)
        view.escape()
      },
    )
    expect(app.onClose).toHaveBeenCalledOnce()
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('返回、关闭、Escape 和背景关闭后重新打开，不保留预览或撤销，旧回调均失效', () => {
    const escape: Step = view => view.escape()
    for (const action of ['返回', '关闭', 'Escape', '关闭常用筛选管理']) {
      const app = session()
      let oldConfirm!: () => void
      let oldUndo!: () => void
      app.open(
        edit, preview, confirm, click('重命名常用筛选：计划（关键词 "安排"）'), click('用当前搜索更新：计划（关键词 "安排"）'),
        view => {
          expect(view.has('更新')).toBe(true)
          expect(view.has('撤销')).toBe(true)
          oldConfirm = () => confirm(view)
          oldUndo = () => undo(view)
        },
        ...(action === 'Escape' ? [escape, escape, escape] : [click(action)]),
      )
      expect(app.onClose).toHaveBeenCalledOnce()
      app.open(view => {
        expect(view.has('撤销')).toBe(false)
        expect(view.conditions).toEqual([])
        expect(view.statuses).toEqual([])
        oldConfirm()
        oldUndo()
      })
      expect(app.update).toHaveBeenCalledOnce()
      expect(app.undoUpdate).not.toHaveBeenCalled()
      expect(app.stored()).toStrictEqual([saved, other])
    }
  })
})
