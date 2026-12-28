import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { toFilteredPlainText, toJSON, toPlainText } from '../domain/export'
import { EMPTY_FILTERS } from '../domain/search'
import { createSummary, summaryToPlainText } from '../domain/summary'
import type { Entry } from '../domain/types'
import {
  clearConfirmationText,
  jsonBackupDownload,
  jsonBackupFilename,
  markdownFilename,
  MenuSheet,
  plainTextDownload,
  plainTextFilename,
  summaryDownload,
} from './MenuSheet'

function renderMenu(filters = EMPTY_FILTERS, filtered: readonly Entry[] = [], entries: readonly Entry[] = []) {
  return renderToStaticMarkup(createElement(MenuSheet, {
    open: true, entries, filtered, filters, snippets: [], importFeedback: null, onUndoImport: vi.fn(),
    onViewKept: vi.fn(), onDismissImportResult: vi.fn(),
    onClose: vi.fn(), onClearAll: vi.fn(), onOpenStats: vi.fn(), onPreviewBackup: vi.fn(),
    onImportBackup: vi.fn(), onRenameTag: vi.fn(), onAddSnippet: vi.fn(),
    onUpdateSnippet: vi.fn(), onDeleteSnippet: vi.fn(), onMoveSnippet: vi.fn(),
  }))
}

it('菜单底部列出桌面快捷键', () => {
  const html = renderMenu()
  expect(html).toContain('桌面快捷键')
  expect(html).toContain('/ 或 Ctrl/Cmd + K 搜索')
  expect(html).toContain('n 新建记录')
  expect(html).toContain('Esc 关闭面板或搜索')
})

it('没有可见记录时禁用清空全部数据', () => {
  expect(renderMenu()).toMatch(/<button[^>]*disabled=""[^>]*>清空全部数据<\/button>/)
})

it('有记录时可清空全部数据，即使当前筛选没有命中', () => {
  const html = renderMenu({ ...EMPTY_FILTERS, query: '未命中' }, [], [
    { id: '1', text: '项目', tags: [], createdAt: 1, updatedAt: 1 },
  ])
  const button = html.match(/<button[^>]*>清空全部数据<\/button>/)?.[0]
  expect(button).toBeDefined()
  expect(button).not.toContain('disabled=""')
  expect(html).not.toContain('>全部清空</button>')
})

it('清空确认文案包含记录数和撤销期限', () => {
  const text = clearConfirmationText(7)
  expect(text).toBe('清空全部 7 条记录？清空后 12 秒内可撤销。')
  expect(text).not.toContain('不可恢复')
})

it('无筛选时显示全部记录的 Markdown 和纯文本导出按钮', () => {
  const html = renderMenu()
  expect(html).toContain('>导出 Markdown')
  expect(html).toContain('>导出纯文本')
  expect(html).not.toContain('当前筛选结果')
  expect(html).not.toContain('>全部记录<')
})

it('无筛选时 JSON 备份保持全部内容的单个按钮', () => {
  const html = renderMenu()
  expect(html).toContain('>导出 JSON 备份<span')
  expect(html).toContain('记录 · 常用片段 · 常用筛选')
  expect(html).not.toContain('导出当前筛选结果的 JSON 备份')
})

it('有筛选时先显示当前筛选结果和全部记录', () => {
  const html = renderMenu({ ...EMPTY_FILTERS, query: '项目' }, [{
    id: '1', text: '项目', tags: [], createdAt: 0, updatedAt: 0,
  }])
  expect(html).toContain('当前筛选结果（1 条）')
  expect(html).toContain('>全部记录<span')
  expect(html).not.toContain('>导出 Markdown')
})

it('仅看置顶等非关键词筛选也显示两个导出选项', () => {
  const html = renderMenu({ ...EMPTY_FILTERS, pinnedOnly: true }, [{
    id: '1', text: '置顶记录', tags: [], createdAt: 0, updatedAt: 0, pinned: true,
  }])
  expect(html).toContain('当前筛选结果（1 条）')
  expect(html).toContain('>全部记录<span')
  expect(html).toContain('导出当前筛选结果的 JSON 备份，共 1 条')
  expect(html).toContain('导出全部记录的 JSON 备份')
})

it('筛选结果为零时禁用当前筛选结果导出', () => {
  const html = renderMenu({ ...EMPTY_FILTERS, query: '未命中' })
  expect(html).toContain('当前筛选结果（0 条）')
  expect(html).toMatch(/<button[^>]*disabled=""[^>]*aria-label="当前筛选没有匹配记录，无法导出"/)
  expect(html).toMatch(/<button[^>]*disabled=""[^>]*aria-label="当前筛选没有匹配记录，无法导出纯文本"/)
  const allButton = html.match(/<button[^>]*>全部记录<span[\s\S]*?<\/button>/)?.[0]
  expect(allButton).toBeDefined()
  expect(allButton).not.toContain('disabled=""')
})

it('有筛选时提供纯文本导出的筛选结果和全部记录选项', () => {
  const html = renderMenu({ ...EMPTY_FILTERS, query: '项目' }, [
    { id: '1', text: '项目', tags: [], createdAt: 0, updatedAt: 0 },
  ])
  expect(html).toContain('>导出纯文本</p>')
  expect(html).toContain('导出当前筛选结果的纯文本，共 1 条')
  expect(html).toContain('导出全部记录的纯文本')
  const filteredPlainTextButton = html.match(/<button[^>]*aria-label="导出当前筛选结果的纯文本，共 1 条"[\s\S]*?<\/button>/)?.[0]
  expect(filteredPlainTextButton).toBeDefined()
  expect(filteredPlainTextButton).not.toContain('disabled=""')
})

it('有筛选时 JSON 备份提供当前结果和全部记录两个选项', () => {
  const html = renderMenu({ ...EMPTY_FILTERS, query: '项目' }, [
    { id: '1', text: '项目', tags: [], createdAt: 0, updatedAt: 0 },
  ])
  expect(html).toContain('>导出 JSON 备份</p>')
  expect(html).toContain('导出当前筛选结果的 JSON 备份，共 1 条')
  expect(html).toContain('当前筛选结果（1 条）')
  expect(html).toContain('仅记录，不含常用片段和筛选')
  expect(html).toContain('导出全部记录的 JSON 备份')
  expect(html).toContain('记录 · 常用片段 · 常用筛选')
})

it('筛选 JSON 备份为零条时禁用当前结果并保留全部记录选项', () => {
  const html = renderMenu({ ...EMPTY_FILTERS, query: '未命中' })
  expect(html).toMatch(/<button[^>]*disabled=""[^>]*aria-label="当前筛选没有匹配记录，无法导出 JSON 备份"/)
  const allJsonButton = html.match(/<button[^>]*aria-label="导出全部记录的 JSON 备份"[\s\S]*?<\/button>/)?.[0]
  expect(allJsonButton).toBeDefined()
  expect(allJsonButton).not.toContain('disabled=""')
})

it('Markdown 文件名按筛选状态区分并沿用本地分钟时间戳', () => {
  const date = new Date(2026, 0, 2, 3, 4)
  expect(markdownFilename(false, date)).toBe('工作记录-20260102-0304.md')
  expect(markdownFilename(true, date)).toBe('工作记录-筛选-20260102-0304.md')
})

it('JSON 文件名按筛选状态区分并沿用本地分钟时间戳', () => {
  const date = new Date(2026, 0, 2, 3, 4)
  expect(jsonBackupFilename(false, date)).toBe('worklog-20260102-0304.json')
  expect(jsonBackupFilename(true, date)).toBe('worklog-筛选-20260102-0304.json')
})

it('纯文本文件名按筛选状态区分并沿用本地分钟时间戳', () => {
  const date = new Date(2026, 0, 2, 3, 4)
  expect(plainTextFilename(false, date)).toBe('worklog-20260102-0304.txt')
  expect(plainTextFilename(true, date)).toBe('worklog-筛选-20260102-0304.txt')
})

it('周报下载按格式设置文件名和 MIME，保留原文和本地分钟时间戳', () => {
  const date = new Date(2026, 0, 2, 3, 4)
  const plain = '工作周报\n这段时间没有记录。\n'
  const markdown = '# 工作周报\n\n这段时间没有记录。\n'
  expect(summaryDownload('plain', plain, date)).toEqual({
    filename: '工作周报-20260102-0304.txt',
    content: plain,
    mime: 'text/plain',
  })
  expect(summaryDownload('markdown', markdown, date)).toEqual({
    filename: '工作周报-20260102-0304.md',
    content: markdown,
    mime: 'text/markdown',
  })
})

it('下载周报纯文本保留多行原文与标签，不添加 Markdown 标题和列表前缀', () => {
  const createdAt = new Date(2026, 0, 31, 9, 5).getTime()
  const text = '完成联调 #开发\n  补充回归测试 #测试'
  const summary = createSummary([
    { id: 'both', text, tags: ['开发', '测试'], createdAt, updatedAt: createdAt },
  ], { start: '2026-01-26', end: '2026-02-01' })
  const plain = summaryToPlainText(summary)
  const file = summaryDownload('plain', plain, new Date(2026, 0, 31, 23, 59))

  expect(file.filename).toBe('工作周报-20260131-2359.txt')
  expect(file.content).toBe(plain)
  expect(file.content).toContain(text)
  expect(file.content).toContain('\n#开发\n')
  expect(file.content).toContain('\n#测试\n')
  expect(file.content).not.toMatch(/^(?:#{1,6}|-) /m)
})

it('月初下载空周报保留纯文本内容并按本地分钟命名', () => {
  const summary = createSummary([], { start: '2026-01-26', end: '2026-02-01' })
  const plain = summaryToPlainText(summary)
  const file = summaryDownload('plain', plain, new Date(2026, 1, 1, 0, 5))

  expect(file).toEqual({
    filename: '工作周报-20260201-0005.txt',
    content: plain,
    mime: 'text/plain',
  })
  expect(file.content).toContain('这段时间没有记录。')
})

it('纯文本下载按选择返回对应内容和文件名', () => {
  const date = new Date(2026, 0, 2, 3, 4)
  const entries: Entry[] = [
    { id: 'all-1', text: '全部一', tags: [], createdAt: 1, updatedAt: 1 },
    { id: 'filtered-1', text: '筛选一', tags: [], createdAt: 2, updatedAt: 2 },
  ]
  const filtered = entries.slice(1)
  const filters = { ...EMPTY_FILTERS, query: '筛选' }

  const all = plainTextDownload(false, { entries, filtered, filters, date })
  expect(all.filename).toBe('worklog-20260102-0304.txt')
  expect(all.content).toBe(toPlainText(entries))
  expect(all.content).not.toContain('筛选：')

  const selected = plainTextDownload(true, { entries, filtered, filters, date })
  expect(selected.filename).toBe('worklog-筛选-20260102-0304.txt')
  expect(selected.content).toBe(toFilteredPlainText(filtered, filters))
  expect(selected.content).toContain('筛选：关键词 "筛选" · 共 1 条')
})

it('JSON 下载纯函数按选择返回对应内容和文件名', () => {
  const date = new Date(2026, 0, 2, 3, 4)
  const entries: Entry[] = [
    { id: 'all-1', text: '全部一', tags: [], createdAt: 1, updatedAt: 1 },
    { id: 'all-2', text: '筛选二', tags: ['api'], createdAt: 2, updatedAt: 2 },
  ]
  const filtered = entries.slice(1)
  const snippets = [{ id: 's', label: '片段', body: '常用片段', createdAt: 1, updatedAt: 1 }]
  const filterPresets = [{ id: 'p', name: '接口', filter: { ...EMPTY_FILTERS, query: 'api' } }]

  vi.useFakeTimers({ now: date })
  try {
    const all = jsonBackupDownload(false, { entries, filtered, snippets, filterPresets, date })
    expect(all.filename).toBe('worklog-20260102-0304.json')
    expect(all.content).toBe(toJSON(entries, snippets, filterPresets))

    const selected = jsonBackupDownload(true, { entries, filtered, snippets, filterPresets, date })
    expect(selected.filename).toBe('worklog-筛选-20260102-0304.json')
    expect(selected.content).toBe(toJSON(filtered))
    expect(JSON.parse(selected.content)).not.toHaveProperty('snippets')
    expect(JSON.parse(selected.content)).not.toHaveProperty('filterPresets')
  } finally {
    vi.useRealTimers()
  }
})
