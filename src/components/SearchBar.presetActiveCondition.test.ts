import { Children, createElement, isValidElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import {
  syncFilterPresetsOnTagRename,
  type FilterPreset,
  type FilterPresetMutationResult,
} from '../domain/filterPresets'
import { searchFiltersAfterRename } from '../domain/search'
import type { TagRenamePreview } from '../domain/tagManage'
import { SearchBar } from './SearchBar'
import { click, session } from './SearchBar.preset.testUtils'

const keyword: FilterPreset = {
  id: 'spring', name: '春日', filter: { query: '花园', tag: null },
}
const keywordLine = '当前常用筛选：春日（关键词 "花园"）'
const tree: FilterPreset = {
  id: 'tree', name: '林间', filter: { query: '', tag: '树木' },
}

const cases: { preset: FilterPreset; conditions: string }[] = [
  { preset: keyword, conditions: '关键词 "花园"' },
  { preset: tree, conditions: '#树木' },
  {
    preset: {
      id: 'range', name: '初夏',
      filter: { query: '', tag: null, customRange: { start: '2025-06-01', end: '2025-06-07' } },
    },
    conditions: '2025-06-01 ~ 2025-06-07',
  },
  {
    preset: {
      id: 'lake', name: '湖边晨景',
      filter: { query: '晨光', tag: '湖畔', pinnedOnly: true },
    },
    conditions: '关键词 "晨光" · #湖畔 · 仅看置顶',
  },
  {
    preset: { id: 'sky', name: '晴空', filter: { query: '', tag: null, excludeQuery: '阴雨' } },
    conditions: '排除：阴雨',
  },
  {
    preset: {
      id: 'either', name: '山或水',
      filter: { query: '', tag: '山', tags: ['山', '水'], tagMatchMode: 'any' },
    },
    conditions: '#山 / #水（满足任意）',
  },
  {
    preset: {
      id: 'both', name: '山和水',
      filter: { query: '', tag: '山', tags: ['山', '水'], tagMatchMode: 'all' },
    },
    conditions: '#山 + #水（满足全部）',
  },
  {
    preset: { id: 'day', name: '夏日', filter: { query: '', tag: null, dayKey: '2025-06-15' } },
    conditions: '2025-06-15',
  },
  {
    preset: { id: 'pinned', name: '置顶', filter: { query: '', tag: null, pinnedOnly: true } },
    conditions: '仅看置顶',
  },
  {
    preset: { id: 'untagged', name: '待整理', filter: { query: '', tag: null, untaggedOnly: true } },
    conditions: '无标签',
  },
]

function expectLine(html: string, text: string) {
  expect(html.replaceAll('&quot;', '"')).toContain(`>${text}</p>`)
}

describe('当前常用筛选的条件说明', () => {
  it.each(cases)('应用「$preset.name」后显示名称和条件', ({ preset, conditions }) => {
    const html = session([preset]).open(click(preset.name))
    expectLine(html, `当前常用筛选：${preset.name}（${conditions}）`)
  })

  it('当前搜索与已保存的筛选都不一致时不显示', () => {
    const html = session([keyword], { query: '草地', tag: null }).open()
    expect(html).not.toContain('当前常用筛选：')
  })

  it('当前搜索为空时不显示', () => {
    const html = session([keyword, tree]).open()
    expect(html).not.toContain('当前常用筛选：')
  })

  it('旧列表中有两个条件相同的筛选时只显示第一个匹配项', () => {
    const other = { ...keyword, id: 'garden', name: '花园一角' }
    const html = session([tree, other, keyword], keyword.filter).open(
      view => expect(view.names).toEqual(['林间', '花园一角', '春日']),
    )
    expectLine(html, '当前常用筛选：花园一角（关键词 "花园"）')
    expect(html.match(/当前常用筛选：/g)).toHaveLength(1)
  })

  it('应用后修改关键词，不再匹配时隐藏说明', () => {
    const html = session([keyword]).open(
      click(keyword.name),
      view => {
        expect(view.filters.query).toBe('花园')
        view.change('搜索记录或标签', '草地')
      },
      view => expect(view.filters.query).toBe('草地'),
    )
    expect(html).not.toContain('当前常用筛选：')
  })

  it('删除匹配的筛选后隐藏说明，保留删除反馈', () => {
    const html = session([keyword], keyword.filter).open(click('删除常用筛选：春日（关键词 "花园"）'))
    expect(html.replaceAll('&quot;', '"')).toContain('已删除筛选：春日（关键词 "花园"）')
    expect(html).not.toContain('当前常用筛选：')
  })

  it('撤销删除后恢复匹配筛选的说明和原顺序', () => {
    const html = session([keyword, tree], keyword.filter).open(
      click('删除常用筛选：春日（关键词 "花园"）'),
      view => {
        expect(view.names).toEqual(['林间'])
        view.click('撤销')
      },
      view => expect(view.names).toEqual(['春日', '林间']),
    )
    expectLine(html, keywordLine)
  })

  it('在管理面板重命名匹配的筛选后显示新名称', () => {
    const html = session([keyword], keyword.filter).open(
      click('管理常用筛选'),
      view => view.manager().click('重命名常用筛选：春日（关键词 "花园"）'),
      view => view.manager().change('重命名常用筛选：春日（关键词 "花园"）', '春游'),
      view => view.manager().click('保存'),
      view => view.manager().click('关闭'),
    )
    expectLine(html, '当前常用筛选：春游（关键词 "花园"）')
    expect(html).not.toContain('当前常用筛选：春日')
  })

  it('在管理面板用当前搜索更新筛选后显示名称和新条件', () => {
    const html = session([keyword], { query: '草地', tag: null, pinnedOnly: true }).open(
      click('管理常用筛选'),
      view => view.manager().click('重命名常用筛选：春日（关键词 "花园"）'),
      view => view.manager().click('用当前搜索更新：春日（关键词 "花园"）'),
      view => view.manager().click('更新'),
      view => view.manager().click('关闭'),
    )
    expectLine(html, '当前常用筛选：春日（关键词 "草地" · 仅看置顶）')
  })

  it('当前搜索已同步新标签时，重新载入筛选后显示新标签', () => {
    const plan: TagRenamePreview = {
      kind: 'rename', sourceTag: '树木', targetTag: '林木', affectedCount: 1,
    }
    const filters = searchFiltersAfterRename(tree.filter, plan)
    const html = session([tree], filters).open(
      view => view.sync(syncFilterPresetsOnTagRename([tree], plan)),
    )
    expectLine(html, '当前常用筛选：林间（#林木）')
    expect(html).not.toContain('#树木')
  })

  it('名称和条件中的尖括号、与号和引号都按文本转义', () => {
    const preset = {
      id: 'meadow', name: '<b>草地</b> & "湖"',
      filter: { query: '', tag: null, excludeQuery: '<em>花</em> & "树"' },
    }
    const html = session([preset], preset.filter).open()
    expect(html).toContain(
      '>当前常用筛选：&lt;b&gt;草地&lt;/b&gt; &amp; &quot;湖&quot;' +
      '（排除：&lt;em&gt;花&lt;/em&gt; &amp; &quot;树&quot;）</p>',
    )
    expect(html).not.toContain('<b>')
    expect(html).not.toContain('<em>')
  })

  it('打开保存名称输入框后说明仍在分组内，排在输入框之后', () => {
    const html = session([keyword], keyword.filter).open(click('保存当前筛选'))
    const groupStart = html.indexOf('role="group" aria-label="常用筛选"')
    expect(groupStart).toBeGreaterThanOrEqual(0)
    // 第一个 div 结束标签关闭横向标签行，第二个关闭常用筛选分组。
    const [, afterChips = ''] = html.slice(groupStart).split('</div>', 2)
    const input = afterChips.indexOf('aria-label="常用筛选名称（关键词 &quot;花园&quot;）"')
    expect(input).toBeGreaterThanOrEqual(0)
    expect(afterChips.indexOf('当前常用筛选：')).toBeGreaterThan(input)
    expect(afterChips.endsWith('</p>')).toBe(true)
    expectLine(afterChips, keywordLine)
  })

  it('说明段落允许长条件在 390px 窄屏内换行', () => {
    const filter = { query: '细雨'.repeat(80), tag: null }
    const html = session([{ ...keyword, filter }], filter).open()
    const classes = html.match(/<p\b[^>]*class="([^"]*)"[^>]*>当前常用筛选：/)?.[1]?.split(/\s+/)
    expect(classes).toEqual(expect.arrayContaining(['min-w-0', '[overflow-wrap:anywhere]']))
    expect(classes).not.toContain('whitespace-nowrap')
    expect(classes).not.toContain('truncate')
  })

  it('说明是常用筛选分组的最后一个普通段落，渲染不调用回调', () => {
    const onAction = vi.fn((): FilterPresetMutationResult => ({ ok: true, presets: [] }))
    function Probe() {
      const view = SearchBar({
        inputRef: null, filters: keyword.filter, tags: [], entries: [], reviewOrder: 'newest',
        totalCount: 0, hasActiveFilter: true, presets: [keyword],
        onChange: onAction, onClearFilters: onAction, onApplyPreset: onAction,
        onSavePreset: onAction, onDeletePreset: onAction, onRestorePreset: onAction,
        onManagePresets: onAction,
      })
      const group = Children.toArray(view.props.children).find(node =>
        isValidElement<{ role?: string; 'aria-label'?: string }>(node) &&
        node.props.role === 'group' && node.props['aria-label'] === '常用筛选',
      )
      if (!isValidElement<{ children?: ReactNode }>(group)) throw new Error('缺少常用筛选分组')
      const line = Children.toArray(group.props.children).at(-1)
      expect(line).toMatchObject({ type: 'p', props: { children: keywordLine } })
      expect(line).not.toHaveProperty('props.role')
      return view
    }
    renderToStaticMarkup(createElement(Probe))
    expect(onAction).not.toHaveBeenCalled()
  })

  it('渲染匹配的筛选不写存储，说明不计入反馈消息', () => {
    const saved = session([keyword], keyword.filter)
    const html = saved.open(view => expect(view.messages).not.toContain(keywordLine))
    expectLine(html, keywordLine)
    expect(saved.setItem).not.toHaveBeenCalled()
  })
})
