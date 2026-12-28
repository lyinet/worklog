import { describe, expect, it } from 'vitest'
import type { Entry } from './types'
import { applyFilters, filterByTag, matchesQuery, type SearchFilters } from './search'
import { summarize } from './stats'
import {
  toFilteredMarkdown,
  toFilteredPlainText,
  toMarkdown,
  toPlainText,
} from './export'
import { describeSearchFilters, formatSearchResultsMarkdown, formatSearchResultsPlainText } from './summary'

function entry(partial: Partial<Entry> & Pick<Entry, 'id' | 'text'>): Entry {
  const at = partial.createdAt ?? new Date(2026, 4, 6, 10, 0).getTime()
  return { tags: [], createdAt: at, updatedAt: at, ...partial }
}

const api = entry({ id: '1', text: '调通 #api 的鉴权', tags: ['api'] })
const bug = entry({ id: '2', text: '修了登录的 bug', tags: ['bug'] })

describe('matchesQuery', () => {
  it('matches Chinese substrings without tokenizing', () => {
    expect(matchesQuery(bug, '登录')).toBe(true)
  })

  it('matches case-insensitively', () => {
    expect(matchesQuery(api, 'API')).toBe(true)
  })

  it('matches tag prefixes', () => {
    expect(matchesQuery(api, '#ap')).toBe(true)
  })

  it('empty query matches everything', () => {
    expect(matchesQuery(bug, '   ')).toBe(true)
  })

  it('rejects non-matches', () => {
    expect(matchesQuery(bug, '部署')).toBe(false)
  })
})

describe('applyFilters', () => {
  it('combines query and tag', () => {
    expect(applyFilters([api, bug], { query: '修', tag: 'bug' })).toEqual([bug])
    expect(applyFilters([api, bug], { query: '修', tag: 'api' })).toEqual([])
  })

  it('tag filter alone', () => {
    expect(filterByTag([api, bug], 'api')).toEqual([api])
    expect(filterByTag([api, bug], null)).toHaveLength(2)
  })
})

describe('summarize', () => {
  const now = new Date(2026, 4, 6, 12, 0).getTime()

  it('counts today, this week and per-tag totals', () => {
    const list = [
      entry({
        id: 'a',
        text: 'x',
        tags: ['api'],
        createdAt: new Date(2026, 4, 6, 9, 0).getTime(),
      }),
      entry({
        id: 'b',
        text: 'y',
        tags: ['api', 'bug'],
        createdAt: new Date(2026, 4, 5, 9, 0).getTime(),
      }),
      entry({
        id: 'c',
        text: 'z',
        tags: [],
        createdAt: new Date(2026, 3, 20, 9, 0).getTime(),
      }),
    ]
    const s = summarize(list, now)
    expect(s.total).toBe(3)
    expect(s.today).toBe(1)
    expect(s.thisWeek).toBe(2)
    expect(s.activeDays).toBe(3)
    expect(s.tags[0]).toEqual({ tag: 'api', count: 2 })
  })

  it('handles an empty log', () => {
    expect(summarize([], now)).toEqual({
      total: 0,
      today: 0,
      thisWeek: 0,
      activeDays: 0,
      tags: [],
    })
  })
})

describe('toMarkdown', () => {
  it('groups by day and keeps tags', () => {
    const md = toMarkdown([api, bug])
    expect(md).toContain('# 工作记录')
    expect(md).toContain('## 2026-05-06')
    expect(md).toContain('10:00 修了登录的 bug #bug')
  })
})

describe('toFilteredMarkdown', () => {
  it('输出单一筛选的标题、说明和按天正文', () => {
    const md = toFilteredMarkdown([bug], { query: '登录', tag: null })
    expect(md).toBe([
      '# 工作记录（筛选结果）',
      '筛选：关键词 "登录" · 共 1 条',
      '',
      '## 2026-05-06',
      '',
      '- 10:00 修了登录的 bug #bug',
      '',
    ].join('\n'))
  })

  it('导出上周的筛选结果时，标题下方写明上周和命中数', () => {
    const md = toFilteredMarkdown([bug], { query: '', tag: null, dateRange: 'lastWeek' })
    expect(md.split('\n').slice(0, 2)).toEqual([
      '# 工作记录（筛选结果）',
      '筛选：上周 · 共 1 条',
    ])
  })

  it('导出昨天的筛选结果时，标题下方写明昨天和命中数', () => {
    const md = toFilteredMarkdown([bug], { query: '', tag: null, dateRange: 'yesterday' })
    expect(md.split('\n').slice(0, 2)).toEqual([
      '# 工作记录（筛选结果）',
      '筛选：昨天 · 共 1 条',
    ])
    expect(md.split('\n')[1]).toBe(formatSearchResultsMarkdown([bug], {
      query: '', tag: null, dateRange: 'yesterday',
    }).split('\n')[0])
  })

  it('导出最近 7 天的筛选结果时，标题下方写明最近 7 天和命中数', () => {
    const md = toFilteredMarkdown([bug], { query: '', tag: null, dateRange: 'recent7' })
    expect(md.split('\n').slice(0, 2)).toEqual([
      '# 工作记录（筛选结果）',
      '筛选：最近 7 天 · 共 1 条',
    ])
  })

  it.each([
    ['今年', 'thisYear'],
    ['去年', 'lastYear'],
  ] as const)('导出%s的筛选结果时，Markdown 和纯文本都写明时间范围和命中数', (label, dateRange) => {
    const filters: SearchFilters = { query: '', tag: null, dateRange }
    const description = `筛选：${label} · 共 1 条`
    expect(toFilteredMarkdown([bug], filters).split('\n')[1]).toBe(description)
    expect(toFilteredPlainText([bug], filters).split('\n')[0]).toBe(description)
  })

  it('自选日期的两种复制和导出都只列出命中记录，并注明起止日和条数', () => {
    const filters = { query: '', tag: null, customRange: { start: '2026-05-05', end: '2026-05-06' } }
    const outside = entry({ id: '3', text: '区间外', createdAt: new Date(2026, 4, 7).getTime() })
    const visible = applyFilters([bug, outside], filters)
    for (const format of [formatSearchResultsMarkdown, formatSearchResultsPlainText, toFilteredMarkdown, toFilteredPlainText]) {
      const text = format(visible, filters)
      expect(text).toContain('筛选：2026-05-05 ~ 2026-05-06 · 共 1 条')
      expect(text).toContain(bug.text)
      expect(text).not.toContain(outside.text)
    }
  })

  it('无效自选日期仍有明确的筛选说明', () => {
    const filters = { query: '', tag: null, customRange: { start: '2026-05-06', end: '' } }
    expect(describeSearchFilters(filters, 0)).toBe('筛选：自选日期（无效） · 共 0 条')
  })

  it('组合筛选说明沿用搜索结果的条件顺序和文字', () => {
    const filters: SearchFilters = {
      query: '调通',
      tag: 'api',
      tags: ['api', 'bug'],
      tagMatchMode: 'all',
      dateRange: 'thisWeek',
      dayKey: '2026-05-06',
      pinnedOnly: true,
    }
    const md = toFilteredMarkdown([api], filters)
    expect(md).toContain([
      '# 工作记录（筛选结果）',
      '筛选：关键词 "调通" · #api + #bug（满足全部） · 本周 · 2026-05-06 · 仅看置顶 · 共 1 条',
    ].join('\n'))
    expect(md.split('\n')[1]).toBe(formatSearchResultsMarkdown([api], filters).split('\n')[0])
    expect(md).toContain('- 10:00 调通 的鉴权 #api')
  })

  it('多标签满足任意时沿用筛选说明', () => {
    const md = toFilteredMarkdown([api], {
      query: '', tag: null, tags: ['api', 'bug'], tagMatchMode: 'any',
    })
    expect(md).toContain('筛选：#api / #bug（满足任意） · 共 1 条')
  })

  it('无标签筛选时输出无标签说明', () => {
    const md = toFilteredMarkdown([bug], { query: '', tag: null, untaggedOnly: true })
    expect(md).toContain('筛选：无标签 · 共 1 条')
  })

  it('多天正文与全部 Markdown 导出逐字一致', () => {
    const entries = [
      entry({ id: 'late', text: '晚记录', createdAt: new Date(2026, 4, 6, 17).getTime() }),
      entry({ id: 'early', text: '早记录', createdAt: new Date(2026, 4, 6, 9).getTime() }),
      entry({ id: 'previous-late', text: '前一天晚', createdAt: new Date(2026, 4, 5, 18).getTime() }),
      entry({ id: 'previous-early', text: '前一天早', createdAt: new Date(2026, 4, 5, 8).getTime() }),
    ]
    const all = toMarkdown(entries)
    const filtered = toFilteredMarkdown(entries, { query: '记录', tag: null })
    expect(filtered.slice(filtered.indexOf('## '))).toBe(all.slice(all.indexOf('## ')))
  })

  it('空筛选结果仍输出标题和零条说明', () => {
    expect(toFilteredMarkdown([], { query: '未命中', tag: null })).toBe([
      '# 工作记录（筛选结果）',
      '筛选：关键词 "未命中" · 共 0 条',
      '',
    ].join('\n'))
  })
})

describe('toPlainText and toFilteredPlainText', () => {
  it('全部记录沿用纯文本搜索结果格式并按天、时间倒序排列', () => {
    const entries = [
      entry({ id: 'early', text: '早记录', createdAt: new Date(2026, 4, 6, 9).getTime() }),
      entry({ id: 'previous', text: '前一天', createdAt: new Date(2026, 4, 5, 18).getTime() }),
      entry({
        id: 'late',
        text: '晚记录 #标签\n  第二行',
        tags: ['标签'],
        createdAt: new Date(2026, 4, 6, 17).getTime(),
      }),
    ]
    const original = entries.map((item) => item.id)
    expect(toPlainText(entries)).toBe(formatSearchResultsPlainText(entries))
    expect(toPlainText(entries)).toBe([
      '2026-05-06',
      '17:00 晚记录 #标签\n  第二行',
      '09:00 早记录', '',
      '2026-05-05',
      '18:00 前一天', '',
    ].join('\n'))
    expect(toPlainText(entries)).not.toMatch(/^##? /m)
    expect(toPlainText(entries)).not.toMatch(/^- /m)
    expect(entries.map((item) => item.id)).toEqual(original)
  })

  it('筛选导出保留筛选说明和多行正文原文', () => {
    const filters: SearchFilters = { query: '联调', tag: null }
    const entries = [entry({ id: 'filtered', text: '首行\r\n  第二行', createdAt: new Date(2026, 4, 6, 10).getTime() })]
    expect(toFilteredPlainText(entries, filters)).toBe(formatSearchResultsPlainText(entries, filters))
    expect(toFilteredPlainText(entries, filters)).toBe([
      '筛选：关键词 "联调" · 共 1 条', '',
      '2026-05-06',
      '10:00 首行\r\n  第二行', '',
    ].join('\n'))
  })

  it('空数组返回空字符串', () => {
    expect(toPlainText([])).toBe('')
    expect(toFilteredPlainText([], { query: '未命中', tag: null })).toBe('')
  })

  it('纯空白正文保留原空白和提示，筛选说明保留上月', () => {
    const filters: SearchFilters = { query: '', tag: null, dateRange: 'lastMonth' }
    expect(toFilteredPlainText([
      entry({ id: 'blank', text: '\r\n \t', createdAt: new Date(2026, 4, 6, 10).getTime() }),
    ], filters)).toBe([
      '筛选：上月 · 共 1 条', '',
      '2026-05-06',
      '10:00 \r\n \t（无正文）', '',
    ].join('\n'))
  })
})
