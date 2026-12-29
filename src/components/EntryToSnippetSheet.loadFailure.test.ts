import {
  Children, createElement, isValidElement, useEffect, useLayoutEffect, useRef, useState,
  type ComponentProps, type JSX, type ReactNode,
} from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../App'
import { MAX_SNIPPET_BODY_LENGTH, MAX_SNIPPET_LABEL_LENGTH } from '../domain/snippets'
import type { Entry } from '../domain/types'
import * as entriesState from '../state/useEntries'
import { EntryRowActions } from './EntryRowActions'
import { EntryToSnippetSheet } from './EntryToSnippetSheet'

vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof import('react')>()
  return {
    ...react, useState: vi.fn(react.useState), useRef: vi.fn(react.useRef),
    useEffect: vi.fn(), useLayoutEffect: vi.fn(),
  }
})

beforeEach(() => {
  vi.stubGlobal('window', { setTimeout, clearTimeout, location: { search: '' } })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.resetAllMocks()
})

const entry: Entry = { id: 'boat', text: '  画小船  ', tags: [], pinned: false, createdAt: 1, updatedAt: 2 }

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

function openSheet(source: Entry | null | Error | Promise<Entry | null>) {
  const reading = source instanceof Error ? Promise.reject(source) : Promise.resolve(source)
  const focus = vi.fn()
  const props = {
    entryId: entry.id, trigger: { focus } as unknown as HTMLButtonElement,
    readSavedEntry: vi.fn((_id: string) => reading),
    onAdd: vi.fn(), onSaved: vi.fn(), onClose: vi.fn(),
  }

  // 保留面板状态，手动启动读取，让用例能在读取完成前检查表单。
  const values: unknown[] = []
  const writeState = vi.fn((index: number, next: unknown) => { values[index] = next })
  const refs: { current: unknown }[] = []
  function render() {
    let stateIndex = 0
    let refIndex = 0
    vi.mocked(useState).mockImplementation((initial?: unknown) => {
      const index = stateIndex++
      if (!(index in values)) values[index] = initial
      return [values[index], (next: unknown) => writeState(index, next)]
    })
    vi.mocked(useRef).mockImplementation((initial: unknown) => {
      const index = refIndex++
      return refs[index] ??= { current: initial }
    })
    return EntryToSnippetSheet(props)
  }
  const loading = render()
  loading.props.ref.current = {
    open: false,
    showModal() { this.open = true },
    close() { this.open = false },
  }
  const close = vi.mocked(useLayoutEffect).mock.lastCall![0]()
  const stopLoading = vi.mocked(useEffect).mock.lastCall![0]()
  function unmount() {
    if (close) close()
    if (stopLoading) stopLoading()
  }
  return { props, loading, render, loaded: reading.catch(() => undefined), writeState, focus, unmount }
}

function expectSaveBlocked(tree: JSX.Element, { props }: ReturnType<typeof openSheet>) {
  expect(renderToStaticMarkup(tree)).not.toMatch(/<(?:input|textarea)\b/)
  const save = element(tree, child => child.type === 'button' && child.props.type === 'submit')
  expect(save.props.children).toBe('保存')
  expect(save.props.disabled).toBe(true)
  const preventDefault = vi.fn()
  element(tree, child => child.type === 'form').props.onSubmit({ preventDefault })
  expect(preventDefault).toHaveBeenCalledOnce()
  expect(props.onAdd).not.toHaveBeenCalled()
  expect(props.onSaved).not.toHaveBeenCalled()
}

describe('存为常用片段的读取与提示', () => {
  it('读取时显示面板标题和进度，保留关闭与取消按钮，禁止保存', async () => {
    const sheet = openSheet(entry)
    const tree = sheet.loading
    expect(sheet.props.readSavedEntry).toHaveBeenCalledWith(entry.id)
    const title = element(tree, child => child.type === 'h2')
    expect(title.props.children).toBe('存为常用片段')
    expect(title.props.id).toBeTruthy()
    expect(tree.props['aria-labelledby']).toBe(title.props.id)
    expect(element(tree, child => child.props.role === 'status').props.children).toBe('正在读取记录…')
    const close = element(tree, child => child.type === 'button' && child.props['aria-label'] === '关闭对话框')
    const cancel = element(tree, child => child.type === 'button' && child.props.children === '取消')
    expect(close.props.type).toBe('button')
    expect(cancel.props.type).toBe('button')
    expectSaveBlocked(tree, sheet)
    await sheet.loaded
    expect(renderToStaticMarkup(sheet.render())).not.toContain('正在读取记录…')
  })

  it.each([
    { result: '读到记录', source: entry },
    { result: '记录已删除', source: null },
    { result: '读取异常', source: new Error('画册暂不可读') },
  ])('面板卸载后才收到读取结果（$result），不再写入状态', async ({ source }) => {
    let finish!: () => void
    const pending = new Promise<Entry | null>((resolve, reject) => {
      finish = () => source instanceof Error ? reject(source) : resolve(source)
    })
    const sheet = openSheet(pending)
    expect(sheet.props.readSavedEntry).toHaveBeenCalledWith(entry.id)
    sheet.unmount()
    finish()
    await sheet.loaded
    expect(sheet.writeState).not.toHaveBeenCalled()
  })

  it.each([
    { source: null, message: '这条记录已删除' },
    { source: new Error('画册暂不可读'), message: '读取记录失败，请重试' },
  ])('读取结束后仅提示「$message」，禁止保存', async ({ source, message }) => {
    const sheet = openSheet(source)
    await sheet.loaded
    const tree = sheet.render()
    const alert = element(tree, child => child.props.role === 'alert')
    expect(alert.props.children).toBe(message)
    expect(alert.props.className).toContain('[overflow-wrap:anywhere]')
    expect(renderToStaticMarkup(tree)).not.toContain('role="status"')
    expectSaveBlocked(tree, sheet)
  })

  it.each([
    { source: null, button: '取消' },
    { source: new Error('画册暂不可读'), button: '关闭对话框' },
  ])('读取失败后点击「$button」通知关闭，卸载时焦点回到原按钮', async ({ source, button }) => {
    const sheet = openSheet(source)
    await sheet.loaded
    const close = element(sheet.render(), child =>
      child.type === 'button' && (child.props['aria-label'] ?? child.props.children) === button,
    )
    close.props.onClick()
    expect(sheet.props.onClose).toHaveBeenCalledOnce()
    expect(sheet.focus).not.toHaveBeenCalled()
    sheet.unmount()
    expect(sheet.focus).toHaveBeenCalledOnce()
    expect(sheet.focus).toHaveBeenCalledWith({ preventScroll: true })
  })

  it('读到记录后显示名称和内容，正文关联去除首尾空白后的字数，可保存', async () => {
    const sheet = openSheet(entry)
    await sheet.loaded
    const tree = sheet.render()
    const html = renderToStaticMarkup(tree)
    expect(html).toContain('>片段名称<input')
    expect(html).toContain('>片段内容<textarea')
    const name = element(tree, child => child.type === 'input')
    expect(name.props['aria-label']).toBe('片段名称')
    expect(name.props.placeholder).toBe('留空使用首行')
    const body = element(tree, child => child.type === 'textarea')
    expect(body.props['aria-label']).toBe('片段内容')
    expect(body.props['aria-describedby']).toBe('entry-to-snippet-count')
    const count = element(tree, child => child.type === 'p' && child.props.id === body.props['aria-describedby'])
    expect(renderToStaticMarkup(count)).toContain(`>3 / ${MAX_SNIPPET_BODY_LENGTH}</p>`)
    expect(element(tree, child => child.props.type === 'submit').props.disabled).toBe(false)
  })

  it.each([MAX_SNIPPET_LABEL_LENGTH - 1, MAX_SNIPPET_LABEL_LENGTH])(
    '名称去掉首尾空白后为 %i 字，未超上限时不显示提示也不设置关联',
    async length => {
      const sheet = openSheet(entry)
      await sheet.loaded
      const value = `  ${'帆'.repeat(length)}  `
      element(sheet.render(), child => child.type === 'input').props.onChange({ target: { value } })
      const tree = sheet.render()
      const html = renderToStaticMarkup(tree)
      expect(element(tree, child => child.type === 'input').props['aria-describedby']).toBeUndefined()
      expect(html).not.toContain('entry-to-snippet-label-hint')
      expect(html).not.toContain('保存时名称会缩短')
    },
  )

  it('名称超长时修改正文保留缩短提示，名称改回上限时移除提示和关联', async () => {
    const sheet = openSheet(entry)
    await sheet.loaded
    const name = () => element(sheet.render(), child => child.type === 'input')
    function expectLabelHint(tree: JSX.Element) {
      const hintId = element(tree, child => child.type === 'input').props['aria-describedby']
      expect(hintId).toBe('entry-to-snippet-label-hint')
      const hint = element(tree, child => child.type === 'p' && child.props.id === hintId)
      expect(renderToStaticMarkup(hint)).toContain(`>保存时名称会缩短到 ${MAX_SNIPPET_LABEL_LENGTH} 字以内</p>`)
    }
    const full = '帆'.repeat(MAX_SNIPPET_LABEL_LENGTH)
    name().props.onChange({ target: { value: full + '船' } })
    expectLabelHint(sheet.render())
    element(sheet.render(), child => child.type === 'textarea').props.onChange({ target: { value: '白帆靠岸' } })
    const tree = sheet.render()
    expectLabelHint(tree)
    const body = element(tree, child => child.type === 'textarea')
    expect(body.props.value).toBe('白帆靠岸')
    expect(body.props['aria-describedby']).toBe('entry-to-snippet-count')
    name().props.onChange({ target: { value: full } })
    expect(name().props['aria-describedby']).toBeUndefined()
    expect(renderToStaticMarkup(sheet.render())).not.toContain('保存时名称会缩短')
  })

  it.each([
    { field: 'input', label: '名称' },
    { field: 'textarea', label: '正文' },
  ])('保存失败提示带当前名称和正文预览，修改$label后清除', async ({ field }) => {
    const sheet = openSheet(entry)
    await sheet.loaded
    function change(type: string, value: string) {
      element(sheet.render(), child => child.type === type).props.onChange({ target: { value } })
    }
    change('input', '湖畔')
    change('textarea', '  晴天\n  白帆  ')
    sheet.props.onAdd.mockReturnValue({ ok: false, error: 'storage-failed' })
    element(sheet.render(), child => child.type === 'form').props.onSubmit({ preventDefault: vi.fn() })
    expect(sheet.props.onAdd).toHaveBeenCalledOnce()
    const alert = element(sheet.render(), child => child.props.role === 'alert')
    expect(alert.props.children).toBe('保存失败，请检查设备存储：湖畔（晴天 白帆）')
    expect(sheet.props.onSaved).not.toHaveBeenCalled()
    change(field, '落日')
    expect(renderToStaticMarkup(sheet.render())).not.toContain('role="alert"')
  })

  it('记录操作中「存为常用片段」按钮声明打开对话框', () => {
    const actions = { entry, busy: false, onSaveAsSnippet: vi.fn() }
    type ActionsProps = ComponentProps<typeof EntryRowActions>
    const props: Partial<ActionsProps> = actions
    const html = renderToStaticMarkup(createElement(EntryRowActions, props as ActionsProps))
    expect(html).toMatch(/<button\b[^>]*aria-haspopup="dialog"[^>]*>存为常用片段<\/button>/)
  })

  it('保存后 App 关闭面板并只显示「已存为常用片段」作为成功提示', () => {
    const useEntries = entriesState.useEntries
    vi.spyOn(entriesState, 'useEntries').mockImplementation(store => ({
      ...useEntries(store), status: 'ready' as const, entries: [entry],
    }))
    const trigger = { focus: vi.fn() }
    function Probe() {
      const [step, setStep] = useState(0)
      const app = App()
      if (step === 0) {
        const timeline = element(app, child => typeof child.props.onSaveAsSnippet === 'function')
        timeline.props.onSaveAsSnippet(entry.id, trigger)
        setStep(1)
        return null
      }
      if (step === 1) {
        element(app, child => child.type === EntryToSnippetSheet).props.onSaved()
        setStep(2)
        return null
      }
      const children = Children.toArray(app.props.children)
      expect(children.some(child => isValidElement(child) && child.type === EntryToSnippetSheet)).toBe(false)
      return children.filter(child => isValidElement<{ role?: string }>(child) && child.props.role === 'status')
    }
    expect(renderToStaticMarkup(createElement(Probe))).toMatch(/<p role="status"[^>]*>已存为常用片段<\/p>/)
  })
})
