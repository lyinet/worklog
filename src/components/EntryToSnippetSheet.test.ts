import {
  Children, createElement, isValidElement, useEffect, useLayoutEffect, useRef, useState,
  type ComponentProps, type JSX, type ReactNode,
} from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../App'
import type { Snippet } from '../domain/snippets'
import type { Entry } from '../domain/types'
import * as entriesState from '../state/useEntries'
import { useSnippets, type UseSnippets } from '../state/useSnippets'
import { loadSnippets } from '../storage/snippets'
import { EntryToSnippetSheet } from './EntryToSnippetSheet'
import { Timeline } from './Timeline'

// 服务端渲染不执行 effect。取出面板的两个 effect，挂上对话框和焦点替身后再执行。
vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof import('react')>()
  return {
    ...react, useState: vi.fn(react.useState), useRef: vi.fn(react.useRef),
    useEffect: vi.fn(), useLayoutEffect: vi.fn(),
  }
})

type SheetProps = ComponentProps<typeof EntryToSnippetSheet>
const entry: Entry = {
  id: 'one', text: '清点物品\n\n记录数量 #清点', tags: ['清点'], pinned: true, createdAt: 1, updatedAt: 2,
}
const existing: Snippet = { id: 's', label: '准备', body: '准备清单', createdAt: 3, updatedAt: 4 }

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('window', { setTimeout, clearTimeout, location: { search: '' } })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

// 从实际 JSX 中取表单控件和事件，兼容嵌套的 label 和 Fragment。
function element(tree: ReactNode, type: JSX.Element['type'], label?: string): JSX.Element {
  let found: JSX.Element | undefined
  function visit(nodes: ReactNode) {
    Children.forEach(nodes, (child) => {
      if (found || !isValidElement<{ children?: ReactNode; 'aria-label'?: string }>(child)) return
      const name = child.props['aria-label'] ?? child.props.children
      if (child.type === type && (!label || name === label)) found = child
      else visit(child.props.children)
    })
  }
  visit(tree)
  if (!found) throw new Error('未找到控件 ' + (label ?? String(type)))
  return found
}

// 和 useEntries 的静态渲染测试一样，逐次保留面板的状态和 ref，模拟输入后重新渲染。
// 其他组件与 useSnippets 的状态由 React 自身管理。
function sheetRenderer(props: SheetProps) {
  const values: unknown[] = []
  const refs: { current: unknown }[] = []
  return () => {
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
    try {
      return EntryToSnippetSheet(props)
    } finally {
      vi.mocked(useState).mockReset()
      vi.mocked(useRef).mockReset()
    }
  }
}

async function openSheet(source: Entry | null | Error = entry, initial: Snippet[] = []) {
  let raw = JSON.stringify(initial)
  const storage = {
    getItem: vi.fn(() => raw),
    setItem: vi.fn((_key: string, value: string) => { raw = value }),
  }
  let add!: UseSnippets['add']
  function Probe() {
    add = useSnippets(storage).add
    return null
  }
  renderToStaticMarkup(createElement(Probe))
  const focus = vi.fn()
  const panel = { open: false, showModal: vi.fn(), close: vi.fn() }
  panel.showModal.mockImplementation(() => { panel.open = true })
  panel.close.mockImplementation(() => { panel.open = false })
  const props = {
    entryId: entry.id, trigger: { focus } as unknown as HTMLButtonElement,
    readSavedEntry: vi.fn(async (_id: string) => {
      if (source instanceof Error) throw source
      return source
    }),
    onAdd: vi.fn(add), onSaved: vi.fn(), onClose: vi.fn(),
  }
  const render = sheetRenderer(props)
  const first = render()
  first.props.ref.current = panel
  const layout = vi.mocked(useLayoutEffect).mock.lastCall![0]
  let close = layout()
  const stopLoading = vi.mocked(useEffect).mock.lastCall![0]()
  const reading = props.readSavedEntry.mock.results[0]
  if (reading?.type !== 'return') throw new Error('打开面板时未读取记录')
  await reading.value.catch(() => undefined)

  function change(label: string, body: string) {
    element(render(), 'input', '片段名称').props.onChange({ target: { value: label } })
    element(render(), 'textarea', '片段内容').props.onChange({ target: { value: body } })
  }
  function submit() {
    element(render(), 'form').props.onSubmit({ preventDefault: vi.fn() })
  }
  function keyDown(key: string, isComposing = false, keyCode = 0) {
    const preventDefault = vi.fn()
    render().props.onKeyDown({
      key, keyCode, nativeEvent: { isComposing }, preventDefault, stopPropagation: vi.fn(),
    })
    return preventDefault
  }
  return {
    props, storage, panel, focus, render, change, submit, keyDown,
    html: () => renderToStaticMarkup(render()),
    draft: () => ({
      label: element(render(), 'input', '片段名称').props.value,
      body: element(render(), 'textarea', '片段内容').props.value,
    }),
    cancel: () => render().props.onCancel({ preventDefault: vi.fn() }),
    replaceTrigger() {
      if (close) close()
      props.trigger = { focus: vi.fn() } as unknown as HTMLButtonElement
      render()
      close = vi.mocked(useLayoutEffect).mock.lastCall![0]()
    },
    unmount() {
      if (stopLoading) stopLoading()
      if (close) close()
    },
  }
}

describe('记录存为常用片段', () => {
  it('从存储预填，按原顺序追加，连按保存只提交一次，关闭后恢复焦点', async () => {
    const source = { ...entry, text: ' \n  清点物品  \n\n记录数量 #清点' }
    const original = structuredClone(source)
    const sheet = await openSheet(source, [existing])
    expect(sheet.props.readSavedEntry).toHaveBeenCalledWith(source.id)
    expect(sheet.panel.showModal).toHaveBeenCalledOnce()
    expect(sheet.html()).toContain('aria-labelledby="entry-to-snippet-title"')
    expect(sheet.draft()).toEqual({ label: '清点物品', body: source.text })
    const submit = element(sheet.render(), 'form').props.onSubmit
    submit({ preventDefault: vi.fn() })
    submit({ preventDefault: vi.fn() })
    expect(sheet.props.onAdd).toHaveBeenCalledOnce()
    expect(sheet.props.onSaved).toHaveBeenCalledOnce()
    expect(sheet.storage.setItem).toHaveBeenCalledOnce()
    expect(loadSnippets(sheet.storage)).toEqual([
      existing, expect.objectContaining({ label: '清点物品', body: source.text.trim() }),
    ])
    expect(source).toStrictEqual(original)
    sheet.unmount()
    expect(sheet.panel.close).toHaveBeenCalledOnce()
    expect(sheet.focus).toHaveBeenCalledWith({ preventScroll: true })
  })

  it('App 从时间线操作打开对应记录，保存后关闭面板并在滚动区外显示成功提示', () => {
    const useEntries = entriesState.useEntries
    vi.spyOn(entriesState, 'useEntries').mockImplementation((store) => ({
      ...useEntries(store), status: 'ready' as const, entries: [entry],
    }))
    const trigger = { focus: vi.fn() }
    function Probe() {
      const [step, setStep] = useState(0)
      const app = App()
      if (step === 0) {
        element(app, Timeline).props.onSaveAsSnippet(entry.id, trigger)
        setStep(1)
        return null
      }
      if (step === 1) {
        const sheet: SheetProps = element(app, EntryToSnippetSheet).props
        expect(sheet.entryId).toBe(entry.id)
        expect(sheet.trigger).toBe(trigger)
        sheet.onSaved()
        setStep(2)
        return null
      }
      const children = Children.toArray(app.props.children)
      expect(children.some(child => isValidElement(child) && child.type === EntryToSnippetSheet)).toBe(false)
      return children.filter(child => isValidElement<{ role?: string }>(child) && child.props.role === 'status')
    }
    expect(renderToStaticMarkup(createElement(Probe))).toMatch(/<p role="status"[^>]*>已存为常用片段<\/p>/)
  })

  it.each([
    { name: '自定义', label: ' 手动名称 ', saved: '手动名称' },
    { name: '留空', label: '  ', saved: '修改后的首行' },
    { name: '超长', label: '字'.repeat(46) + '🌱结束', saved: '字'.repeat(46) + '…' },
  ])('编辑正文和名称后保存（$name）', async ({ label, saved }) => {
    const source = structuredClone(entry)
    const sheet = await openSheet(source)
    const body = '修改后的首行\n\n接着记录'
    sheet.change(label, body)
    sheet.submit()
    expect(loadSnippets(sheet.storage)).toEqual([expect.objectContaining({ label: saved, body })])
    expect(source).toStrictEqual(entry)
    sheet.unmount()
  })

  it.each(['取消', 'Escape'])('%s 放弃修改，关闭不写入，重新打开重新读取正文', async (action) => {
    const sheet = await openSheet()
    sheet.change('草稿', '未保存')
    if (action === '取消') element(sheet.render(), 'button', '取消').props.onClick()
    else {
      expect(sheet.keyDown('Escape')).not.toHaveBeenCalled()
      sheet.cancel()
    }
    expect(sheet.props.onClose).toHaveBeenCalledOnce()
    expect(sheet.props.onAdd).not.toHaveBeenCalled()
    expect(sheet.storage.setItem).not.toHaveBeenCalled()
    sheet.unmount()
    expect(sheet.focus).toHaveBeenCalledOnce()
    const reopened = await openSheet({ ...entry, text: '新版本\n已更新' })
    expect(reopened.draft()).toEqual({ label: '新版本', body: '新版本\n已更新' })
    reopened.unmount()
  })

  it.each([
    { source: null, message: '这条记录已删除' },
    { source: new Error('读失败'), message: '读取记录失败，请重试' },
  ])('$message 时提示并禁止保存', async ({ source, message }) => {
    const sheet = await openSheet(source)
    expect(sheet.html()).toContain(message)
    expect(sheet.html()).not.toContain('<textarea')
    expect(element(sheet.render(), 'button', '保存').props.disabled).toBe(true)
    sheet.submit()
    expect(sheet.props.onAdd).not.toHaveBeenCalled()
    sheet.unmount()
  })
})

describe('保存失败和重试', () => {
  it.each([
    { body: ' \n\t ', items: [], message: '片段内容不能为空' },
    { body: '  准备清单 ', items: [existing], message: '已有相同内容的片段' },
    {
      body: '新草稿', message: '最多保存 30 个片段',
      items: Array.from({ length: 30 }, (_, i) => ({ ...existing, id: String(i), body: '检查' + i })),
    },
  ])('$message 时保留名称和正文', async ({ body, items, message }) => {
    const sheet = await openSheet(entry, items)
    sheet.change('临时名称', body)
    sheet.submit()
    const target = body.trim() ? `临时名称（${body.trim()}）` : '临时名称'
    expect(sheet.html()).toMatch(new RegExp('<p role="alert"[^>]*>' + message + '：' + target + '</p>'))
    expect(sheet.draft()).toEqual({ label: '临时名称', body })
    expect(sheet.props.onSaved).not.toHaveBeenCalled()
    expect(sheet.props.onClose).not.toHaveBeenCalled()
    expect(sheet.storage.setItem).not.toHaveBeenCalled()
    sheet.unmount()
  })

  it('原文超过 500 字时完整预填，失败后可自行改到 500 字再保存', async () => {
    const body = '甲'.repeat(249) + '\n' + '乙'.repeat(250)
    const sheet = await openSheet({ ...entry, text: body + '末' })
    expect(element(sheet.render(), 'textarea').props.maxLength).toBeUndefined()
    expect(sheet.draft().body).toBe(body + '末')
    sheet.submit()
    expect(sheet.html()).toContain('片段内容不能超过 500 字')
    expect(sheet.draft().body).toBe(body + '末')
    expect(sheet.storage.setItem).not.toHaveBeenCalled()
    sheet.change('短名称', body)
    expect(sheet.html()).not.toContain('role="alert"')
    sheet.submit()
    expect(loadSnippets(sheet.storage)).toEqual([expect.objectContaining({ label: '短名称', body })])
    expect(sheet.props.onSaved).toHaveBeenCalledOnce()
    sheet.unmount()
  })

  it('写入失败保留草稿，重试时重新读取并保留其他页面刚保存的片段', async () => {
    const sheet = await openSheet()
    sheet.change('保留', '分两行\n写完')
    sheet.storage.setItem.mockImplementationOnce(() => { throw new Error('空间不足') })
    sheet.submit()
    expect(sheet.html()).toContain('保存失败，请检查设备存储')
    expect(sheet.draft()).toEqual({ label: '保留', body: '分两行\n写完' })
    expect(sheet.props.onSaved).not.toHaveBeenCalled()
    expect(loadSnippets(sheet.storage)).toEqual([])
    sheet.storage.getItem.mockReturnValueOnce(JSON.stringify([existing]))
    sheet.submit()
    expect(loadSnippets(sheet.storage)).toEqual([
      existing, expect.objectContaining({ label: '保留', body: '分两行\n写完' }),
    ])
    expect(sheet.props.onSaved).toHaveBeenCalledOnce()
    sheet.unmount()
  })

  it.each([
    { name: '读取异常', read: () => { throw new Error('暂时无法读取') } },
    { name: '夹杂损坏项', read: () => JSON.stringify([existing, null]) },
  ])('$name 时不写入，保留草稿并允许重新保存', async ({ read }) => {
    const sheet = await openSheet(entry, [existing])
    sheet.change('修改', '新正文')
    sheet.storage.getItem.mockImplementationOnce(read)
    sheet.submit()
    expect(sheet.html()).toContain('读取常用片段失败，请检查本地数据')
    expect(sheet.draft()).toEqual({ label: '修改', body: '新正文' })
    expect(sheet.storage.setItem).not.toHaveBeenCalled()
    sheet.submit()
    expect(loadSnippets(sheet.storage)).toEqual([
      existing, expect.objectContaining({ label: '修改', body: '新正文' }),
    ])
    sheet.unmount()
  })
})

describe('输入法保护', () => {
  it('组合期间和结束同轮不提交或关闭，下一轮可以正常保存', async () => {
    const sheet = await openSheet()
    sheet.render().props.onCompositionStart()
    expect(sheet.keyDown('Enter')).toHaveBeenCalledOnce()
    expect(sheet.keyDown('Escape')).toHaveBeenCalledOnce()
    sheet.submit()
    sheet.cancel()
    sheet.render().props.onCompositionEnd()
    sheet.submit()
    sheet.cancel()
    expect(sheet.props.onClose).not.toHaveBeenCalled()
    expect(sheet.props.onAdd).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    sheet.submit()
    expect(sheet.props.onSaved).toHaveBeenCalledOnce()
    sheet.unmount()
  })

  it.each([
    { name: 'isComposing', composing: true, code: 13 },
    { name: '键码 229', composing: false, code: 229 },
  ])('只有原生 $name 信号也会拦截同轮事件，随后可用 Escape 关闭', async ({ composing, code }) => {
    const sheet = await openSheet()
    expect(sheet.keyDown('Enter', composing, code)).toHaveBeenCalledOnce()
    expect(sheet.keyDown('Escape', composing, code)).toHaveBeenCalledOnce()
    sheet.submit()
    sheet.cancel()
    expect(sheet.props.onAdd).not.toHaveBeenCalled()
    expect(sheet.props.onClose).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(sheet.keyDown('Escape')).not.toHaveBeenCalled()
    sheet.cancel()
    expect(sheet.props.onClose).toHaveBeenCalledOnce()
    sheet.unmount()
  })

  it('触发按钮更换时清理尚未到期的保护，不会一直拦截保存', async () => {
    const sheet = await openSheet()
    sheet.render().props.onCompositionEnd()
    sheet.replaceTrigger()
    vi.advanceTimersByTime(1)
    sheet.submit()
    expect(sheet.props.onSaved).toHaveBeenCalledOnce()
    sheet.unmount()
  })
})
