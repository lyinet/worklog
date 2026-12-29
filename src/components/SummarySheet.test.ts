import { createElement, useState, type ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import * as summary from '../domain/summary'
import type { Entry } from '../domain/types'
import * as clipboard from './clipboard'
import { useDayNotesList } from './DayNotesList'
import { noteExportControls } from './noteExport.testUtils'
import { SummarySheet } from './SummarySheet'

function summaryEntries(): Entry[] {
  const createdAt = Date.now()
  return [
    { id: 'both', text: '完成联调', tags: ['work', 'ops'], createdAt, updatedAt: createdAt },
    { id: 'work', text: '补充测试', tags: ['work'], createdAt: createdAt - 60_000, updatedAt: createdAt - 60_000 },
  ]
}

function renderSummarySheet(props: Partial<ComponentProps<typeof SummarySheet>> = {}) {
  return renderToStaticMarkup(createElement(SummarySheet, {
    entries: summaryEntries(),
    dayNotes: [],
    onClose: () => {},
    onDownload: () => {},
    ...props,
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

  it('预览展示可折行的 Markdown 原文，复制和下载的两种格式都传入每日备注', () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(new Date(2026, 10, 14, 12).getTime())
    const markdown = vi.spyOn(summary, 'summaryToMarkdown')
    const plain = vi.spyOn(summary, 'summaryToPlainText')
    try {
      const entries = summaryEntries()
      const notes = [{ day: '2026-11-14', text: '版本\n发布', updatedAt: 1 }]
      const report = summary.createSummary(entries, summary.summaryRange('thisWeek'))
      const props = { entries, dayNotes: notes }
      const closed = renderSummarySheet(props)
      expect(closed).toContain('预览 Markdown')
      expect(closed).not.toContain('备注：版本 发布')

      const html = renderSummarySheet({ ...props, initialPreviewOpen: true })
      const preview = html.match(/<pre\b[^>]*id="summary-preview"[^>]*>(.*?)<\/pre>/s)?.[1]

      expect(html).toContain('收起预览')
      expect(markdown).toHaveBeenLastCalledWith(report, notes, { preserveLineBreaks: false })
      expect(plain).toHaveBeenLastCalledWith(report, notes, { preserveLineBreaks: false })
      expect(preview).toBe(markdown.mock.results.at(-1)?.value)
      expect(preview).toContain('### 11月14日 周六\n\n备注：版本 发布\n\n- 11:59 补充测试')
      expect(plain.mock.results.at(-1)?.value).toContain('11月14日 周六\n备注：版本 发布\n11:59 补充测试')
      expect(html).toMatch(/<pre\b[^>]*whitespace-pre-wrap break-words/)
    } finally {
      markdown.mockRestore()
      plain.mockRestore()
      clock.mockRestore()
    }
  })

  it('周报开关独占一行，预览与复制、下载同步，和总览独立，重新打开恢复单行', () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(new Date(2026, 10, 14, 12).getTime())
    const copy = vi.fn()
    const feedback = vi.spyOn(clipboard, 'useCopyFeedback').mockReturnValue({ copy, feedback: null })
    const entries = summaryEntries()
    const dayNotes = [{ day: '2026-11-14', text: '发布\r\n验收\n\n回归', updatedAt: 1 }]
    const onDownload = vi.fn()
    const props = { entries, dayNotes, initialPreviewOpen: true, onClose: vi.fn(), onDownload }
    const overviewDownload = vi.fn()
    function Probe() {
      const [step, setStep] = useState(0)
      const overview = useDayNotesList({
        dayNotes, groups: [], onSaveDayNote: vi.fn(), onClearDayNote: vi.fn(), onUndoClearDayNote: vi.fn(),
        readDayNoteCopySource: vi.fn(), onCopyDayNote: vi.fn(),
        onDownload: overviewDownload,
        onClose: vi.fn(), onCloseAll: vi.fn(), onJumpToDay: vi.fn(),
      })
      const view = SummarySheet(props)
      const { option, click } = noteExportControls(view)
      if (step === 0) {
        expect(option?.checked).toBe(false)
        option!.onChange(true)
        setStep(1)
      } else if (step === 1) {
        expect(overview.preserveLineBreaks).toBe(false)
        overview.setPreserveLineBreaks(true)
        setStep(2)
      } else if (step === 2) {
        overview.exportActions[0]!.download()
        overview.setSeparateByNote(true)
        setStep(3)
      } else {
        expect(option?.checked).toBe(true)
        for (const label of ['复制 Markdown', '复制纯文本', '下载 Markdown', '下载纯文本']) click(label)
        overview.exportActions[0]!.download()
        click('关闭周报')
      }
      return view
    }
    try {
      const html = renderToStaticMarkup(createElement(Probe))
      expect(html).toMatch(/<label[^>]*min-h-11 min-w-0 flex-wrap[^>]*><span[^>]*>周报备注<\/span><input[^>]*checked=""[^>]*>保留换行<\/label><div class="grid grid-cols-2/)
      const preview = html.match(/<pre\b[^>]*id="summary-preview"[^>]*>(.*?)<\/pre>/s)?.[1]
      const [markdown, plain] = copy.mock.calls.map(([text]) => text)
      expect(preview).toBe(markdown)
      expect(markdown).toContain('备注：发布\n验收\n\n回归\n\n- 11:59 补充测试')
      expect(plain).toContain('备注：发布\n验收\n\n回归\n11:59 补充测试')
      expect(onDownload.mock.calls).toEqual([[markdown, 'markdown'], [plain, 'plain']])
      expect(overviewDownload.mock.calls[0]?.[0]).toContain('发布\n  验收\n  \n  回归')
      expect(overviewDownload.mock.calls[1]).toEqual(['# 每日备注\n\n2026-11-14\n发布\n验收\n\n回归\n', 'markdown'])
      expect(props.onClose).toHaveBeenCalledOnce()
      const reopened = renderSummarySheet(props)
      expect(reopened).not.toMatch(/<input[^>]*type="checkbox"[^>]*checked=/)
      expect(reopened).toContain('备注：发布 验收 回归\n\n- 11:59 补充测试')
    } finally {
      feedback.mockRestore()
      clock.mockRestore()
    }
  })

  it('带备注的复制反馈只显示在对应格式的按钮上，备注变化后不沿用旧反馈', () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(new Date(2026, 10, 14, 12).getTime())
    const feedback = vi.spyOn(clipboard, 'useCopyFeedback')
    try {
      const entries = summaryEntries()
      const dayNotes = [{ day: '2026-11-14', text: '版本发布', updatedAt: 1 }]
      const report = summary.createSummary(entries, summary.summaryRange('thisWeek'))
      function renderFeedback(key: string, ok: boolean) {
        feedback.mockReturnValueOnce({ copy: async () => {}, feedback: { key, ok } })
        return renderSummarySheet({ entries, dayNotes })
      }

      const success = renderFeedback(summary.summaryToMarkdown(report, dayNotes), true)
      expect(success).toContain('>已复制</button>')
      expect(success).toContain('>复制纯文本</button>')
      const failure = renderFeedback(summary.summaryToPlainText(report, dayNotes), false)
      expect(failure).toContain('>复制 Markdown</button>')
      expect(failure).toContain('>复制失败，请重试</button>')
      const stale = renderFeedback(summary.summaryToPlainText(report), true)
      expect(stale).not.toMatch(/已复制|复制失败/)
    } finally {
      feedback.mockRestore()
      clock.mockRestore()
    }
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
    const html = renderSummarySheet({ entries: [] })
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
    const html = renderSummarySheet({ initialSelectedTags: ['work', 'ops'] })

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
    const html = renderSummarySheet({ initialSelectedTags: ['work'], initialTagMatchMode: 'all' })

    expect(html).not.toContain('多标签匹配方式')
    expect(html).toMatch(/<button[^>]*aria-pressed="false"[^>]*>.*?全部<\/span>/)
    expect(html).toContain('筛选 #work')
    expect(html).not.toContain('筛选 #work / #ops')
  })

  it('两个标签可以初始为满足全部', () => {
    const html = renderSummarySheet({ initialSelectedTags: ['work', 'ops'], initialTagMatchMode: 'all' })

    expect(html).toMatch(/<button[^>]*aria-pressed="false"[^>]*>满足任意<\/button>/)
    expect(html).toMatch(/<button[^>]*aria-pressed="true"[^>]*>满足全部<\/button>/)
    expect(html).toContain('筛选 #work + #ops（满足全部）')
  })

  it('初始标签中当前范围不存在的标签会被忽略，全部 chip 仍存在', () => {
    const html = renderSummarySheet({ initialSelectedTags: ['work', 'missing'] })

    expect(html).toContain('全部')
    expect(html).toMatch(/<button[^>]*aria-pressed="true"[^>]*>.*?#work<\/span>/)
    expect(html).not.toContain('#missing')
    expect(html).not.toContain('多标签匹配方式')
  })
})
