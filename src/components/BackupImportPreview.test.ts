import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { backupDiff } from '../domain/backupDiff'
import type { BackupDiff, Entry } from '../domain/types'
import { applyParsedBackup, previewBackup } from '../state/importBackup'
import type { UseEntries } from '../state/useEntries'
import { MemoryStore } from '../storage/types'
import { BackupImportPreview } from './BackupImportPreview'
import { nextImportResult } from './MenuSheet'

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
    expect(html).not.toMatch(/坏条目|不会恢复|重复条目/)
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

describe('菜单导入流程', () => {
  function callbacks() {
    return {
      onPreviewBackup: vi.fn<UseEntries['previewBackup']>().mockResolvedValue(preview),
      onImportBackup: vi.fn<UseEntries['importBackup']>().mockResolvedValue({ added: 1, updated: 1, skipped: 0 }),
    }
  }

  it('选文件只预览，取消后不能再提交，同一文件可重新预览', async () => {
    const store = new MemoryStore()
    const at = Date.UTC(2025, 1, 1)
    const existing = { ...local, createdAt: at, updatedAt: at }
    await store.put(existing)
    const before = structuredClone(await store.all())
    const actions = {
      onPreviewBackup: vi.fn<UseEntries['previewBackup']>((text) => previewBackup(store, text, null)),
      onImportBackup: vi.fn<UseEntries['importBackup']>((data) => applyParsedBackup(store, data, null)),
    }
    const entries = [{ ...existing, text: '新版', updatedAt: at + 1 }, { ...existing, id: 'b' }]
    const file = { text: async () => JSON.stringify({ version: 1, entries }) }
    const first = await nextImportResult(null, file, actions)
    expect(first).toMatchObject({ kind: 'preview', preview: { diff: { added: 1, updated: 1 } } })
    const cancelled = await nextImportResult(first, 'cancel', actions)
    expect(cancelled).toBeNull()
    expect(await store.all()).toEqual(before)
    expect(await nextImportResult(cancelled, 'confirm', actions)).toBeNull()
    expect(await nextImportResult(cancelled, file, actions)).toEqual(first)
    expect(actions.onPreviewBackup).toHaveBeenCalledTimes(2)
    expect(actions.onImportBackup).not.toHaveBeenCalled()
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
