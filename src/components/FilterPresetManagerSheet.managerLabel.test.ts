import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { serializeFilterPresets, syncFilterPresetsOnTagRename } from '../domain/filterPresets'
import type { SearchFilters } from '../domain/search'
import { FilterPresetManagerSheet } from './FilterPresetManagerSheet'
import { click, session } from './SearchBar.preset.testUtils'

const cases: { name: string; filter: Partial<SearchFilters>; conditions: string }[] = [
  { name: '空条件', filter: {}, conditions: '无筛选条件' },
  { name: '关键词', filter: { query: ' 晨雾 ' }, conditions: '关键词 "晨雾"' },
  { name: '排除', filter: { excludeQuery: ' 小雨 ' }, conditions: '排除：小雨' },
  { name: '单标签', filter: { tags: ['松树'] }, conditions: '#松树' },
  {
    name: '多标签任意', filter: { tags: ['松树', '草地'], tagMatchMode: 'any' },
    conditions: '#松树 / #草地（满足任意）',
  },
  {
    name: '多标签全部', filter: { tags: ['松树', '草地'], tagMatchMode: 'all' },
    conditions: '#松树 + #草地（满足全部）',
  },
  { name: '日期范围', filter: { dateRange: 'thisWeek' }, conditions: '本周' },
  { name: '指定日期', filter: { dayKey: '2026-04-05' }, conditions: '2026-04-05' },
  {
    name: '自选日期', filter: { customRange: { start: '2026-04-01', end: '2026-04-05' } },
    conditions: '2026-04-01 ~ 2026-04-05',
  },
  {
    name: '无效自选日期', filter: { customRange: { start: '2026-04-05', end: '2026-04-01' } },
    conditions: '自选日期（无效）',
  },
  { name: '仅看置顶', filter: { pinnedOnly: true }, conditions: '仅看置顶' },
  { name: '无标签', filter: { untaggedOnly: true }, conditions: '无标签' },
  {
    name: '组合条件',
    filter: {
      query: '晨雾', excludeQuery: '小雨', tags: ['松树', '草地'], tagMatchMode: 'all',
      dateRange: 'thisWeek', pinnedOnly: true,
    },
    conditions: '关键词 "晨雾" · 排除：小雨 · #松树 + #草地（满足全部） · 本周 · 仅看置顶',
  },
]

function renderRow(filter: Partial<SearchFilters>) {
  const onAction = vi.fn(() => ({ ok: true, presets: [] }))
  const html = renderToStaticMarkup(createElement(FilterPresetManagerSheet, {
    presets: [{ id: 'grove', name: '林间（春）', filter: { query: '', tag: null, ...filter } }],
    onClose: onAction, onMove: onAction, onRename: onAction, onDelete: onAction, onRestore: onAction,
  }))
  expect(onAction).not.toHaveBeenCalled()
  return html
}

function expectRows(html: string, labels: string[], searching = false) {
  const rows = Array.from(html.matchAll(/<li ([^>]*)>([\s\S]*?)<\/li>/g))
  expect(rows).toHaveLength(labels.length)
  labels.forEach((description, index) => {
    const row = rows[index]
    const label = '常用筛选：' + description
    expect(row?.[1]).toContain('role="group"')
    expect(row?.[1]).toContain(`aria-label="${label}"`)
    const buttons = Array.from((row?.[2] ?? '').matchAll(/<button ([^>]*)>([\s\S]*?)<\/button>/g),
      match => [match[1]?.match(/aria-label="([^"]+)"/)?.[1], match[2], match[1]?.includes(' disabled=')])
    expect(buttons).toEqual([
      ['上移' + label, '上移', searching || index === 0],
      ['下移' + label, '下移', searching || index === labels.length - 1],
      ['重命名' + label, '重命名', false],
      ['删除' + label, '删除', false],
    ])
  })
}

describe('常用筛选管理面板的行和操作名称', () => {
  it.each(cases)('「$name」的分组和四个操作读出完整条件，按钮文字和顺序不变', ({ filter, conditions }) => {
    expectRows(renderRow(filter), [`林间（春）（${conditions.replaceAll('"', '&quot;')}）`])
  })

  it('分组、按钮、输入框和删除反馈都转义特殊字符，保留中文和表情', () => {
    const name = `林间（春）<松> & "雾" '🌲'`
    const excludeQuery = `<湖> & "雨" '🌊'`
    const raw = `${name}（排除：${excludeQuery}）`
    const escaped = '林间（春）&lt;松&gt; &amp; &quot;雾&quot; &#x27;🌲&#x27;' +
      '（排除：&lt;湖&gt; &amp; &quot;雨&quot; &#x27;🌊&#x27;）'
    const app = session([{ id: 'spring', name, filter: { query: '', tag: null, excludeQuery } }])
    expectRows(app.manage(), [escaped])

    const edited = app.manage(click('重命名常用筛选：' + raw))
    const input = edited.match(/<input [^>]*aria-label="重命名常用筛选：[^"]*"[^>]*>/)?.[0]
    expect(input).toContain(`aria-label="重命名常用筛选：${escaped}"`)
    expect(edited).toContain(`aria-label="用当前搜索更新：${escaped}"`)
    expect(app.setItem).not.toHaveBeenCalled()

    const deleted = app.manage(click('删除常用筛选：' + raw))
    const feedback = deleted.match(/<p [^>]*role="status"[^>]*>([^<]*)<\/p>/)
    expect(feedback?.[1]).toBe('已删除筛选：' + escaped)
    expect(feedback?.[0]).toContain('[overflow-wrap:anywhere]')
    expect(app.setItem).toHaveBeenCalledOnce()
  })
})

const grove = { id: 'grove', name: '林间', filter: { query: '', tag: '松树' } }
const lake = { id: 'lake', name: '湖畔', filter: { query: '涟漪', tag: null } }
const hill = { id: 'hill', name: '山坡（春）', filter: { query: '', tag: '松树', tags: ['松树', '草地'] } }
const groveLabel = '林间（#松树）'
const lakeLabel = '湖畔（关键词 &quot;涟漪&quot;）'
const hillLabel = '山坡（春）（#松树 / #草地（满足任意））'
const current = { query: '水面', tag: null, pinnedOnly: true }
const renameLabel = '重命名常用筛选：林间（#松树）'
const updateLabel = '用当前搜索更新：林间（#松树）'

describe('常用筛选管理面板的顺序、查找和标签同步', () => {
  it('上移再下移后，分组和按钮跟随各自的条件，首尾移动限制随位置变化', () => {
    const app = session([lake, grove, hill])
    const movedUp = app.manage(click('上移常用筛选：林间（#松树）'))
    expectRows(movedUp, [groveLabel, lakeLabel, hillLabel])
    expect(app.setItem).toHaveBeenCalledOnce()

    const movedDown = app.manage(click('下移常用筛选：林间（#松树）'))
    expectRows(movedDown, [lakeLabel, groveLabel, hillLabel])
    expect(app.setItem).toHaveBeenCalledTimes(2)
  })

  it('按标签查找只显示命中行，保留完整条件并禁用所有移动按钮', () => {
    const app = session([grove, lake, hill])
    const html = app.manage(view => view.change('查找筛选', '#松树'))
    expect(html).toContain('匹配 2 / 3 个常用筛选')
    expectRows(html, [groveLabel, hillLabel], true)
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('同步标签改名后，单标签和多标签的分组及操作读出新标签，其他行不变', () => {
    const presets = [grove, lake, hill]
    const app = session(presets)
    const html = app.manage(view => {
      expect(view.buttons.has(renameLabel)).toBe(true)
      expect(view.buttons.has('删除常用筛选：' + hillLabel)).toBe(true)
      view.sync(syncFilterPresetsOnTagRename(presets, '松树', '青松'))
    })
    expectRows(html, ['林间（#青松）', lakeLabel, '山坡（春）（#青松 / #草地（满足任意））'])
    expect(html).not.toContain('#松树')
    expect(app.setItem).not.toHaveBeenCalled()
  })
})

describe('常用筛选管理面板的编辑和反馈', () => {
  it('名称和多标签条件都含括号时，编辑和保存保留完整名称及条件', () => {
    const app = session([hill])
    const label = '重命名常用筛选：' + hillLabel
    const html = app.manage(
      click(label),
      view => {
        expect(view.value(label)).toBe('山坡（春）')
        expect(view.buttons.has('用当前搜索更新：' + hillLabel)).toBe(true)
        view.change(label, '山坡（春（清晨））')
      },
      click('保存'),
      view => expect(view.messages).toEqual(['已重命名筛选：山坡（春（清晨））（#松树 / #草地（满足任意））']),
    )
    expectRows(html, ['山坡（春（清晨））（#松树 / #草地（满足任意））'])
    expect(app.setItem).toHaveBeenCalledOnce()
  })

  it('输入新名称时，输入框和更新按钮仍读出打开时的名称和条件', () => {
    const app = session([grove], current)
    app.manage(
      click(renameLabel),
      view => {
        expect(view.value(renameLabel)).toBe('林间')
        expect(view.buttons.get(updateLabel)?.props.children).toBe('用当前搜索更新')
        view.change(renameLabel, '湖畔')
      },
      view => {
        expect(view.value(renameLabel)).toBe('湖畔')
        expect(view.buttons.get(updateLabel)?.props.children).toBe('用当前搜索更新')
      },
    )
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('跨页改名和改条件后禁止保存，分组使用新条件，输入框使用现名和原条件', () => {
    const app = session([grove], current)
    const html = app.manage(
      click(renameLabel),
      view => view.change(renameLabel, '山林'),
      view => view.sync([{ ...lake, id: grove.id }]),
      view => {
        expect(view.value('重命名常用筛选：湖畔（#松树）')).toBe('山林')
        expect(view.messages).toEqual([`这个筛选已变化，请取消后重新编辑：${groveLabel}`])
        expect(view.buttons.get('保存')?.props.disabled).toBe(true)
      },
    )
    const row = html.match(/<li [^>]*>/)?.[0]
    expect(row).toContain('role="group"')
    expect(row).toContain(`aria-label="常用筛选：${lakeLabel}"`)
    expect(html).toContain('role="alert"')
    expect(html).not.toContain('用当前搜索更新')
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('跨页删除目标后禁止保存，列表外的草稿仍读出原名和原条件', () => {
    const app = session([grove], current)
    const html = app.manage(
      click(renameLabel),
      view => view.change(renameLabel, '山林'),
      view => view.sync([]),
      view => {
        expect(view.value(renameLabel)).toBe('山林')
        expect(view.messages).toEqual([`这个筛选已变化，请取消后重新编辑：${groveLabel}`])
        expect(view.buttons.get('保存')?.props.disabled).toBe(true)
      },
    )
    expectRows(html, [])
    expect(html).toContain('role="alert"')
    expect(html).not.toContain('用当前搜索更新')
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('重命名后反馈保留条件，撤销后分组和操作恢复原名称', () => {
    const app = session([grove])
    const html = app.manage(
      click(renameLabel), view => view.change(renameLabel, '山林'), click('保存'),
      view => {
        expect(view.messages).toEqual(['已重命名筛选：山林（#松树）'])
        expect(view.buttons.has('重命名常用筛选：山林（#松树）')).toBe(true)
      },
      click('撤销'), view => expect(view.messages).toEqual([]),
    )
    expectRows(html, [groveLabel])
    expect(html).not.toContain('role="status"')
    expect(app.setItem).toHaveBeenCalledTimes(2)
  })

  it('更新反馈使用新条件，撤销后分组和操作恢复原条件', () => {
    const app = session([grove], current)
    const html = app.manage(
      click(renameLabel), click(updateLabel), click('更新'),
      view => {
        expect(view.messages).toEqual(['已更新筛选：林间（关键词 "水面" · 仅看置顶）'])
        expect(view.buttons.has('重命名常用筛选：林间（关键词 "水面" · 仅看置顶）')).toBe(true)
      },
      click('撤销'), view => expect(view.messages).toEqual([]),
    )
    expectRows(html, [groveLabel])
    expect(html).not.toContain('role="status"')
    expect(app.setItem).toHaveBeenCalledTimes(2)
  })

  it('删除反馈保留被删筛选的条件，撤销后该行回到原位置', () => {
    const app = session([lake, grove, hill], current)
    const html = app.manage(
      click('删除常用筛选：林间（#松树）'),
      view => {
        expect(view.messages).toEqual(['已删除筛选：林间（#松树）'])
        expect(view.buttons.has(renameLabel)).toBe(false)
      },
      click('撤销'), view => expect(view.messages).toEqual([]),
    )
    expectRows(html, [lakeLabel, groveLabel, hillLabel])
    expect(html).not.toContain('role="status"')
    expect(app.setItem).toHaveBeenCalledTimes(2)
  })

  it('点击删除前另一页改了条件和位置，反馈和恢复都使用删除时的数据', () => {
    const app = session([grove, lake, hill])
    const latest = { ...grove, filter: { query: '', tag: '青松' } }
    const html = app.manage(
      view => {
        app.data.raw = serializeFilterPresets([lake, latest, hill])
        view.click('删除常用筛选：林间（#松树）')
      },
      view => expect(view.messages).toEqual(['已删除筛选：林间（#青松）']),
      click('撤销'), view => expect(view.messages).toEqual([]),
    )
    expectRows(html, [lakeLabel, '林间（#青松）', hillLabel])
    expect(app.setItem).toHaveBeenCalledTimes(2)
  })

  it('删除后再重命名另一项，只显示新名称及该项的条件', () => {
    const app = session([lake, grove])
    const html = app.manage(
      click('删除常用筛选：湖畔（关键词 "涟漪"）'),
      view => expect(view.messages).toEqual(['已删除筛选：湖畔（关键词 "涟漪"）']),
      click(renameLabel), view => view.change(renameLabel, '山林'), click('保存'),
      view => expect(view.messages).toEqual(['已重命名筛选：山林（#松树）']),
    )
    expectRows(html, ['山林（#松树）'])
    expect(html).not.toContain('已删除筛选')
    expect(app.setItem).toHaveBeenCalledTimes(2)
  })

  it('渲染管理面板不写存储', () => {
    const storage = { setItem: vi.fn(), removeItem: vi.fn(), clear: vi.fn() }
    vi.stubGlobal('localStorage', storage)
    try {
      const app = session([grove], current)
      app.manage(view => expect(view.buttons.has(renameLabel)).toBe(true))
      expect(app.setItem).not.toHaveBeenCalled()
      expect(storage.setItem).not.toHaveBeenCalled()
      expect(storage.removeItem).not.toHaveBeenCalled()
      expect(storage.clear).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
