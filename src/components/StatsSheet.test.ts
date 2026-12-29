import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { computeStats } from '../domain/stats'
import { StatsSheet } from './StatsSheet'

const today = new Date(2026, 0, 2).getTime()
const lastMonth = new Date(2025, 11, 31).getTime()
const earlier = new Date(2025, 10, 30).getTime()

function renderSheet(...times: number[]) {
  const entries = times.map((createdAt) => ({
    id: String(createdAt), text: '#api', tags: ['api'], createdAt, updatedAt: createdAt,
  }))
  return renderToStaticMarkup(createElement(StatsSheet, {
    stats: computeStats(entries, today),
    entries,
    onClose: () => {},
    onSearch: () => {},
  }))
}

describe('StatsSheet', () => {
  it('标签统计范围有可访问名称，首次打开只有全部选中', () => {
    const html = renderSheet(today)
    const group = html.match(/<div role="group" aria-label="标签统计范围"[^>]*>(.*?)<\/div>/)?.[1]
    const options = Array.from((group ?? '').matchAll(/<button [^>]*aria-pressed="(true|false)"[^>]*>([^<]+)<\/button>/g))
    expect(options.map(([, pressed, label]) => [label, pressed])).toEqual([
      ['全部', 'true'], ['本周', 'false'], ['本月', 'false'], ['上月', 'false'], ['自选日期', 'false'],
    ])
  })

  it('无记录日期使用原生 disabled，只有有记录的日期和标签可钻取', () => {
    const buttons = renderSheet(today).match(/<button\b[^>]*>/g) ?? []
    const empty = buttons.filter((button) => button.includes('无记录'))
    expect(empty).toHaveLength(29)
    for (const button of empty) expect(button).toContain('disabled=""')
    const enabled = buttons.filter((button) => !button.includes('disabled=""')).join('')
    expect(enabled).toContain('aria-label="查看 2026-01-02 的 1 条记录"')
    expect(enabled).toContain('aria-label="查看 #api 的 1 条记录"')
  })

  it.each([
    [[today], '上月无记录，本月新增 1 条'],
    [[earlier], '两月均无记录'],
    [[lastMonth], '比上月少 1 条（-100%）'],
    [[lastMonth, today], '与上月持平（0%）'],
  ] as const)('有历史数据时展示月度对比 %j', (times, label) => {
    const html = renderSheet(...times)
    expect(html).toContain('月度对比')
    expect(html).toContain(label)
    expect(html).not.toMatch(/Infinity|NaN|还没有记录/)
  })

  it('日志完全为空时显示空状态', () => {
    const html = renderSheet()
    expect(html).toContain('还没有记录')
    expect(html).not.toContain('月度对比')
  })
})
