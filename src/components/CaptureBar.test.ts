import { createElement, createRef, type ChangeEvent } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { insertSnippetAtCursor } from '../domain/snippets'
import { CAPTURE_DRAFT_STORAGE_KEY, saveCaptureDraft } from '../storage/captureDraft'
import { useCaptureDraft } from './CaptureBar'

const original = '  完成联调  '

afterEach(() => vi.unstubAllGlobals())

function renderDraft(onAdd: (text: string) => Promise<unknown> = vi.fn()) {
  const values = new Map([[CAPTURE_DRAFT_STORAGE_KEY, original]])
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: vi.fn((key: string, value: string) => values.set(key, value)),
    removeItem: vi.fn((key: string) => values.delete(key)),
  }
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('requestAnimationFrame', vi.fn())
  const inputRef = createRef<HTMLInputElement>()
  let capture!: ReturnType<typeof useCaptureDraft>
  function Probe() {
    capture = useCaptureDraft({ inputRef, rankedTags: [], onAdd }, vi.fn())
    return null
  }
  renderToStaticMarkup(createElement(Probe))

  function change(value: string) {
    const currentTarget = { value, selectionStart: value.length, selectionEnd: value.length }
    capture.suggest.inputProps.onChange({ currentTarget } as ChangeEvent<HTMLInputElement>)
  }
  return { ...capture, inputRef, change, storage, stored: () => storage.getItem(CAPTURE_DRAFT_STORAGE_KEY) }
}

describe('记录栏草稿', () => {
  it('手动输入、插入片段和语音追加都保存最新原文，手动清空删除键', () => {
    const { suggest, change, appendVoice, stored } = renderDraft()
    change('今天 ')
    expect(stored()).toBe('今天 ')
    const inserted = insertSnippetAtCursor('今天 ', 3, 3, '完成联调')
    suggest.replaceDraft(inserted.text, inserted.caret)
    expect(stored()).toBe('今天 完成联调')
    appendVoice('等待验收')
    expect(stored()).toBe('今天 完成联调 等待验收')
    change('')
    expect(stored()).toBeNull()
  })

  it('点选快捷标签后保存带标签的草稿', () => {
    const { suggest, stored } = renderDraft()
    suggest.listProps.onPick('工作')
    expect(stored()).toBe('  完成联调 #工作 ')
  })

  it('恢复和提交时的临时清空不写存储，成功后才删除', async () => {
    const onAdd = vi.fn(async () => ({ id: '1' }))
    const { submit, storage, stored } = renderDraft(onAdd)
    const pending = submit()
    expect(onAdd).toHaveBeenCalledWith(original.trim())
    expect(storage.setItem).not.toHaveBeenCalled()
    expect(storage.removeItem).not.toHaveBeenCalled()
    expect(stored()).toBe(original)
    await pending
    expect(stored()).toBeNull()
  })

  it.each(['返回 null', '抛错'])('提交%s后回填含首尾空白的原文，并允许重试', async (failure) => {
    const onAdd = vi.fn().mockResolvedValue({ id: '1' })
    if (failure === '抛错') onAdd.mockRejectedValueOnce(new Error('写入失败'))
    else onAdd.mockResolvedValueOnce(null)
    const { submit, storage, stored } = renderDraft(onAdd)
    await submit()
    expect(storage.removeItem).not.toHaveBeenCalled()
    expect(storage.setItem).toHaveBeenCalledWith(CAPTURE_DRAFT_STORAGE_KEY, original)
    expect(stored()).toBe(original)
    await submit()
    expect(onAdd).toHaveBeenCalledTimes(2)
    expect(stored()).toBeNull()
  })

  it.each([
    ['成功', { id: '1' }],
    ['失败', null],
  ])('提交期间拦截重复提交，旧提交%s后保留新草稿', async (_, result) => {
    const onAdd = vi.fn(async () => result)
    const { submit, change, stored } = renderDraft(onAdd)
    const pending = submit()
    change('下一笔')
    await submit()
    await pending
    expect(onAdd).toHaveBeenCalledOnce()
    expect(stored()).toBe('下一笔')
  })

  it('提交期间输入又主动删空，失败时不恢复旧草稿', async () => {
    const { submit, change, stored } = renderDraft(async () => null)
    const pending = submit()
    change('下一笔')
    change('')
    await pending
    expect(stored()).toBeNull()
  })

  it.each([{ id: '1' }, null])('输入栏重新挂载后，旧提交结果 %j 不改动新草稿或焦点', async (result) => {
    const { submit, inputRef, stored } = renderDraft(async () => result)
    const pending = submit()
    const focus = vi.fn()
    inputRef.current = { focus } as unknown as HTMLInputElement
    saveCaptureDraft('新输入栏中的内容')
    await pending
    expect(stored()).toBe('新输入栏中的内容')
    expect(focus).not.toHaveBeenCalled()
  })
})
