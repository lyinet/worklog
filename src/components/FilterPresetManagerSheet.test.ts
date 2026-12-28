import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { normalizeFilterPreset, type FilterPreset } from '../domain/filterPresets'
import { FilterPresetManagerSheet } from './FilterPresetManagerSheet'

function preset(id: string, name: string): FilterPreset {
  return normalizeFilterPreset({ id, name, filter: { query: id, tag: null } })
}

function renderManager(presets: readonly FilterPreset[], initialRenamingId?: string) {
  return renderToStaticMarkup(createElement(FilterPresetManagerSheet, {
    presets,
    initialRenamingId,
    onClose: vi.fn(),
    onRename: vi.fn(() => ({ ok: true, presets: [...presets] })),
    onDelete: vi.fn(() => ({ ok: true, presets: [...presets] })),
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

describe('FilterPresetManagerSheet', () => {
  it('空列表显示空状态', () => {
    const html = renderManager([])
    expect(html).toContain('还没有常用筛选')
    expect(moveButtons(html)).toEqual([])
  })

  it('单项预设的上移和下移都禁用', () => {
    expect(moveButtons(renderManager([preset('review', '复盘')]))).toEqual([
      { label: '上移常用筛选：复盘', disabled: true },
      { label: '下移常用筛选：复盘', disabled: true },
    ])
  })

  it('按已保存顺序列出预设，首项上移和末项下移禁用', () => {
    const html = renderManager([preset('review', '复盘'), preset('standup', '站会'), preset('plan', '计划')])
    expect(html).toContain('<dialog')
    expect(html).toContain('常用筛选')
    expect(html.indexOf('>复盘<')).toBeLessThan(html.indexOf('>站会<'))
    expect(html.indexOf('>站会<')).toBeLessThan(html.indexOf('>计划<'))
    expect(moveButtons(html)).toEqual([
      { label: '上移常用筛选：复盘', disabled: true },
      { label: '下移常用筛选：复盘', disabled: false },
      { label: '上移常用筛选：站会', disabled: false },
      { label: '下移常用筛选：站会', disabled: false },
      { label: '上移常用筛选：计划', disabled: false },
      { label: '下移常用筛选：计划', disabled: true },
    ])
    expect(html).toContain('aria-label="重命名常用筛选：复盘"')
    expect(html).toContain('aria-label="删除常用筛选：复盘"')
  })

  it('可静态渲染指定预设的重命名输入框', () => {
    const html = renderManager([preset('review', '复盘')], 'review')
    expect(html).toContain('aria-label="重命名常用筛选：复盘"')
    expect(html).toContain('value="复盘"')
    expect(html).toContain('>保存<')
    expect(html).toContain('>取消<')
  })
})
