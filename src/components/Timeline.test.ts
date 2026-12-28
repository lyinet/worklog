import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { groupByDay } from '../domain/grouping'
import * as clipboard from './clipboard'
import { Timeline } from './Timeline'

function renderHeadings(days: number[]) {
  const entries = days.map((day) => {
    const createdAt = new Date(2026, 11, day, 10).getTime()
    return { id: String(day), text: '联调', tags: [], createdAt, updatedAt: createdAt }
  })
  const html = renderToStaticMarkup(createElement(Timeline, {
    groups: groupByDay(entries, new Date(2026, 11, 28, 12).getTime()),
    rankedTags: [],
    onUpdate: vi.fn(),
    onTogglePin: vi.fn(),
    onDuplicate: vi.fn(),
    onDelete: vi.fn(),
    onTagClick: vi.fn(),
    onTryRecord: vi.fn(),
  }))
  return html.match(/<h2\b[^>]*>[\s\S]*?<\/h2>/g) ?? []
}

function copyButtons(heading: string) {
  const buttons = heading.matchAll(/<button\b[^>]*aria-label="([^"]+)"[^>]*>([\s\S]*?)<\/button>/g)
  return Array.from(buttons, ([, label, content]) => [label, content?.replace(/<[^>]+>/g, '')])
}

describe('时间线按天复制', () => {
  afterEach(() => { vi.restoreAllMocks() })

  it('今天的两个按钮使用完整日期作为可访问名称，初始不显示复制反馈', () => {
    const headings = renderHeadings([28])
    expect(headings).toHaveLength(1)
    expect(copyButtons(headings[0] ?? '')).toEqual([
      ['复制 12月28日 周一 的记录', '复制'],
      ['复制 12月28日 周一 的记录为纯文本', '复制纯文本'],
    ])
    expect(headings[0]).not.toMatch(/已复制|复制失败/)
  })

  it('多个分组的每个标题都有对应日期的两种复制按钮', () => {
    const headings = renderHeadings([20, 28])
    expect(headings.map(copyButtons)).toEqual([
      [['复制 12月28日 周一 的记录', '复制'], ['复制 12月28日 周一 的记录为纯文本', '复制纯文本']],
      [['复制 12月20日 周日 的记录', '复制'], ['复制 12月20日 周日 的记录为纯文本', '复制纯文本']],
    ])
  })

  it('窄屏下主日期允许收缩并截断，给复制按钮留出空间', () => {
    const [heading] = renderHeadings([20])
    const classes = heading?.match(/<span class="([^"]+)">12月20日 周日<\/span>/)?.[1]?.split(' ')
    expect(classes).toContain('truncate')
    expect(classes).not.toContain('shrink-0')
  })

  it.each([
    ['2026-12-28', true, '已复制', '复制纯文本'],
    ['2026-12-28:plain', true, '复制', '已复制纯文本'],
    ['2026-12-28', false, '复制失败', '复制纯文本'],
    ['2026-12-28:plain', false, '复制', '复制失败'],
  ] as const)('仅对应日期和格式的按钮显示反馈（%s，成功 %s）', (key, ok, markdown, plain) => {
    vi.spyOn(clipboard, 'useCopyFeedback').mockReturnValueOnce({ copy: vi.fn(), feedback: { key, ok } })
    const headings = renderHeadings([28, 20])
    expect(headings.map((heading) => copyButtons(heading).map(([, text]) => text))).toEqual([
      [markdown, plain],
      ['复制', '复制纯文本'],
    ])
  })
})
