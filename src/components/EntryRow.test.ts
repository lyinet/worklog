import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { Entry } from '../domain/types'
import type { EditDraft, EditDraftStorage } from '../storage/editDraft'
import * as clipboard from './clipboard'
import { EntryRow, clearEditDraftForEntry, entryCopyContent, persistEntryEditDraft } from './EntryRow'
import { EntryRowActions } from './EntryRowActions'

const now = new Date(2026, 2, 4, 12).getTime()

function entry(text: string): Entry {
  return { id: 'entry-1', text, tags: [], createdAt: now, updatedAt: now, pinned: false }
}

function render(text: string, highlightQuery = '', selectionMode = false, restoredEdit?: EditDraft) {
  return renderToStaticMarkup(createElement(EntryRow, {
    entry: entry(text),
    rankedTags: [],
    onUpdate: vi.fn(),
    onTogglePin: vi.fn(),
    onDuplicate: vi.fn(),
    onSaveAsSnippet: vi.fn(),
    onDelete: vi.fn(),
    onTagClick: vi.fn(),
    highlightQuery,
    selectionMode,
    restoredEdit,
    onToggleSelect: vi.fn(),
  }))
}

describe('EntryRow 展示模式', () => {
  function actions(busy = false) {
    return renderToStaticMarkup(createElement(EntryRowActions, {
      pinned: true, busy, onTogglePin: vi.fn(), onEdit: vi.fn(), onCopy: vi.fn(),
      onDuplicate: vi.fn(), onSaveAsSnippet: vi.fn(), onDelete: vi.fn(),
    }))
  }

  it('收起时隐藏，展开后分别提供复制文字和复制为新记录', () => {
    expect(render('完成联调')).not.toContain('复制为新记录')
    const html = actions()
    expect(html).toContain('>复制</button>')
    expect(html).toContain('>复制纯文本</button>')
    expect(html).toContain('>复制定位</button>')
    expect(html).toMatch(/<button[^>]*aria-label="复制为新记录"[^>]*>复制为新记录<\/button>/)
  })

  it('复制纯文本和原有复制都保留行内标签、换行和首尾空白', () => {
    const text = '  联调 #api\r\n\n第二行 #测试\t  '
    const original = entry(text)
    expect(entryCopyContent(original, 'plain')).toEqual({ text, message: '已复制纯文本' })
    expect(entryCopyContent(original, 'original')).toEqual({ text, message: '已复制' })
  })

  it('复制定位只包含记录锚点', () => {
    expect(entryCopyContent(entry('完成联调'), 'location')).toEqual({
      text: '#entry-entry-1', message: '已复制定位',
    })
  })

  it.each([
    ['original', true, '已复制'],
    ['plain', true, '已复制纯文本'],
    ['location', true, '已复制定位'],
    ['plain', false, '复制失败，请重试'],
    ['location', false, '复制失败，请重试'],
  ] as const)('菜单收起后仍显示 %s 的复制反馈（成功 %s）', (kind, ok, expected) => {
    const { message } = entryCopyContent(entry('完成联调'), kind)
    const hook = vi.spyOn(clipboard, 'useCopyFeedback').mockReturnValue({
      copy: vi.fn(), feedback: { key: message, ok },
    })
    try {
      const html = render('完成联调')
      expect(html).toContain('aria-expanded="false"')
      expect(html).not.toContain('复制为新记录')
      expect(html).toMatch(new RegExp(`<p role="status"[^>]*>${expected}</p>`))
    } finally {
      hook.mockRestore()
    }
  })

  it('写入中禁用复制为新记录', () => {
    expect(actions(true)).toMatch(/<button[^>]*disabled[^>]*>复制为新记录<\/button>/)
  })

  it('只有展开后才显示存为常用片段，写入中禁用，多选时隐藏', () => {
    expect(render('检查')).not.toContain('存为常用片段')
    expect(actions()).toMatch(/<button[^>]*aria-haspopup="dialog"[^>]*>存为常用片段<\/button>/)
    expect(actions(true)).toMatch(/<button[^>]*disabled[^>]*>存为常用片段<\/button>/)
    expect(render('检查', '', true)).not.toContain('存为常用片段')
  })
})

describe('EntryRow 关键词高亮', () => {
  it('正文有关键词时渲染 mark，关键词为空时不渲染', () => {
    expect(render('完成联调', '联调')).toContain('<mark')
    expect(render('完成联调')).not.toContain('<mark')
    expect(render('完成联调', '  \t  ')).not.toContain('<mark')
  })
})

describe('EntryRow 多选模式', () => {
  it('显示原生复选框并隐藏行内操作', () => {
    const html = render('完成联调 #api', '', true)
    expect(html).toContain('type="checkbox"')
    expect(html).toContain('选择记录')
    expect(html).not.toContain('复制为新记录')
    expect(html).not.toContain('操作')
  })
})

function draftStorage(): EditDraftStorage {
  const values = new Map<string, string>()
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  }
}

describe('编辑草稿同步', () => {
  const original = entry('已保存\r\n正文')

  it('只改时间的草稿恢复后自动展开并显示草稿的本地时间', () => {
    const draft = { entryId: original.id, text: '已保存\n正文', createdAt: new Date(2026, 2, 3, 23, 5).getTime() }
    const html = render(original.text, '', false, draft)
    expect(html).toContain('已恢复未保存的修改')
    expect(html).toContain(`>${draft.text}</textarea>`)
    expect(html).toMatch(/<input[^>]*type="datetime-local"[^>]*value="2026-03-03T23:05"/)
    expect(html).toContain('重置为原时间')
  })

  it('只改时间会存草稿，正文和时间都复原时才清除', () => {
    const storage = draftStorage()
    const text = '已保存\n正文'
    const createdAt = original.createdAt - 60_000
    persistEntryEditDraft(original, text, storage, createdAt)
    expect(JSON.parse(storage.getItem('worklog.editDraft.v1')!)).toStrictEqual({
      entryId: original.id, text, createdAt,
    })

    persistEntryEditDraft(original, '修改', storage, original.createdAt)
    expect(JSON.parse(storage.getItem('worklog.editDraft.v1')!)).toStrictEqual({
      entryId: original.id, text: '修改',
    })
    persistEntryEditDraft(original, text, storage, original.createdAt)
    expect(storage.getItem('worklog.editDraft.v1')).toBeNull()
  })

  it('编辑文本不同于已保存正文时保存原文草稿', () => {
    const storage = draftStorage()

    persistEntryEditDraft(original, '  新修改\n第二行  ', storage)

    expect(JSON.parse(storage.getItem('worklog.editDraft.v1')!)).toEqual({
      entryId: original.id, text: '  新修改\n第二行  ',
    })
  })

  it('改回归一化后的已保存正文时只清除本记录草稿', () => {
    const storage = draftStorage()
    persistEntryEditDraft(original, '新修改', storage)

    persistEntryEditDraft(original, '已保存\n正文', storage)

    expect(storage.getItem('worklog.editDraft.v1')).toBeNull()
  })

  it('清除或保存成功时不会误删另一条记录的草稿', () => {
    const storage = draftStorage()
    persistEntryEditDraft(original, '新修改', storage)

    expect(clearEditDraftForEntry('other', storage)).toBe(false)
    expect(JSON.parse(storage.getItem('worklog.editDraft.v1')!)).toEqual({
      entryId: original.id, text: '新修改',
    })
    expect(clearEditDraftForEntry(original.id, storage)).toBe(true)
    expect(storage.getItem('worklog.editDraft.v1')).toBeNull()
  })
})
