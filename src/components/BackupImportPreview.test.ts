import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { backupDiff } from '../domain/backupDiff'
import { toJSON } from '../domain/export'
import type { BackupDiff, Entry } from '../domain/types'
import { applyParsedBackup, previewBackup } from '../state/importBackup'
import type { UseEntries } from '../state/useEntries'
import type { ImportFeedback } from '../state/useImportUndo'
import type { SnippetStorage } from '../storage/snippets'
import { MemoryStore } from '../storage/types'
import { BackupImportPreview } from './BackupImportPreview'
import { BackupImportResult } from './BackupImportResult'
import { MenuSheet, nextImportResult } from './MenuSheet'

const local: Entry = { id: 'a', text: '旧内容', tags: [], createdAt: 1, updatedAt: 1 }
const newer = { ...local, text: '新内容', updatedAt: 2 }
const added = { ...local, id: 'b', text: '新增内容' }
const parsed = { entries: [newer, added], invalid: 0 }
const preview = { parsed, diff: backupDiff([local], parsed, null) }

function render(diff: BackupDiff, busy = false) {
  return renderToStaticMarkup(createElement(BackupImportPreview, {
    diff, busy, onCancel: vi.fn(), onConfirm: vi.fn(),
  }))
}

describe('BackupImportPreview', () => {
  it('标注预览对话框，展示四类数量、含义、样例和确认操作', () => {
    const html = render({ ...preview.diff, updated: 2, unchanged: 3, localOnly: 4, skipped: 3 })
    expect(html).toContain('aria-labelledby="backup-preview-title"')
    expect(html).toContain('closedby="closerequest"')
    expect(html).toContain('导入预览')
    expect(html).toMatch(/新增<.*本机没有.*?1 条<\/dd>/)
    expect(html).toMatch(/更新<.*修改时间更晚.*?2 条<\/dd>/)
    expect(html).toMatch(/无变化<.*较旧或时间相同.*?3 条<\/dd>/)
    expect(html).toMatch(/保留本地<.*原样保留.*?4 条<\/dd>/)
    expect(html).toContain('新增内容')
    expect(html).toContain('本机 · 旧内容')
    expect(html).toContain('备份 · 新内容')
    expect(html).toContain('>确认导入</button>')
    expect(html).toContain('>取消</button>')
    expect(html).not.toMatch(/坏条目|不会恢复|重复条目|常用片段/)
  })

  it('展示常用片段变化和跳过原因', () => {
    const snippets = { added: 2, updated: 3, unchanged: 4, skipped: 5, invalid: 1 }
    const html = render({ ...preview.diff, snippets })
    expect(html).toContain('常用片段')
    expect(html).toContain('确认时会重新核对本机记录和片段')
    expect(html).toContain('新增 2 · 更新 3 · 无变化 4')
    expect(html).toContain('跳过 5 条（重复或已满 30 条）')
    expect(html).toContain('无效片段 1 条，已忽略')
  })

  it('展示常用筛选变化和无效项', () => {
    const html = render({
      ...preview.diff,
      filterPresets: { added: 2, unchanged: 3, skipped: 4, invalid: 1 },
    })
    expect(html).toContain('常用筛选')
    expect(html).toContain('新增 2 · 无变化 3')
    expect(html).toContain('跳过 4 条（重复或已满 20 个）')
    expect(html).toContain('无效常用筛选 1 条，已忽略')
  })

  it('旧备份和非数组片段隐藏摘要，空数组显示零条变化', async () => {
    const store = new MemoryStore()
    const storage = { getItem: vi.fn(() => null), setItem: vi.fn() }
    async function renderBackup(snippets?: unknown) {
      const text = JSON.stringify({ version: 1, entries: [], snippets })
      const { diff } = await previewBackup(store, text, null, storage)
      return render(diff)
    }
    const legacy = await renderBackup()
    expect(legacy).not.toContain('常用片段')
    expect(await renderBackup({})).toBe(legacy)
    expect(storage.getItem).not.toHaveBeenCalled()

    const empty = await renderBackup([])
    expect(empty).toContain('常用片段')
    expect(empty).toContain('新增 0 · 更新 0 · 无变化 0')
    expect(empty).not.toMatch(/重复或已满|无效片段/)
    expect(storage.setItem).not.toHaveBeenCalled()
  })

  it('旧备份不读取筛选，空筛选数组显示零变化且不写入', async () => {
    const store = new MemoryStore()
    const storage = { getItem: vi.fn(() => null), setItem: vi.fn() }
    const old = await previewBackup(store, toJSON([]), null, undefined, storage)
    expect(old.diff).not.toHaveProperty('filterPresets')
    expect(render(old.diff)).not.toContain('常用筛选')
    expect(storage.getItem).not.toHaveBeenCalled()

    const empty = await previewBackup(store, toJSON([], undefined, []), null, undefined, storage)
    const html = render(empty.diff)
    expect(html).toContain('新增 0 · 无变化 0')
    expect(html).toContain('常用筛选')
    expect(storage.getItem).toHaveBeenCalledTimes(1)
    expect(storage.setItem).not.toHaveBeenCalled()
  })

  it('本机常用筛选读取失败时提示确认重试', async () => {
    const store = new MemoryStore()
    const storage = { getItem: vi.fn(() => { throw new Error('读取失败') }), setItem: vi.fn() }
    const { diff } = await previewBackup(
      store, JSON.stringify({ version: 1, entries: [], filterPresets: [] }), null, undefined, storage,
    )
    expect(render(diff)).toContain('无法读取本机常用筛选，确认时会重试')
  })

  it('本机片段读取失败时提示重试，保留记录预览', () => {
    const html = render({ ...preview.diff, snippets: null })
    expect(html).toContain('无法读取本机常用片段，确认时会重试')
    expect(html).toContain('新增内容')
    expect(html).toContain('>确认导入</button>')
  })

  it('单列坏条目、不会恢复和重复行，无写入时不展示样例', () => {
    const diff = backupDiff([local], { entries: [newer, newer], invalid: 2 }, local.id)
    const html = render(diff)
    expect(html).toContain('预计跳过 4 条')
    expect(html).toContain('坏条目 2 条')
    expect(html).toContain('不会恢复 1 条')
    expect(html).toContain('重复条目 1 条 · 备份内同一 ID 取最新一条，其余跳过')
    expect(html).not.toContain('样例')
  })

  it('仅置顶状态变化时，样例区分两个版本', () => {
    const pinned = { ...local, pinned: true, updatedAt: local.updatedAt + 1 }
    const html = render(backupDiff([local], { entries: [pinned], invalid: 0 }, null))
    expect(html).toContain('正文和置顶状态一起合并')
    expect(html).toContain('本机 · 旧内容')
    expect(html).toContain('备份 · 已置顶 · 旧内容')
  })

  it('正在导入时禁用原生关闭请求和两个按钮', () => {
    const html = render(preview.diff, true)
    expect(html).toContain('aria-busy="true"')
    expect(html).toContain('closedby="none"')
    expect(html.match(/<button[^>]*disabled/g)).toHaveLength(2)
    expect(html).toContain('导入中…')
  })
})

describe('导入结果与撤回', () => {
  const counts = { added: 1, updated: 0, skipped: 0 }
  const undo = { deadline: Date.now() + 12_000, added: [added], updated: [] }
  const feedback: ImportFeedback = { kind: 'imported', summary: { ...counts, undo }, busy: false }

  function menu(importFeedback: ImportFeedback) {
    return renderToStaticMarkup(createElement(MenuSheet, {
      open: true, entries: [], snippets: [], importFeedback, onUndoImport: vi.fn(),
      groups: [], onJumpToDay: vi.fn(), dayNotesUnsaved: false, onSaveDayNote: vi.fn(),
      onClearDayNote: vi.fn(), onUndoClearDayNote: vi.fn(),
      readDayNoteCopySource: vi.fn(), onCopyDayNote: vi.fn(),
      onViewKept: vi.fn(), onDismissImportResult: vi.fn(),
      onClose: vi.fn(), onClearAll: vi.fn(), onOpenStats: vi.fn(), onPreviewBackup: vi.fn(),
      onImportBackup: vi.fn(), onRenameTag: vi.fn(), onAddSnippet: vi.fn(),
      onUpdateSnippet: vi.fn(), onDeleteSnippet: vi.fn(), onRestoreSnippet: vi.fn(), onMoveSnippet: vi.fn(),
    }))
  }

  function bar(feedback: ImportFeedback) {
    return renderToStaticMarkup(createElement(BackupImportResult, {
      feedback, compact: true, onUndo: vi.fn(), onViewKept: vi.fn(), onDismiss: vi.fn(),
    }))
  }

  it('菜单和底部提示都提供撤回，有改动但窗口过期时只保留菜单统计', () => {
    expect(menu(feedback)).toContain('撤回本次导入')
    expect(bar(feedback)).toContain('撤回本次导入')
    const expired: ImportFeedback = { ...feedback, summary: counts }
    expect(menu(expired)).toContain('导入完成')
    expect(menu(expired)).not.toContain('撤回本次导入')
    expect(bar(expired)).toBe('')
  })

  it('没有任何改动时不显示撤回按钮和提示条', () => {
    const unchanged: ImportFeedback = { ...feedback, summary: { ...counts, added: 0 } }
    expect(menu(unchanged)).not.toContain('撤回本次导入')
    expect(bar(unchanged)).toBe('')
  })

  it('撤回中按钮禁用，完成后显示结果', () => {
    for (const renderResult of [menu, bar]) {
      expect(renderResult({ ...feedback, busy: true })).toMatch(/<button[^>]*disabled[^>]*>撤回中…/)
      const done = renderResult({ kind: 'result', message: '已撤回本次导入：移除 1 条、恢复 0 条', keptEntryIds: [] })
      expect(done).toContain('已撤回本次导入')
      expect(done).not.toContain('>撤回本次导入<')
      expect(done).not.toContain('查看保留')
      expect(done).not.toContain('关闭撤回结果')
    }
  })

  it('有保留记录时，菜单和底部提示都能查看或关闭结果', () => {
    for (const renderResult of [menu, bar]) {
      const html = renderResult({ kind: 'result', message: '1 条在导入后被修改过，已保留', keptEntryIds: ['a'] })
      expect(html).toContain('>查看保留</button>')
      expect(html).toContain('aria-label="关闭撤回结果"')
      expect(html).not.toContain('>撤回本次导入<')
    }
  })

  it('结果显示常用筛选新增数和保存失败', () => {
    const html = renderToStaticMarkup(createElement(BackupImportResult, {
      feedback: {
        kind: 'imported',
        summary: {
          ...counts,
          filterPresets: { added: 2, unchanged: 0, skipped: 0, invalid: 0, status: 'saved' },
        },
        busy: false,
      },
      compact: false, onUndo: vi.fn(), onViewKept: vi.fn(), onDismiss: vi.fn(),
    }))
    expect(html).toContain('常用筛选新增 2 个')
    expect(renderToStaticMarkup(createElement(BackupImportResult, {
      feedback: {
        kind: 'imported',
        summary: { ...counts, filterPresets: { status: 'failed' } },
        busy: false,
      },
      compact: false, onUndo: vi.fn(), onViewKept: vi.fn(), onDismiss: vi.fn(),
    }))).toContain('常用筛选保存失败，本机筛选未变')
  })

  it('旧备份结果省略筛选，已有等价预设时显示新增 0 个且不写入', async () => {
    const store = new MemoryStore()
    const preset = { id: 'p', name: '联调', filter: { query: '联调', tag: null } }
    const storage = { getItem: vi.fn(() => JSON.stringify([preset])), setItem: vi.fn() }
    async function importResult(text: string) {
      const { parsed } = await previewBackup(store, text, null, undefined, storage)
      const summary = await applyParsedBackup(store, parsed, null, undefined, storage)
      return renderToStaticMarkup(createElement(BackupImportResult, {
        feedback: { kind: 'imported', busy: false, summary },
        onUndo: vi.fn(), onViewKept: vi.fn(), onDismiss: vi.fn(),
      }))
    }
    expect(await importResult(toJSON([]))).not.toContain('常用筛选')
    expect(storage.getItem).not.toHaveBeenCalled()
    const html = await importResult(toJSON([], undefined, [preset]))
    expect(html).toContain('常用筛选新增 0 个')
    expect(html).not.toContain('撤回本次导入')
    expect(storage.setItem).not.toHaveBeenCalled()
  })
})

describe('菜单导入流程', () => {
  const at = Date.UTC(2025, 1, 1)
  const existing = { ...local, createdAt: at, updatedAt: at }
  const snippets = [{ id: 's', label: '站会', body: '进度', createdAt: 1, updatedAt: 2 }]

  function storageCallbacks(store: MemoryStore, storage: SnippetStorage) {
    return {
      onPreviewBackup: vi.fn<UseEntries['previewBackup']>((text) => previewBackup(store, text, null, storage)),
      onImportBackup: vi.fn<UseEntries['importBackup']>((data) => applyParsedBackup(store, data, null, storage)),
    }
  }

  function callbacks() {
    return {
      onPreviewBackup: vi.fn<UseEntries['previewBackup']>().mockResolvedValue(preview),
      onImportBackup: vi.fn<UseEntries['importBackup']>().mockResolvedValue({ added: 1, updated: 1, skipped: 0 }),
    }
  }

  it('选文件只预览，取消后不能再提交，同一文件可重新预览', async () => {
    const store = new MemoryStore()
    await store.put(existing)
    const before = structuredClone(await store.all())
    const storage = { getItem: () => null, setItem: vi.fn() }
    const actions = storageCallbacks(store, storage)
    const entries = [{ ...existing, text: '新版', updatedAt: at + 1 }, { ...existing, id: 'b' }]
    const file = { text: async () => JSON.stringify({ version: 1, entries, snippets }) }
    const first = await nextImportResult(null, file, actions)
    expect(first).toMatchObject({
      kind: 'preview', preview: { diff: { added: 1, updated: 1, snippets: { added: 1 } } },
    })
    const cancelled = await nextImportResult(first, 'cancel', actions)
    expect(cancelled).toBeNull()
    expect(await store.all()).toEqual(before)
    expect(await nextImportResult(cancelled, 'confirm', actions)).toBeNull()
    expect(await nextImportResult(cancelled, file, actions)).toEqual(first)
    expect(actions.onPreviewBackup).toHaveBeenCalledTimes(2)
    expect(actions.onImportBackup).not.toHaveBeenCalled()
    expect(storage.setItem).not.toHaveBeenCalled()
  })

  it('片段保存失败时菜单仍报告记录导入成功，失败只标在片段上', async () => {
    const store = new MemoryStore()
    const file = { text: async () => JSON.stringify({ version: 1, entries: [existing], snippets }) }
    const storage = {
      getItem: () => null,
      setItem: vi.fn(() => { throw new Error('配额超限') }),
    }
    const actions = storageCallbacks(store, storage)
    const first = await nextImportResult(null, file, actions)
    expect(await nextImportResult(first, 'confirm', actions)).toEqual({
      kind: 'ok', summary: {
        added: 1, updated: 0, skipped: 0, snippets: { status: 'failed' },
        undo: expect.objectContaining({ added: [existing], updated: [] }),
      },
    })
    expect(await store.all()).toEqual([existing])
    expect(storage.setItem).toHaveBeenCalledTimes(1)
  })

  it('确认传递同一个已解析对象，不再读取文件或解析', async () => {
    const actions = callbacks()
    const file = { text: vi.fn(async () => '备份内容') }
    const first = await nextImportResult(null, file, actions)
    const result = await nextImportResult(first, 'confirm', actions)
    expect(result).toEqual({ kind: 'ok', summary: { added: 1, updated: 1, skipped: 0 } })
    expect(file.text).toHaveBeenCalledTimes(1)
    expect(actions.onPreviewBackup).toHaveBeenCalledExactlyOnceWith('备份内容')
    expect(actions.onImportBackup).toHaveBeenCalledTimes(1)
    expect(actions.onImportBackup.mock.calls[0]?.[0]).toBe(parsed)
  })

  it('预览失败只返回原错误，不能提交', async () => {
    const actions = callbacks()
    actions.onPreviewBackup.mockRejectedValueOnce(new Error('JSON 解析失败'))
    const result = await nextImportResult(null, { text: async () => '{' }, actions)
    expect(result).toEqual({ kind: 'error', message: 'JSON 解析失败' })
    expect(await nextImportResult(result, 'confirm', actions)).toBe(result)
    expect(actions.onImportBackup).not.toHaveBeenCalled()
  })

  it('写入失败也返回错误提示', async () => {
    const actions = callbacks()
    actions.onImportBackup.mockRejectedValueOnce(new Error('写入失败'))
    const result = await nextImportResult({ kind: 'preview', preview }, 'confirm', actions)
    expect(result).toEqual({ kind: 'error', message: '写入失败' })
  })
})
