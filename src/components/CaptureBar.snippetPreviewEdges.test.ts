import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  addSnippet,
  deleteSnippet,
  filterSnippets,
  mergeSnippets,
  moveSnippet,
  parseSnippets,
  restoreSnippet,
  serializeSnippets,
  snippetCopyDraft,
  snippetPreviewLine,
  undoSnippetEdit,
  updateSnippet,
  type Snippet,
} from '../domain/snippets'
import { CaptureBar, useCaptureDraft } from './CaptureBar'
import { SnippetPreviewLine } from './SnippetPreviewLine'

const outline: Snippet = { id: 'a', label: '提纲', body: '整理要点', createdAt: 1, updatedAt: 1 }
const review: Snippet = { id: 'b', label: '复查', body: '核对段落', createdAt: 2, updatedAt: 2 }
const snippets = [outline, review]

function renderCapture(list: readonly Snippet[]) {
  return renderToStaticMarkup(createElement(CaptureBar, {
    rankedTags: [], inputRef: { current: null }, onAdd: async () => null, snippets: list,
  }))
}

function expectPreview(
  list: readonly Snippet[], focused: string | null, inserted: string | null,
  expected: string, title: string, empty = false,
) {
  const text = snippetPreviewLine(list, focused, inserted, empty)
  expect(text).toBe(expected)
  const line = renderToStaticMarkup(createElement(SnippetPreviewLine, { text }))
  expect(line).toContain(`>${expected}</p>`)
  const buttons = renderCapture(list).match(/<button\b[^>]*>/gu)
  const chip = buttons?.find((button) => button.includes(`aria-label="插入片段：${expected}"`))
  expect(chip).toContain(`title="${title}"`)
}

describe('片段列表变化时的按钮和预览行', () => {
  it('重命名、编辑正文和撤销修改后按原编号显示对应版本', () => {
    const renamed = updateSnippet(snippets, outline.id, { label: '大纲', body: outline.body }, { now: 3 })
    expectPreview(renamed.snippets, outline.id, review.id, '大纲（整理要点）', '整理要点')
    const edited = updateSnippet(renamed.snippets, outline.id, { label: '大纲', body: '归纳\n  重点' }, { now: 4 })
    expectPreview(edited.snippets, null, outline.id, '大纲（归纳 重点）', '归纳 重点')
    if (!edited.edited) throw new Error('缺少修改前后的片段')
    const undone = undoSnippetEdit(edited.snippets, edited.edited, { now: 5 })
    expectPreview(undone.snippets, null, outline.id, '大纲（整理要点）', '整理要点')
  })

  it('复制保留原预览，删除原片段后副本不顶替，撤销删除再显示原片段', () => {
    const copy = addSnippet(snippets, { ...snippetCopyDraft(outline), body: '补充小节' }, {
      now: 3, makeId: () => 'copy',
    })
    expectPreview(copy.snippets, null, outline.id, '提纲（整理要点）', '整理要点')
    expectPreview(copy.snippets, 'copy', outline.id, '提纲（副本）（补充小节）', '补充小节')
    const removed = deleteSnippet(copy.snippets, outline.id)
    expect(renderCapture(removed.snippets)).not.toContain('title="整理要点"')
    expect(snippetPreviewLine(removed.snippets, null, outline.id, false)).toBeNull()
    if (!removed.deleted) throw new Error('缺少已删除的片段')
    const restored = restoreSnippet(removed.snippets, removed.deleted)
    expectPreview(restored.snippets, null, outline.id, '提纲（整理要点）', '整理要点')
  })

  it('上移和下移改变按钮顺序，焦点和最近插入仍按编号匹配', () => {
    const up = moveSnippet(snippets, review.id, 'up')
    const down = moveSnippet(up, review.id, 'down')
    const labels = (list: readonly Snippet[]) => renderCapture(list).match(/aria-label="插入片段：[^"]+"/gu)
    expect(labels(up)).toEqual([
      'aria-label="插入片段：复查（核对段落）"',
      'aria-label="插入片段：提纲（整理要点）"',
    ])
    expect(labels(down)).toEqual(labels(snippets))
    expectPreview(up, null, outline.id, '提纲（整理要点）', '整理要点')
    expectPreview(down, review.id, outline.id, '复查（核对段落）', '核对段落')
  })

  it('管理器只匹配复查时，传给输入栏的完整列表仍可预览提纲', () => {
    const matches = filterSnippets(snippets, '核对段落')
    expect(matches).toEqual([review])
    expect(snippetPreviewLine(matches, null, outline.id, false)).toBeNull()
    const html = renderCapture(snippets)
    expect(html).toContain('title="核对段落"')
    expectPreview(snippets, null, outline.id, '提纲（整理要点）', '整理要点')
  })

  it('导入更新同编号片段，撤回还原并移除新增项，重新载入时同名项不顶替旧预览', () => {
    const before = serializeSnippets([outline])
    const { merged } = mergeSnippets([outline], [
      { ...outline, label: '目录', body: '章'.repeat(60), updatedAt: 3 },
      review,
    ])
    const imported = parseSnippets(serializeSnippets(merged))
    const shortened = `${'章'.repeat(39)}…`
    expectPreview(imported, null, outline.id, `目录（${shortened}）`, shortened)
    expectPreview(imported, null, review.id, '复查（核对段落）', '核对段落')
    const restored = parseSnippets(before)
    expectPreview(restored, null, outline.id, '提纲（整理要点）', '整理要点')
    expect(snippetPreviewLine(restored, null, review.id, false)).toBeNull()
    expect(renderCapture(restored)).not.toContain('title="核对段落"')
    const reloaded = parseSnippets(serializeSnippets([{ ...outline, id: 'c', body: '补充说明' }]))
    expect(snippetPreviewLine(reloaded, outline.id, outline.id, false)).toBeNull()
    expectPreview(reloaded, 'c', null, '提纲（补充说明）', '补充说明', true)
  })

  it('删除聚焦按钮时回退到插入项，删掉最后一项后两行都隐藏', () => {
    const remaining = deleteSnippet(snippets, review.id).snippets
    expectPreview(remaining, review.id, outline.id, '提纲（整理要点）', '整理要点')
    expect(snippetPreviewLine(remaining, review.id, outline.id, true)).toBeNull()
    const empty = deleteSnippet(remaining, outline.id).snippets
    expect(snippetPreviewLine(empty, review.id, outline.id, false)).toBeNull()
    const html = renderCapture(empty)
    expect(html).not.toContain('data-testid="snippet-chips"')
    expect(html).not.toContain('data-testid="snippet-preview"')
  })
})

// 静态渲染只取一次草稿操作，记录实际传给预览的编号，不依赖重新渲染或焦点事件。
function renderDraft(onAdd: (text: string) => Promise<unknown>) {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() })
  vi.stubGlobal('requestAnimationFrame', () => 0)
  let insertedId: string | null = null
  const preview = {
    get insertedId() { return insertedId },
    setInsertedId(id: string | null) { insertedId = id },
  }
  const result: { draft?: ReturnType<typeof useCaptureDraft> } = {}
  function Draft() {
    result.draft = useCaptureDraft({ rankedTags: [], inputRef: { current: null }, onAdd }, vi.fn(), preview)
    return null
  }
  renderToStaticMarkup(createElement(Draft))
  if (!result.draft) throw new Error('缺少草稿操作')
  return { draft: result.draft, preview }
}

describe('草稿变化时的片段预览', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('组合保护期间拒绝插入，结束后以最后一次插入为准，组内焦点优先', () => {
    const { draft, preview } = renderDraft(async () => null)
    draft.insertSnippet(outline)
    vi.spyOn(draft.suggest, 'isComposing').mockReturnValueOnce(true)
    const replace = vi.spyOn(draft.suggest, 'replaceDraft')
    draft.insertSnippet(review)
    expect(replace).not.toHaveBeenCalled()
    expectPreview(snippets, null, preview.insertedId, '提纲（整理要点）', '整理要点')
    draft.insertSnippet(review)
    expectPreview(snippets, review.id, preview.insertedId, '复查（核对段落）', '核对段落')
    expectPreview(snippets, outline.id, preview.insertedId, '提纲（整理要点）', '整理要点')
    expectPreview(snippets, null, preview.insertedId, '复查（核对段落）', '核对段落')
  })

  it('语音追加和只剩空白时保留预览，删空后再追加不重现', async () => {
    const onAdd = vi.fn(async () => null)
    const { draft, preview } = renderDraft(onAdd)
    draft.insertSnippet(outline)
    draft.appendVoice('补上结尾')
    expect(preview.insertedId).toBe(outline.id)
    draft.suggest.replaceDraft(' 　')
    await draft.submit()
    expect(onAdd).not.toHaveBeenCalled()
    expectPreview(snippets, null, preview.insertedId, '提纲（整理要点）', '整理要点')
    draft.suggest.replaceDraft('')
    draft.appendVoice('新段落')
    expect(preview.insertedId).toBeNull()
    await draft.submit()
    expect(onAdd).toHaveBeenCalledWith('新段落')
  })

  it('空白正文没有实际插入，之后输入文字也没有插入预览', () => {
    const { draft, preview } = renderDraft(async () => null)
    const blank = { ...outline, body: ' \n ' }
    expectPreview([blank], blank.id, null, '提纲', '提纲', true)
    draft.insertSnippet(blank)
    draft.suggest.replaceDraft('新的内容')
    expect(preview.insertedId).toBeNull()
  })

  it('提交期间清空，返回空值回填草稿时按原编号恢复最新预览', async () => {
    const onAdd = vi.fn(async () => null)
    const { draft, preview } = renderDraft(onAdd)
    draft.insertSnippet(outline)
    const pending = draft.submit()
    expect(onAdd).toHaveBeenCalledWith(outline.body)
    expect(preview.insertedId).toBeNull()
    await pending
    expectPreview([{ ...outline, body: '补充说明' }], null, preview.insertedId, '提纲（补充说明）', '补充说明')
    await draft.submit()
    expect(onAdd).toHaveBeenNthCalledWith(2, outline.body)
  })

  it('提交抛错后恢复，重试成功后再输入不恢复旧预览', async () => {
    let attempts = 0
    const { draft, preview } = renderDraft(async () => {
      if (++attempts === 1) throw new Error('稍后重试')
      return true
    })
    draft.insertSnippet(review)
    await draft.submit()
    expect(preview.insertedId).toBe(review.id)
    await draft.submit()
    expect(attempts).toBe(2)
    draft.suggest.replaceDraft('下一段')
    expect(preview.insertedId).toBeNull()
  })

  it('等待时插入另一片段，旧提交失败不覆盖新草稿和预览', async () => {
    const onAdd = vi.fn(async () => null)
    const { draft, preview } = renderDraft(onAdd)
    draft.insertSnippet(outline)
    const pending = draft.submit()
    draft.insertSnippet(review)
    await pending
    expectPreview(snippets, null, preview.insertedId, '复查（核对段落）', '核对段落')
    await draft.submit()
    expect(onAdd).toHaveBeenNthCalledWith(2, review.body)
  })

  it('等待时语音追加再删空，旧提交失败不恢复已放弃的预览', async () => {
    const { draft, preview } = renderDraft(async () => null)
    draft.insertSnippet(outline)
    const pending = draft.submit()
    draft.appendVoice('另起一段')
    expect(preview.insertedId).toBeNull()
    draft.suggest.replaceDraft('')
    await pending
    draft.suggest.replaceDraft('新提纲')
    expect(preview.insertedId).toBeNull()
  })
})
