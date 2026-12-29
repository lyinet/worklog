import { createElement, type KeyboardEvent } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { hideRemovals, initialRemovalState } from '../domain/removal'
import { useEntries, type UseEntries } from '../state/useEntries'
import { EDIT_DRAFT_STORAGE_KEY } from '../storage/editDraft'
import { MemoryStore } from '../storage/types'
import { EntryRow } from './EntryRow'
import { UndoBar } from './UndoBar'
import * as tagSuggest from './useTagSuggest'

const boat = { id: 'a', text: '纸船', tags: [], createdAt: 100, updatedAt: 100 }
const kite = { ...boat, id: 'b', text: '风筝' }

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(1000)
})

afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('编辑撤销入口', () => {
  it('修改和删除同时可撤销时，提示和按钮各自独立', () => {
    const edit = { entryId: boat.id, deadline: Date.now() + 12_000 }
    const removal = hideRemovals(initialRemovalState([kite]), [kite.id], Date.now()).state.pending
    const html = renderToStaticMarkup(createElement('div', null,
      createElement(UndoBar, { pending: edit, onUndo: vi.fn() }),
      createElement(UndoBar, { pending: removal, onUndo: vi.fn() }),
    ))
    const text = html.replace(/<[^>]+>/g, '')
    expect(text).toContain('12已修改记录 · 可撤销')
    expect(text).toContain('5已删除 · 可撤销')
    expect(html).toMatch(/<button[^>]*aria-label="撤销修改"[^>]*>.*?撤销<\/button>/)
    expect(html).toMatch(/<button[^>]*aria-label="撤销删除"[^>]*>.*?撤销<\/button>/)
  })

  it.each([false, true])('在编辑框按 Escape 不保存也不替换撤销（已有撤销 %s）', async previous => {
    const store = new MemoryStore()
    await store.putMany([boat, kite])
    let api!: UseEntries
    function Probe() {
      api = useEntries(store)
      return null
    }
    renderToStaticMarkup(createElement(Probe))
    await api.reload()
    if (previous) await api.update('a', '蓝纸船')

    const restoredEdit = { entryId: kite.id, text: '草稿风筝', createdAt: 200 }
    const removeItem = vi.fn()
    vi.stubGlobal('localStorage', { getItem: () => JSON.stringify(restoredEdit), removeItem })
    const suggest = vi.spyOn(tagSuggest, 'useTagSuggest')
    const onUpdate = vi.fn(api.update)
    const html = renderToStaticMarkup(createElement(EntryRow, {
      entry: kite, restoredEdit, rankedTags: [], onUpdate,
      onTogglePin: vi.fn(), onDuplicate: vi.fn(), onSaveAsSnippet: vi.fn(), onDelete: vi.fn(), onTagClick: vi.fn(),
    }))
    expect(html).toContain('>草稿风筝</textarea>')
    // 通过 EntryEditor 实际绑定的键盘处理器退出编辑，确认调用了记录行的取消逻辑。
    const editor = suggest.mock.results[0]!.value
    const preventDefault = vi.fn()
    editor.inputProps.onKeyDown({
      key: 'Escape', nativeEvent: { isComposing: false }, preventDefault: () => preventDefault(),
    } as KeyboardEvent<HTMLTextAreaElement>)
    expect(preventDefault).toHaveBeenCalledOnce()
    expect(removeItem).toHaveBeenCalledWith(EDIT_DRAFT_STORAGE_KEY)
    expect(onUpdate).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(previous ? 1 : 0)
    await api.undoEdit()
    expect(await store.all()).toStrictEqual([previous ? { ...boat, updatedAt: 1001 } : boat, kite])
    expect(vi.getTimerCount()).toBe(0)
  })
})
