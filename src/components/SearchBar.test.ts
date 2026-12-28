import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { normalizeFilterPreset, type FilterPreset } from '../domain/filterPresets'
import { applyFilters, hasActiveFilters, type SearchFilters } from '../domain/search'
import { handlePresetNameKeyDown, plainSearchCopyLabel, SearchBar, searchCopyLabel } from './SearchBar'

function renderSearchBar(
  filters: SearchFilters,
  tags = [{ tag: '发布', count: 1 }, { tag: '测试', count: 1 }],
  presets: readonly FilterPreset[] = [],
  onManagePresets?: () => void,
) {
  const time = new Date(2026, 2, 2, 10).getTime()
  const entries = [
    { id: '0', text: '完成联调', tags: [], createdAt: time, updatedAt: time },
    { id: '1', text: '上线 #发布 #测试', tags: ['发布', '测试'], createdAt: time, updatedAt: time },
  ]
  return renderToStaticMarkup(createElement(SearchBar, {
    inputRef: null,
    filters,
    entries: applyFilters(entries, filters),
    tags,
    totalCount: entries.length,
    hasActiveFilter: hasActiveFilters(filters),
    onChange: () => {},
    onClearFilters: () => {},
    presets,
    onApplyPreset: () => {},
    onSavePreset: () => ({ ok: true, presets: [] }),
    onDeletePreset: () => ({ ok: true, presets: [] }),
    onManagePresets,
  }))
}

function copyButton(html: string) {
  const button = html.match(/<button\b[^>]*aria-label="复制结果为 Markdown"[^>]*>.*?<\/button>/)?.[0]
  expect(button).toContain('>复制结果</button>')
  return button
}

function plainCopyButton(html: string) {
  const button = html.match(/<button\b[^>]*aria-label="复制结果为纯文本"[^>]*>.*?<\/button>/)?.[0]
  expect(button).toBeDefined()
  expect(button).toContain('>复制纯文本</button>')
  return button!
}

describe('SearchBar', () => {
  it('时间按钮按全部、今天、昨天、最近 7 天、上周、本周、本月、上月排列', () => {
    const html = renderSearchBar({ query: '', tag: null, dateRange: 'lastMonth' })
    const timeGroup = html.match(/<div role="group" aria-label="按时间筛选"[^>]*>.*?<\/div>/)?.[0] ?? ''
    const group = timeGroup.replace(/^.*?>/, '').replace(/<\/div>$/, '')
    expect(timeGroup).toContain('grid-cols-3')
    expect(timeGroup).not.toContain('overflow-x-auto')
    const buttons = group.matchAll(/<button\b[^>]*aria-pressed="(true|false)"[^>]*>([^<]+)<\/button>/g)
    expect(Array.from(buttons, ([, pressed, label]) => [label, pressed])).toEqual([
      ['全部', 'false'],
      ['今天', 'false'],
      ['昨天', 'false'],
      ['最近 7 天', 'false'],
      ['上周', 'false'],
      ['本周', 'false'],
      ['本月', 'false'],
      ['上月', 'true'],
    ])
  })

  it('昨天按钮选中时带有 aria-pressed', () => {
    const html = renderSearchBar({ query: '', tag: null, dateRange: 'yesterday' })
    const group = html.match(/<div role="group" aria-label="按时间筛选"[^>]*>(.*?)<\/div>/)?.[1] ?? ''
    const buttons = group.matchAll(/<button\b[^>]*aria-pressed="(true|false)"[^>]*>([^<]+)<\/button>/g)
    expect(Array.from(buttons, ([, pressed, label]) => [label, pressed])).toEqual([
      ['全部', 'false'],
      ['今天', 'false'],
      ['昨天', 'true'],
      ['最近 7 天', 'false'],
      ['上周', 'false'],
      ['本周', 'false'],
      ['本月', 'false'],
      ['上月', 'false'],
    ])
  })

  it('最近 7 天按钮选中时只有它带有 aria-pressed', () => {
    const html = renderSearchBar({ query: '', tag: null, dateRange: 'recent7' })
    const group = html.match(/<div role="group" aria-label="按时间筛选"[^>]*>(.*?)<\/div>/)?.[1] ?? ''
    const buttons = group.matchAll(/<button\b[^>]*aria-pressed="(true|false)"[^>]*>([^<]+)<\/button>/g)
    expect(Array.from(buttons, ([, pressed, label]) => [label, pressed])).toEqual([
      ['全部', 'false'],
      ['今天', 'false'],
      ['昨天', 'false'],
      ['最近 7 天', 'true'],
      ['上周', 'false'],
      ['本周', 'false'],
      ['本月', 'false'],
      ['上月', 'false'],
    ])
  })

  it('指定精确日时上周不高亮，置顶和无标签仍可选中', () => {
    const html = renderSearchBar({
      query: '', tag: null, dateRange: 'lastWeek', dayKey: '2026-05-03',
      pinnedOnly: true, untaggedOnly: true,
    })
    const timeGroup = html.match(/<div role="group" aria-label="按时间筛选"[^>]*>.*?<\/div>/)?.[0] ?? ''
    const buttons = timeGroup.matchAll(/<button\b[^>]*aria-pressed="(true|false)"[^>]*>([^<]+)<\/button>/g)
    expect(Array.from(buttons, ([, pressed, label]) => [label, pressed])).toEqual([
      ['全部', 'false'],
      ['今天', 'false'],
      ['昨天', 'false'],
      ['最近 7 天', 'false'],
      ['上周', 'false'],
      ['本周', 'false'],
      ['本月', 'false'],
      ['上月', 'false'],
    ])
    expect(html).toMatch(/<button\b[^>]*aria-pressed="true"[^>]*>仅看置顶<\/button>/)
    expect(html).toMatch(/<button\b[^>]*aria-pressed="true"[^>]*>无标签<\/button>/)
  })

  it('无标签按钮默认未选中', () => {
    const html = renderSearchBar({ query: '', tag: null })
    expect(html).toMatch(/<button\b[^>]*aria-pressed="false"[^>]*>无标签<\/button>/)
    expect(html).toMatch(/<button\b[^>]*aria-pressed="true"[^>]*>全部标签<\/button>/)
    expect(html).not.toContain('多标签匹配方式')
  })

  it('只选一个标签时不显示匹配方式', () => {
    const html = renderSearchBar({ query: '', tag: '测试', tags: ['发布', '发布', ''] })
    expect(html).toMatch(/<button\b[^>]*aria-pressed="true"[^>]*>#发布<span/)
    expect(html).toMatch(/<button\b[^>]*aria-pressed="false"[^>]*>#测试<span/)
    expect(html).not.toContain('满足任意')
    expect(html).not.toContain('满足全部')
  })

  it('多选时按下所有已选标签和默认的满足任意', () => {
    const html = renderSearchBar({ query: '', tag: null, tags: ['发布', '测试'] })
    expect(html).toContain('aria-label="清空全部筛选"')
    expect(html).toMatch(/<button\b[^>]*aria-pressed="true"[^>]*>#发布<span/)
    expect(html).toMatch(/<button\b[^>]*aria-pressed="true"[^>]*>#测试<span/)
    expect(html).toMatch(/<button\b[^>]*aria-pressed="false"[^>]*>全部标签<\/button>/)
    const tagGroup = html.match(/<div role="group" aria-label="按标签筛选"[^>]*>.*?<\/div>/)?.[0]
    expect(tagGroup).toContain('overflow-x-auto')
    expect(tagGroup).not.toContain('多标签匹配方式')
    const modes = html.match(/<div role="group" aria-label="多标签匹配方式"[^>]*>.*?<\/div>/)?.[0]
    expect(modes).toMatch(/<button\b[^>]*aria-pressed="true"[^>]*>满足任意<\/button>/)
    expect(modes).toMatch(/<button\b[^>]*aria-pressed="false"[^>]*>满足全部<\/button>/)
  })

  it('已选标签没有记录后仍可单独取消，其余标签保留原计数', () => {
    const html = renderSearchBar({ query: '', tag: '发布', tags: ['发布', '归档'], tagMatchMode: 'all' })
    expect(html).toMatch(/<button\b[^>]*aria-pressed="true"[^>]*>#归档<span[^>]*>0<\/span><\/button>/)
    expect(html).toMatch(/<button\b[^>]*aria-pressed="true"[^>]*>#发布<span[^>]*>1<\/span><\/button>/)
    expect(html.match(/>#发布<span/g)).toHaveLength(1)
    expect(html).toContain('找到 0 条')
    expect(html).toContain('多标签匹配方式')
  })

  it('标签列表为空时也能看到并取消旧单选', () => {
    const html = renderSearchBar({ query: '', tag: '归档' }, [])
    expect(html).toMatch(/<button\b[^>]*aria-pressed="true"[^>]*>#归档<span[^>]*>0<\/span><\/button>/)
    expect(html).not.toContain('多标签匹配方式')
  })

  it('切到满足全部时只按下对应的模式按钮', () => {
    const html = renderSearchBar({ query: '', tag: null, tags: ['发布', '测试'], tagMatchMode: 'all' })
    expect(html).toMatch(/<button\b[^>]*aria-pressed="false"[^>]*>满足任意<\/button>/)
    expect(html).toMatch(/<button\b[^>]*aria-pressed="true"[^>]*>满足全部<\/button>/)
  })

  it('无标签模式忽略残留多选并隐藏匹配方式', () => {
    const html = renderSearchBar({ query: '', tag: null, tags: ['发布', '测试'], untaggedOnly: true })
    expect(html).toMatch(/<button\b[^>]*aria-pressed="false"[^>]*>#发布<span/)
    expect(html).toMatch(/<button\b[^>]*aria-pressed="false"[^>]*>#测试<span/)
    expect(html).not.toContain('多标签匹配方式')
  })

  it('只开启无标签时按钮选中，显示命中数和清空按钮', () => {
    const html = renderSearchBar({ query: '', tag: null, untaggedOnly: true })
    expect(html).toMatch(/<button\b[^>]*aria-pressed="true"[^>]*>无标签<\/button>/)
    expect(html).toMatch(/<button\b[^>]*aria-pressed="false"[^>]*>全部标签<\/button>/)
    expect(html).toContain('找到 1 条')
    expect(html).toContain('aria-label="清空全部筛选"')
  })

  it('旧筛选同时包含具体标签和无标签时，只按下无标签', () => {
    const html = renderSearchBar({ query: '', tag: '发布', untaggedOnly: true })
    expect(html).toMatch(/<button\b[^>]*aria-pressed="true"[^>]*>无标签<\/button>/)
    expect(html).toMatch(/<button\b[^>]*aria-pressed="false"[^>]*>全部标签<\/button>/)
    expect(html).toMatch(/<button\b[^>]*aria-pressed="false"[^>]*>#发布<span/)
  })

  it('没有命中时显示 0 条且原生禁用复制结果', () => {
    const html = renderSearchBar({ query: '未命中', tag: null })
    expect(html).toContain('找到 0 条')
    expect(copyButton(html)).toContain('disabled=""')
    expect(plainCopyButton(html)).toContain('disabled=""')
  })

  it('有命中时保留计数和清空按钮，可以复制结果', () => {
    const html = renderSearchBar({ query: '联调', tag: null })
    expect(html).toContain('找到 1 条')
    expect(html).toContain('aria-label="清空全部筛选"')
    expect(copyButton(html)).not.toContain('disabled=""')
    expect(plainCopyButton(html)).not.toContain('disabled=""')
  })

  it('刚打开搜索栏、未筛选时也能复制全部记录', () => {
    const html = renderSearchBar({ query: '', tag: null })
    expect(html).not.toContain('找到')
    expect(copyButton(html)).not.toContain('disabled=""')
    expect(plainCopyButton(html)).not.toContain('disabled=""')
  })

  it('非法精确日仍能清除，命中数为零且禁用复制', () => {
    const html = renderSearchBar({ query: '', tag: null, dayKey: '2026-02-30' })
    expect(html).toContain('aria-label="清除日期筛选 2026-02-30"')
    expect(html).toContain('找到 0 条')
    expect(copyButton(html)).toContain('disabled=""')
    expect(plainCopyButton(html)).toContain('disabled=""')
  })

  it('复制按钮有键盘焦点轮廓，独立读屏区域初始为空', () => {
    const html = renderSearchBar({ query: '联调', tag: null })
    const button = copyButton(html)
    expect(button).toContain('focus-visible:outline-2')
    expect(button).toContain('whitespace-nowrap')
    expect(html).toContain('items-center gap-1 rounded-xl')
    expect(plainCopyButton(html)).toContain('min-w-[5.75rem]')
    expect(html).toContain('</button><span class="sr-only" aria-live="polite" aria-atomic="true"></span>')
  })

  it('有预设时渲染常用筛选 chips、删除按钮和命中状态', () => {
    const saved = normalizeFilterPreset({ id: 'saved', name: '联调', filter: { query: '联调', tag: null } })
    const html = renderSearchBar({ query: '联调', tag: null }, undefined, [saved])
    expect(html).toContain('aria-label="常用筛选"')
    expect(html).toMatch(/<button\b[^>]*aria-pressed="true"[^>]*>联调<\/button>/)
    expect(html).toContain('aria-label="删除常用筛选 联调"')
  })

  it('有预设但当前筛选不匹配时 chip 未命中', () => {
    const saved = normalizeFilterPreset({ id: 'saved', name: '联调', filter: { query: '联调', tag: null } })
    const html = renderSearchBar({ query: '发布', tag: null }, undefined, [saved])
    expect(html).toMatch(/<button\b[^>]*aria-pressed="false"[^>]*>联调<\/button>/)
  })

  it('有预设时显示管理入口，空列表时不显示', () => {
    const saved = normalizeFilterPreset({ id: 'saved', name: '联调', filter: { query: '联调', tag: null } })
    expect(renderSearchBar({ query: '联调', tag: null }, undefined, [saved], vi.fn())).toContain('aria-label="管理常用筛选"')
    expect(renderSearchBar({ query: '联调', tag: null }, undefined, [saved], undefined)).not.toContain('>管理<')
    expect(renderSearchBar({ query: '联调', tag: null })).not.toContain('aria-label="管理常用筛选"')
    expect(renderSearchBar({ query: '', tag: null })).not.toContain('>管理<')
  })

  it('有有效筛选时显示保存当前筛选，没有预设且无筛选时不显示常用筛选行', () => {
    const active = renderSearchBar({ query: '联调', tag: null })
    expect(active).toContain('保存当前筛选')
    expect(active).toContain('aria-label="常用筛选"')
    const empty = renderSearchBar({ query: '', tag: null })
    expect(empty).not.toContain('常用筛选')
    expect(empty).not.toContain('保存当前筛选')
  })
})

describe('handlePresetNameKeyDown', () => {
  it('Escape 只取消保存并阻止继续冒泡', () => {
    const event = { key: 'Escape', preventDefault: vi.fn(), stopPropagation: vi.fn() }
    const cancel = vi.fn()
    handlePresetNameKeyDown(event, cancel)
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(event.stopPropagation).toHaveBeenCalledOnce()
    expect(cancel).toHaveBeenCalledOnce()

    const otherEvent = { key: 'Enter', preventDefault: vi.fn(), stopPropagation: vi.fn() }
    handlePresetNameKeyDown(otherEvent, cancel)
    expect(otherEvent.preventDefault).not.toHaveBeenCalled()
    expect(otherEvent.stopPropagation).not.toHaveBeenCalled()
    expect(cancel).toHaveBeenCalledOnce()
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

describe('plainSearchCopyLabel', () => {
  it('只显示当前纯文本结果的成功或失败反馈', () => {
    const key = Symbol('plain')
    expect(plainSearchCopyLabel(null, key)).toBe('复制纯文本')
    expect(plainSearchCopyLabel({ key, ok: true }, key)).toBe('已复制纯文本')
    expect(plainSearchCopyLabel({ key, ok: false }, key)).toBe('复制失败')
    expect(plainSearchCopyLabel({ key: Symbol('other'), ok: true }, key)).toBe('复制纯文本')
  })
})
