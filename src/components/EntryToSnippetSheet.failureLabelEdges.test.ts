import {
  Children, createElement, isValidElement, useEffect, useLayoutEffect, useRef, useState,
  type JSX, type ReactNode,
} from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_SNIPPET_BODY_LENGTH, MAX_SNIPPET_LABEL_LENGTH } from '../domain/snippets'
import type { Entry } from '../domain/types'
import { useSnippets, type UseSnippets } from '../state/useSnippets'
import { EntryToSnippetSheet } from './EntryToSnippetSheet'

vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof import('react')>()
  return {
    ...react, useState: vi.fn(react.useState), useRef: vi.fn(react.useRef),
    useEffect: vi.fn(), useLayoutEffect: vi.fn(),
  }
})

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('window', { setTimeout, clearTimeout, location: { search: '' } })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  vi.resetAllMocks()
})

const entry: Entry = {
  id: 'paper', text: '纸船\n  折角', tags: [], pinned: false, createdAt: 1, updatedAt: 2,
}

function element(tree: ReactNode, matches: (child: JSX.Element) => boolean): JSX.Element {
  let found: JSX.Element | undefined
  function visit(nodes: ReactNode) {
    Children.forEach(nodes, (child) => {
      if (found || !isValidElement<{ children?: ReactNode }>(child)) return
      if (matches(child)) found = child
      else visit(child.props.children)
    })
  }
  visit(tree)
  if (!found) throw new Error('未找到元素')
  return found
}

function createSheet() {
  const storage = { getItem: vi.fn(() => '[]'), setItem: vi.fn() }
  let add!: UseSnippets['add']
  function Probe() {
    add = useSnippets(storage).add
    return null
  }
  renderToStaticMarkup(createElement(Probe))

  const focus = vi.fn()
  const props = {
    entryId: entry.id, trigger: { focus } as unknown as HTMLButtonElement,
    readSavedEntry: vi.fn<(id: string) => Promise<Entry>>(),
    onAdd: vi.fn(add), onSaved: vi.fn(), onClose: vi.fn(),
  }

  // 重新打开时保留同一个读取函数和触发按钮，每次挂载都使用新的面板状态。
  async function open(source: Entry | Error = entry) {
    const reading = source instanceof Error ? Promise.reject(source) : Promise.resolve(source)
    props.readSavedEntry.mockReturnValueOnce(reading)
    const values: unknown[] = []
    const refs: { current: unknown }[] = []
    function render() {
      let stateIndex = 0
      let refIndex = 0
      vi.mocked(useState).mockImplementation((initial?: unknown) => {
        const index = stateIndex++
        if (!(index in values)) values[index] = initial
        return [values[index], (next: unknown) => { values[index] = next }]
      })
      vi.mocked(useRef).mockImplementation((initial: unknown) => {
        const index = refIndex++
        return refs[index] ??= { current: initial }
      })
      return EntryToSnippetSheet(props)
    }

    const loading = render()
    const panel = {
      open: false,
      showModal() { this.open = true },
      close() { this.open = false },
    }
    loading.props.ref.current = panel
    const close = vi.mocked(useLayoutEffect).mock.lastCall![0]()
    const stopLoading = vi.mocked(useEffect).mock.lastCall![0]()
    await reading.catch(() => undefined)

    function unmount() {
      if (close) close()
      if (stopLoading) stopLoading()
    }
    function change(type: 'input' | 'textarea', value: string) {
      element(render(), child => child.type === type).props.onChange({ target: { value } })
    }
    function submit() {
      const preventDefault = vi.fn()
      element(render(), child => child.type === 'form').props.onSubmit({ preventDefault })
      expect(preventDefault).toHaveBeenCalledOnce()
    }
    function cancel() {
      const preventDefault = vi.fn()
      render().props.onCancel({ preventDefault })
      expect(preventDefault).toHaveBeenCalledOnce()
    }
    function keyDown(
      key: 'Enter' | 'Escape',
      options: { repeat?: boolean, isComposing?: boolean, keyCode?: number } = {},
    ) {
      const preventDefault = vi.fn()
      const stopPropagation = vi.fn()
      const { repeat, isComposing, keyCode } = options
      render().props.onKeyDown({ key, repeat, keyCode, nativeEvent: { isComposing }, preventDefault, stopPropagation })
      expect(stopPropagation).toHaveBeenCalledOnce()
      return preventDefault
    }
    const alert = () => element(render(), child => child.props.role === 'alert').props.children
    const html = () => renderToStaticMarkup(render())
    return { loading, panel, render, unmount, change, submit, cancel, keyDown, alert, html }
  }
  return { props, focus, storage, open }
}

describe('存为常用片段的失败与重试', () => {
  it('不改草稿直接重试会替换失败原因，抛错后仍可保存且不会重复写入', async () => {
    const { props, storage, open } = createSheet()
    const sheet = await open()
    sheet.change('input', '  手工  ')
    storage.getItem.mockImplementationOnce(() => { throw new Error('暂时无法读取') })
    sheet.submit()
    expect(sheet.alert()).toBe('读取常用片段失败，请检查本地数据：手工（纸船 折角）')

    props.onAdd.mockImplementationOnce(() => { throw new Error('暂时无法保存') })
    sheet.submit()
    expect(sheet.alert()).toBe('保存失败，请检查设备存储：手工（纸船 折角）')
    expect(sheet.html()).not.toContain('读取常用片段失败')
    expect(props.onAdd).toHaveBeenCalledTimes(2)
    expect(props.onAdd).toHaveBeenLastCalledWith({ label: '  手工  ', body: entry.text })
    expect(props.onSaved).not.toHaveBeenCalled()
    expect(storage.setItem).not.toHaveBeenCalled()

    sheet.submit()
    sheet.submit()
    expect(props.onAdd).toHaveBeenCalledTimes(3)
    expect(props.onAdd).toHaveBeenLastCalledWith({ label: '  手工  ', body: entry.text })
    expect(storage.setItem).toHaveBeenCalledOnce()
    expect(props.onSaved).toHaveBeenCalledOnce()
    sheet.unmount()
  })

  it('读取失败后关闭再打开，重新读取同一条记录并恢复表单', async () => {
    const { props, open } = createSheet()
    const first = await open(new Error('画册暂不可读'))
    expect(first.alert()).toBe('读取记录失败，请重试')
    expect(props.readSavedEntry).toHaveBeenCalledOnce()
    element(first.render(), child => child.type === 'button' && child.props.children === '取消').props.onClick()
    expect(props.onClose).toHaveBeenCalledOnce()
    first.unmount()

    const second = await open()
    expect(props.readSavedEntry.mock.calls).toEqual([[entry.id], [entry.id]])
    expect(element(second.loading, child => child.props.role === 'status').props.children).toBe('正在读取记录…')
    expect(element(second.loading, child => child.props.type === 'submit').props.disabled).toBe(true)
    expect(second.html()).not.toMatch(/role="(alert|status)"/)
    expect(element(second.render(), child => child.type === 'textarea').props.value).toBe(entry.text)
    expect(element(second.render(), child => child.props.type === 'submit').props.disabled).toBe(false)
    expect(props.onAdd).not.toHaveBeenCalled()
    second.unmount()
  })

  it('保存失败时标题、名称缩短提示和正文字数仍各自关联，改回上限后只保留字数说明', async () => {
    const { storage, open } = createSheet()
    const sheet = await open()
    const full = '帆'.repeat(MAX_SNIPPET_LABEL_LENGTH)
    const body = '纸'.repeat(40)
    sheet.change('input', full + '船')
    sheet.change('textarea', body)
    storage.setItem.mockImplementationOnce(() => { throw new Error('空间不足') })
    sheet.submit()
    const tree = sheet.render()
    expect(tree.props.role).toBe('dialog')
    expect(tree.props['aria-labelledby']).toBe('entry-to-snippet-title')
    const title = element(tree, child => child.type === 'h2' && child.props.id === tree.props['aria-labelledby'])
    expect(title.props.children).toBe('存为常用片段')
    const name = element(tree, child => child.type === 'input')
    expect(name.props['aria-label']).toBe('片段名称')
    expect(name.props['aria-describedby']).toBe('entry-to-snippet-label-hint')
    const hint = element(tree, child => child.props.id === name.props['aria-describedby'])
    expect(renderToStaticMarkup(hint)).toContain(`>保存时名称会缩短到 ${MAX_SNIPPET_LABEL_LENGTH} 字以内</p>`)
    const content = element(tree, child => child.type === 'textarea')
    expect(content.props['aria-label']).toBe('片段内容')
    expect(content.props['aria-describedby']).toBe('entry-to-snippet-count')
    const count = element(tree, child => child.props.id === content.props['aria-describedby'])
    expect(renderToStaticMarkup(count)).toContain(`>40 / ${MAX_SNIPPET_BODY_LENGTH}</p>`)
    expect(sheet.alert()).toBe(`保存失败，请检查设备存储：${full.slice(0, -1)}…（${body}）`)
    expect(sheet.html()).not.toContain('role="status"')

    sheet.change('input', full)
    expect(sheet.html()).not.toContain('role="alert"')
    expect(sheet.html()).not.toContain('entry-to-snippet-label-hint')
    const edited = sheet.render()
    expect(element(edited, child => child.type === 'input').props['aria-describedby']).toBeUndefined()
    expect(element(edited, child => child.type === 'textarea').props['aria-describedby']).toBe('entry-to-snippet-count')
    sheet.unmount()
  })

  it('首行名称与正文中的括号和特殊字符按原文显示，预览超过 40 字才截短', async () => {
    const { storage, open } = createSheet()
    const sheet = await open()
    const first = '船（<纸>&帆）'
    const waves = '浪'.repeat(30)
    sheet.change('input', '  ')
    sheet.change('textarea', `${first}\n${waves}靠岸`)
    storage.setItem.mockImplementationOnce(() => { throw new Error('空间不足') })
    sheet.submit()
    expect(sheet.alert()).toBe(`保存失败，请检查设备存储：${first}（${first} ${waves}…）`)
    expect(sheet.html()).toContain('保存失败，请检查设备存储：船（&lt;纸&gt;&amp;帆）（船（&lt;纸&gt;&amp;帆）')
    sheet.unmount()
  })
})

describe('保存失败后的键盘和关闭操作', () => {
  it('组合输入期间和结束同一轮拦截提交与取消，下一轮可以重试', async () => {
    const { props, storage, open } = createSheet()
    const sheet = await open()
    storage.getItem.mockImplementationOnce(() => { throw new Error('暂时无法读取') })
    sheet.submit()
    function expectGuarded() {
      expect(sheet.keyDown('Enter')).toHaveBeenCalledOnce()
      expect(sheet.keyDown('Escape')).toHaveBeenCalledOnce()
      sheet.submit()
      sheet.cancel()
      expect(props.onAdd).toHaveBeenCalledOnce()
      expect(props.onClose).not.toHaveBeenCalled()
      expect(sheet.alert()).toBe('读取常用片段失败，请检查本地数据：纸船（纸船 折角）')
    }
    sheet.render().props.onCompositionStart()
    expectGuarded()
    sheet.render().props.onCompositionEnd()
    expectGuarded()
    vi.advanceTimersByTime(0)
    expect(sheet.keyDown('Enter')).not.toHaveBeenCalled()
    sheet.submit()
    expect(props.onAdd).toHaveBeenCalledTimes(2)
    expect(props.onSaved).toHaveBeenCalledOnce()
    expect(storage.setItem).toHaveBeenCalledOnce()
    sheet.unmount()
  })

  it('重复按键不触发默认操作，原生组合标记或键码 229 也保护同一轮的提交和取消', async () => {
    const { props, open } = createSheet()
    const sheet = await open()
    expect(sheet.keyDown('Enter', { repeat: true })).toHaveBeenCalledOnce()
    expect(sheet.keyDown('Escape', { repeat: true })).toHaveBeenCalledOnce()
    expect(sheet.keyDown('Enter', { isComposing: true })).toHaveBeenCalledOnce()
    sheet.submit()
    vi.advanceTimersByTime(0)
    expect(sheet.keyDown('Escape', { keyCode: 229 })).toHaveBeenCalledOnce()
    sheet.cancel()
    expect(props.onAdd).not.toHaveBeenCalled()
    expect(props.onClose).not.toHaveBeenCalled()
    vi.advanceTimersByTime(0)
    expect(sheet.keyDown('Escape')).not.toHaveBeenCalled()
    sheet.cancel()
    expect(props.onClose).toHaveBeenCalledOnce()
    sheet.unmount()
  })

  it.each(['取消', '关闭对话框', 'Escape'])('保存失败后通过「%s」关闭，不写入并在卸载时归还焦点', async action => {
    const { props, focus, storage, open } = createSheet()
    const sheet = await open()
    expect(sheet.panel.open).toBe(true)
    sheet.change('textarea', '  ')
    sheet.submit()
    expect(sheet.alert()).toBe('片段内容不能为空：纸船')
    expect(props.onClose).not.toHaveBeenCalled()
    if (action === 'Escape') {
      expect(sheet.keyDown('Escape')).not.toHaveBeenCalled()
      sheet.cancel()
    } else {
      const button = element(sheet.render(), child =>
        child.type === 'button' && (child.props['aria-label'] ?? child.props.children) === action,
      )
      expect(button.props.type).toBe('button')
      button.props.onClick()
    }
    expect(props.onClose).toHaveBeenCalledOnce()
    expect(focus).not.toHaveBeenCalled()
    sheet.unmount()
    expect(sheet.panel.open).toBe(false)
    expect(focus).toHaveBeenCalledOnce()
    expect(focus).toHaveBeenCalledWith({ preventScroll: true })
    expect(props.onAdd).toHaveBeenCalledOnce()
    expect(storage.setItem).not.toHaveBeenCalled()
    expect(props.onSaved).not.toHaveBeenCalled()
  })
})
