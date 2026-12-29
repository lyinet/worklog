import { Children, createElement, isValidElement, useState, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { FilterPreset } from '../domain/filterPresets'
import { EMPTY_FILTERS } from '../domain/search'
import { FilterPresetManagerSheet } from './FilterPresetManagerSheet'

type Conditions = Partial<FilterPreset['filter']>

function preset(conditions: Conditions, id = 'a'): FilterPreset {
  return { id, name: `方案 ${id}`, filter: { ...EMPTY_FILTERS, ...conditions } }
}

function editingPresets() {
  return [preset({ tags: ['绘画'] }), preset({ tags: ['手工'] }, 'b')]
}

type RenderOptions = {
  edit?: 'rename' | 'preview' | 'removed'
  query?: string
}

type ControlProps = {
  children?: ReactNode
  'aria-label'?: string
  onClick?: () => void
  onChange?: (event: { target: { value: string } }) => void
}

function interact(node: ReactNode, options: RenderOptions) {
  Children.forEach(node, (child) => {
    if (!isValidElement<ControlProps>(child)) return
    const { children, onClick, onChange } = child.props
    if (options.edit === 'preview' && child.type === 'button' && children === '用当前搜索更新') {
      onClick?.()
    } else if (options.query && child.type === 'input' && child.props['aria-label'] === '查找筛选') {
      onChange?.({ target: { value: options.query } })
    } else {
      interact(children, options)
    }
  })
}

function renderManager(presets: readonly FilterPreset[], options: RenderOptions = {}) {
  const callbacks = {
    onClose: vi.fn(),
    onRename: vi.fn(),
    onUndoRename: vi.fn(),
    onDelete: vi.fn(),
    onRestore: vi.fn(),
    onMove: vi.fn(),
    onUpdate: vi.fn(),
    onUndoUpdate: vi.fn(),
  }
  const props = {
    presets,
    initialRenamingId: options.edit ? presets[0]?.id : undefined,
    filters: { ...EMPTY_FILTERS, query: '新条件' },
    ...callbacks,
  }

  // 在同一次静态渲染中保留面板的草稿状态，模拟查找、预览或跨页删除后的下一次渲染。
  function SheetAfterChange() {
    const [changed, setChanged] = useState(false)
    const sheet = FilterPresetManagerSheet({
      ...props,
      presets: changed && options.edit === 'removed' ? presets.slice(1) : presets,
    })
    if (!changed) {
      setChanged(true)
      interact(sheet, options)
    }
    return sheet
  }

  const hasChange = options.query || options.edit === 'preview' || options.edit === 'removed'
  const html = renderToStaticMarkup(hasChange
    ? createElement(SheetAfterChange)
    : createElement(FilterPresetManagerSheet, props))
  function expectNoCallbacks() {
    for (const [name, callback] of Object.entries(callbacks)) expect(callback, name).not.toHaveBeenCalled()
  }
  return { html, expectNoCallbacks }
}

describe('常用筛选管理面板的条件行', () => {
  const cases: [string, Conditions, string][] = [
    ['关键词', { query: '草图' }, '关键词 &quot;草图&quot;'],
    ['排除文字', { excludeQuery: '废稿' }, '排除：废稿'],
    ['单标签', { tags: ['绘画'] }, '#绘画'],
    ['多标签任意匹配', { tags: ['绘画', '手工'], tagMatchMode: 'any' }, '#绘画 / #手工（满足任意）'],
    ['多标签全部匹配', { tags: ['绘画', '手工'], tagMatchMode: 'all' }, '#绘画 + #手工（满足全部）'],
    ['日期范围', { dateRange: 'recent7' }, '最近 7 天'],
    ['指定日期', { dayKey: '2026-04-12' }, '2026-04-12'],
    ['自选日期', { customRange: { start: '2026-04-01', end: '2026-04-12' } }, '2026-04-01 ~ 2026-04-12'],
    ['无效自选日期', { customRange: { start: '2026-04-12', end: '2026-04-01' } }, '自选日期（无效）'],
    ['仅看置顶', { pinnedOnly: true }, '仅看置顶'],
    ['无标签', { untaggedOnly: true }, '无标签'],
    ['空条件提示', {}, '无筛选条件'],
  ]

  it.each(cases)('显示%s', (_, conditions, expected) => {
    const { html } = renderManager([preset(conditions)])
    expect(html).toContain(`>${expected}</p>`)
  })

  it('按关键词、排除文字、多标签、日期、置顶的顺序显示组合条件', () => {
    const { html } = renderManager([preset({
      query: '草图',
      excludeQuery: '废稿',
      tags: ['绘画', '手工'],
      tagMatchMode: 'all',
      dateRange: 'thisWeek',
      pinnedOnly: true,
    })])
    expect(html).toContain('>关键词 &quot;草图&quot; · 排除：废稿 · #绘画 + #手工（满足全部） · 本周 · 仅看置顶</p>')
  })

  it('旧预设只有 tag、没有 tags 时仍显示单标签', () => {
    const { html } = renderManager([{ id: 'old', name: '旧方案', filter: { query: '', tag: '绘画' } }])
    expect(html).toContain('>#绘画</p>')
  })

  it('条件中的尖括号、与号和引号按文本转义', () => {
    const { html } = renderManager([preset({ excludeQuery: '<b>&"引号"</b>' })])
    expect(html).toContain('>排除：&lt;b&gt;&amp;&quot;引号&quot;&lt;/b&gt;</p>')
    expect(html).not.toContain('<b>')
  })

  it('长名称和紧随其后的超长连续关键词都可换行，条件段落允许收窄', () => {
    const name = 'A'.repeat(100)
    const query = 'x'.repeat(320)
    const { html } = renderManager([{ ...preset({ query }), name }])
    const pair = html.match(/<p class="([^"]+)">([^<]+)<\/p><p class="([^"]+)">([^<]+)<\/p>/)
    expect(pair?.[2]).toBe(name)
    expect(pair?.[1]).toContain('[overflow-wrap:anywhere]')
    expect(pair?.[4]).toBe(`关键词 &quot;${query}&quot;`)
    expect(pair?.[3]?.split(' ')).toEqual(expect.arrayContaining(['min-w-0', '[overflow-wrap:anywhere]']))
  })

  it('重命名行隐藏条件，其他行仍显示自己的条件', () => {
    const { html, expectNoCallbacks } = renderManager(editingPresets(), { edit: 'rename' })
    expect(html).toMatch(/<input [^>]*aria-label="重命名常用筛选：方案 a（#绘画）"/)
    expect(html.replace(/ aria-label="[^"]*"/g, '')).not.toContain('#绘画')
    expect(html).toContain('>#手工</p>')
    expectNoCallbacks()
  })

  it('更新预览只显示一次原条件和新条件，其他行仍显示自己的条件', () => {
    const { html, expectNoCallbacks } = renderManager(editingPresets(), { edit: 'preview' })
    expect(html).toContain('>当前条件</dt>')
    expect(html).toContain('>更新为</dt>')
    expect(html).toContain('>#绘画</dd>')
    expect(html).toContain('>关键词 &quot;新条件&quot;</dd>')
    expect(html.replace(/ aria-label="[^"]*"/g, '').match(/#绘画/g)).toHaveLength(1)
    expect(html.replace(/ aria-label="[^"]*"/g, '').match(/关键词 &quot;新条件&quot;/g)).toHaveLength(1)
    expect(html).toContain('>#手工</p>')
    expectNoCallbacks()
  })

  const detachedDraftCases: [string, RenderOptions, string][] = [
    ['重命名目标被其他页面删除', { edit: 'removed' }, '共 1 个'],
    ['重命名目标不再匹配查找', { edit: 'rename', query: '方案 b' }, '匹配 1 / 2 个常用筛选'],
  ]

  it.each(detachedDraftCases)('%s时，列表外保留草稿且草稿区不额外显示条件', (scenario, options, count) => {
    const { html, expectNoCallbacks } = renderManager(editingPresets(), options)
    const beforeList = html.split('<ul')[0]
    expect(html).toContain(count)
    expect(beforeList).toMatch(/<input [^>]*aria-label="重命名常用筛选：方案 a（#绘画）"/)
    expect(beforeList).toContain('value="方案 a"')
    expect(html).not.toContain('aria-label="常用筛选：方案 a')
    const visible = html.replace(/ aria-label="[^"]*"/g, '')
    const alert = /<p role="alert"[^>]*>([^<]*)<\/p>/
    if (scenario === '重命名目标被其他页面删除') {
      expect(visible.match(alert)?.[1]).toBe('这个筛选已变化，请取消后重新编辑：方案 a（#绘画）')
      expect(visible.replace(alert, '')).not.toContain('#绘画')
    } else {
      expect(visible).not.toMatch(alert)
      expect(visible).not.toContain('#绘画')
    }
    expect(html).not.toContain('无筛选条件')
    expect(html).toContain('>#手工</p>')
    expectNoCallbacks()
  })

  it('渲染条件不调用任何回调', () => {
    const { html, expectNoCallbacks } = renderManager([preset({ query: '草图', pinnedOnly: true }), preset({}, 'b')])
    expect(html).toContain('>关键词 &quot;草图&quot; · 仅看置顶</p>')
    expectNoCallbacks()
  })

  it('按条件和名称命中的两行各自显示原条件，且不调用任何回调', () => {
    const { html, expectNoCallbacks } = renderManager([
      preset({ query: '方案 b' }),
      preset({ tags: ['手工'] }, 'b'),
    ], { query: '方案 b' })
    expect(html).toContain('匹配 2 / 2 个常用筛选')
    const rows = html.match(/<li [^>]*>[\s\S]*?<\/li>/g) ?? []
    expect(rows).toHaveLength(2)
    expect(rows[0]).toContain('aria-label="常用筛选：方案 a（关键词 &quot;方案 b&quot;）"')
    expect(rows[0]).toContain('>关键词 &quot;方案 b&quot;</p>')
    expect(rows[1]).toContain('aria-label="常用筛选：方案 b（#手工）"')
    expect(rows[1]).toContain('>#手工</p>')
    expectNoCallbacks()
  })
})
