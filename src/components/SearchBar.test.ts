import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { applyFilters, hasActiveFilters, type SearchFilters } from '../domain/search'
import { SearchBar, searchCopyLabel } from './SearchBar'

function renderSearchBar(filters: SearchFilters) {
  const time = new Date(2026, 2, 2, 10).getTime()
  const entries = ['完成联调', '上线'].map((text, i) => ({
    id: String(i), text, tags: [], createdAt: time, updatedAt: time,
  }))
  return renderToStaticMarkup(createElement(SearchBar, {
    inputRef: null,
    filters,
    entries: applyFilters(entries, filters),
    tags: [],
    totalCount: entries.length,
    hasActiveFilter: hasActiveFilters(filters),
    onChange: () => {},
    onClearFilters: () => {},
  }))
}

function copyButton(html: string) {
  const button = html.match(/<button\b[^>]*aria-label="复制结果为 Markdown"[^>]*>.*?<\/button>/)?.[0]
  expect(button).toContain('>复制结果</button>')
  return button
}

describe('SearchBar', () => {
  it('没有命中时显示 0 条且原生禁用复制结果', () => {
    const html = renderSearchBar({ query: '未命中', tag: null })
    expect(html).toContain('找到 0 条')
    expect(copyButton(html)).toContain('disabled=""')
  })

  it('有命中时保留计数和清空按钮，可以复制结果', () => {
    const html = renderSearchBar({ query: '联调', tag: null })
    expect(html).toContain('找到 1 条')
    expect(html).toContain('aria-label="清空全部筛选"')
    expect(copyButton(html)).not.toContain('disabled=""')
  })

  it('刚打开搜索栏、未筛选时也能复制全部记录', () => {
    const html = renderSearchBar({ query: '', tag: null })
    expect(html).not.toContain('找到')
    expect(copyButton(html)).not.toContain('disabled=""')
  })

  it('非法精确日仍能清除，命中数为零且禁用复制', () => {
    const html = renderSearchBar({ query: '', tag: null, dayKey: '2026-02-30' })
    expect(html).toContain('aria-label="清除日期筛选 2026-02-30"')
    expect(html).toContain('找到 0 条')
    expect(copyButton(html)).toContain('disabled=""')
  })

  it('复制按钮有键盘焦点轮廓，独立读屏区域初始为空', () => {
    const html = renderSearchBar({ query: '联调', tag: null })
    const button = copyButton(html)
    expect(button).toContain('focus-visible:outline-2')
    expect(button).toContain('whitespace-nowrap')
    expect(html).toContain('</button><span class="sr-only" aria-live="polite" aria-atomic="true"></span>')
  })
})

describe('searchCopyLabel', () => {
  it('只显示当前结果的成功或失败反馈', () => {
    const key = Symbol()
    expect(searchCopyLabel(null, key)).toBe('复制结果')
    expect(searchCopyLabel({ key, ok: true }, key)).toBe('已复制')
    expect(searchCopyLabel({ key, ok: false }, key)).toBe('复制失败')
  })

  it('筛选变化后忽略上一次的成功和失败反馈', () => {
    const previous = Symbol()
    const current = Symbol()
    expect(searchCopyLabel({ key: previous, ok: true }, current)).toBe('复制结果')
    expect(searchCopyLabel({ key: previous, ok: false }, current)).toBe('复制结果')
  })
})
