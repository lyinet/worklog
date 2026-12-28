import { describe, expect, it } from 'vitest'
import type { Entry } from './types'
import { applyFilters, filterByTag, matchesQuery, type SearchFilters } from './search'
import { summarize } from './stats'
import { groupByDay } from './grouping'
import { dayKey } from './time'
import {
  groupByTag,
  toFilteredMarkdown,
  toFilteredMarkdownByTag,
  toFilteredPlainText,
  toFilteredPlainTextByTag,
  toMarkdown,
  toMarkdownByTag,
  toPlainText,
  toPlainTextByTag,
} from './export'
import {
  dayToMarkdown, dayToPlainText, describeSearchFilters, formatSearchResultsMarkdown, formatSearchResultsPlainText,
} from './summary'

function entry(partial: Partial<Entry> & Pick<Entry, 'id' | 'text'>): Entry {
  const at = partial.createdAt ?? new Date(2026, 4, 6, 10, 0).getTime()
  return { tags: [], createdAt: at, updatedAt: at, ...partial }
}

const api = entry({ id: '1', text: '调通 #api 的鉴权', tags: ['api'] })
const bug = entry({ id: '2', text: '修了登录的 bug', tags: ['bug'] })

describe('全部记录按天导出备注', () => {
  const before = entry({ id: 'before', text: '交班', createdAt: new Date(2026, 4, 5, 23, 59).getTime() })
  const after = entry({ id: 'after', text: '接班', createdAt: new Date(2026, 4, 6, 0, 0).getTime() })
  const later = entry({ id: 'later', text: '归档', createdAt: new Date(2026, 4, 6, 8, 10).getTime() })
  const entries = [before, later, after]
  const notes = [
    { day: '2026-05-05', text: '夜班  交接', updatedAt: 1 },
    { day: '2026-05-06', text: '  早班\n巡检  \r\n\r\n\t核对\r签收\u2028复盘\u2029收尾  ', updatedAt: 2 },
  ]
  const noteOnlyDay = [{ day: '2026-05-05', text: '接班\r\n确认  \r\n\u2029', updatedAt: 1 }]
  const preserve = { preserveLineBreaks: true }

  it('省略选项或显式关闭时，合并连续换行，两个文件逐字沿用原格式', () => {
    const markdown = [
      '# 工作记录', '', '## 2026-05-06', '',
      '备注：  早班 巡检   \t核对 签收 复盘 收尾  ', '',
      '- 00:00 接班', '- 08:10 归档', '',
      '## 2026-05-05', '', '备注：夜班  交接', '', '- 23:59 交班', '',
    ].join('\n')
    const plain = [
      '2026-05-06', '备注：  早班 巡检   \t核对 签收 复盘 收尾  ',
      '08:10 归档', '00:00 接班', '',
      '2026-05-05', '备注：夜班  交接', '23:59 交班', '',
    ].join('\n')
    expect(toMarkdown(entries, notes)).toBe(markdown)
    expect(toMarkdown(entries, notes, { preserveLineBreaks: false })).toBe(markdown)
    expect(toPlainText(entries, notes)).toBe(plain)
    expect(toPlainText(entries, notes, { preserveLineBreaks: false })).toBe(plain)
  })

  it('跨本地午夜时各自匹配备注，保留混合换行、空行和行首尾空白，只有 Markdown 在记录前留空行', () => {
    const paragraph = '备注：  早班\n巡检  \n\n\t核对\n签收\n复盘\n收尾  '
    expect(toMarkdown(entries, notes, preserve)).toBe([
      '# 工作记录', '', '## 2026-05-06', '', paragraph, '',
      '- 00:00 接班', '- 08:10 归档', '',
      '## 2026-05-05', '', '备注：夜班  交接', '', '- 23:59 交班', '',
    ].join('\n'))
    expect(toPlainText(entries, notes, preserve)).toBe([
      '2026-05-06', paragraph, '08:10 归档', '00:00 接班', '',
      '2026-05-05', '备注：夜班  交接', '23:59 交班', '',
    ].join('\n'))
  })

  it('无备注的日期不补段落，只有备注的日期不加入全部记录', () => {
    for (const options of [undefined, { preserveLineBreaks: false }, preserve]) {
      expect(toMarkdown([after], noteOnlyDay, options)).toBe('# 工作记录\n\n## 2026-05-06\n\n- 00:00 接班\n')
      expect(toPlainText([after], noteOnlyDay, options)).toBe('2026-05-06\n00:00 接班\n')
      expect(toMarkdown([], notes, options)).toBe('# 工作记录\n')
      expect(toPlainText([], notes, options)).toBe('')
    }
  })

  it('筛选结果最后一天只有备注时，Markdown 保留末行空格并只留一个换行，纯文本保留原有换行', () => {
    const filters = { query: '接班', tag: null }
    const heading = '筛选：关键词 "接班" · 共 1 条\n\n'
    expect(toFilteredMarkdown([after], filters, noteOnlyDay, preserve)).toBe(
      '# 工作记录（筛选结果）\n' + heading +
      '## 2026-05-06\n\n- 00:00 接班\n\n## 2026-05-05\n\n备注：接班\n确认  \n',
    )
    expect(toFilteredPlainText([after], filters, noteOnlyDay, preserve)).toBe(
      heading + '2026-05-06\n00:00 接班\n\n2026-05-05\n备注：接班\n确认  \n\n\n',
    )
  })
})

describe('每日备注的复制与文件导出', () => {
  const previous = entry({ id: '3', text: '准备', createdAt: new Date(2026, 4, 5, 18).getTime() })
  const notes = [
    { day: '2026-05-06', text: '出差\r\n版本发布', updatedAt: 1 },
    { day: '2026-05-05', text: '行前会', updatedAt: 2 },
    { day: '2026-05-04', text: '无记录的备注', updatedAt: 3 },
  ]

  it('日报两种格式把单行备注放在标题和升序记录之间，没备注时逐字不变', () => {
    const late = entry({ id: '4', text: '晚', createdAt: new Date(2026, 4, 6, 20).getTime() })
    const group = groupByDay([late, bug])[0]!
    const title = '工作日报 · 5月6日 周三\n\n'
    const md = '- 10:00 修了登录的 bug\n- 20:00 晚\n'
    const plain = '10:00 修了登录的 bug\n20:00 晚\n'
    expect(dayToMarkdown(group)).toBe('# ' + title + md)
    expect(dayToPlainText(group)).toBe(title + plain)
    expect(dayToMarkdown(group, notes[0])).toBe('# ' + title + '备注：出差 版本发布\n\n' + md)
    expect(dayToPlainText(group, notes[0])).toBe(title + '备注：出差 版本发布\n\n' + plain)
    expect(dayToMarkdown(group, notes[1])).toBe(dayToMarkdown(group))
  })

  it('按天的 Markdown 和纯文本仅导出结果中出现的日期，搜索结果复制不变', () => {
    const all = [previous, bug]
    const filters = { query: '登录', tag: null }
    const md = '## 2026-05-06\n\n备注：出差 版本发布\n\n- 10:00 修了登录的 bug #bug\n'
    const plain = '2026-05-06\n备注：出差 版本发布\n10:00 修了登录的 bug\n'
    expect(toMarkdown(all, notes)).toBe('# 工作记录\n\n' + md + '\n## 2026-05-05\n\n备注：行前会\n\n- 18:00 准备\n')
    expect(toPlainText(all, notes)).toBe(plain + '\n2026-05-05\n备注：行前会\n18:00 准备\n')
    expect(toFilteredMarkdown([bug], filters, notes)).toBe('# 工作记录（筛选结果）\n筛选：关键词 "登录" · 共 1 条\n\n' + md)
    expect(toFilteredPlainText([bug], filters, notes)).toBe('筛选：关键词 "登录" · 共 1 条\n\n' + plain)
    expect(toFilteredPlainText([], filters, notes)).toBe('')
    expect(toFilteredMarkdown([], filters, notes)).not.toContain('备注：')
    expect(formatSearchResultsPlainText(all)).not.toContain('备注：')
    expect(formatSearchResultsMarkdown(all)).not.toContain('备注：')
  })

  it('跨 UTC 午夜时按本地 dayKey 匹配，不使用 UTC 日期', () => {
    // 在纽约为 12 月 28 日 21:00，在 UTC 为 12 月 29 日 02:00。
    const createdAt = Date.UTC(2026, 11, 29, 2)
    const local = new Date(createdAt)
    const day = local.getDate() === 28 ? '2026-12-28' : '2026-12-29'
    const note = { day, text: '本地日', updatedAt: createdAt }
    const other = { ...note, day: local.getDate() === 28 ? '2026-12-29' : '2026-12-28', text: '隔日' }
    const list = [entry({ id: 'n', text: '跨日', createdAt })]
    const group = groupByDay(list)[0]!
    expect(dayKey(createdAt)).toBe(day)
    expect(group.key).toBe(day)
    expect(dayToPlainText(group, note)).toContain('备注：本地日')
    expect(toMarkdown(list, [note, other])).toContain('## ' + day + '\n\n备注：本地日\n')
    expect(toPlainText(list, [note, other])).not.toContain('隔日')
  })
})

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

  it('全部和筛选 Markdown 保持日期倒序、天内正序以及原有空行', () => {
    const entries = [
      entry({ id: 'late', text: '晚记录', createdAt: new Date(2026, 4, 6, 17).getTime() }),
      entry({ id: 'early', text: '早记录', createdAt: new Date(2026, 4, 6, 9).getTime() }),
      entry({ id: 'previous-late', text: '前一天晚', createdAt: new Date(2026, 4, 5, 18).getTime() }),
      entry({ id: 'previous-early', text: '前一天早', createdAt: new Date(2026, 4, 5, 8).getTime() }),
    ]
    const body = [
      '## 2026-05-06', '',
      '- 09:00 早记录',
      '- 17:00 晚记录', '',
      '## 2026-05-05', '',
      '- 08:00 前一天早',
      '- 18:00 前一天晚', '',
    ].join('\n')
    expect(toMarkdown(entries)).toBe('# 工作记录\n\n' + body)
    expect(toFilteredMarkdown(entries, { query: '记录', tag: null })).toBe(
      '# 工作记录（筛选结果）\n筛选：关键词 "记录" · 共 4 条\n\n' + body,
    )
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

describe('按标签导出', () => {
  const shared = entry({
    id: 'shared', text: '项目 #移动 联调 #api', tags: ['移动', 'api', '移动'],
    createdAt: new Date(2026, 2, 7, 23, 55).getTime(),
  })
  const later = entry({
    id: 'later', text: '项目回归 #移动', tags: ['移动'],
    createdAt: new Date(2026, 2, 8, 0, 5).getTime(),
  })
  const note = entry({
    id: 'note', text: '交接\r\n  第二行',
    createdAt: new Date(2026, 2, 8, 3, 10).getTime(),
  })

  it('筛选说明为空时 Markdown 回退到条数，纯文本不加说明或空行', () => {
    const filters = { query: '  ', excludeQuery: '\t', tag: null }
    expect(describeSearchFilters(filters, 1)).toBeNull()
    const heading = '# 工作记录（筛选结果）\n筛选：共 1 条\n\n'
    expect(toFilteredMarkdown([api], filters)).toBe(
      heading + '## 2026-05-06\n\n- 10:00 调通 的鉴权 #api\n',
    )
    expect(toFilteredMarkdownByTag([api], filters)).toBe(
      heading + '## #api\n\n- 2026-05-06 10:00 调通 的鉴权 #api\n',
    )
    expect(toFilteredPlainText([api], filters)).toBe(toPlainText([api]))
    expect(toFilteredPlainTextByTag([api], filters)).toBe(toPlainTextByTag([api]))
    for (const format of [toFilteredMarkdown, toFilteredMarkdownByTag]) {
      expect(format([], filters)).toBe('# 工作记录（筛选结果）\n筛选：共 0 条\n')
    }
  })

  it('备份中的大小写和重复标签只计一次，分节不改原记录或按天导出', () => {
    const restored = entry({
      id: 'restored', text: '更新 #API #Web', tags: ['API', ' api ', 'Web', 'web'],
    })
    const empty = entry({ id: 'empty', text: '待办', tags: ['  '] })
    expect(groupByTag([restored, api, empty])).toEqual([
      { tag: 'api', entries: [api, restored] },
      { tag: 'web', entries: [restored] },
      { tag: null, entries: [empty] },
    ])
    expect(toMarkdownByTag([restored])).toBe([
      '# 工作记录', '',
      '## #api', '', '- 2026-05-06 10:00 更新 #api #web', '',
      '## #web', '', '- 2026-05-06 10:00 更新 #api #web', '',
    ].join('\n'))
    expect(toPlainTextByTag([restored])).toContain('#api\n2026-05-06 10:00 更新 #API #Web\n')
    expect(restored.tags).toEqual(['API', ' api ', 'Web', 'web'])
    expect(toMarkdown([restored])).toBe('# 工作记录\n\n## 2026-05-06\n\n- 10:00 更新 #API # api  #Web #web\n')
  })

  it('同数标签按普通字符串顺序排列，数字不转数值，中文不按拼音', () => {
    const mixed = entry({
      id: 'mixed', text: '整理', tags: ['阿', 'api', '中', '2', '10', 'z'],
    })
    expect(groupByTag([mixed, note]).map((group) => group.tag)).toEqual([
      '10', '2', 'api', 'z', '中', '阿', null,
    ])
  })

  it('按条数降序、同数按标签字符串升序，同一时刻按 id 升序，无标签最多也排最后', () => {
    const a = entry({ id: 'a', text: '一 #项目', tags: ['项目'] })
    const b = entry({ id: 'b', text: '二 #项目 #ä #z', tags: ['项目', 'ä', 'z', 'z'] })
    const c = entry({ id: 'c', text: '三' })
    const d = entry({ id: 'd', text: '四' })
    const entries = [d, b, c, a, note]
    expect(groupByTag(entries)).toEqual([
      { tag: '项目', entries: [a, b] },
      { tag: 'z', entries: [b] },
      { tag: 'ä', entries: [b] },
      { tag: null, entries: [note, c, d] },
    ])
    expect(entries).toEqual([d, b, c, a, note])
    expect(b.tags).toEqual(['项目', 'ä', 'z', 'z'])
  })

  it('Markdown 每个标签各列一次，跨本地午夜从早到晚，正文和标签沿用按天写法', () => {
    expect(toMarkdownByTag([later, note, shared])).toBe([
      '# 工作记录', '',
      '## #移动', '',
      '- 2026-03-07 23:55 项目 联调 #移动 #api',
      '- 2026-03-08 00:05 项目回归 #移动', '',
      '## #api', '',
      '- 2026-03-07 23:55 项目 联调 #移动 #api', '',
      '## 无标签', '',
      '- 2026-03-08 03:10 交接\r\n 第二行', '',
    ].join('\n'))
  })

  it('纯文本保留原文、行内标签和缩进，日期跟随每条记录，不添加 Markdown 符号', () => {
    const plain = toPlainTextByTag([later, note, shared])
    expect(plain).toBe([
      '#移动',
      '2026-03-07 23:55 项目 #移动 联调 #api',
      '2026-03-08 00:05 项目回归 #移动', '',
      '#api',
      '2026-03-07 23:55 项目 #移动 联调 #api', '',
      '无标签',
      '2026-03-08 03:10 交接\r\n  第二行', '',
    ].join('\n'))
    expect(plain).not.toMatch(/^(?:#{1,6}|-) /m)
  })

  it('纯文本沿用空正文提示，Markdown 仅有标签时沿用原文回退', () => {
    const blank = entry({ id: 'blank', text: '\r\n \t' })
    expect(toPlainTextByTag([blank])).toBe('无标签\n2026-05-06 10:00 \r\n \t（无正文）\n')
    const tagOnly = entry({ id: 'tag', text: '#API', tags: ['api'] })
    expect(toMarkdownByTag([tagOnly])).toBe('# 工作记录\n\n## #api\n\n- 2026-05-06 10:00 #API #api\n')
  })

  it('正文中间的空行、换行和缩进沿用各自的按天格式，末尾换行一致', () => {
    const multiline = entry({ id: 'multi', text: '第一段\r\n\r\n  第二段\n\t续行' })
    const day = toPlainText([multiline])
    const tag = toPlainTextByTag([multiline])
    expect(day).toBe('2026-05-06\n10:00 第一段\r\n\r\n  第二段\n\t续行\n')
    expect(tag).toBe('无标签\n2026-05-06 ' + day.slice('2026-05-06\n'.length))
    const body = '第一段\r\n\r\n 第二段\n\t续行\n'
    expect(toMarkdown([multiline])).toBe('# 工作记录\n\n## 2026-05-06\n\n- 10:00 ' + body)
    expect(toMarkdownByTag([multiline])).toBe('# 工作记录\n\n## 无标签\n\n- 2026-05-06 10:00 ' + body)
  })

  it('小节末条正文带换行时，节间仍只空一行，文件末尾只换行一次', () => {
    const tagged = entry({ id: 'tagged', text: '完成 #api\r\n\r\n', tags: ['api'] })
    const untagged = entry({ id: 'untagged', text: '第一行\n  第二行\n' })
    expect(toPlainText([untagged])).toBe('2026-05-06\n10:00 第一行\n  第二行\n\n')
    expect(toPlainTextByTag([tagged, untagged])).toBe([
      '#api',
      '2026-05-06 10:00 完成 #api', '',
      '无标签',
      '2026-05-06 10:00 第一行\n  第二行', '',
    ].join('\n'))
  })

  it('筛选只导出传入的子集，沿用自选日期和排除关键词说明，多标签记录只计一条', () => {
    const filters: SearchFilters = {
      query: '项目', excludeQuery: '回归', tag: '移动',
      customRange: { start: '2026-03-07', end: '2026-03-08' },
    }
    const outside = entry({
      id: 'outside', text: '项目计划 #移动', tags: ['移动'], createdAt: new Date(2026, 2, 6, 23, 59).getTime(),
    })
    const filtered = applyFilters([outside, shared, later, note], filters)
    const description = '筛选：关键词 "项目" · 排除：回归 · #移动 · 2026-03-07 ~ 2026-03-08 · 共 1 条'
    expect(toFilteredMarkdown(filtered, filters).split('\n')[1]).toBe(description)
    expect(toFilteredPlainText(filtered, filters).split('\n')[0]).toBe(description)
    const markdown = toFilteredMarkdownByTag(filtered, filters)
    const plain = toFilteredPlainTextByTag(filtered, filters)
    expect(markdown).toBe(toMarkdownByTag([shared]).replace('# 工作记录', '# 工作记录（筛选结果）\n' + description))
    expect(plain).toBe(description + '\n\n' + toPlainTextByTag([shared]))
    expect(markdown).not.toContain('无标签')
    expect(plain).not.toContain('无标签')
  })

  it('空输入与按天一致，Markdown 保留标题和筛选说明，纯文本为空', () => {
    const filters = { query: '未命中', tag: null }
    expect(groupByTag([])).toEqual([])
    for (const format of [toMarkdown, toMarkdownByTag]) {
      expect(format([])).toBe('# 工作记录\n')
    }
    for (const format of [toFilteredMarkdown, toFilteredMarkdownByTag]) {
      expect(format([], filters)).toBe('# 工作记录（筛选结果）\n筛选：关键词 "未命中" · 共 0 条\n')
    }
    expect(toPlainTextByTag([])).toBe('')
    expect(toFilteredPlainTextByTag([], filters)).toBe('')
  })
})
