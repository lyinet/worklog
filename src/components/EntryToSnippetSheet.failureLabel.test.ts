import {
  Children, createElement, isValidElement, useEffect, useRef, useState, type JSX, type ReactNode,
} from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MAX_SNIPPET_LABEL_LENGTH, type Snippet } from '../domain/snippets'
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

afterEach(() => { vi.resetAllMocks() })

function control(tree: ReactNode, type: 'input' | 'textarea' | 'form'): JSX.Element {
  let found: JSX.Element | undefined
  function visit(nodes: ReactNode) {
    Children.forEach(nodes, (child) => {
      if (found || !isValidElement<{ children?: ReactNode }>(child)) return
      if (child.type === type) found = child
      else visit(child.props.children)
    })
  }
  visit(tree)
  if (!found) throw new Error('未找到控件 ' + type)
  return found
}

const entry: Entry = { id: 'one', text: '准备画具', tags: [], pinned: false, createdAt: 1, updatedAt: 2 }

async function openSheet(initial: Snippet[] = [], source: Entry | null | Error = entry) {
  const storage = {
    getItem: vi.fn(() => JSON.stringify(initial)),
    setItem: vi.fn((): void => { throw new Error('空间不足') }),
  }
  let add!: UseSnippets['add']
  function Probe() {
    add = useSnippets(storage).add
    return null
  }
  renderToStaticMarkup(createElement(Probe))

  const reading = source instanceof Error ? Promise.reject(source) : Promise.resolve(source)
  const onAdd = vi.fn(add)
  const props = {
    entryId: entry.id, trigger: {} as HTMLButtonElement, readSavedEntry: () => reading,
    onAdd, onSaved: vi.fn(), onClose: vi.fn(),
  }

  // 只为面板保留每次输入后的状态和 ref，手动执行读取记录的 effect。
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
  render()
  vi.mocked(useEffect).mock.lastCall![0]()
  await reading.catch(() => undefined)

  function change(type: 'input' | 'textarea', value: string) {
    control(render(), type).props.onChange({ target: { value } })
  }
  function submit(label: string, body: string) {
    change('input', label)
    change('textarea', body)
    control(render(), 'form').props.onSubmit({ preventDefault: vi.fn() })
  }
  const html = () => renderToStaticMarkup(render())
  const alert = () => html().match(/<p role="alert"[^>]*>(.*?)<\/p>/)?.[1]
  return { storage, onAdd, onSaved: props.onSaved, change, submit, render, html, alert }
}

describe('存为常用片段的保存失败提示', () => {
  it('正文为空时只显示填写的名称', async () => {
    const sheet = await openSheet()
    sheet.submit('  画室  ', ' \n\t ')
    expect(sheet.alert()).toBe('片段内容不能为空：画室')
  })

  it('正文重复时显示提交的名称和合并空白后的预览', async () => {
    const body = '整理画纸\n  清洗画笔'
    const sheet = await openSheet([{ id: 'art', label: '收尾', body, createdAt: 1, updatedAt: 2 }])
    sheet.submit('画室', body)
    expect(sheet.alert()).toBe('已有相同内容的片段：画室（整理画纸 清洗画笔）')
  })

  it('正文重复且名称为空时取正文首行，忽略已有片段的名称', async () => {
    const body = '剪纸\n装裱'
    const sheet = await openSheet([{ id: 'paper', label: '手工课', body, createdAt: 1, updatedAt: 2 }])
    sheet.submit('', body)
    expect(sheet.alert()).toBe('已有相同内容的片段：剪纸（剪纸 装裱）')
  })

  it('列表已满时保留名称和多行正文中的中文括号', async () => {
    const items = Array.from({ length: 30 }, (_, i) => ({
      id: String(i), label: '写生', body: '风景' + i, createdAt: 1, updatedAt: 2,
    }))
    const sheet = await openSheet(items)
    sheet.submit('写生（春）', '取景（湖边）\n上色')
    expect(sheet.alert()).toBe('最多保存 30 个片段：写生（春）（取景（湖边） 上色）')
  })

  it('写入失败时显示提交的草稿', async () => {
    const sheet = await openSheet()
    sheet.submit('花园', '浇水\n松土')
    expect(sheet.storage.setItem).toHaveBeenCalledOnce()
    expect(sheet.alert()).toBe('保存失败，请检查设备存储：花园（浇水 松土）')
  })

  it('保存时读取常用片段失败也显示提交的草稿', async () => {
    const sheet = await openSheet()
    sheet.storage.getItem.mockImplementationOnce(() => { throw new Error('暂时无法读取') })
    sheet.submit('书房', '整理书架')
    expect(sheet.alert()).toBe('读取常用片段失败，请检查本地数据：书房（整理书架）')
  })

  it('onAdd 抛出异常时保留设备存储提示并附上目标', async () => {
    const sheet = await openSheet()
    sheet.onAdd.mockImplementationOnce(() => { throw new Error('暂时无法保存') })
    sheet.submit('展厅', '布置画架')
    expect(sheet.alert()).toBe('保存失败，请检查设备存储：展厅（布置画架）')
  })

  it('未填写名称时用正文首行作为名称', async () => {
    const sheet = await openSheet()
    sheet.submit('', '  调色\n铺纸')
    expect(sheet.alert()).toBe('保存失败，请检查设备存储：调色（调色 铺纸）')
  })

  it('名称只有空白时跳过正文开头的空行取首行', async () => {
    const sheet = await openSheet()
    sheet.submit(' \t ', ' \n  描边  \n填色')
    expect(sheet.alert()).toBe('保存失败，请检查设备存储：描边（描边 填色）')
  })

  it('名称和正文都为空时回退为新增片段', async () => {
    const sheet = await openSheet()
    sheet.submit('', '')
    expect(sheet.alert()).toBe('片段内容不能为空：新增片段')
  })

  it('名称和正文都只有空白时回退为新增片段', async () => {
    const sheet = await openSheet()
    sheet.submit(' \t ', '\n  \t\n')
    expect(sheet.alert()).toBe('片段内容不能为空：新增片段')
  })

  it('长名称和长正文分别截短，提示允许在长文本中换行', async () => {
    const sheet = await openSheet()
    sheet.submit('画'.repeat(MAX_SNIPPET_LABEL_LENGTH + 1), '纸'.repeat(501))
    const label = '画'.repeat(MAX_SNIPPET_LABEL_LENGTH - 1) + '…'
    const preview = '纸'.repeat(39) + '…'
    expect(sheet.alert()).toBe('片段内容不能超过 500 字：' + label + '（' + preview + '）')
    const paragraph = sheet.html().match(/<p role="alert"[^>]*>/)?.[0]
    expect(paragraph).toContain('min-w-0')
    expect(paragraph).toContain('[overflow-wrap:anywhere]')
  })

  it('名称和正文中的特殊字符按文本显示', async () => {
    const sheet = await openSheet()
    sheet.submit('春&秋', '<山水> & 花鸟')
    expect(sheet.alert()).toBe('保存失败，请检查设备存储：春&amp;秋（&lt;山水&gt; &amp; 花鸟）')
  })

  it.each(['input', 'textarea'] as const)('失败后编辑 %s 清除提示', async (type) => {
    const sheet = await openSheet()
    sheet.submit('庭院', '清扫落叶')
    expect(sheet.alert()).toBe('保存失败，请检查设备存储：庭院（清扫落叶）')
    sheet.change(type, '整理花盆')
    expect(sheet.html()).not.toContain('role="alert"')
  })

  it('失败后未编辑时保留草稿中的空白和换行', async () => {
    const sheet = await openSheet()
    const label = '  书房  '
    const body = '  整理书桌\n\n  摆放书本  '
    sheet.submit(label, body)
    expect(sheet.alert()).toBe('保存失败，请检查设备存储：书房（整理书桌 摆放书本）')
    const tree = sheet.render()
    expect(control(tree, 'input').props.value).toBe(label)
    expect(control(tree, 'textarea').props.value).toBe(body)
  })

  it('修改后再次写入失败时只显示第二次提交的目标', async () => {
    const sheet = await openSheet()
    sheet.submit('画室', '清洗画笔')
    expect(sheet.alert()).toBe('保存失败，请检查设备存储：画室（清洗画笔）')
    sheet.submit('展厅', '摆放画架\n挂画')
    expect(sheet.alert()).toBe('保存失败，请检查设备存储：展厅（摆放画架 挂画）')
    expect(sheet.onSaved).not.toHaveBeenCalled()
  })

  it('修改后重试成功时通知保存完成且不残留提示', async () => {
    const sheet = await openSheet()
    sheet.submit('花园', '播种')
    expect(sheet.alert()).toBe('保存失败，请检查设备存储：花园（播种）')
    expect(sheet.onSaved).not.toHaveBeenCalled()
    sheet.storage.setItem.mockReturnValueOnce(undefined)
    sheet.submit('花圃', '播种后浇水')
    expect(sheet.onAdd).toHaveBeenLastCalledWith({ label: '花圃', body: '播种后浇水' })
    expect(sheet.onSaved).toHaveBeenCalledOnce()
    expect(sheet.html()).not.toContain('role="alert"')
  })
})

describe('读取记录失败提示', () => {
  it.each([
    { source: null, message: '这条记录已删除' },
    { source: new Error('暂时无法读取'), message: '读取记录失败，请重试' },
  ])('只显示「$message」，不附加片段目标', async ({ source, message }) => {
    const sheet = await openSheet([], source)
    expect(sheet.alert()).toBe(message)
  })
})
