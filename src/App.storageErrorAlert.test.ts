import { cloneElement, createElement, Fragment, useEffect, useState, type JSX } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import App, { EDIT_UNDO_CONFLICT } from './App'
import { BatchTagBar } from './components/BatchTagBar'
import * as row from './components/EntryRow'
import { elements, renderWithHooks } from './components/noticeAuditTestUtils'
import * as strip from './components/PinnedStrip'
import { Timeline } from './components/Timeline'
import * as entriesState from './state/useEntries'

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

const message = '暂时无法保存'
const now = new Date(2026, 2, 4, 12).getTime()
const entry = { id: 'a', text: '林间小路', tags: [], createdAt: now, updatedAt: now }

function screen({ pinned = false, storageError = false, batchMode = false } = {}) {
  let error: string | null = storageError ? message : null
  let entries = [{ ...entry, pinned }]
  const fail = async (): Promise<never> => {
    error = message
    throw new Error(message)
  }
  type Entries = ReturnType<typeof entriesState.useEntries>
  const togglePin = vi.fn<Entries['togglePin']>(fail)
  const batchSetPinned = vi.fn<Entries['batchSetPinned']>(fail)
  const useEntries = entriesState.useEntries
  vi.spyOn(entriesState, 'useEntries').mockImplementation(store => ({
    ...useEntries(store), status: 'ready' as const, entries,
    error, togglePin, batchSetPinned,
  }))

  let app: JSX.Element[] = []
  let stripNodes: JSX.Element[] = []
  let rowNodes: JSX.Element[] = []
  const { PinnedStrip } = strip
  const { EntryRow } = row
  vi.spyOn(strip, 'PinnedStrip').mockImplementation(props => {
    const tree = PinnedStrip(props)
    stripNodes = elements(tree)
    return tree
  })
  vi.spyOn(row, 'EntryRow').mockImplementation(props => {
    const tree = EntryRow(props)
    rowNodes = elements(tree)
    return tree
  })

  // 分开保留 App、普通列表和多选列表的状态，避免切换时复用其他组件的模拟 hook。
  function Probe() {
    app = elements(App())
    return app.find(node => node.type === 'div' && typeof node.props.children === 'string' && (
      node.props.children.startsWith('存储出错：') || node.props.children === error
    )) ?? null
  }
  const renderApp = renderWithHooks(() => renderToStaticMarkup(createElement(Probe)))
  const timeline = () => app.find(node => node.type === Timeline)!
  const batch = () => app.find(node => node.type === BatchTagBar)!
  const draft = { ...entry, entryId: entry.id, text: '沿湖散步' }
  let restoring = false
  const renderList = renderWithHooks(() => renderToStaticMarkup(
    restoring ? cloneElement(timeline(), { restoredEdit: draft }) : timeline(),
  ))
  const renderSelection = renderWithHooks(() =>
    renderToStaticMarkup(createElement(Fragment, null, timeline(), batch())),
  )
  function render() {
    const global = renderApp()
    return global + (batch() ? renderSelection() : renderList())
  }

  function enterSelection() {
    const button = app.find(node => node.type === 'button' && [
      node.props.children, node.props['aria-label'], node.props.title,
    ].some(label => typeof label === 'string' && label.includes('多选')))
    if (button) return button.props.onClick()
    const header = app.find(node => node.props.onEnterSelection || node.props.onStartSelection)
    if (header) return (header.props.onEnterSelection ?? header.props.onStartSelection)()
    // 入口在未展开的子组件内时，通过相邻的选中项和两份草稿定位开关。
    const { calls, results } = vi.mocked(useState).mock
    const initial = calls.map((args: readonly unknown[]) => args[0])
    const mode = initial.findIndex((value, i) =>
      value === false && Array.isArray(initial[i + 1]) && initial[i + 2] === null && initial[i + 3] === null,
    )
    const state = results[mode]
    if (state?.type !== 'return') throw new Error('未找到多选开关')
    state.value[1](true)
  }

  function restoreDraft() {
    // 静态渲染不执行 effect，只触发接收这份草稿的行恢复逻辑。
    restoring = true
    render()
    const restore = vi.mocked(useEffect).mock.calls.find(([, deps]) =>
      deps?.includes(draft) && deps.includes(entry.id),
    )
    if (!restore) throw new Error('未找到草稿恢复操作')
    restore[0]()
    restoring = false
  }

  if (batchMode) {
    render()
    enterSelection()
  }

  return {
    render, togglePin, batchSetPinned, batch, timeline, enterSelection, restoreDraft,
    setEntries(next: typeof entries) { entries = next },
    setError(next: string | null) { error = next },
    strip: () => stripNodes,
    row: () => rowNodes,
  }
}

function expectLocalAlert(html: string, text: string, error = message) {
  expect(html).toContain(`>存储出错：${error}</div>`)
  expect(html).not.toMatch(/<div[^>]*role="alert"[^>]*>存储出错：/)
  expect(html.match(/role="alert"/g)).toHaveLength(1)
  expect(html.match(/<p[^>]*role="alert"[^>]*>([^<]+)<\/p>/)?.[1]).toBe(text)
}

function expectGlobalAlert(html: string, text = `存储出错：${message}`) {
  expect(html.match(/role="alert"/g)).toHaveLength(1)
  const alert = html.match(/<div\b([^>]*role="alert"[^>]*)>([^<]+)<\/div>/)
  expect(alert?.[2]).toBe(text)
  expect(alert?.[1]).not.toContain('aria-live')
}

it('只有全局存储错误时由全局提示播报', () => {
  const html = screen({ storageError: true }).render()
  expectGlobalAlert(html)
  expect(html.match(/role="alert"/g)).toHaveLength(1)
  expect(html).toMatch(/<div[^>]*role="alert"[^>]*>存储出错：暂时无法保存<\/div>/)
})

it('编辑撤销冲突按原文播报，不增加存储错误前缀', () => {
  const page = screen()
  page.setError(EDIT_UNDO_CONFLICT)
  const html = page.render()
  expectGlobalAlert(html, EDIT_UNDO_CONFLICT)
  expect(html).not.toContain('存储出错：')
})

async function failStripUnpin(page: ReturnType<typeof screen>) {
  const unpin = page.strip().find(node => node.props['aria-label'] === '取消置顶：林间小路')!
  await unpin.props.onClick()
  expect(page.togglePin).toHaveBeenCalledWith(entry.id)
  expectLocalAlert(page.render(), '取消置顶失败，请重试')
}

it('置顶区取消置顶失败时只有置顶区播报', async () => {
  const page = screen({ pinned: true })
  page.render()
  await failStripUnpin(page)
})

it('收起置顶区隐藏第四条的失败提示时由全局播报，展开后恢复局部播报', async () => {
  const page = screen()
  page.setEntries(['山谷', '河岸', '草地', entry.text].map((text, index) => ({
    ...entry, id: index === 3 ? entry.id : String(index), text, pinned: true,
    createdAt: now - index,
  })))
  const toggle = () => page.strip().find(node => node.props['aria-expanded'] !== undefined)!.props.onClick()
  page.render()
  toggle()
  page.render()
  await failStripUnpin(page)
  toggle()
  expectGlobalAlert(page.render())
  toggle()
  expectLocalAlert(page.render(), '取消置顶失败，请重试')
})

it('筛选暂时隐藏置顶失败行，确认已取消置顶后才清除旧提示', async () => {
  const page = screen({ pinned: true })
  page.render()
  await failStripUnpin(page)
  page.setEntries([{ ...entry, id: 'b', text: '湖边', pinned: true }])
  expectGlobalAlert(page.render())
  page.setEntries([{ ...entry, pinned: true }])
  expectLocalAlert(page.render(), '取消置顶失败，请重试')
  page.setEntries([{ ...entry, pinned: false }])
  expectGlobalAlert(page.render())
  page.setEntries([{ ...entry, pinned: true }])
  expectGlobalAlert(page.render())
})

function openActions(page: ReturnType<typeof screen>) {
  const actions = () => page.row().find(node => node.props.onTogglePin)
  if (!actions()) {
    page.row().find(node => node.props.onClick)!.props.onClick()
    page.render()
  }
  return actions()!.props
}

async function failRowPin(page: ReturnType<typeof screen>) {
  page.render()
  openActions(page).onTogglePin()
  await new Promise<void>(resolve => setTimeout(resolve, 0))
  expect(page.togglePin).toHaveBeenCalledWith(entry.id)
  expectLocalAlert(page.render(), '置顶失败，请重试')
}

it('时间线置顶失败时只有行内提示播报', async () => {
  await failRowPin(screen())
})

it.each(['编辑', '删除确认'])('进入%s时改由全局播报，取消后恢复行内失败提示', async mode => {
  const page = screen()
  await failRowPin(page)
  const actions = openActions(page)
  const target = mode === '编辑' ? 'Edit' : 'Delete'
  const action = Object.keys(actions).find(key => key.startsWith('on') && key.includes(target))
  if (!action) throw new Error('未找到行操作')
  actions[action]()
  expectGlobalAlert(page.render())
  const cancel = page.row().find(node => node.props.onCancel)?.props.onCancel ??
    page.row().find(node => node.type === 'button' && node.props.children === '取消')?.props.onClick
  cancel()
  expectLocalAlert(page.render(), '置顶失败，请重试')
})

it('恢复草稿进入编辑时改由全局提示播报', async () => {
  const page = screen()
  await failRowPin(page)
  page.restoreDraft()
  expectGlobalAlert(page.render())
})

it('其他入口改变置顶状态后切回原状态也不恢复行内失败提示', async () => {
  const page = screen()
  await failRowPin(page)
  page.setEntries([{ ...entry, pinned: true }])
  expectGlobalAlert(page.render())
  page.setEntries([{ ...entry, pinned: false }])
  expectGlobalAlert(page.render())
})

it('移除失败行后恢复同一条记录不恢复旧的行内提示', async () => {
  const page = screen()
  await failRowPin(page)
  page.setEntries([{ ...entry, id: 'b', text: '湖边', pinned: false }])
  expectGlobalAlert(page.render())
  page.setEntries([{ ...entry, pinned: false }])
  expectGlobalAlert(page.render())
})

it('另一操作更新了全局错误时仍由可见的行内失败提示播报', async () => {
  const page = screen()
  await failRowPin(page)
  page.setError('暂时无法删除')
  expectLocalAlert(page.render(), '置顶失败，请重试', '暂时无法删除')
})

it('成功写入清除全局错误后再次失败会重新播报', () => {
  const page = screen({ storageError: true })
  expectGlobalAlert(page.render())
  page.setError(null)
  const cleared = page.render()
  expect(cleared).not.toContain('存储出错：')
  expect(cleared).not.toContain('role="alert"')
  page.setError(message)
  expectGlobalAlert(page.render())
})

it('多选期间行内失败让全局提示播报，退出多选后恢复行内播报', async () => {
  const page = screen()
  await failRowPin(page)
  page.enterSelection()
  expectGlobalAlert(page.render())
  page.batch().props.onDone()
  expectLocalAlert(page.render(), '置顶失败，请重试')
})

it('进入多选会卸载置顶区，退出后不恢复旧的取消置顶失败提示', async () => {
  const page = screen({ pinned: true })
  page.render()
  await failStripUnpin(page)
  page.enterSelection()
  expectGlobalAlert(page.render())
  page.batch().props.onDone()
  expectGlobalAlert(page.render())
})

async function failBatchPin() {
  const page = screen({ batchMode: true })
  page.render()
  page.batch().props.onSelectAll()
  page.render()
  page.batch().props.onPin()
  await new Promise<void>(resolve => setTimeout(resolve, 0))
  expect(page.batchSetPinned).toHaveBeenCalledWith([entry.id], true)
  const html = page.render()
  expect(html).toContain('>存储出错：暂时无法保存</div>')
  expect(html).not.toContain('role="alert"')
  expect(html).toMatch(/<p role="status"[^>]*>批量操作失败，数据未修改。请重试。<\/p>/)
  return page
}

it('批量置顶失败时保留批量栏状态播报，全局提示不重复播报', async () => {
  await failBatchPin()
})

it('修改日期清除批量反馈后恢复全局播报', async () => {
  const page = await failBatchPin()
  page.batch().props.onDateInputChange('2026-03-05')
  const html = page.render()
  expect(html).not.toContain('批量操作失败')
  expectGlobalAlert(html)
})

it('批量置顶失败后取消选中仍保留批量栏状态播报，全局提示不重复播报', async () => {
  const page = await failBatchPin()
  expect(page.batch().props.selectedIds).toEqual([entry.id])
  page.timeline().props.onToggleSelect(entry.id)
  const html = page.render()
  expect(page.batch().props.selectedIds).toEqual([])
  expect(html).toMatch(/<p role="status"[^>]*>批量操作失败，数据未修改。请重试。<\/p>/)
  expect(html).toMatch(/<div(?![^>]*\brole=)[^>]*>存储出错：暂时无法保存<\/div>/)
  expect(html).not.toContain('role="alert"')
})

it('批量失败后退出多选恢复全局播报', async () => {
  const page = await failBatchPin()
  page.batch().props.onDone()
  const html = page.render()
  expect(html).not.toContain('批量操作失败')
  expectGlobalAlert(html)
})
