import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { EMPTY_FILTERS } from '../domain/search'
import type { Entry } from '../domain/types'
import { clearConfirmationText, markdownFilename, MenuSheet } from './MenuSheet'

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

it('无筛选时只显示全部记录的 Markdown 导出按钮', () => {
  const html = renderMenu()
  expect(html).toContain('>导出 Markdown')
  expect(html).not.toContain('当前筛选结果')
  expect(html).not.toContain('>全部记录<')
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
})

it('筛选结果为零时禁用当前筛选结果导出', () => {
  const html = renderMenu({ ...EMPTY_FILTERS, query: '未命中' })
  expect(html).toContain('当前筛选结果（0 条）')
  expect(html).toMatch(/<button[^>]*disabled=""[^>]*aria-label="当前筛选没有匹配记录，无法导出"/)
  const allButton = html.match(/<button[^>]*>全部记录<span[\s\S]*?<\/button>/)?.[0]
  expect(allButton).toBeDefined()
  expect(allButton).not.toContain('disabled=""')
})

it('Markdown 文件名按筛选状态区分并沿用本地分钟时间戳', () => {
  const date = new Date(2026, 0, 2, 3, 4)
  expect(markdownFilename(false, date)).toBe('工作记录-20260102-0304.md')
  expect(markdownFilename(true, date)).toBe('工作记录-筛选-20260102-0304.md')
})
