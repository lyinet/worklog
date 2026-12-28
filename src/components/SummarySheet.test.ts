import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import * as summary from '../domain/summary'
import type { Entry } from '../domain/types'
import { SummarySheet } from './SummarySheet'

function summaryEntries(): Entry[] {
  const createdAt = Date.now()
  return [
    { id: 'both', text: '完成联调', tags: ['work', 'ops'], createdAt, updatedAt: createdAt },
    { id: 'work', text: '补充测试', tags: ['work'], createdAt: createdAt - 60_000, updatedAt: createdAt - 60_000 },
  ]
}

function renderSummarySheet(
  initialSelectedTags: readonly string[] = [],
  initialTagMatchMode: 'any' | 'all' = 'any',
  entries = summaryEntries(),
) {
  return renderToStaticMarkup(createElement(SummarySheet, {
    entries,
    onClose: () => {},
    onDownload: () => {},
    initialSelectedTags,
    initialTagMatchMode,
  }))
}

function exportButtons(html: string) {
  const buttons = [...html.matchAll(/<button\b[^>]*>(复制 Markdown|复制纯文本|下载 Markdown|下载纯文本)<\/button>/g)]
  expect(buttons.map(([, label]) => label)).toEqual(['复制 Markdown', '复制纯文本', '下载 Markdown', '下载纯文本'])
  return buttons.map(([button]) => button)
}

describe('SummarySheet', () => {
  it('时间范围下拉按顺序包含今年和去年', () => {
    const html = renderSummarySheet()
    const options = [...html.matchAll(/<option[^>]*value="([^"]+)"[^>]*>([^<]*)<\/option>/g)]
      .map(([, value, label]) => [value, label])

    expect(options).toEqual([
      ['thisWeek', '本周'],
      ['lastWeek', '上周'],
      ['recent7', '最近 7 天'],
      ['thisMonth', '本月'],
      ['lastMonth', '上月'],
      ['thisYear', '今年'],
      ['lastYear', '去年'],
      ['custom', '自选日期'],
    ])
    expect(html).toMatch(/<option[^>]*value="thisWeek"[^>]*selected=""[^>]*>本周<\/option>/)
    expect(html).toMatch(/<select[^>]*class="[^"]*w-full[^"]*"/)
  })

  it('初始按顺序显示两个复制和两个下载按钮，复制按钮没有成功或失败反馈', () => {
    const html = renderSummarySheet()
    const buttons = exportButtons(html)
    for (const button of buttons) expect(button).not.toContain('disabled=""')
    const [markdown, plain] = buttons
    expect(markdown).toContain('aria-live="polite"')
    expect(plain).toContain('aria-live="polite"')
    expect(html).not.toMatch(/已复制|复制失败/)
  })

  it('两个下载按钮样式一致且都不跨列', () => {
    const [markdownClass, plainClass] = exportButtons(renderSummarySheet())
      .slice(2)
      .map((button) => button.match(/class="([^"]+)"/)?.[1])

    expect(markdownClass).toContain('bg-[#14201a]')
    expect(markdownClass).not.toContain('col-span-2')
    expect(plainClass).toBe(markdownClass)
  })

  it('有效范围内没有记录时仍可复制和下载空周报', () => {
    const html = renderSummarySheet([], 'any', [])
    expect(html).toContain('这段时间没有记录，仍可导出空周报。')
    for (const button of exportButtons(html)) expect(button).not.toContain('disabled=""')
  })

  it('日期倒置时禁用全部四个复制和下载按钮', () => {
    const range = vi.spyOn(summary, 'summaryRange').mockReturnValueOnce({
      start: '2026-11-16', end: '2026-11-10',
    })
    try {
      const html = renderSummarySheet()
      expect(html).toContain('请选择有效日期，结束日期不能早于开始日期。')
      for (const button of exportButtons(html)) expect(button).toContain('disabled=""')
    } finally {
      range.mockRestore()
    }
  })

  it('多选标签 chip 显示选中状态和满足任意', () => {
    const html = renderSummarySheet(['work', 'ops'])

    expect(html).toMatch(/<div role="group" aria-label="按标签筛选"[^>]*>/)
    expect(html).toMatch(/<button[^>]*aria-pressed="true"[^>]*>.*?#work<\/span>/)
    expect(html).toMatch(/<button[^>]*aria-pressed="true"[^>]*>.*?#ops<\/span>/)
    expect(html).toMatch(/<div role="group" aria-label="多标签匹配方式"[^>]*>.*?满足任意/s)
    expect(html).toMatch(/<button[^>]*aria-pressed="true"[^>]*>满足任意<\/button>/)
    expect(html).toMatch(/<button[^>]*aria-pressed="false"[^>]*>满足全部<\/button>/)
    expect(html).toContain('筛选 #work / #ops（满足任意）')
  })

  it('没有选中标签时全部 chip 按下，匹配方式隐藏', () => {
    const html = renderSummarySheet()

    expect(html).toMatch(/<button[^>]*aria-pressed="true"[^>]*>.*?全部<\/span>/)
    expect(html).toMatch(/<button[^>]*aria-pressed="false"[^>]*>.*?#work<\/span>/)
    expect(html).not.toContain('多标签匹配方式')
  })

  it('只有一个标签时隐藏匹配方式，全部按钮保持未选中', () => {
    const html = renderSummarySheet(['work'], 'all')

    expect(html).not.toContain('多标签匹配方式')
    expect(html).toMatch(/<button[^>]*aria-pressed="false"[^>]*>.*?全部<\/span>/)
    expect(html).toContain('筛选 #work')
    expect(html).not.toContain('筛选 #work / #ops')
  })

  it('两个标签可以初始为满足全部', () => {
    const html = renderSummarySheet(['work', 'ops'], 'all')

    expect(html).toMatch(/<button[^>]*aria-pressed="false"[^>]*>满足任意<\/button>/)
    expect(html).toMatch(/<button[^>]*aria-pressed="true"[^>]*>满足全部<\/button>/)
    expect(html).toContain('筛选 #work + #ops（满足全部）')
  })

  it('初始标签中当前范围不存在的标签会被忽略，全部 chip 仍存在', () => {
    const html = renderSummarySheet(['work', 'missing'])

    expect(html).toContain('全部')
    expect(html).toMatch(/<button[^>]*aria-pressed="true"[^>]*>.*?#work<\/span>/)
    expect(html).not.toContain('#missing')
    expect(html).not.toContain('多标签匹配方式')
  })
})
