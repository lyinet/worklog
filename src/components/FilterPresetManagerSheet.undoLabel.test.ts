import { createElement, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { serializeFilterPresets } from '../domain/filterPresets'
import type { SearchFilters } from '../domain/search'
import { useFilterPresets } from '../state/useFilterPresets'
import { FilterPresetManagerSheet } from './FilterPresetManagerSheet'
import { click, controls, session } from './SearchBar.preset.testUtils'

const grove = { id: 'grove', name: '林间', filter: { query: '', tag: '松树' } }
const lake = { id: 'lake', name: '湖畔', filter: { query: '', tag: '芦苇' } }
const renameLabel = '重命名常用筛选：林间（#松树）'
const deleteLabel = '删除常用筛选：林间（#松树）'
const current = { query: '水面', tag: null, pinnedOnly: true }
const updated = '林间（关键词 "水面" · 仅看置顶）'
type Step = ReturnType<typeof click>

function expectUndo(view: ReturnType<typeof controls>, label: string) {
  const button = view.buttons.get(label)
  expect(button?.props['aria-label']).toBe(label)
  expect(button?.props.children).toBe('撤销')
  expect(view.buttons.get('撤销')).toBe(button)
}

// 直接传入原始条件，避免存储读取过滤空条件或丢弃无效日期。
function renderDeletion(filter: Partial<SearchFilters>, conditions: string) {
  const meadow = { id: 'meadow', name: '草地', filter: { query: '', tag: null, ...filter } }
  const onAction = vi.fn(() => ({ ok: true, presets: [] }))
  function Probe() {
    const [presets, setPresets] = useState([meadow])
    const dialog = FilterPresetManagerSheet({
      presets, onClose: onAction, onRename: onAction, onMove: onAction, onRestore: onAction,
      onDelete() {
        setPresets([])
        return { ok: true, presets: [], deleted: { preset: meadow, index: 0 } }
      },
    })
    const view = controls(dialog, meadow.filter)
    if (presets.length) view.click(`删除常用筛选：草地（${conditions}）`)
    else expectUndo(view, `撤销删除：草地（${conditions}）`)
    return dialog
  }
  const storage = { setItem: vi.fn(), removeItem: vi.fn(), clear: vi.fn() }
  vi.stubGlobal('localStorage', storage)
  try {
    const html = renderToStaticMarkup(createElement(Probe))
    expect(html).toContain('>撤销</button>')
    expect(onAction).not.toHaveBeenCalled()
    expect(storage.setItem).not.toHaveBeenCalled()
    expect(storage.removeItem).not.toHaveBeenCalled()
    expect(storage.clear).not.toHaveBeenCalled()
    return html
  } finally {
    vi.unstubAllGlobals()
  }
}

describe('常用筛选管理面板撤销按钮的无障碍名称', () => {
  it('重命名后读出新名称和原条件', () => {
    const app = session([grove])
    app.manage(
      click(renameLabel), view => view.change(renameLabel, '山林'), click('保存'),
      view => expectUndo(view, '撤销重命名：山林（#松树）'),
    )
    expect(app.setItem).toHaveBeenCalledOnce()
  })

  it('更新后读出新条件', () => {
    const app = session([grove], current)
    app.manage(
      click(renameLabel), click('用当前搜索更新：林间（#松树）'), click('更新'),
      view => expectUndo(view, '撤销更新：林间（关键词 "水面" · 仅看置顶）'),
    )
    expect(app.setItem).toHaveBeenCalledOnce()
  })

  it('点击前条件已变化，删除后读出删除时的条件', () => {
    const app = session([grove, lake])
    const latest = { ...grove, filter: { query: '', tag: '青松' } }
    app.manage(
      view => {
        app.data.raw = serializeFilterPresets([latest, lake])
        view.click(deleteLabel)
      },
      view => expectUndo(view, '撤销删除：林间（#青松）'),
    )
    expect(app.setItem).toHaveBeenCalledOnce()
  })

  it('删除空条件筛选后读出无筛选条件', () => {
    const html = renderDeletion({}, '无筛选条件')
    expect(html).toContain('aria-label="撤销删除：草地（无筛选条件）"')
  })

  it('名称中的括号完整保留，静态按钮转义名称和条件中的特殊字符，保留中文和表情', () => {
    const name = `林间（春）<松> & "雾" '🌲'`
    const excludeQuery = `<湖> & "雨" '🌊'`
    const label = `${name}（排除：${excludeQuery}）`
    const app = session([{ ...grove, name, filter: { query: '', tag: null, excludeQuery } }])
    const html = app.manage(
      click('删除常用筛选：' + label),
      view => expectUndo(view, '撤销删除：' + label),
    )
    const buttons = html.match(/<button [^>]*aria-label="撤销删除：[^"]*"[^>]*>撤销<\/button>/g)
    expect(buttons).toHaveLength(1)
    expect(buttons?.[0]).toContain(
      'aria-label="撤销删除：林间（春）&lt;松&gt; &amp; &quot;雾&quot; &#x27;🌲&#x27;' +
      '（排除：&lt;湖&gt; &amp; &quot;雨&quot; &#x27;🌊&#x27;）"',
    )
    expect(app.setItem).toHaveBeenCalledOnce()
  })

  it('撤销删除读出关键词、排除、标签、日期、标记及组合条件', () => {
    const cases: [Partial<SearchFilters>, string][] = [
      [{ query: ' 晨雾 ' }, '关键词 "晨雾"'],
      [{ excludeQuery: ' 小雨 ' }, '排除：小雨'],
      [{ tags: ['松树', '草地'], tagMatchMode: 'any' }, '#松树 / #草地（满足任意）'],
      [{ tags: ['松树', '草地'], tagMatchMode: 'all' }, '#松树 + #草地（满足全部）'],
      [{ dateRange: 'thisWeek' }, '本周'],
      [{ dayKey: '2026-04-05' }, '2026-04-05'],
      [{ customRange: { start: '2026-04-01', end: '2026-04-05' } }, '2026-04-01 ~ 2026-04-05'],
      [{ customRange: { start: '2026-04-05', end: '2026-04-01' } }, '自选日期（无效）'],
      [{ pinnedOnly: true }, '仅看置顶'],
      [{ untaggedOnly: true }, '无标签'],
      [
        {
          query: '晨雾', excludeQuery: '小雨', tags: ['松树', '草地'], tagMatchMode: 'all',
          dateRange: 'thisWeek', pinnedOnly: true,
        },
        '关键词 "晨雾" · 排除：小雨 · #松树 + #草地（满足全部） · 本周 · 仅看置顶',
      ],
    ]
    for (const [filter, conditions] of cases) renderDeletion(filter, conditions)
  })

  it('删除后重命名另一项，重命名标签替换删除标签', () => {
    const app = session([grove, lake])
    const previous = '撤销删除：湖畔（#芦苇）'
    app.manage(
      click('删除常用筛选：湖畔（#芦苇）'), view => expectUndo(view, previous),
      click(renameLabel), view => view.change(renameLabel, '山林'), click('保存'),
      view => {
        expectUndo(view, '撤销重命名：山林（#松树）')
        expect(view.buttons.has(previous)).toBe(false)
      },
    )
    expect(app.setItem).toHaveBeenCalledTimes(2)
  })

  it('按完整标签撤销成功后，反馈和按钮一起消失', () => {
    const app = session([grove, lake])
    const label = '撤销删除：林间（#松树）'
    const html = app.manage(
      click(deleteLabel),
      view => {
        expect(view.messages).toEqual(['已删除筛选：林间（#松树）'])
        expectUndo(view, label)
      },
      click(label),
      view => {
        expect(view.messages).toEqual([])
        expect(view.buttons.has(label)).toBe(false)
        expect(view.buttons.has('撤销')).toBe(false)
        expect(view.buttons.has(renameLabel)).toBe(true)
      },
    )
    expect(html).not.toContain('role="status"')
    expect(html).not.toContain('>撤销</button>')
    expect(app.setItem).toHaveBeenCalledTimes(2)
  })

  it('只渲染管理面板时没有撤销按钮，也不写存储', () => {
    const app = session([grove])
    app.manage(view => {
      expect(view.buttons.has(renameLabel)).toBe(true)
      expect(view.buttons.has('撤销')).toBe(false)
    })
    expect(app.setItem).not.toHaveBeenCalled()
  })
})

function expectRetry(steps: Step[], label: string, feedback: string) {
  const app = session([grove, lake], current)
  const presetLabel = feedback.slice(feedback.indexOf('：') + 1)
  app.manage(
    ...steps,
    view => {
      expectUndo(view, label)
      expect(view.messages).toEqual([feedback])
      expect(app.setItem).toHaveBeenCalledOnce()
      app.setItem.mockImplementationOnce(() => { throw new Error('保存失败') })
      view.click(label)
    },
    view => {
      expectUndo(view, label)
      expect(view.messages).toEqual([feedback, `保存失败：${presetLabel}`])
      expect(app.setItem).toHaveBeenCalledTimes(2)
      view.click(label)
    },
    view => {
      expect(view.messages).toEqual([])
      expect(view.buttons.has(label)).toBe(false)
      expect(view.buttons.has('撤销')).toBe(false)
      expect(view.buttons.has(renameLabel)).toBe(true)
    },
  )
  expect(app.setItem).toHaveBeenCalledTimes(3)
}

function expectDisabledUndo(kind: 'rename' | 'update', label: string) {
  let raw = serializeFilterPresets([grove])
  const setItem = vi.fn((_key: string, value: string) => { raw = value })
  const storage = { getItem: () => raw, setItem }
  const steps: ((view: ReturnType<typeof controls>) => void)[] = kind === 'rename'
    ? [view => view.change(renameLabel, '山林'), view => view.click('保存')]
    : [view => view.click('用当前搜索更新：林间（#松树）'), view => view.click('更新')]
  function Probe() {
    const [index, setIndex] = useState(0)
    const api = useFilterPresets(storage)
    const dialog = FilterPresetManagerSheet({
      presets: api.presets, filters: current, initialRenamingId: grove.id,
      onClose: vi.fn(), onMove: api.move, onDelete: api.removeWithUndo, onRestore: api.restore,
      onRename: api.rename, onUpdate: api.update,
      ...(kind === 'rename' ? { onUndoUpdate: api.undoUpdate } : { onUndoRename: api.undoRename }),
    })
    const view = controls(dialog, current)
    const step = steps[index]
    if (step) {
      step(view)
      setIndex(index + 1)
    } else {
      expectUndo(view, label)
      expect(view.buttons.get(label)?.props.disabled).toBe(true)
    }
    return dialog
  }
  renderToStaticMarkup(createElement(Probe))
  expect(setItem).toHaveBeenCalledOnce()
}

describe('撤销失败与禁用时的按钮名称', () => {
  it('撤销重命名写入失败后保留新名称，重试成功后清除', () => {
    expectRetry(
      [click(renameLabel), view => view.change(renameLabel, '山林'), click('保存')],
      '撤销重命名：山林（#松树）', '已重命名筛选：山林（#松树）',
    )
  })

  it('撤销更新写入失败后保留新条件，重试成功后清除', () => {
    expectRetry(
      [click(renameLabel), click('用当前搜索更新：林间（#松树）'), click('更新')],
      '撤销更新：' + updated, '已更新筛选：' + updated,
    )
  })

  it('撤销删除写入失败后保留删除时的条件，重试成功后清除', () => {
    expectRetry([click(deleteLabel)], '撤销删除：林间（#松树）', '已删除筛选：林间（#松树）')
  })

  it('只缺少重命名撤销回调时按钮禁用，仍读出新名称和原条件', () => {
    expectDisabledUndo('rename', '撤销重命名：山林（#松树）')
  })

  it('只缺少更新撤销回调时按钮禁用，仍读出新条件', () => {
    expectDisabledUndo('update', '撤销更新：' + updated)
  })
})

describe('连续操作与重新打开管理面板', () => {
  it('同一项重命名、更新再删除，撤销名称依次跟随新名称和新条件', () => {
    const app = session([grove, lake], current)
    const renamed = '山林（#松树）'
    const latest = '山林（关键词 "水面" · 仅看置顶）'
    app.manage(
      click(renameLabel), view => view.change(renameLabel, '山林'), click('保存'),
      view => expectUndo(view, '撤销重命名：' + renamed),
      click('重命名常用筛选：' + renamed), click('用当前搜索更新：' + renamed), click('更新'),
      view => {
        expectUndo(view, '撤销更新：' + latest)
        expect(view.buttons.has('撤销重命名：' + renamed)).toBe(false)
      },
      click('删除常用筛选：' + latest),
      view => {
        expectUndo(view, '撤销删除：' + latest)
        expect(view.buttons.has('撤销更新：' + latest)).toBe(false)
      },
    )
    expect(app.setItem).toHaveBeenCalledTimes(3)
  })

  it('删除后更新另一项，随后重命名失败仍保留撤销更新', () => {
    const hill = { id: 'hill', name: '山坡', filter: { query: '', tag: '青松' } }
    const app = session([lake, grove, hill], current)
    const previous = '撤销删除：湖畔（#芦苇）'
    const edit = '重命名常用筛选：' + updated
    app.manage(
      click('删除常用筛选：湖畔（#芦苇）'), view => expectUndo(view, previous),
      click(renameLabel), click('用当前搜索更新：林间（#松树）'), click('更新'),
      view => {
        expectUndo(view, '撤销更新：' + updated)
        expect(view.buttons.has(previous)).toBe(false)
      },
      click(edit), view => view.change(edit, '山坡'), click('保存'),
      view => {
        expect(view.messages).toEqual(['已更新筛选：' + updated, '名称已存在：' + updated])
        expectUndo(view, '撤销更新：' + updated)
      },
    )
    expect(app.setItem).toHaveBeenCalledTimes(2)
  })

  it('关闭后重新打开面板，保留删除结果并清除撤销条', () => {
    const app = session([grove, lake])
    const label = '撤销删除：林间（#松树）'
    app.open(
      click('管理常用筛选'),
      view => view.manager().click(deleteLabel),
      view => {
        const panel = view.manager()
        expectUndo(panel, label)
        panel.click('关闭')
      },
      click('管理常用筛选'),
      view => {
        const panel = view.manager()
        expect(panel.buttons.has(deleteLabel)).toBe(false)
        expect(panel.buttons.has('重命名常用筛选：湖畔（#芦苇）')).toBe(true)
        expect(panel.buttons.has(label)).toBe(false)
        expect(panel.buttons.has('撤销')).toBe(false)
        expect(panel.messages).toEqual([])
      },
    )
    expect(app.setItem).toHaveBeenCalledOnce()
  })
})
