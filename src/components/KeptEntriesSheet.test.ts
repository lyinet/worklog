import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { Entry } from '../domain/types'
import { KeptEntriesSheet } from './KeptEntriesSheet'

const at = new Date(2026, 2, 1, 23, 5).getTime()
const first: Entry = { id: 'a', text: '进展\r\n  已同步', tags: [], createdAt: at, updatedAt: at }
const second = { ...first, id: 'b', text: '第二条' }

function render(keptEntryIds: string[], entries: Entry[], pendingId?: string) {
  return renderToStaticMarkup(createElement(KeptEntriesSheet, {
    keptEntryIds, entries, pendingId, onClose: vi.fn(), onJump: vi.fn(),
  }))
}

describe('KeptEntriesSheet', () => {
  it('按保留顺序展示本地日期时间、当前正文和跳转按钮', () => {
    const html = render(['b', 'a'], [first, { ...second, text: '刚修改' }])
    expect(html).toContain('aria-labelledby="kept-entries-title"')
    expect(html).toContain('保留的记录')
    expect(html).toContain('>关闭</button>')
    expect(html).toContain('2026-03-01 23:05')
    expect(html).toMatch(/刚修改.*跳转.*进展 已同步.*跳转/)
  })

  it('长正文截断并保留完整字符', () => {
    const html = render(['a'], [{ ...first, text: '字'.repeat(59) + '😄结尾' }])
    expect(html).toContain('😄…')
    expect(html).not.toContain('结尾')
  })

  it('已删除、标记待删除和仍在删除窗口内的记录均禁用跳转', () => {
    const html = render(['a', 'b', 'c', 'd'], [
      first, { ...second, deleteAfter: 0 }, { ...second, id: 'c' },
    ], 'c')
    expect(html.match(/<button[^>]* disabled=""[^>]*>已删除<\/button>/g)).toHaveLength(3)
    expect(html.match(/<li><button(?![^>]* disabled=)[^>]*>/g)).toHaveLength(1)
    expect(html.match(/>跳转</g)).toHaveLength(1)
    expect(html).not.toContain('第二条')
  })

  it('全部已删除时显示空状态，不显示无关记录或跳转', () => {
    const html = render(['b', 'c'], [first, second], 'b')
    expect(html).toContain('保留的记录均已删除')
    expect(html).not.toMatch(/进展|第二条|跳转/)
  })
})
