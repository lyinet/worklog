import { describe, expect, it } from 'vitest'
import { moveSnippet, snippetBodyPreview, snippetPreviewLine, type Snippet } from './snippets'

const outline: Snippet = {
  id: 'a', label: '提纲', body: '  整理\n  要点  ', createdAt: 1, updatedAt: 1,
}
const review: Snippet = {
  id: 'b', label: '复查', body: '核对清单', createdAt: 2, updatedAt: 2,
}
const snippets: readonly Snippet[] = [outline, review]

describe('snippetPreviewLine', () => {
  it('显示焦点片段的名称和合并空白后的正文', () => {
    expect(snippetPreviewLine(snippets, outline.id, null, false)).toBe('提纲（整理 要点）')
  })

  it('焦点优先于最近插入的片段', () => {
    expect(snippetPreviewLine(snippets, review.id, outline.id, false)).toBe('复查（核对清单）')
  })

  it('没有焦点时显示最近插入的片段', () => {
    expect(snippetPreviewLine(snippets, null, review.id, false)).toBe('复查（核对清单）')
  })

  it('连续插入不同片段时以最后传入的插入 id 为准', () => {
    expect(snippetPreviewLine(snippets, null, outline.id, false)).toBe('提纲（整理 要点）')
    expect(snippetPreviewLine(snippets, null, review.id, false)).toBe('复查（核对清单）')
  })

  it('没有焦点和插入记录时不显示', () => {
    expect(snippetPreviewLine(snippets, null, null, false)).toBeNull()
  })

  it('已删除的片段不能作为焦点或最近插入的预览', () => {
    expect(snippetPreviewLine([review], outline.id, null, false)).toBeNull()
    expect(snippetPreviewLine([review], null, outline.id, false)).toBeNull()
  })

  it('焦点片段被删除后回退到仍存在的最近插入片段', () => {
    expect(snippetPreviewLine([review], outline.id, review.id, false)).toBe('复查（核对清单）')
  })

  it('焦点和插入片段都被删除时不显示其他片段', () => {
    const other = { ...review, id: 'c', label: '归档', body: '整理目录' }
    expect(snippetPreviewLine([other], outline.id, review.id, false)).toBeNull()
    expect(snippetPreviewLine([], outline.id, review.id, false)).toBeNull()
  })

  it('按原 id 显示编辑后的名称和正文', () => {
    const edited = { ...outline, label: '摘要', body: '归纳\n结论', updatedAt: 3 }
    expect(snippetPreviewLine([edited], null, outline.id, false)).toBe('摘要（归纳 结论）')
  })

  it('焦点片段重命名后显示新名称和原正文', () => {
    const renamed = { ...outline, label: '大纲' }
    expect(snippetPreviewLine([renamed, review], outline.id, review.id, false)).toBe('大纲（整理 要点）')
  })

  it('只改正文时保留名称并显示新正文', () => {
    const edited = { ...review, body: '检查\n 标点' }
    expect(snippetPreviewLine([outline, edited], null, review.id, false)).toBe('复查（检查 标点）')
  })

  it('调整顺序后焦点和插入记录仍按 id 匹配', () => {
    const moved = moveSnippet(snippets, outline.id, 'down')
    expect(moved).toEqual([review, outline])
    expect(snippetPreviewLine(moved, outline.id, review.id, false)).toBe('提纲（整理 要点）')
    expect(snippetPreviewLine(moved, null, review.id, false)).toBe('复查（核对清单）')
  })

  it('同名片段按 id 区分正文', () => {
    const sameName = [outline, { ...review, label: outline.label }]
    expect(snippetPreviewLine(sameName, review.id, outline.id, false)).toBe('提纲（核对清单）')
    expect(snippetPreviewLine(sameName, null, outline.id, false)).toBe('提纲（整理 要点）')
  })

  it('正文全为空白时只显示名称', () => {
    const blank = { ...outline, body: ' \n\t ' }
    expect(snippetPreviewLine([blank], blank.id, null, false)).toBe('提纲')
  })

  it('原样返回名称和正文里的特殊字符，交给渲染层转义', () => {
    const special = { ...outline, label: `<题>&"甲"'乙'`, body: `<段>&"丙"'丁'` }
    expect(snippetPreviewLine([special], special.id, null, false))
      .toBe(`<题>&"甲"'乙'（<段>&"丙"'丁'）`)
  })

  it('长正文与按钮使用相同的截断结果，含省略号不超过 40 个 UTF-16 单位', () => {
    const long = { ...outline, body: '整理📚'.repeat(16) }
    const preview = snippetBodyPreview(long.body)
    expect(preview.endsWith('…')).toBe(true)
    expect(preview.length).toBeLessThanOrEqual(40)
    expect(snippetPreviewLine([long], null, long.id, false)).toBe(`提纲（${preview}）`)
  })

  it('输入为空时忽略最近插入记录，仍显示焦点片段', () => {
    expect(snippetPreviewLine(snippets, null, review.id, true)).toBeNull()
    expect(snippetPreviewLine(snippets, outline.id, review.id, true)).toBe('提纲（整理 要点）')
  })

  it('不修改传入的数组和片段对象', () => {
    const frozen = Object.freeze(snippets.map((snippet) => Object.freeze({ ...snippet })))
    expect(snippetPreviewLine(frozen, outline.id, review.id, false)).toBe('提纲（整理 要点）')
    expect(snippetPreviewLine(frozen, null, review.id, false)).toBe('复查（核对清单）')
    expect(frozen).toEqual(snippets)
  })
})
