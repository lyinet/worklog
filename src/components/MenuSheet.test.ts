import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { MenuSheet } from './MenuSheet'

it('菜单底部列出桌面快捷键', () => {
  const html = renderToStaticMarkup(createElement(MenuSheet, {
    open: true, entries: [], snippets: [], importFeedback: null, onUndoImport: vi.fn(),
    onViewKept: vi.fn(), onDismissImportResult: vi.fn(),
    onClose: vi.fn(), onClearAll: vi.fn(), onOpenStats: vi.fn(), onPreviewBackup: vi.fn(),
    onImportBackup: vi.fn(), onRenameTag: vi.fn(), onAddSnippet: vi.fn(),
    onUpdateSnippet: vi.fn(), onDeleteSnippet: vi.fn(), onMoveSnippet: vi.fn(),
  }))
  expect(html).toContain('桌面快捷键')
  expect(html).toContain('/ 或 Ctrl/Cmd + K 搜索')
  expect(html).toContain('n 新建记录')
  expect(html).toContain('Esc 关闭面板或搜索')
})
