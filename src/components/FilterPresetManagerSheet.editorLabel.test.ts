import { createElement, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { FilterPreset } from '../domain/filterPresets'
import { EMPTY_FILTERS, type SearchFilters } from '../domain/search'
import { FilterPresetManagerSheet } from './FilterPresetManagerSheet'
import { SearchBar } from './SearchBar'
import { buttonLabels, click, controls, session } from './SearchBar.preset.testUtils'

const grove = { id: 'grove', name: '林间', filter: { query: '', tag: '松树' } }
const current = { query: '水面', tag: null, pinnedOnly: true }
const renameLabel = '重命名常用筛选：林间（#松树）'
const previewLabel = '用当前搜索更新：林间（#松树）'
const undoLabel = '撤销删除常用筛选：林间（#松树）'
type View = ReturnType<typeof controls>

function expectButton(view: View, text: string, label: string) {
  const button = view.buttons.get(label)
  expect(button?.props['aria-label']).toBe(label)
  expect(button?.props.children).toBe(text)
  expect(view.buttons.get(text)).toBe(button)
}

function expectRenameButtons(view: View) {
  expectButton(view, '取消', '取消重命名：林间（#松树）')
  expectButton(view, '保存', '保存重命名：林间（#松树）')
}

function expectPreviewButtons(view: View) {
  expectButton(view, '取消', '取消更新：林间（更新为：关键词 "水面" · 仅看置顶）')
  expectButton(view, '更新', '更新常用筛选：林间（更新为：关键词 "水面" · 仅看置顶）')
}

function expectPreviewClosed(view: View) {
  expect(buttonLabels(view.buttons).filter(label => /^(取消更新|更新常用筛选)：/.test(label))).toEqual([])
  expect(view.buttons.has('更新')).toBe(false)
}

function expectEditorClosed(view: View) {
  expectPreviewClosed(view)
  expect(buttonLabels(view.buttons).filter(label => /^(取消重命名|保存重命名)：/.test(label))).toEqual([])
  expect(view.buttons.has('保存')).toBe(false)
  expect(view.buttons.has('取消')).toBe(false)
}

function expectStaticButton(html: string, text: string, label: string) {
  const buttons = Array.from(html.matchAll(/<button [^>]*aria-label="([^"]*)"[^>]*>([^<]*)<\/button>/g))
  expect(buttons.filter(match => match[1] === label).map(match => match[2]), label).toEqual([text])
}

// 直接传入原始筛选，保留空条件和无效自选日期。
function expectConditionLabels(filter: Partial<SearchFilters>, conditions: string) {
  const lake = { id: 'lake', name: '湖畔', filter: { query: '', tag: null, ...filter } }
  const label = `湖畔（${conditions}）`
  const onAction = vi.fn(() => ({ ok: true, presets: [] }))
  let view!: View
  function Probe() {
    const [presets, setPresets] = useState([lake])
    const search = SearchBar({
      inputRef: null, filters: EMPTY_FILTERS, tags: [], entries: [], reviewOrder: 'newest', totalCount: 0,
      hasActiveFilter: false, presets, onChange: onAction, onClearFilters: onAction,
      onApplyPreset: onAction, onSavePreset: onAction, onRestorePreset: onAction,
      onDeletePreset() {
        setPresets([])
        return { ok: true, presets: [], deleted: { preset: lake, index: 0 } }
      },
    })
    view = controls(search, EMPTY_FILTERS)
    if (presets.length) view.click('删除常用筛选：' + label)
    return search
  }
  const storage = { setItem: vi.fn(), removeItem: vi.fn(), clear: vi.fn() }
  vi.stubGlobal('localStorage', storage)
  try {
    renderToStaticMarkup(createElement(Probe))
    expectButton(view, '撤销', '撤销删除常用筛选：' + label)
    const html = renderToStaticMarkup(createElement(FilterPresetManagerSheet, {
      presets: [lake], initialRenamingId: lake.id, onClose: onAction, onMove: onAction,
      onRename: onAction, onDelete: onAction, onRestore: onAction,
    }))
    const escaped = label.replaceAll('"', '&quot;')
    expectStaticButton(html, '取消', '取消重命名：' + escaped)
    expectStaticButton(html, '保存', '保存重命名：' + escaped)
    expect(onAction).not.toHaveBeenCalled()
    expect(storage.setItem).not.toHaveBeenCalled()
    expect(storage.removeItem).not.toHaveBeenCalled()
    expect(storage.clear).not.toHaveBeenCalled()
  } finally {
    vi.unstubAllGlobals()
  }
}

describe('搜索栏撤销删除和保存名称按钮', () => {
  it('读出删除时的名称和条件，只有删除操作写入存储', () => {
    const app = session([grove], current)
    app.open(
      view => {
        expect(app.setItem).not.toHaveBeenCalled()
        view.click('删除常用筛选：林间（#松树）')
        expect(app.setItem).toHaveBeenCalledTimes(1)
      },
      view => expectButton(view, '撤销', undoLabel),
    )
    expect(app.setItem).toHaveBeenCalledTimes(1)
  })

  it('恢复失败时保留同一撤销名称，重试成功后移除按钮', () => {
    const app = session([grove])
    app.open(
      click('删除常用筛选：林间（#松树）'),
      view => {
        expectButton(view, '撤销', undoLabel)
        expect(app.setItem).toHaveBeenCalledOnce()
        app.setItem.mockImplementationOnce(() => { throw new Error('保存失败') })
        view.click(undoLabel)
      },
      view => {
        expect(view.messages).toContain('恢复失败：林间（#松树）')
        expectButton(view, '撤销', undoLabel)
        expect(app.setItem).toHaveBeenCalledTimes(2)
        view.click('撤销')
      },
      view => {
        expect(view.names).toEqual(['林间'])
        expect(view.messages).not.toContain('恢复失败')
        expect(view.buttons.has(undoLabel)).toBe(false)
        expect(view.buttons.has('撤销')).toBe(false)
      },
    )
    expect(app.onRestore).toHaveBeenCalledTimes(2)
    expect(app.setItem).toHaveBeenCalledTimes(3)
  })

  it('保存当前筛选时可按可见文字找到保存和取消，两个按钮都读出当前条件', () => {
    const app = session([grove], current)
    app.open(click('保存当前筛选'), view => {
      const labels = {
        保存: '保存常用筛选（关键词 "水面" · 仅看置顶）',
        取消: '取消保存常用筛选（关键词 "水面" · 仅看置顶）',
      }
      for (const [text, label] of Object.entries(labels)) {
        const button = view.buttons.get(text)
        expect(button?.props.children).toBe(text)
        expect(button?.props['aria-label']).toBe(label)
      }
      view.click('取消')
    })
    expect(app.setItem).not.toHaveBeenCalled()
  })
})

describe('撤销删除和编辑按钮的名称与条件', () => {
  it('删除空条件筛选和重命名时都读出无筛选条件', () => {
    expectConditionLabels({}, '无筛选条件')
  })

  it('撤销删除和重命名都保留各类条件及组合顺序', () => {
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
    for (const [filter, conditions] of cases) expectConditionLabels(filter, conditions)
  })

  it('五个按钮保留完整括号、中文和表情，静态名称及条件按文本转义', () => {
    const name = `林间（春）<松> & "雾" '🌲'`
    const excludeQuery = `<湖> & "雨" '🌊'`
    const target = { query: '', tag: null, excludeQuery: `<溪> & "露" '🌿'` }
    const app = session([{ ...grove, name, filter: { query: '', tag: null, excludeQuery } }], target)
    const label = `${name}（排除：${excludeQuery}）`
    const escapedName = '林间（春）&lt;松&gt; &amp; &quot;雾&quot; &#x27;🌲&#x27;'
    const original = escapedName + '（排除：&lt;湖&gt; &amp; &quot;雨&quot; &#x27;🌊&#x27;）'
    const updated = escapedName + '（更新为：排除：&lt;溪&gt; &amp; &quot;露&quot; &#x27;🌿&#x27;）'
    const edit = click('重命名常用筛选：' + label)

    const editor = app.manage(edit)
    expectStaticButton(editor, '取消', '取消重命名：' + original)
    expectStaticButton(editor, '保存', '保存重命名：' + original)
    const preview = app.manage(edit, click('用当前搜索更新：' + label))
    expectStaticButton(preview, '取消', '取消更新：' + updated)
    expectStaticButton(preview, '更新', '更新常用筛选：' + updated)
    expect(app.setItem).not.toHaveBeenCalled()

    const deleted = app.open(click('删除常用筛选：' + label))
    expectStaticButton(deleted, '撤销', '撤销删除常用筛选：' + original)
    expect(app.setItem).toHaveBeenCalledOnce()
  })

  it('预览的目标为空时两个按钮都读出更新为无筛选条件', () => {
    const app = session([grove], EMPTY_FILTERS)
    app.manage(click(renameLabel), click(previewLabel), view => {
      expectButton(view, '取消', '取消更新：林间（更新为：无筛选条件）')
      expectButton(view, '更新', '更新常用筛选：林间（更新为：无筛选条件）')
    })
    expect(app.setItem).not.toHaveBeenCalled()
  })
})

describe('管理面板编辑区按钮', () => {
  it('打开重命名时取消和保存都读出原名和原条件', () => {
    const app = session([grove])
    app.manage(click(renameLabel), expectRenameButtons)
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('输入新名称后取消和保存仍读出原名和原条件', () => {
    const app = session([grove])
    app.manage(
      click(renameLabel),
      view => view.change(renameLabel, '湖畔'),
      view => {
        expect(view.value(renameLabel)).toBe('湖畔')
        expectRenameButtons(view)
      },
    )
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('预览时取消和更新都读出筛选名称和目标条件', () => {
    const app = session([grove], current)
    app.manage(click(renameLabel), click(previewLabel), expectPreviewButtons)
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('取消预览后换回重命名按钮，再取消重命名后编辑按钮消失', () => {
    const app = session([grove], current)
    app.manage(
      click(renameLabel), click(previewLabel), expectPreviewButtons, click('取消'),
      view => {
        expectPreviewClosed(view)
        expectRenameButtons(view)
        view.click('取消')
      },
      expectEditorClosed,
    )
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('保存重命名后编辑按钮消失，列表恢复并读出新名称', () => {
    const app = session([grove], current)
    app.manage(
      click(renameLabel), view => view.change(renameLabel, '山林'),
      view => {
        expectRenameButtons(view)
        expect(app.setItem).not.toHaveBeenCalled()
        view.click('保存')
      },
      view => {
        expectEditorClosed(view)
        expect(view.buttons.has('重命名常用筛选：山林（#松树）')).toBe(true)
      },
    )
    expect(app.setItem).toHaveBeenCalledOnce()
  })

  it('确认更新后编辑按钮消失，列表恢复并读出新条件', () => {
    const app = session([grove], current)
    app.manage(
      click(renameLabel), click(previewLabel),
      view => {
        expectPreviewButtons(view)
        expect(app.setItem).not.toHaveBeenCalled()
        view.click('更新')
      },
      view => {
        expectEditorClosed(view)
        expect(view.buttons.has('重命名常用筛选：林间（关键词 "水面" · 仅看置顶）')).toBe(true)
      },
    )
    expect(app.setItem).toHaveBeenCalledOnce()
  })
})

describe('其他页面修改筛选后的编辑按钮', () => {
  const renamed = { ...grove, name: '湖畔' }
  const changed = { ...grove, filter: { query: '', tag: '芦苇' } }

  function expectPreviewConflict(latest: FilterPreset, visibleChange: string) {
    const app = session([grove], current)
    const html = app.manage(
      click(renameLabel), click(previewLabel), view => view.sync([latest]),
      view => {
        expectPreviewButtons(view)
        expect(view.buttons.get('更新')?.props.disabled).toBe(true)
      },
    )
    expect(html).toContain(visibleChange)
    expect(app.setItem).not.toHaveBeenCalled()
  }

  it('跨页改名后输入框标签使用现名，重命名和预览按钮仍读出原名', () => {
    const app = session([grove], current)
    app.manage(
      click(renameLabel), view => view.change(renameLabel, '山林'), view => view.sync([renamed]),
      view => {
        expect(view.value('重命名常用筛选：湖畔（#松树）')).toBe('山林')
        expectRenameButtons(view)
        expect(view.buttons.get('保存')?.props.disabled).toBe(true)
      },
    )
    expect(app.setItem).not.toHaveBeenCalled()
    expectPreviewConflict(renamed, '现名：湖畔')
  })

  it('跨页改条件后禁用保存和更新，按钮分别保留原条件和预览目标', () => {
    const app = session([grove], current)
    app.manage(click(renameLabel), view => view.sync([changed]), view => {
      expectRenameButtons(view)
      expect(view.buttons.get('保存')?.props.disabled).toBe(true)
    })
    expect(app.setItem).not.toHaveBeenCalled()
    expectPreviewConflict(changed, '>#芦苇</dd>')
  })

  it('跨页删除后列表外的草稿保留原名称和条件，预览退出', () => {
    const app = session([grove], current)
    const html = app.manage(
      click(renameLabel), view => view.change(renameLabel, '山林'),
      click(previewLabel), expectPreviewButtons, view => view.sync([]),
      view => {
        expectPreviewClosed(view)
        expect(view.value(renameLabel)).toBe('山林')
        expectRenameButtons(view)
        expect(view.buttons.get('保存')?.props.disabled).toBe(true)
      },
    )
    expect(html).toContain('还没有常用筛选')
    expect(app.setItem).not.toHaveBeenCalled()
  })
})
