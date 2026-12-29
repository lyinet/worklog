import { createElement, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { normalizeFilterPreset, presetToFilters, type FilterPreset } from '../domain/filterPresets'
import {
  applyFilters, EMPTY_FILTERS, hasActiveFilters, matchingDayNotes, mergeSearchFilters, type SearchFilters,
} from '../domain/search'
import type { DayNote } from '../domain/types'
import * as clipboard from './clipboard'
import { noteExportControls } from './noteExport.testUtils'
import {
  dateRangeChange,
  handlePresetNameKeyDown,
  plainSearchCopyLabel,
  SearchBar,
  searchCopyLabel,
  useSearchCopy,
} from './SearchBar'

function renderSearchBar(
  filters: SearchFilters,
  tags = [{ tag: '发布', count: 1 }, { tag: '测试', count: 1 }],
  presets: readonly FilterPreset[] = [],
  onManagePresets?: () => void,
  dayNotes: readonly DayNote[] = [],
  Component: typeof SearchBar = SearchBar,
) {
  const time = new Date(2026, 2, 2, 10).getTime()
  const entries = [
    { id: '0', text: '完成联调', tags: [], createdAt: time, updatedAt: time },
    { id: '1', text: '上线 #发布 #测试', tags: ['发布', '测试'], createdAt: time, updatedAt: time },
  ]
  return renderToStaticMarkup(createElement(Component, {
    inputRef: null,
    filters,
    entries: applyFilters(entries, filters),
    matchedNotes: matchingDayNotes(dayNotes, filters),
    reviewOrder: 'newest',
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

function expectTimeButtons(html: string, selected?: string) {
  const group = html.match(/<div role="group" aria-label="按时间筛选"[^>]*>.*?<\/div>/)?.[0] ?? ''
  expect(group).toContain('grid-cols-3')
  expect(group).not.toContain('overflow-x-auto')
  const labels = ['全部', '今天', '昨天', '最近 7 天', '上周', '本周', '本月', '上月', '今年', '去年', '自选日期']
  expect(group.match(/<button\b/g)).toHaveLength(labels.length)
  const buttons = group.matchAll(/<button\b[^>]*aria-pressed="(true|false)"[^>]*>([^<]+)<\/button>/g)
  expect(Array.from(buttons, ([, pressed, label]) => [label, pressed])).toEqual(
    labels.map((label) => [label, String(label === selected)]),
  )
}

describe('SearchBar', () => {
  it('排除框默认可见且可收缩，只填排除也显示命中数、清除和保存入口', () => {
    const empty = renderSearchBar(EMPTY_FILTERS)
    expect(empty).toMatch(/<input\b[^>]*aria-label="排除"[^>]*>/)
    expect(empty).not.toContain('aria-label="清除排除"')

    const html = renderSearchBar({ ...EMPTY_FILTERS, excludeQuery: ' 联调 ' })
    const input = html.match(/<input\b[^>]*aria-label="排除"[^>]*>/)?.[0]
    expect(input).toContain('value=" 联调 "')
    expect(input).toContain('w-full min-w-0')
    expect(html).toMatch(/<button\b[^>]*aria-label="清除排除"/)
    expect(html).toContain('找到 1 条')
    expect(html).toContain('aria-label="清空全部筛选"')
    expect(html).toContain('保存当前筛选')
  })

  it('排除框只有空格时仍可单独清除，不激活筛选', () => {
    const html = renderSearchBar({ ...EMPTY_FILTERS, excludeQuery: '   ' })
    expect(html).toContain('aria-label="清除排除"')
    expect(html).not.toContain('找到')
    expect(html).not.toContain('aria-label="清空全部筛选"')
    expect(html).not.toContain('保存当前筛选')
  })

  it('命中关键词的记录也能被排除，清掉排除后恢复其他条件下的结果', () => {
    const filters = { query: '上线', tag: '发布', excludeQuery: '#测试' }
    const html = renderSearchBar(filters)
    expect(html).toContain('找到 0 条')
    expect(copyButton(html)).toContain('disabled=""')
    expect(plainCopyButton(html)).toContain('disabled=""')

    const cleared = renderSearchBar(mergeSearchFilters(filters, { excludeQuery: '' }))
    expect(cleared).not.toContain('aria-label="清除排除"')
    expect(cleared).toContain('value="上线"')
    expect(cleared).toMatch(/<button\b[^>]*aria-pressed="true"[^>]*>#发布<span/)
    expect(cleared).toContain('找到 1 条')
  })

  it.each([
    ['yesterday', '昨天'],
    ['recent7', '最近 7 天'],
    ['lastMonth', '上月'],
    ['thisYear', '今年'],
    ['lastYear', '去年'],
  ] as const)('自选日期排在去年之后，选择 %s 时仅对应按钮高亮', (dateRange, label) => {
    const html = renderSearchBar({ query: '', tag: null, dateRange })
    expectTimeButtons(html, label)
    expect(html).not.toContain('type="date"')
  })

  it('从精确日切到自选日期只高亮自选，显示两端日期和命中数', () => {
    const customRange = { start: '2026-03-01', end: '2026-03-02' }
    const filters = mergeSearchFilters({ ...EMPTY_FILTERS, dayKey: '2026-03-03' }, { customRange })
    const html = renderSearchBar(filters)
    expectTimeButtons(html, '自选日期')
    expect(html).not.toContain('清除日期筛选')
    expect(html).toContain('开始日期')
    expect(html).toContain('结束日期')
    const inputs = html.match(/<input\b[^>]*type="date"[^>]*>/g) ?? []
    expect(inputs).toHaveLength(2)
    expect(inputs[0]).toContain('value="2026-03-01"')
    expect(inputs[1]).toContain('value="2026-03-02"')
    for (const input of inputs) {
      expect(input).toContain('w-full min-w-0')
      expect(input).toContain('[color-scheme:dark]')
    }
    expect(html).not.toContain('请选择有效日期')
    expect(html).toContain('找到 2 条')
    expect(html).toContain('保存当前筛选')
    const cleared = renderSearchBar(mergeSearchFilters(filters, dateRangeChange('all')))
    expectTimeButtons(cleared, '全部')
    expect(cleared).not.toContain('type="date"')
    expect(cleared).not.toContain('找到')
  })

  it('自选日期切到去年再重新进入时不恢复旧区间，退出日期和清空全部互不混淆', () => {
    const other = { ...EMPTY_FILTERS, query: '联调', pinnedOnly: true, untaggedOnly: true }
    const custom = { ...other, customRange: { start: '2026-03-01', end: '2026-03-02' } }
    const preset = mergeSearchFilters(custom, dateRangeChange('lastYear'))
    expect(preset).not.toHaveProperty('customRange')
    const year = renderSearchBar(preset)
    expectTimeButtons(year, '去年')
    expect(year).not.toContain('type="date"')

    const reopened = mergeSearchFilters(preset, { customRange: { start: '', end: '' } })
    expect(reopened.dateRange).toBe('all')
    const html = renderSearchBar(reopened)
    expectTimeButtons(html, '自选日期')
    expect(html.match(/<input\b[^>]*type="date"[^>]*value=""[^>]*>/g)).toHaveLength(2)

    const exited = mergeSearchFilters(reopened, dateRangeChange('all'))
    expect(exited).toStrictEqual(other)
    const cleared = mergeSearchFilters(reopened, EMPTY_FILTERS)
    expect(cleared).not.toHaveProperty('customRange')
    const reset = renderSearchBar(cleared)
    expectTimeButtons(reset, '全部')
    expect(reset).not.toContain('type="date"')
    expect(reset).not.toContain('aria-label="清空全部筛选"')
  })

  it.each([
    { start: '', end: '' },
    { start: '2026-03-01', end: '' },
    { start: '2026-03-03', end: '2026-03-01' },
    { start: '2026-02-30', end: '2026-03-02' },
  ])('自选日期 %o 无效时显示提示和零条命中，仍可清空', (customRange) => {
    const html = renderSearchBar({ ...EMPTY_FILTERS, customRange })
    expectTimeButtons(html, '自选日期')
    expect(html).toContain('请选择有效日期，结束日期不能早于开始日期。')
    expect(html).toContain('找到 0 条')
    expect(html).toContain('aria-label="清空全部筛选"')
    expect(html).toMatch(/<button\b[^>]*disabled=""[^>]*>保存当前筛选<\/button>/)
    expect(copyButton(html)).toContain('disabled=""')
    expect(plainCopyButton(html)).toContain('disabled=""')
  })

  it.each(['lastWeek', 'thisYear', 'lastYear'] as const)('指定精确日时 %s 不高亮，置顶和无标签仍可选中', (dateRange) => {
    const html = renderSearchBar({
      query: '', tag: null, dateRange, dayKey: '2026-05-03',
      pinnedOnly: true, untaggedOnly: true,
    })
    expectTimeButtons(html)
    expect(html).toMatch(/<button\b[^>]*aria-pressed="true"[^>]*>仅看置顶<\/button>/)
    expect(html).toMatch(/<button\b[^>]*aria-pressed="true"[^>]*>无标签<\/button>/)
  })

  it.each([
    ['今年', 'thisYear'],
    ['去年', 'lastYear'],
  ] as const)('从精确日切到%s会清除日期，再选全部恢复未筛选状态', (label, dateRange) => {
    const exact = { ...EMPTY_FILTERS, dayKey: '2026-05-03' }
    const year = mergeSearchFilters(exact, dateRangeChange(dateRange))
    expect(year.dayKey).toBeUndefined()
    const selected = renderSearchBar(year)
    expectTimeButtons(selected, label)
    expect(selected).not.toContain('清除日期筛选')
    expect(selected).toContain('aria-label="清空全部筛选"')

    const reset = mergeSearchFilters(year, dateRangeChange('all'))
    const cleared = renderSearchBar(reset)
    expectTimeButtons(cleared, '全部')
    expect(cleared).not.toContain('aria-label="清空全部筛选"')
    expect(cleared).not.toContain('找到')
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

  it('记录与命中备注分别计数，有备注时两项计数同排且可换行，零条记录也能复制', () => {
    const notes = [
      { day: '2026-03-02', text: '出差联调', updatedAt: 1 },
      { day: '2026-03-01', text: '出差联调', updatedAt: 1 },
      { day: '2026-02-28', text: '出差联调取消', updatedAt: 1 },
    ]
    const render = (query: string) =>
      renderSearchBar({ query, tag: null, excludeQuery: '取消' }, [], [], undefined, notes)
    const onlyNotes = render('出差')
    expect(onlyNotes).toMatch(/<div role="status"[^>]*flex-wrap[^>]*><span>找到 0 条.*?备注命中 2 天<\/span><\/div>/)
    expect(copyButton(onlyNotes)).not.toContain('disabled=""')
    expect(plainCopyButton(onlyNotes)).not.toContain('disabled=""')
    const both = render('联调')
    expect(both).toContain('找到 1 条')
    expect(both).toContain('备注命中 2 天')
    expect(render('上线')).not.toContain('备注命中')
    expect(render('')).not.toContain('备注命中')
    expect(copyButton(render('取消'))).toContain('disabled=""')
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
    expect(html).not.toContain('保留换行')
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

  it('应用预设恢复排除词，切到同关键词的旧预设时清掉排除并切换选中状态', () => {
    const legacy = { id: 'old', name: '全部上线', filter: { query: '上线', tag: null } }
    const saved = normalizeFilterPreset({
      id: 'new', name: '排除测试', filter: { ...legacy.filter, excludeQuery: ' #测试 ' },
    })
    const presets = [legacy, saved]
    const active = renderSearchBar(presetToFilters(saved), undefined, presets)
    expect(active).toContain('value="#测试"')
    expect(active).toContain('找到 0 条')
    expect(active).toMatch(/<button\b[^>]*aria-pressed="true"[^>]*>排除测试<\/button>/)
    expect(active).toMatch(/<button\b[^>]*aria-pressed="false"[^>]*>全部上线<\/button>/)

    const restored = presetToFilters(legacy)
    expect(restored).not.toHaveProperty('excludeQuery')
    const html = renderSearchBar(restored, undefined, presets)
    expect(html).not.toContain('aria-label="清除排除"')
    expect(html).toContain('找到 1 条')
    expect(html).toMatch(/<button\b[^>]*aria-pressed="false"[^>]*>排除测试<\/button>/)
    expect(html).toMatch(/<button\b[^>]*aria-pressed="true"[^>]*>全部上线<\/button>/)
  })

  it('有预设时渲染常用筛选 chips、删除按钮和命中状态', () => {
    const saved = normalizeFilterPreset({ id: 'saved', name: '联调', filter: { query: '联调', tag: null } })
    const html = renderSearchBar({ query: '联调', tag: null }, undefined, [saved])
    expect(html).toContain('aria-label="常用筛选"')
    expect(html).toMatch(/<button\b[^>]*aria-pressed="true"[^>]*>联调<\/button>/)
    expect(html).toContain('aria-label="删除常用筛选：联调（关键词 &quot;联调&quot;）"')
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

describe('搜索复制的回看顺序', () => {
  it('390px 下开关在按钮下独占一行，只要筛选仍在就保留，清空再筛选后两种复制恢复单行', () => {
    const filters = { query: '联调', tag: null }
    const notes = [{ day: '2026-03-02', text: '联调\r\n验收\n\n回归', updatedAt: 1 }]
    const copy = vi.fn()
    const feedback = vi.spyOn(clipboard, 'useCopyFeedback').mockReturnValue({ copy, feedback: null })
    function Probe(props: Parameters<typeof SearchBar>[0]) {
      const [step, setStep] = useState(0)
      const active = step !== 2
      const current = step === 1 ? { ...filters, excludeQuery: '取消' } : active ? filters : EMPTY_FILTERS
      const view = SearchBar({
        ...props, filters: current, hasActiveFilter: active, matchedNotes: matchingDayNotes(notes, current),
      })
      const { option, click } = noteExportControls(view)
      if (step === 0) {
        expect(option?.checked).toBe(false)
        option!.onChange(true)
      } else if (!active) {
        expect(option).toBeUndefined()
      } else {
        expect(option?.checked).toBe(step === 1)
        click('复制结果为 Markdown')
        click('复制结果为纯文本')
      }
      if (step < 3) setStep(step + 1)
      return view
    }
    try {
      const html = renderSearchBar(filters, [], [], undefined, notes, Probe)
      expect(html).toMatch(/复制纯文本<\/button><span[^>]*><\/span><\/div><label[^>]*min-h-11 min-w-0 flex-wrap/)
      expect(html).toMatch(/复制搜索结果<\/span><input[^>]*type="checkbox"[^>]*>保留换行<\/label>/)
      expect(html).not.toMatch(/<input[^>]*type="checkbox"[^>]*checked=/)
      const active = '筛选：关键词 "联调" · 排除：取消 · 共 1 条\n\n'
      const restored = '筛选：关键词 "联调" · 共 1 条\n\n'
      expect(copy.mock.calls.map(([text]) => text)).toEqual([
        active + '## 2026-03-02\n\n备注：联调\n验收\n\n回归\n\n- 10:00 完成联调\n',
        active + '2026-03-02\n备注：联调\n验收\n\n回归\n10:00 完成联调\n',
        restored + '## 2026-03-02\n\n备注：联调 验收 回归\n\n- 10:00 完成联调\n',
        restored + '2026-03-02\n备注：联调 验收 回归\n10:00 完成联调\n',
      ])
    } finally {
      feedback.mockRestore()
    }
  })

  it('仅备注命中时两个按钮都复制当前备注，编辑后不复用上次复制反馈', () => {
    const filters = { query: '出差', tag: null }
    const entries = [] as const
    const copy = vi.fn()
    const feedback = vi.spyOn(clipboard, 'useCopyFeedback').mockReturnValue({ copy, feedback: null })
    function Probe() {
      const [text, setText] = useState('出差\n准备')
      const matches = matchingDayNotes([{ day: '2026-03-02', text, updatedAt: 1 }], filters)
      const actions = useSearchCopy(entries, filters, 'oldest', matches)
      actions.copyMarkdown()
      actions.copyPlainText()
      if (text.includes('准备')) setText('出差中')
      return null
    }
    try {
      renderToStaticMarkup(createElement(Probe))
      const title = '筛选：关键词 "出差" · 共 0 条\n\n'
      expect(copy.mock.calls.map(([text]) => text)).toEqual([
        title + '## 2026-03-02\n\n备注：出差 准备\n',
        title + '2026-03-02\n备注：出差 准备\n',
        title + '## 2026-03-02\n\n备注：出差中\n',
        title + '2026-03-02\n备注：出差中\n',
      ])
      expect(new Set(copy.mock.calls.map(([, key]) => key)).size).toBe(4)
    } finally {
      feedback.mockRestore()
    }
  })

  it('只切换顺序时两种复制都跟随屏幕，切回时也不复用旧反馈', () => {
    const filters = { query: '联调', tag: null }
    const entries = ['联调开始', '联调完成'].map((text, index) => {
      const createdAt = new Date(2026, 2, 2, 9 + index).getTime()
      return { id: text, text, tags: [], createdAt, updatedAt: createdAt }
    })
    const copy = vi.fn()
    const feedback = vi.spyOn(clipboard, 'useCopyFeedback').mockReturnValue({ copy, feedback: null })
    function Probe() {
      const [step, setStep] = useState(0)
      const actions = useSearchCopy(entries, filters, step === 1 ? 'oldest' : 'newest')
      actions.copyMarkdown()
      actions.copyPlainText()
      if (step < 2) setStep(step + 1)
      return null
    }
    try {
      renderToStaticMarkup(createElement(Probe))
      const first = '筛选：关键词 "联调" · 共 2 条\n\n'
      const markdown = first + '## 2026-03-02\n\n'
      const plain = first + '2026-03-02\n'
      const newest = [markdown + '- 10:00 联调完成\n- 09:00 联调开始\n', plain + '10:00 联调完成\n09:00 联调开始\n']
      expect(copy.mock.calls.map(([text]) => text)).toEqual([
        ...newest,
        markdown + '- 09:00 联调开始\n- 10:00 联调完成\n',
        plain + '09:00 联调开始\n10:00 联调完成\n',
        ...newest,
      ])
      expect(new Set(copy.mock.calls.map(([, key]) => key)).size).toBe(6)
    } finally {
      feedback.mockRestore()
    }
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
