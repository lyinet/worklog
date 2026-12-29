import { Children, createElement, isValidElement, useState, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { FilterPreset } from '../domain/filterPresets'
import { EMPTY_FILTERS } from '../domain/search'
import { FilterPresetManagerSheet } from './FilterPresetManagerSheet'

function preset(name: string, conditions: Partial<FilterPreset['filter']>): FilterPreset {
  return { id: name, name, filter: { ...EMPTY_FILTERS, ...conditions } }
}

const presets = [
  preset('绘画', { query: 'Blue Sky' }),
  preset('折纸', { tags: ['手工'] }),
  preset('Blue 周报', { excludeQuery: '草稿' }),
  preset('周计划', { dateRange: 'thisWeek' }),
  preset('日记', { dayKey: '2026-05-12' }),
]

const conditionPresets: FilterPreset[] = [
  // 旧数据没有 tags 字段，不能合并带有 tags: [] 的 EMPTY_FILTERS。
  { id: 'legacy', name: '版画', filter: { query: '', tag: '木刻' } },
  preset('组合一', { tags: ['绘画', '手工'], tagMatchMode: 'any' }),
  preset('组合二', { tags: ['绘画', '手工'], tagMatchMode: 'all' }),
  preset('春季', { customRange: { start: '2026-04-01', end: '2026-04-12' } }),
  preset('待调整', { customRange: { start: '2026-04-12', end: '2026-04-01' } }),
  preset('重点', { pinnedOnly: true }),
  preset('待分类', { untaggedOnly: true }),
]

type ControlProps = {
  children?: ReactNode
  'aria-label'?: string
  onClick?: () => void
  onChange?: (event: { target: { value: string } }) => void
}

function control(tree: ReactNode, label: string): ControlProps {
  let found: ControlProps | undefined
  function visit(node: ReactNode) {
    if (!isValidElement<ControlProps>(node)) return
    if (node.props['aria-label'] === label) found = node.props
    else Children.forEach(node.props.children, visit)
  }
  Children.forEach(tree, visit)
  if (!found) throw new Error(`缺少控件「${label}」`)
  return found
}

function change(label: string, value: string) {
  return (tree: ReactNode) => control(tree, label).onChange!({ target: { value } })
}

function search(query: string) {
  return change('查找筛选', query)
}

function click(label: string) {
  return (tree: ReactNode) => control(tree, label).onClick!()
}

function renderSheet(items: readonly FilterPreset[], ...steps: ((tree: ReactNode) => void)[]) {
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
  const props = { presets: items, filters: { ...EMPTY_FILTERS, query: '新条件' }, ...callbacks }

  // 每次渲染只操作一个控件，让下一步使用面板更新后的查找文字和草稿。
  function Harness() {
    const [index, setIndex] = useState(0)
    const tree = FilterPresetManagerSheet(props)
    const step = steps[index]
    if (step) {
      step(tree)
      setIndex(index + 1)
    }
    return tree
  }

  const html = renderToStaticMarkup(createElement(Harness))
  for (const [name, callback] of Object.entries(callbacks)) expect(callback, name).not.toHaveBeenCalled()
  return html
}

const allLabels = [
  '绘画（关键词 &quot;Blue Sky&quot;）', '折纸（#手工）', 'Blue 周报（排除：草稿）', '周计划（本周）', '日记（2026-05-12）',
]

function rowLabels(html: string) {
  return Array.from(html.matchAll(/aria-label="常用筛选：([^"]+)"/g), (match) => match[1])
}

function moveButtons(html: string) {
  return (html.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) ?? [])
    .filter((button) => /上移|下移/.test(button))
}

describe('常用筛选面板按名称和条件查找', () => {
  it.each([
    ['  sKy  ', '绘画（关键词 &quot;Blue Sky&quot;）'],
    ['#手工', '折纸（#手工）'],
    ['排除：草稿', 'Blue 周报（排除：草稿）'],
    ['本周', '周计划（本周）'],
    ['2026-05-12', '日记（2026-05-12）'],
    ['周报', 'Blue 周报（排除：草稿）'],
  ])('查找「%s」只显示「%s」', (query, label) => {
    const html = renderSheet(presets, search(query))
    expect(rowLabels(html)).toEqual([label])
    expect(html).toContain('匹配 1 / 5 个常用筛选')
  })

  it.each([
    ['#木刻', '版画', '#木刻'],
    ['满足任意', '组合一', '#绘画 / #手工（满足任意）'],
    ['满足全部', '组合二', '#绘画 + #手工（满足全部）'],
    ['2026-04-01 ~ 2026-04-12', '春季', '2026-04-01 ~ 2026-04-12'],
    ['自选日期（无效）', '待调整', '自选日期（无效）'],
    ['仅看置顶', '重点', '仅看置顶'],
    ['无标签', '待分类', '无标签'],
  ])('查找「%s」命中「%s」并显示对应条件', (query, name, text) => {
    const html = renderSheet(conditionPresets, search(query))
    expect(rowLabels(html)).toEqual([`${name}（${text}）`])
    expect(html).toContain(`>${text}</p>`)
  })

  it('条件中的尖括号、与号和引号可按原文查找，渲染时仍转义', () => {
    const raw = '<草图> & "修订"'
    const html = renderSheet([preset('画册', { excludeQuery: raw }), ...presets], search(raw))
    expect(rowLabels(html)).toEqual(['画册（排除：&lt;草图&gt; &amp; &quot;修订&quot;）'])
    expect(html).toContain('>排除：&lt;草图&gt; &amp; &quot;修订&quot;</p>')
    expect(html).not.toContain('<草图>')
  })

  it('条件和名称命中时保持原顺序，禁用所有上移和下移按钮', () => {
    const html = renderSheet(presets, search('  bLuE  '))
    expect(rowLabels(html)).toEqual(['绘画（关键词 &quot;Blue Sky&quot;）', 'Blue 周报（排除：草稿）'])
    expect(html).toContain('匹配 2 / 5 个常用筛选')
    const buttons = moveButtons(html)
    expect(buttons).toHaveLength(4)
    for (const button of buttons) expect(button).toContain('disabled=""')
  })

  it('只输入空白时显示全部行和总数，仍可调整顺序', () => {
    const html = renderSheet(presets, search('  \t  '))
    expect(rowLabels(html)).toEqual(allLabels)
    expect(html).toContain('共 5 个')
    expect(html).not.toContain('查找时不能调整顺序')
    const disabled = moveButtons(html).filter((button) => button.includes(' disabled='))
    expect(disabled).toHaveLength(2)
  })

  it('按条件命中的行仍可重命名和删除', () => {
    const html = renderSheet(presets, search('#手工'))
    expect(rowLabels(html)).toEqual(['折纸（#手工）'])
    const buttons = html.match(/<button [^>]+>(?:重命名|删除)<\/button>/g) ?? []
    expect(buttons).toHaveLength(2)
    expect(buttons[0]).toContain('aria-label="重命名常用筛选：折纸（#手工）"')
    expect(buttons[1]).toContain('aria-label="删除常用筛选：折纸（#手工）"')
    for (const button of buttons) expect(button).not.toContain(' disabled=')
  })

  it('改查其他条件后在列表外保留重命名草稿，不计入匹配数', () => {
    const html = renderSheet(
      presets,
      search('sky'),
      click('重命名常用筛选：绘画（关键词 "Blue Sky"）'),
      change('重命名常用筛选：绘画（关键词 "Blue Sky"）', '未保存的画册'),
      search('#手工'),
    )
    expect(html).toContain('匹配 1 / 5 个常用筛选')
    expect(rowLabels(html)).toEqual(['折纸（#手工）'])
    const beforeList = html.split('<ul')[0]
    expect(beforeList).toContain('aria-label="重命名常用筛选：绘画（关键词 &quot;Blue Sky&quot;）"')
    expect(beforeList).toContain('value="未保存的画册"')
    expect(beforeList).toContain('>保存</button>')
    expect(beforeList).toContain('>用当前搜索更新</button>')
  })

  it('名称和条件都不匹配时显示空结果和清除查找按钮', () => {
    const html = renderSheet(presets, search('归档'))
    expect(rowLabels(html)).toEqual([])
    expect(html).toContain('匹配 0 / 5 个常用筛选')
    expect(html).toContain('没有匹配的常用筛选')
    expect(html).toContain('>清除查找</button>')
  })

  it('清除查找后恢复全部行和可用的移动按钮', () => {
    const html = renderSheet(presets, search('归档'), click('清除查找'))
    expect(rowLabels(html)).toEqual(allLabels)
    expect(html).toContain('共 5 个')
    expect(html).not.toContain('没有匹配的常用筛选')
    expect(moveButtons(html).some((button) => !button.includes('disabled=""'))).toBe(true)
  })
})
