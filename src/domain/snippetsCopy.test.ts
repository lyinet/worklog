import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  addSnippet, MAX_SNIPPET_LABEL_LENGTH, snippetCopyDraft, snippetLabel, type Snippet,
} from './snippets'

const source = Object.freeze({
  id: 'source', label: '检查清单', body: '检查  材料\n\n  记录结果\r\n整理', createdAt: 1, updatedAt: 2,
})

describe('生成片段副本', () => {
  it('只生成名称和原样的多行正文，不修改来源', () => {
    const draft = snippetCopyDraft(source)
    expect(draft).toEqual({ label: '检查清单（副本）', body: '检查  材料\n\n  记录结果\r\n整理' })
    draft.body = '修改后的正文'
    expect(source.body).toBe('检查  材料\n\n  记录结果\r\n整理')
  })

  it.each([44, 45, 48])('原名称有 %i 个字时为完整后缀预留四个位置', (length) => {
    const label = '甲'.repeat(44) + '乙'.repeat(length - 44)
    const draft = snippetCopyDraft({ ...source, label })
    expect(draft.label).toBe('甲'.repeat(44) + '（副本）')
    expect(draft.label).toHaveLength(MAX_SNIPPET_LABEL_LENGTH)
    expect(snippetLabel(source.body, label)).toBe(label)
  })

  describe.each(['标准分段', '无分段器'])('%s', (mode) => {
    afterEach(() => vi.unstubAllGlobals())

    it.each([
      ['代理对', '🌱'],
      ['零宽连接符', '👩‍💻'],
      ['肤色修饰符', '👍🏽'],
      ['国旗', '🇨🇦'],
      ['组合附加符', 'e\u0301'],
    ])('%s 恰好放下时完整保留，跨界时整体舍去', (_, symbol) => {
      if (mode === '无分段器') vi.stubGlobal('Intl', { Segmenter: undefined })
      const exact = '甲'.repeat(44 - symbol.length) + symbol
      expect(snippetCopyDraft({ ...source, label: exact + '末' }).label).toBe(exact + '（副本）')
      for (let remaining = 1; remaining < symbol.length; remaining++) {
        const prefix = '甲'.repeat(44 - remaining)
        const draft = snippetCopyDraft({ ...source, label: prefix + symbol })
        expect(draft.label).toBe(prefix + '（副本）')
        expect(draft.label.length).toBeLessThanOrEqual(MAX_SNIPPET_LABEL_LENGTH)
      }

      // 普通名称仍只为省略号留一位，自动取名和手动输入使用相同的截断规则。
      const fits = '甲'.repeat(47 - symbol.length) + symbol
      const prefix = '甲'.repeat(48 - symbol.length)
      expect(snippetLabel(fits + '末尾\n下一行')).toBe(fits + '…')
      expect(snippetLabel(source.body, prefix + symbol + '末')).toBe(prefix + '…')
    })
  })
})

describe('提交片段副本', () => {
  it.each(['原样', '首尾空白'])('%s 提交时仍拒绝重复正文', (mode) => {
    const draft = snippetCopyDraft(source)
    if (mode === '首尾空白') draft.body = ' \n' + draft.body + '\t '
    expect(addSnippet([source], draft)).toEqual({
      ok: false, error: 'duplicate-body', snippets: [source],
    })
  })

  it('修改正文后用新 id 和时间追加到末尾，保留原片段和顺序', () => {
    const other = { ...source, id: 'other', body: '其他内容' }
    const list = Object.freeze([source, other])
    const draft = { ...snippetCopyDraft(source), body: '新清单\n整理' }
    const result = addSnippet(list, draft, { now: 8, makeId: () => 'copy' })
    const copy = { ...draft, id: 'copy', createdAt: 8, updatedAt: 8 }
    expect(result).toEqual({ ok: true, snippets: [source, other, copy], snippet: copy })
    expect(result.snippets[0]).toBe(source)
  })

  it('第 30 个副本可追加，再次修改为不同正文也不能超额', () => {
    const others: Snippet[] = Array.from({ length: 28 }, (_, i) => ({
      ...source, id: String(i), body: '项目' + i,
    }))
    const draft = snippetCopyDraft(source)
    const last = addSnippet([source, ...others], { ...draft, body: '新内容' })
    expect(last.ok).toBe(true)
    expect(last.snippets).toHaveLength(30)
    expect(addSnippet(last.snippets, { ...draft, body: '另一条' })).toEqual({
      ok: false, error: 'limit-reached', snippets: last.snippets,
    })
  })
})
