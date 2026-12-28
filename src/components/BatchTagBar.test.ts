import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { BatchTagBar } from './BatchTagBar'

describe('BatchTagBar', () => {
  it('显示选择计数、批量操作按钮和已有标签 chips', () => {
    const html = renderToStaticMarkup(createElement(BatchTagBar, {
      selectedCount: 2,
      visibleCount: 3,
      tags: [{ tag: 'api', count: 4 }],
      tagInput: '',
      onTagInputChange: vi.fn(),
      onTagSelect: vi.fn(),
      onSelectAll: vi.fn(),
      onClear: vi.fn(),
      onAdd: vi.fn(),
      onRemove: vi.fn(),
      onDone: vi.fn(),
    }))
    expect(html).toContain('已选 2 条')
    expect(html).toContain('全选当前')
    expect(html).toContain('清空')
    expect(html).toContain('批量添加标签')
    expect(html).toContain('批量移除标签')
    expect(html).toContain('完成')
    expect(html).toContain('#api')
    expect(html).toContain('aria-label="批量标签"')
  })

  it('写入中禁用批量操作按钮和完成按钮', () => {
    const html = renderToStaticMarkup(createElement(BatchTagBar, {
      selectedCount: 1,
      visibleCount: 1,
      tags: [],
      tagInput: 'api',
      busy: true,
      onTagInputChange: vi.fn(),
      onTagSelect: vi.fn(),
      onSelectAll: vi.fn(),
      onClear: vi.fn(),
      onAdd: vi.fn(),
      onRemove: vi.fn(),
      onDone: vi.fn(),
    }))
    expect(html.match(/<button[^>]*disabled=""[^>]*>批量添加标签<\/button>/)).toBeTruthy()
    expect(html.match(/<button[^>]*disabled=""[^>]*>批量移除标签<\/button>/)).toBeTruthy()
    expect(html.match(/<button[^>]*disabled=""[^>]*>完成<\/button>/)).toBeTruthy()
  })
})
