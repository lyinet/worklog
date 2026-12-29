import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { normalizeFilterPreset, type FilterPreset } from '../domain/filterPresets'
import { FilterPresetManagerSheet } from './FilterPresetManagerSheet'

let initialQuery = ''
vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof import('react')>()
  return {
    ...react,
    useState: (initial: unknown) => react.useState(initial === '' && initialQuery ? initialQuery : initial),
  }
})

function preset(id: string, name: string): FilterPreset {
  return normalizeFilterPreset({ id, name, filter: { query: id, tag: null } })
}

function renderManager(presets: readonly FilterPreset[], initialRenamingId?: string, query = '') {
  initialQuery = query
  return renderToStaticMarkup(createElement(FilterPresetManagerSheet, {
    presets,
    initialRenamingId,
    onClose: vi.fn(),
    onRename: vi.fn(() => ({ ok: true, presets: [...presets] })),
    onDelete: vi.fn(() => ({ ok: true, presets: [...presets] })),
    onRestore: vi.fn(() => ({ ok: true, presets: [...presets] })),
    onMove: vi.fn(() => ({ ok: true, presets: [...presets] })),
  }))
}

function moveButtons(html: string) {
  const buttons = html.match(/<button [^>]+>(?:上移|下移)<\/button>/g) ?? []
  return buttons.map((button) => ({
    label: button.match(/aria-label="([^"]+)"/)?.[1],
    disabled: button.includes(' disabled='),
  }))
}

function rowLabels(html: string) {
  return Array.from(html.matchAll(/<li [^>]*aria-label="常用筛选：([^"]+)"/g), (match) => match[1])
}

describe('FilterPresetManagerSheet', () => {
  afterEach(() => { initialQuery = '' })

  it('空列表显示空状态', () => {
    const html = renderManager([])
    expect(html).toContain('还没有常用筛选')
    expect(html).not.toContain('aria-label="查找筛选"')
    expect(moveButtons(html)).toEqual([])
  })

  it('有预设时显示查找框，按名称过滤并显示匹配数量', () => {
    const html = renderManager([
      preset('release', '站会'),
      preset('review', '周报复盘'),
      preset('plan', '计划'),
    ], undefined, '  周报  ')
    expect(html).toContain('aria-label="查找筛选"')
    expect(html).toContain('placeholder="查找筛选"')
    expect(html).toContain('value="  周报  "')
    expect(rowLabels(html)).toEqual(['周报复盘（关键词 &quot;review&quot;）'])
    expect(html).toContain('匹配 1 / 3 个常用筛选')
    expect(html).toMatch(/<button [^>]*aria-label="清除查找"[^>]*>清除<\/button>/)
    expect(html).not.toContain('>站会<')
    expect(html).not.toContain('>计划<')
  })

  it('大小写不敏感地渲染多个命中，并保持手动顺序', () => {
    const html = renderManager([
      preset('first', 'WEEKLY REVIEW'),
      preset('second', 'weekly plan'),
      preset('third', '其他'),
    ], undefined, 'weekly')
    expect(rowLabels(html)).toEqual(['WEEKLY REVIEW（关键词 &quot;first&quot;）', 'weekly plan（关键词 &quot;second&quot;）'])
    expect(html).toContain('匹配 2 / 3 个常用筛选')
    expect(html.indexOf('>WEEKLY REVIEW<')).toBeLessThan(html.indexOf('>weekly plan<'))
  })

  it('名称未命中时可按关键词查找到预设', () => {
    const html = renderManager([preset('release', '站会')], undefined, 'release')
    expect(html).toContain('匹配 1 / 1 个常用筛选')
    expect(rowLabels(html)).toEqual(['站会（关键词 &quot;release&quot;）'])
    expect(html).toContain('>关键词 &quot;release&quot;</p>')
  })

  it('名称和条件都未命中时显示独立空状态和清除查找按钮', () => {
    const html = renderManager([preset('release', '站会')], undefined, '归档')
    expect(html).toContain('匹配 0 / 1 个常用筛选')
    expect(html).toContain('没有匹配的常用筛选')
    expect(html).toContain('>清除查找</button>')
    expect(html).not.toContain('还没有常用筛选')
    expect(html).not.toContain('<li ')
  })

  it('单项预设的上移和下移都禁用', () => {
    expect(moveButtons(renderManager([preset('review', '复盘')]))).toEqual([
      { label: '上移常用筛选：复盘（关键词 &quot;review&quot;）', disabled: true },
      { label: '下移常用筛选：复盘（关键词 &quot;review&quot;）', disabled: true },
    ])
  })

  it('按已保存顺序列出预设，首项上移和末项下移禁用', () => {
    const html = renderManager([preset('review', '复盘'), preset('standup', '站会'), preset('plan', '计划')])
    expect(html).toContain('<dialog')
    expect(html).toContain('常用筛选')
    expect(html.indexOf('>复盘<')).toBeLessThan(html.indexOf('>站会<'))
    expect(html.indexOf('>站会<')).toBeLessThan(html.indexOf('>计划<'))
    expect(moveButtons(html)).toEqual([
      { label: '上移常用筛选：复盘（关键词 &quot;review&quot;）', disabled: true },
      { label: '下移常用筛选：复盘（关键词 &quot;review&quot;）', disabled: false },
      { label: '上移常用筛选：站会（关键词 &quot;standup&quot;）', disabled: false },
      { label: '下移常用筛选：站会（关键词 &quot;standup&quot;）', disabled: false },
      { label: '上移常用筛选：计划（关键词 &quot;plan&quot;）', disabled: false },
      { label: '下移常用筛选：计划（关键词 &quot;plan&quot;）', disabled: true },
    ])
    expect(html).toContain('aria-label="重命名常用筛选：复盘（关键词 &quot;review&quot;）"')
    expect(html).toContain('aria-label="删除常用筛选：复盘（关键词 &quot;review&quot;）"')
  })

  it('过滤时按完整列表位置处理移动，并禁用上移和下移', () => {
    const html = renderManager([
      preset('review', '复盘'),
      preset('standup', '站会'),
      preset('plan', '计划'),
    ], undefined, '站会')
    expect(rowLabels(html)).toEqual(['站会（关键词 &quot;standup&quot;）'])
    expect(html).toContain('查找时不能调整顺序，清除查找后可上移或下移')
    expect(moveButtons(html)).toEqual([
      { label: '上移常用筛选：站会（关键词 &quot;standup&quot;）', disabled: true },
      { label: '下移常用筛选：站会（关键词 &quot;standup&quot;）', disabled: true },
    ])
  })

  it('过滤时重命名和删除按钮仍可用', () => {
    const html = renderManager([
      preset('review', '复盘'),
      preset('standup', '站会'),
      preset('plan', '计划'),
    ], undefined, '站')
    expect(html).toMatch(/<button [^>]*aria-label="重命名常用筛选：站会（关键词 &quot;standup&quot;）"[^>]*>/)
    expect(html).toMatch(/<button [^>]*aria-label="删除常用筛选：站会（关键词 &quot;standup&quot;）"[^>]*>/)
    expect(html).not.toMatch(/<button [^>]*aria-label="重命名常用筛选：站会（关键词 &quot;standup&quot;）"[^>]*disabled=/)
    expect(html).not.toMatch(/<button [^>]*aria-label="删除常用筛选：站会（关键词 &quot;standup&quot;）"[^>]*disabled=/)
  })

  it('过滤状态下仍显示当前预设的重命名输入框', () => {
    const html = renderManager([
      preset('review', '复盘'),
      preset('standup', '站会'),
      preset('plan', '计划'),
    ], 'standup', '站')
    expect(html).toContain('匹配 1 / 3 个常用筛选')
    expect(html).toContain('aria-label="重命名常用筛选：站会（关键词 &quot;standup&quot;）"')
    expect(html).toContain('value="站会"')
    expect(html).toContain('>保存<')
    expect(html).toContain('>取消<')
  })

  it('纯空白查询视为未过滤，但仍显示清除按钮', () => {
    const presets = [preset('review', '复盘'), preset('standup', '站会'), preset('plan', '计划')]
    const html = renderManager(presets, undefined, '   ')
    expect(html).toContain('共 3 个')
    expect(html).toContain('aria-label="清除查找"')
    expect(html).not.toContain('查找时不能调整顺序')
    expect(moveButtons(html)).toEqual(moveButtons(renderManager(presets)))
  })

  it('重新挂载或清除后查询为空并恢复完整列表', () => {
    const presets = [preset('review', '复盘'), preset('standup', '站会'), preset('plan', '计划')]
    expect(rowLabels(renderManager(presets, undefined, '复盘'))).toEqual(['复盘（关键词 &quot;review&quot;）'])

    const reopened = renderManager(presets)
    expect(reopened).toMatch(/<input[^>]*aria-label="查找筛选"[^>]*value=""/)
    expect(reopened).toContain('共 3 个')
    expect(reopened).not.toContain('匹配')
    expect(reopened).not.toContain('aria-label="清除查找"')
    expect(rowLabels(reopened)).toEqual([
      '复盘（关键词 &quot;review&quot;）', '站会（关键词 &quot;standup&quot;）', '计划（关键词 &quot;plan&quot;）',
    ])
  })

  it('可静态渲染指定预设的重命名输入框', () => {
    const html = renderManager([preset('review', '复盘')], 'review')
    expect(html).toContain('aria-label="重命名常用筛选：复盘（关键词 &quot;review&quot;）"')
    expect(html).toContain('value="复盘"')
    expect(html).toContain('>保存<')
    expect(html).toContain('>取消<')
  })
})
