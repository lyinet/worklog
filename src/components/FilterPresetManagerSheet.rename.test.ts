import {
  Children, createElement, isValidElement, useEffect, useLayoutEffect, useState,
  type DependencyList, type JSX, type ReactNode,
} from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { normalizeFilterPreset, serializeFilterPresets, type FilterPreset } from '../domain/filterPresets'
import { useFilterPresets, type UseFilterPresets } from '../state/useFilterPresets'
import { FILTER_PRESETS_STORAGE_KEY } from '../storage/filterPresets'
import { FilterPresetManagerSheet } from './FilterPresetManagerSheet'
import { addButtonAlias } from './SearchBar.preset.testUtils'

// 服务端渲染不执行 effect，下面单独挂载存储监听，按依赖变化执行管理器的布局回调。
vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof import('react')>()
  return { ...react, useEffect: vi.fn(), useLayoutEffect: vi.fn() }
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

const target = normalizeFilterPreset({
  id: 'review', name: '复盘',
  filter: {
    query: '进展', tag: '甲', tags: ['甲', '乙'], tagMatchMode: 'all',
    customRange: { start: '2028-02-29', end: '2028-03-02' },
  },
})
const other = normalizeFilterPreset({ id: 'plan', name: '计划', filter: { query: '安排', tag: null } })
const third = normalizeFilterPreset({ id: 'list', name: '清单', filter: { query: '材料', tag: null } })
const renamed = { ...target, name: '总结' }
const changed = { ...target, filter: { ...target.filter, pinnedOnly: true } }
const active = { query: '待办', tag: null, untaggedOnly: true }
const query = ' 复盘  '
const targetConditions = '关键词 "进展" · #甲 + #乙（满足全部） · 2028-02-29 ~ 2028-03-02'
const conflict = `这个筛选已变化，请取消后重新编辑：复盘（${targetConditions}）`
const editLabel = `重命名常用筛选：复盘（${targetConditions}）`

function controls(dialog: JSX.Element) {
  const buttons = new Map<string, JSX.Element>()
  const rows: string[] = []
  const alerts: string[] = []
  const statuses: string[] = []
  const fields: { search?: JSX.Element; name?: JSX.Element } = {}
  function visit(nodes: ReactNode) {
    Children.forEach(nodes, node => {
      if (!isValidElement<{ children?: ReactNode; role?: string; 'aria-label'?: string }>(node)) return
      const { children, role, 'aria-label': label } = node.props
      if (node.type === 'button') {
        buttons.set(label ?? String(children), node)
        addButtonAlias(buttons, node)
      }
      if (node.type === 'li' && label) rows.push(label)
      if (role === 'alert') alerts.push(String(children))
      if (role === 'status') statuses.push(String(children))
      if (node.type === 'input' && label === '查找筛选') fields.search = node
      if (node.type === 'input' && label?.startsWith('重命名常用筛选：')) fields.name = node
      visit(children)
    })
  }
  visit(dialog)
  function button(name: string) {
    const element = buttons.get(name)
    if (!element) throw new Error('没有按钮 ' + name)
    return element.props
  }
  return {
    rows, alerts, statuses, button,
    query: fields.search?.props.value,
    draft: fields.name?.props.value,
    click(name: string) {
      const props = button(name)
      expect(props.disabled).toBeFalsy()
      props.onClick()
    },
    search(value: string) { fields.search!.props.onChange({ target: { value } }) },
    type(value: string) { fields.name!.props.onChange({ target: { value } }) },
    key(key: string) {
      const preventDefault = vi.fn()
      fields.name!.props.onKeyDown({ key, preventDefault, stopPropagation: vi.fn() })
      expect(preventDefault).toHaveBeenCalledOnce()
    },
    escape() { dialog.props.onCancel({ preventDefault: vi.fn() }) },
  }
}

type View = ReturnType<typeof controls>
type Step = (view: View) => void
const click = (name: string): Step => view => view.click(name)
const type = (value: string): Step => view => view.type(value)
const search: Step = view => view.search(query)
const edit = click(editLabel)
const save = click('保存')
const cancel = click('取消')
const preview = click(`用当前搜索更新：复盘（${targetConditions}）`)
const remove = click('删除常用筛选：计划（关键词 "安排"）')
const undo = click('撤销')

function session(initialRenamingId?: string) {
  let raw = serializeFilterPresets([target, other, third])
  const events = new EventTarget()
  const setItem = vi.fn((_key: string, value: string) => { raw = value })
  const storage = { getItem: () => raw, setItem }
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('window', events)
  const onClose = vi.fn()
  const rename = vi.fn<UseFilterPresets['rename']>()
  const filters = structuredClone(active)
  let initialTarget!: FilterPreset
  function open(...steps: Step[]) {
    const listener: { cleanup?: () => void } = {}
    let previousDeps: DependencyList | undefined
    function Probe() {
      const [index, setIndex] = useState(0)
      const api = useFilterPresets()
      if (!listener.cleanup) {
        initialTarget = api.presets[0]!
        const unmount = vi.mocked(useEffect).mock.lastCall![0]()
        if (typeof unmount !== 'function') throw new Error('没有注册存储监听')
        listener.cleanup = unmount
      }
      const dialog = FilterPresetManagerSheet({
        presets: api.presets, initialRenamingId, filters, onClose,
        onRename: rename.mockImplementation(api.rename), onUndoRename: api.undoRename, onMove: api.move,
        onDelete: api.removeWithUndo, onRestore: api.restore,
        onUpdate: api.update, onUndoUpdate: api.undoUpdate,
      })
      const [layout, deps] = vi.mocked(useLayoutEffect).mock.lastCall!
      if (!deps || !previousDeps || deps.some((value, i) => !Object.is(value, previousDeps?.[i]))) layout()
      previousDeps = deps
      const step = steps[index]
      if (step) {
        step(controls(dialog))
        setIndex(index + 1)
      }
      return dialog
    }
    try {
      renderToStaticMarkup(createElement(Probe))
    } finally {
      listener.cleanup?.()
    }
  }
  function otherTab(items: FilterPreset[]) {
    raw = serializeFilterPresets(items)
  }
  return {
    open, otherTab, rename, setItem, onClose, filters,
    get initialTarget() { return initialTarget },
    stored: () => JSON.parse(raw) as FilterPreset[],
    sync(items: FilterPreset[]) {
      otherTab(items)
      events.dispatchEvent(Object.assign(new Event('storage'), { key: FILTER_PRESETS_STORAGE_KEY, storageArea: storage }))
    },
  }
}

function expectConflict(view: View, draft: string) {
  expect(view.draft).toBe(draft)
  expect(view.alerts).toContain(conflict)
  expect(view.button('保存').disabled).toBe(true)
  expect(view.button('保存').className.split(' ')).toContain('disabled:opacity-40')
}

describe('保存重命名时核对编辑快照', () => {
  it('另一页改名后不再匹配查找，列表外保留草稿，改字、回车和旧保存按钮均不能覆盖', () => {
    const app = session()
    let submitAgain!: () => void
    app.open(
      search, edit, type('周'), type('周复盘'),
      view => {
        app.otherTab([other, renamed])
        submitAgain = () => save(view)
        save(view)
      },
      view => {
        expectConflict(view, '周复盘')
        expect(view.rows).toEqual([])
        expect(view.query).toBe(query)
        view.type('月复盘')
      },
      view => {
        expectConflict(view, '月复盘')
        submitAgain()
        view.key('Enter')
        cancel(view)
      },
      view => {
        expect(view.draft).toBeUndefined()
        expect(view.alerts).toEqual([])
        expect(view.rows).toEqual([])
        expect(view.query).toBe(query)
      },
    )
    expect(app.rename).toHaveBeenCalledExactlyOnceWith(target.id, '周复盘', target)
    expect(app.onClose).not.toHaveBeenCalled()
    expect(app.setItem).not.toHaveBeenCalled()
    expect(app.stored()).toStrictEqual([other, renamed])
    expect(app.filters).toStrictEqual(active)
  })

  it('初始编辑也复制嵌套字段，条件冲突后取消再编辑同一项，旧输入、保存和取消都失效', () => {
    const app = session(target.id)
    let previous!: View
    app.open(
      type('旧草稿'),
      view => {
        previous = view
        app.otherTab([changed, other])
        save(view)
      },
      view => {
        expectConflict(view, '旧草稿')
        const snapshot = app.rename.mock.calls[0]![2]!
        expect(snapshot).toStrictEqual(target)
        expect(snapshot).not.toBe(app.initialTarget)
        expect(snapshot.filter.tags).not.toBe(app.initialTarget.filter.tags)
        expect(snapshot.filter.customRange).not.toBe(app.initialTarget.filter.customRange)
        view.key('Escape')
      },
      click(`重命名常用筛选：复盘（${targetConditions} · 仅看置顶）`), type('新草稿'),
      () => {
        previous.type('过期输入')
        save(previous)
        cancel(previous)
        previous.key('Escape')
      },
      view => {
        expect(view.draft).toBe('新草稿')
        expect(view.alerts).toEqual([])
        expect(app.setItem).not.toHaveBeenCalled()
        view.key('Enter')
      },
      view => expect(view.draft).toBeUndefined(),
    )
    expect(app.rename).toHaveBeenLastCalledWith(target.id, '新草稿', changed)
    expect(app.setItem).toHaveBeenCalledOnce()
    expect(app.stored()).toStrictEqual([{ ...changed, name: '新草稿' }, other])
  })

  it('保存时发现列表已清空，查找词和草稿仍可见，Escape 只取消编辑', () => {
    const app = session()
    app.open(
      search, edit, type('待保存'),
      view => {
        app.otherTab([])
        save(view)
      },
      view => {
        expectConflict(view, '待保存')
        expect(view.query).toBe(query)
        expect(view.rows).toEqual([])
        view.escape()
      },
      view => {
        expect(view.alerts).toEqual([])
        expect(view.draft).toBeUndefined()
        expect(view.query).toBe(query)
      },
    )
    expect(app.onClose).not.toHaveBeenCalled()
    expect(app.setItem).not.toHaveBeenCalled()
    expect(app.stored()).toEqual([])
  })

  it('仅换序时在最新位置保存并提示可撤销，查找期间仍禁止移动', () => {
    const app = session()
    app.open(
      edit, type('阶段复盘'),
      view => {
        app.sync([third, target, other])
        view.search(' 盘 ')
      },
      view => {
        expect(view.alerts).toEqual([])
        expect(view.draft).toBe('阶段复盘')
        app.otherTab([other, third, target])
        save(view)
      },
      view => {
        expect(view.draft).toBeUndefined()
        expect(view.query).toBe(' 盘 ')
        expect(view.statuses).toEqual([`已重命名筛选：阶段复盘（${targetConditions}）`])
        expect(view.button('撤销').disabled).toBe(false)
        expect(view.rows).toEqual([`常用筛选：阶段复盘（${targetConditions}）`])
        expect(view.button(`上移常用筛选：阶段复盘（${targetConditions}）`).disabled).toBe(true)
        expect(view.button(`下移常用筛选：阶段复盘（${targetConditions}）`).disabled).toBe(true)
      },
    )
    expect(app.stored()).toStrictEqual([other, third, { ...target, name: '阶段复盘' }])
    expect(app.setItem).toHaveBeenCalledOnce()
    expect(app.filters).toStrictEqual(active)
  })

  it('打开再取消更新预览后输入新名称，仍提交最初的快照', () => {
    const app = session()
    let oldPreview!: View
    app.open(
      search, edit, type(other.name), save, type('初稿'), preview,
      view => {
        oldPreview = view
        cancel(view)
      },
      preview,
      () => cancel(oldPreview),
      view => {
        expect(view.button('更新').disabled).toBe(false)
        app.otherTab([changed])
        cancel(view)
      },
      view => {
        expect(view.draft).toBe('初稿')
        view.type('定稿')
      },
      save,
      view => {
        expectConflict(view, '定稿')
        expect(view.query).toBe(query)
      },
    )
    expect(app.rename).toHaveBeenCalledTimes(2)
    expect(app.rename).toHaveBeenLastCalledWith(target.id, '定稿', target)
    expect(app.rename.mock.calls[1]![2]).toBe(app.rename.mock.calls[0]![2])
    expect(app.stored()).toStrictEqual([changed])
    expect(app.setItem).not.toHaveBeenCalled()
  })
})

describe('重命名期间收到跨页同步', () => {
  it('同步与输入相邻时保留最后输入，另一页恢复原条件也不能解锁保存', () => {
    const app = session()
    app.open(
      search, edit,
      view => {
        app.sync([changed, other])
        view.type('同步时输入')
      },
      view => {
        expectConflict(view, '同步时输入')
        view.type('继续输入')
        app.sync([target, other])
      },
      view => {
        expectConflict(view, '继续输入')
        expect(view.query).toBe(query)
        view.key('Enter')
        cancel(view)
      },
      edit,
      view => {
        expect(view.draft).toBe(target.name)
        expect(view.button('保存').disabled).toBe(false)
        expect(view.alerts).toEqual([])
      },
    )
    expect(app.rename).not.toHaveBeenCalled()
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('预览中同步改名，禁用更新，取消预览仍能看到改名草稿和冲突提示', () => {
    const app = session()
    let oldPreview!: View
    app.open(
      search, edit, type('周记'), preview,
      view => {
        oldPreview = view
        app.sync([renamed, other])
      },
      view => {
        expect(view.rows).toEqual([])
        expect(view.alerts).toEqual([conflict])
        expect(view.button('更新').disabled).toBe(true)
        oldPreview.click('更新')
        view.escape()
      },
      view => {
        expectConflict(view, '周记')
        expect(view.query).toBe(query)
        cancel(view)
      },
      view => expect(view.draft).toBeUndefined(),
    )
    expect(app.stored()).toStrictEqual([renamed, other])
    expect(app.filters).toStrictEqual(active)
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('预览中同步删除立即退回可输入的草稿，目标恢复也不会重新打开预览', () => {
    const app = session()
    app.open(
      search, edit, type('第一稿'), preview,
      () => app.sync([other]),
      view => {
        expectConflict(view, '第一稿')
        expect(view.rows).toEqual([])
        view.type('第二稿')
      },
      () => app.sync([other, target]),
      view => {
        expectConflict(view, '第二稿')
        expect(view.rows).toEqual([`常用筛选：复盘（${targetConditions}）`])
        view.escape()
      },
      view => {
        expect(view.query).toBe(query)
        expect(view.draft).toBeUndefined()
        expect(view.alerts).toEqual([])
      },
    )
    expect(app.onClose).not.toHaveBeenCalled()
    expect(app.setItem).not.toHaveBeenCalled()
  })
})

describe('重命名与既有撤销', () => {
  it('更新后重名、空名称、取消和未变化都保留原撤销，可恢复更新前的条件', () => {
    const app = session()
    const status = ['已更新筛选：复盘（关键词 "待办" · 无标签）']
    const editUpdated = click('重命名常用筛选：复盘（关键词 "待办" · 无标签）')
    app.open(
      search, edit, preview, click('更新'), editUpdated, type(other.name), save,
      view => {
        expect(view.alerts).toEqual(['名称已存在：复盘（关键词 "待办" · 无标签）'])
        expect(view.statuses).toEqual(status)
        expect(view.draft).toBe(other.name)
        view.type('  ')
      },
      save,
      view => {
        expect(view.alerts).toEqual(['请输入名称：复盘（关键词 "待办" · 无标签）'])
        expect(view.statuses).toEqual(status)
        cancel(view)
      },
      view => {
        expect(view.statuses).toEqual(status)
        editUpdated(view)
      },
      type(' 复盘 '), save,
      view => {
        expect(view.query).toBe(query)
        expect(view.draft).toBeUndefined()
        expect(view.statuses).toEqual(status)
        expect(app.setItem).toHaveBeenCalledOnce()
        undo(view)
      },
      view => expect(view.statuses).toEqual([]),
    )
    expect(app.stored()).toStrictEqual([target, other, third])
    expect(app.filters).toStrictEqual(active)
    expect(app.setItem).toHaveBeenCalledTimes(2)
  })

  it('删除后改名写失败、取消、未变化或冲突仍可撤销删除，撤销后草稿仍在', () => {
    const app = session()
    const status = ['已删除筛选：计划（关键词 "安排"）']
    app.open(
      remove, search, edit, type('初稿'),
      view => {
        app.setItem.mockImplementationOnce(() => { throw new Error('空间不足') })
        save(view)
      },
      view => {
        expect(view.alerts).toEqual([`保存失败：复盘（${targetConditions}）`])
        expect(view.draft).toBe('初稿')
        expect(view.statuses).toEqual(status)
        cancel(view)
      },
      view => {
        expect(view.statuses).toEqual(status)
        edit(view)
      },
      save,
      view => {
        expect(view.statuses).toEqual(status)
        expect(app.setItem).toHaveBeenCalledTimes(2)
        edit(view)
      },
      type('定稿'),
      view => {
        app.otherTab([renamed, third])
        save(view)
      },
      view => {
        expectConflict(view, '定稿')
        expect(view.statuses).toEqual(status)
        undo(view)
      },
      view => {
        expectConflict(view, '定稿')
        expect(view.query).toBe(query)
        expect(view.statuses).toEqual([])
      },
    )
    expect(app.stored()).toStrictEqual([renamed, other, third])
    expect(app.setItem).toHaveBeenCalledTimes(3)
  })

  it('移动失败同时发现冲突，两种提示都保留，移动和删除其他行只在成功删除时替换撤销', () => {
    const app = session()
    const up = click('上移常用筛选：计划（关键词 "安排"）')
    const previous = ['已删除筛选：清单（关键词 "材料"）']
    const failWrite = () => app.setItem.mockImplementationOnce(() => { throw new Error('写入失败') })
    const checkFailure: Step = view => {
      expectConflict(view, '保留的草稿')
      expect(view.alerts).toContain('保存失败：计划（关键词 "安排"）')
      expect(view.statuses).toEqual(previous)
    }
    app.open(
      click('删除常用筛选：清单（关键词 "材料"）'), edit, type('保留的草稿'),
      view => {
        app.otherTab([changed, other])
        failWrite()
        up(view)
      },
      view => expect(view.button('重命名常用筛选：计划（关键词 "安排"）').disabled).toBe(true),
      checkFailure, up,
      view => {
        expectConflict(view, '保留的草稿')
        expect(view.alerts).toEqual([conflict])
        expect(view.statuses).toEqual(previous)
        expect(view.rows).toEqual(['常用筛选：计划（关键词 "安排"）', `常用筛选：复盘（${targetConditions} · 仅看置顶）`])
        expect(view.button('下移常用筛选：计划（关键词 "安排"）').disabled).toBe(false)
        failWrite()
        remove(view)
      },
      checkFailure, remove,
      view => {
        expectConflict(view, '保留的草稿')
        expect(view.alerts).toEqual([conflict])
        expect(view.statuses).toEqual(['已删除筛选：计划（关键词 "安排"）'])
        undo(view)
      },
      view => {
        expectConflict(view, '保留的草稿')
        expect(view.statuses).toEqual([])
        cancel(view)
      },
      view => expect(view.button('重命名常用筛选：计划（关键词 "安排"）').disabled).toBeFalsy(),
    )
    expect(app.stored()).toStrictEqual([other, changed])
  })
})
