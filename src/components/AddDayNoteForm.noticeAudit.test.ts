import { createElement, type ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { AddDayNoteForm } from './AddDayNoteForm'

function form(changes: Partial<ComponentProps<typeof AddDayNoteForm>>) {
  return renderToStaticMarkup(createElement(AddDayNoteForm, {
    dayKey: '2026-03-04', draft: '画了一棵树', existing: null, error: null,
    changeDate: vi.fn(), changeDraft: vi.fn(), cancel: vi.fn(), save: vi.fn(), replace: vi.fn(),
    ...changes,
  }))
}

describe('备注表单内的提示', () => {
  it('新增校验原因与日期、备注同处表单内', () => {
    const html = form({ draft: '', error: '请输入备注。' })
    expect(html).toContain('aria-label="新增备注"')
    expect(html).toContain('value="2026-03-04"')
    expect(html).toContain('aria-label="备注内容"')
    expect(html).toMatch(/<p role="alert"[^>]*>请输入备注。<\/p>/)
  })

  it('目标备注删除后保留来源、日期和草稿，允许重新保存', () => {
    const html = form({ sourceDay: '2026-03-03', error: '目标备注已删除，请重新保存。' })
    expect(html).toContain('来自 2026-03-03 的备注')
    expect(html).toContain('value="2026-03-04"')
    expect(html).toContain('画了一棵树</textarea>')
    expect(html).toMatch(/<p role="alert"[^>]*>目标备注已删除，请重新保存。<\/p>/)
    expect(html).toContain('>保存</button>')
    expect(html).not.toContain('>替换</button>')
  })

  it('重新确认时冲突提示直接展示当前目标备注', () => {
    const html = form({
      sourceDay: '2026-03-03', error: '目标备注已更新，请重新确认。', existing: '画了一座桥',
    })
    expect(html).toContain('value="2026-03-04"')
    expect(html).toMatch(/<p role="alert"[^>]*>目标备注已更新，请重新确认。<\/p>/)
    expect(html).toMatch(/<div role="alert"[^>]*><p[^>]*>这一天已有备注<\/p><p[^>]*>画了一座桥<\/p>/)
    expect(html).toContain('>替换</button>')
  })
})
