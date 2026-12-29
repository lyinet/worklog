import { Children, createElement, isValidElement, useState, type JSX, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { serializeFilterPresets, type FilterPreset } from '../domain/filterPresets'
import { describeSearchConditions } from '../domain/summary'
import { useFilterPresets, type UseFilterPresets } from '../state/useFilterPresets'
import { FilterPresetManagerSheet } from './FilterPresetManagerSheet'
import { addButtonAlias } from './SearchBar.preset.testUtils'

const sketch: FilterPreset = { id: 'sketch', name: '速写本', filter: { query: '草图', tag: null } }
const exclude: FilterPreset = { id: 'exclude', name: '画册', filter: { query: '', tag: null, excludeQuery: '废稿' } }
const tagged: FilterPreset[] = [
  // 旧版单标签只有 tag，不能被空的 tags 覆盖。
  { id: 'single', name: '单标签', filter: { query: '', tag: '绘画' } },
  { id: 'any', name: '任意', filter: { query: '', tag: '绘画', tags: ['绘画', '手工'], tagMatchMode: 'any' } },
  { id: 'all', name: '全部', filter: { query: '', tag: '绘画', tags: ['绘画', '手工'], tagMatchMode: 'all' } },
]
const conflict = (preset: FilterPreset) => `这个筛选已变化，请取消后重新编辑：${presetLabel(preset)}`
const noMatch = '没有匹配的常用筛选'

function presetLabel(preset: FilterPreset) {
  return `${preset.name}（${describeSearchConditions(preset.filter) ?? '无筛选条件'}）`
}

function controls(dialog: JSX.Element, presets: readonly FilterPreset[]) {
  const buttons = new Map<string, JSX.Element>()
  const inputs = new Map<string, JSX.Element>()
  const rows: string[] = []
  const text: string[] = []
  const preview: string[] = []
  function visit(nodes: ReactNode) {
    Children.forEach(nodes, node => {
      if (!isValidElement<{ children?: ReactNode; 'aria-label'?: string }>(node)) return
      const { children, 'aria-label': label } = node.props
      if (node.type === 'li' && label) rows.push(label)
      if (node.type === 'p' || node.type === 'span') text.push(Children.toArray(children).join(''))
      if (node.type === 'dt' || node.type === 'dd') preview.push(String(children))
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
    rows, text, preview, buttons,
    expectMatches(total: number, ...names: string[]) {
      expect(rows).toEqual(names.map(name => {
        const preset = presets.find(item => item.name === name)
        if (!preset) throw new Error('没有常用筛选 ' + name)
        return '常用筛选：' + presetLabel(preset)
      }))
      expect(text).toContain(`匹配 ${names.length} / ${total} 个常用筛选`)
    },
    value: (label: string) => inputs.get(label)?.props.value,
    change(label: string, value: string) {
      const input = inputs.get(label)
      if (!input) throw new Error('没有输入框 ' + label)
      input.props.onChange({ target: { value } })
    },
    click(label: string) {
      const button = buttons.get(label)
      if (!button || button.props.disabled) throw new Error('按钮不可用 ' + label)
      button.props.onClick()
    },
  }
}

type Step = (view: ReturnType<typeof controls> & {
  otherTab: (items: FilterPreset[]) => void
  syncTags: UseFilterPresets['syncOnTagRename']
}) => void

// 每一步使用重新渲染后的控件。外部改动通过 reload 传回同一个面板，保留查找词和草稿。
function run(initial: FilterPreset[], ...steps: Step[]) {
  let raw = serializeFilterPresets(initial)
  const setItem = vi.fn((_key: string, value: string) => { raw = value })
  const storage = { getItem: () => raw, setItem }
  const onAction = vi.fn()
  function track<Args extends unknown[], Result>(action: (...args: Args) => Result) {
    return (...args: Args) => {
      onAction()
      return action(...args)
    }
  }
  function Probe() {
    const [index, setIndex] = useState(0)
    const api = useFilterPresets(storage)
    const dialog = FilterPresetManagerSheet({
      presets: api.presets, filters: { query: '海边', tag: null }, onClose: onAction,
      onMove: track(api.move), onRename: track(api.rename), onUndoRename: track(api.undoRename),
      onUpdate: track(api.update), onUndoUpdate: track(api.undoUpdate),
      onDelete: track(api.removeWithUndo), onRestore: track(api.restore),
    })
    const step = steps[index]
    if (step) {
      step({
        ...controls(dialog, api.presets),
        otherTab(items) {
          raw = serializeFilterPresets(items)
          api.reload()
        },
        syncTags: api.syncOnTagRename,
      })
      setIndex(index + 1)
    }
    return dialog
  }
  renderToStaticMarkup(createElement(Probe))
  return { setItem, onAction }
}

const search = (value: string): Step => view => view.change('查找筛选', value)
const click = (label: string): Step => view => view.click(label)
const rename = (preset: FilterPreset) => '重命名常用筛选：' + presetLabel(preset)
const preview = (preset: FilterPreset) => click('用当前搜索更新：' + presetLabel(preset))
const undo = click('撤销')

describe('条件查找中的重命名和更新', () => {
  it('按条件命中时，重命名和撤销都保留该行，编辑时不重复显示条件', () => {
    run([sketch, exclude],
      search('废稿'), click(rename(exclude)),
      view => {
        view.expectMatches(2, '画册')
        expect(view.text).not.toContain('排除：废稿')
        view.change(rename(exclude), '插画集')
      },
      click('保存'),
      view => {
        view.expectMatches(2, '插画集')
        expect(view.text).toContain('排除：废稿')
        view.click('撤销')
      },
      view => {
        view.expectMatches(2, '画册')
        expect(view.text).toContain('排除：废稿')
      },
    )
  })

  it('只按保存的名称匹配，草稿单独保留，保存后旧名称失去匹配', () => {
    run([sketch, exclude],
      search('速写'), click(rename(sketch)),
      view => view.change(rename(sketch), '新画集'),
      view => view.expectMatches(2, '速写本'),
      search('新画集'),
      view => {
        view.expectMatches(2)
        expect(view.value(rename(sketch))).toBe('新画集')
      },
      search('速写'), click('保存'),
      view => {
        view.expectMatches(2)
        expect(view.text).toContain(noMatch)
      },
      search('新画集'),
      view => {
        view.expectMatches(2, '新画集')
        expect(view.text).toContain('关键词 "草图"')
      },
    )
  })

  it('预览中的新条件不参与查找，取消预览和改名后仍按原条件显示', () => {
    const app = run([sketch],
      search('草图'), click(rename(sketch)), preview(sketch),
      view => view.expectMatches(1, '速写本'),
      search('海边'),
      view => {
        view.expectMatches(1)
        expect(view.preview).toEqual(['当前条件', '关键词 "草图"', '更新为', '关键词 "海边"'])
        view.click('取消')
      },
      click('取消'), search('草图'),
      view => {
        view.expectMatches(1, '速写本')
        expect(view.text).toContain('关键词 "草图"')
      },
    )
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('确认更新和撤销后，条件文字及新旧查找结果一起切换', () => {
    const app = run([sketch, exclude],
      search('草图'), click(rename(sketch)), preview(sketch),
      view => {
        expect(view.preview).toEqual(['当前条件', '关键词 "草图"', '更新为', '关键词 "海边"'])
        view.click('更新')
      },
      view => {
        view.expectMatches(2)
        expect(view.text).toContain(noMatch)
        expect(view.text).toContain('已更新筛选：速写本（关键词 "海边"）')
      },
      search('海边'),
      view => {
        view.expectMatches(2, '速写本')
        expect(view.text).toContain('关键词 "海边"')
        expect(view.text).not.toContain('关键词 "草图"')
      },
      search('草图'), undo,
      view => {
        view.expectMatches(2, '速写本')
        expect(view.text).toContain('关键词 "草图"')
      },
      search('海边'), view => view.expectMatches(2),
    )
    expect(app.setItem).toHaveBeenCalledTimes(2)
  })
})

describe('按条件删除和恢复', () => {
  it('匹配数和总数随删除、撤销变化，恢复到完整列表的原位置', () => {
    const extra = { id: 'extra', name: '备选', filter: { query: '草图集', tag: null } }
    run([exclude, sketch, extra],
      search('草图'),
      view => {
        view.expectMatches(3, '速写本', '备选')
        view.click('删除常用筛选：速写本（关键词 "草图"）')
      },
      view => {
        view.expectMatches(2, '备选')
        expect(view.text).toContain('已删除筛选：速写本（关键词 "草图"）')
        view.click('撤销')
      },
      view => {
        view.expectMatches(3, '速写本', '备选')
        expect(view.text).toContain('关键词 "草图"')
      },
      click('清除查找'),
      view => expect(view.rows).toEqual([
        '常用筛选：画册（排除：废稿）', '常用筛选：速写本（关键词 "草图"）', '常用筛选：备选（关键词 "草图集"）',
      ]),
    )
  })

  it('删完命中行后显示清除查找，换词再撤销只恢复符合当前查找的行到结果中', () => {
    run([exclude, sketch],
      search('废稿'), click('删除常用筛选：画册（排除：废稿）'),
      view => {
        view.expectMatches(1)
        expect(view.text).toContain(noMatch)
        expect(view.buttons.has('清除查找')).toBe(true)
      },
      search('草图'), undo,
      view => {
        view.expectMatches(2, '速写本')
        expect(view.text).not.toContain('排除：废稿')
      },
      search('废稿'),
      view => {
        view.expectMatches(2, '画册')
        expect(view.text).toContain('排除：废稿')
      },
    )
  })

  it('删掉最后一个筛选显示空列表，保留查找词，撤销即重新命中', () => {
    run([exclude],
      search('废稿'), click('删除常用筛选：画册（排除：废稿）'),
      view => {
        expect(view.text).toContain('共 0 个')
        expect(view.text).toContain('还没有常用筛选')
        expect(view.text).not.toContain(noMatch)
        expect(view.value('查找筛选')).toBe('废稿')
        view.click('撤销')
      },
      view => view.expectMatches(1, '画册'),
    )
  })
})

describe('条件查找与跨页修改', () => {
  it('其他页面改条件、调序、删除和恢复时，按最新条件显示和计数', () => {
    const changed = { ...exclude, filter: { query: '草图纸', tag: null } }
    const app = run([sketch, exclude],
      search('废稿'),
      view => {
        view.expectMatches(2, '画册')
        view.otherTab([changed, sketch])
      },
      view => view.expectMatches(2),
      search('草图'),
      view => {
        view.expectMatches(2, '画册', '速写本')
        expect(view.text).toContain('关键词 "草图纸"')
        expect(view.text).not.toContain('排除：废稿')
        view.otherTab([sketch])
      },
      view => {
        view.expectMatches(1, '速写本')
        view.otherTab([sketch, changed])
      },
      view => {
        view.expectMatches(2, '速写本', '画册')
        expect(view.buttons.has('撤销')).toBe(false)
      },
    )
    expect(app.setItem).not.toHaveBeenCalled()
    expect(app.onAction).not.toHaveBeenCalled()
  })

  it('预览时跨页改名和改条件，标明现名和最新条件，保留待更新内容并禁止提交', () => {
    const changed = { ...exclude, filter: { query: '', tag: null, excludeQuery: '旧稿' } }
    const app = run([exclude, sketch],
      search('废稿'), click(rename(exclude)), preview(exclude),
      view => {
        expect(view.preview).toEqual(['当前条件', '排除：废稿', '更新为', '关键词 "海边"'])
        view.otherTab([changed, sketch])
      },
      view => {
        view.expectMatches(2)
        expect(view.preview).toEqual(['当前条件', '排除：旧稿', '更新为', '关键词 "海边"'])
        expect(view.text).toContain(conflict(exclude))
        expect(view.buttons.get('更新')?.props.disabled).toBe(true)
        view.otherTab([{ ...changed, name: '选集' }, sketch])
      },
      search('旧稿'),
      view => {
        view.expectMatches(2, '选集')
        expect(view.text).toContain('画册')
        expect(view.text).toContain('现名：选集')
        expect(view.preview).toEqual(['当前条件', '排除：旧稿', '更新为', '关键词 "海边"'])
        expect(view.buttons.get('更新')?.props.disabled).toBe(true)
      },
    )
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('显示、输入、清除查找都不写存储或调用面板回调', () => {
    const app = run([sketch, exclude, ...tagged],
      view => expect(view.text).toContain('#绘画 + #手工（满足全部）'),
      search('  满足全部  '),
      view => view.expectMatches(5, '全部'),
      search('没有这段条件'), click('清除查找'),
      view => {
        expect(view.rows).toHaveLength(5)
        expect(view.text).toContain('共 5 个')
      },
    )
    expect(app.onAction).not.toHaveBeenCalled()
    expect(app.setItem).not.toHaveBeenCalled()
  })
})

describe('条件查找与标签同步', () => {
  it('标签改名后只按新标签命中，合并后等价条件只保留第一项', () => {
    run([...tagged, sketch],
      search('绘画'),
      view => {
        view.expectMatches(4, '单标签', '任意', '全部')
        view.syncTags('绘画', '素描')
      },
      view => view.expectMatches(4),
      search('素描'),
      view => {
        view.expectMatches(4, '单标签', '任意', '全部')
        expect(view.text).toContain('#素描')
        expect(view.text).toContain('#素描 / #手工（满足任意）')
        expect(view.text).toContain('#素描 + #手工（满足全部）')
        view.syncTags('手工', '素描')
      },
      view => {
        view.expectMatches(2, '单标签')
        expect(view.text).toContain('#素描')
        expect(view.buttons.has('撤销')).toBe(false)
      },
      search('手工'), view => view.expectMatches(2),
      click('清除查找'),
      view => {
        expect(view.rows).toEqual(['常用筛选：单标签（#素描）', '常用筛选：速写本（关键词 "草图"）'])
        expect(view.text).toContain('共 2 个')
      },
    )
  })

  it('合并移除改名目标时，草稿独立保留，既不参与匹配也不创建撤销', () => {
    const target = tagged[1]!
    const label = rename(target)
    run(tagged,
      search('手工'), click(label),
      view => view.change(label, '手工草稿'),
      view => view.syncTags('手工', '绘画'),
      view => {
        view.expectMatches(1)
        expect(view.text).toContain(noMatch)
        expect(view.text).toContain(conflict(target))
        expect(view.value(label)).toBe('手工草稿')
        expect(view.buttons.get('保存')?.props.disabled).toBe(true)
        expect(view.buttons.has('撤销')).toBe(false)
        view.click('取消')
      },
      view => {
        expect(view.value(label)).toBeUndefined()
        expect(view.text).not.toContain(conflict(target))
      },
    )
  })

  it('合并移除预览目标时退回草稿，仍能撤销上一次面板删除', () => {
    const all = tagged[2]!
    run([...tagged, exclude],
      click('删除常用筛选：画册（排除：废稿）'), search('绘画'), click(rename(all)),
      view => view.change(rename(all), '组合草稿'), preview(all),
      view => {
        view.expectMatches(3, '单标签', '任意', '全部')
        expect(view.preview[1]).toBe('#绘画 + #手工（满足全部）')
        view.syncTags('手工', '绘画')
      },
      view => {
        view.expectMatches(1, '单标签')
        expect(view.preview).toEqual([])
        expect(view.buttons.has('更新')).toBe(false)
        expect(view.value(rename(all))).toBe('组合草稿')
        expect(view.buttons.get('保存')?.props.disabled).toBe(true)
        expect(view.text).toContain(conflict(all))
        expect(view.text).toContain('已删除筛选：画册（排除：废稿）')
        view.click('撤销')
      },
      view => {
        view.expectMatches(2, '单标签')
        expect(view.buttons.has('撤销')).toBe(false)
        expect(view.value(rename(all))).toBe('组合草稿')
      },
      search('废稿'), view => view.expectMatches(2, '画册'),
    )
  })
})
