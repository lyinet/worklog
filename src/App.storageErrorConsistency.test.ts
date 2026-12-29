import { createElement, Fragment, type JSX } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import App, { EDIT_UNDO_CONFLICT } from './App'
import * as row from './components/EntryRow'
import { elements, renderWithHooks } from './components/noticeAuditTestUtils'
import { Timeline } from './components/Timeline'
import * as notifications from './state/notificationEntries'
import * as entriesState from './state/useEntries'
import { MemoryStore, type EntryStore } from './storage/types'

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

const now = new Date(2026, 2, 4, 12).getTime()
const entry = { id: 'a', text: '林间散步', tags: [], createdAt: now, updatedAt: now }

async function screen() {
  const store = new MemoryStore()
  await store.put(entry)
  const useEntries = entriesState.useEntries
  let api!: entriesState.UseEntries
  vi.spyOn(entriesState, 'useEntries').mockImplementation(() => {
    api = useEntries(store)
    return api
  })

  let timeline: JSX.Element | undefined
  function Probe() {
    const nodes = elements(App())
    timeline = nodes.find(node => node.type === Timeline)
    const notices = nodes.filter(node =>
      node.type === 'p' || (node.type === 'div' && typeof node.props.children === 'string'),
    )
    return createElement(Fragment, null, ...notices)
  }
  const render = renderWithHooks(() => renderToStaticMarkup(createElement(Probe)))
  // 静态渲染不执行加载操作，手动读取后再触发写入。
  render()
  await api.reload()
  render()

  return {
    store, render,
    get api() { return api },
    get timeline() { return timeline! },
    duplicate: () => timeline!.props.onDuplicate(entry.id),
  }
}

type Page = Awaited<ReturnType<typeof screen>>

function expectAlert(page: Page, error: string, text = `存储出错：${error}`) {
  const html = page.render()
  expect(page.api.error).toBe(error)
  expect(html.match(/role="alert"/g)).toHaveLength(1)
  expect(html.match(/<div\b[^>]*role="alert"[^>]*>([^<]+)<\/div>/)?.[1]).toBe(text)
  return html
}

function expectCleared(page: Page) {
  const html = page.render()
  expect(page.api.error).toBeNull()
  expect(html).not.toContain('存储出错：')
  expect(html).not.toContain(EDIT_UNDO_CONFLICT)
  expect(html).not.toContain('role="alert"')
  return html
}

function expectCopyStatus(html: string) {
  expect(html).toMatch(/<p\b[^>]*role="status"[^>]*>已复制为新记录<\/p>/)
}

function hasApplyChanges(store: EntryStore): store is EntryStore & Required<Pick<EntryStore, 'applyChanges'>> {
  return typeof store.applyChanges === 'function'
}

// 置顶、删除和恢复可能走事务，也可能直接写回记录。
function failWrites(store: EntryStore, message: string) {
  const error = new Error(message)
  const put = vi.spyOn(store, 'put').mockRejectedValue(error)
  const putMany = vi.spyOn(store, 'putMany').mockRejectedValue(error)
  const apply = hasApplyChanges(store) ? vi.spyOn(store, 'applyChanges').mockRejectedValue(error) : undefined
  return () => {
    put.mockRestore()
    putMany.mockRestore()
    apply?.mockRestore()
  }
}

it('单条删除失败时全局播报，重试成功后清除', async () => {
  const page = await screen()
  const resume = failWrites(page.store, '暂时无法删除')
  await page.api.remove(entry.id)
  expectAlert(page, '暂时无法删除')
  expect(page.api.entries).toEqual([entry])

  resume()
  expect(await page.api.remove(entry.id)).toBe(1)
  expectCleared(page)
  expect(page.api.entries).toHaveLength(0)
})

it.each(['新增', '复制'])('单条删除失败后成功%s清除全局错误', async action => {
  const page = await screen()
  const resume = failWrites(page.store, '暂时无法删除')
  await page.api.remove(entry.id)
  expectAlert(page, '暂时无法删除')
  resume()

  // 乐观更新已发布但记录尚未写入时，保留上一次错误。
  const write = page.store.put.bind(page.store)
  let pending: string | undefined
  vi.spyOn(page.store, 'put').mockImplementationOnce(next => {
    pending = page.render()
    return write(next)
  })
  if (action === '新增') {
    expect(await page.api.add('观察云朵')).toMatchObject({ text: '观察云朵' })
  } else {
    await page.duplicate()
  }
  expect(pending).toMatch(/<div\b[^>]*role="alert"[^>]*>存储出错：暂时无法删除<\/div>/)
  const html = expectCleared(page)
  expect(page.api.entries).toHaveLength(2)
  if (action === '复制') expectCopyStatus(html)
})

it('撤销删除失败时全局播报，再次撤销恢复记录并清除提示', async () => {
  const page = await screen()
  expect(await page.api.remove(entry.id)).toBe(1)
  page.render()
  const resume = failWrites(page.store, '暂时无法恢复')
  await page.api.undoRemove()
  expectAlert(page, '暂时无法恢复')
  expect(page.api.entries).toHaveLength(0)

  resume()
  await page.api.undoRemove()
  expectCleared(page)
  expect(page.api.entries.map(item => item.id)).toEqual([entry.id])
})

it('复制失败时只有全局错误，重试成功后改为复制成功提示', async () => {
  const page = await screen()
  vi.spyOn(page.store, 'put').mockRejectedValueOnce(new Error('暂时无法复制'))
  await page.duplicate()
  const failed = expectAlert(page, '暂时无法复制')
  expect(failed).not.toContain('已复制为新记录')
  expect(page.api.entries).toHaveLength(1)

  await page.duplicate()
  const html = expectCleared(page)
  expectCopyStatus(html)
  expect(page.api.entries).toHaveLength(2)
})

it('复制成功提示仍在时再次复制失败，移除旧成功提示并重新播报错误', async () => {
  const page = await screen()
  await page.duplicate()
  const html = expectCleared(page)
  expectCopyStatus(html)

  vi.spyOn(page.store, 'put').mockRejectedValueOnce(new Error('暂时无法复制'))
  await page.duplicate()
  const failed = expectAlert(page, '暂时无法复制')
  expect(failed).not.toContain('已复制为新记录')
  expect(page.api.entries).toHaveLength(2)
})

it('新增失败后未写入时保留提示，成功重试后清除，下一次失败重新播报', async () => {
  const page = await screen()
  const put = vi.spyOn(page.store, 'put').mockRejectedValueOnce(new Error('暂时无法新增'))
  expect(await page.api.add('观察白鹭')).toBeNull()
  expectAlert(page, '暂时无法新增')
  expect(await page.api.add('   ')).toBeNull()
  expectAlert(page, '暂时无法新增')
  expect(await page.api.duplicate('b')).toBeNull()
  expectAlert(page, '暂时无法新增')
  expect(put).toHaveBeenCalledTimes(1)

  expect(await page.api.add('观察白鹭')).toMatchObject({ text: '观察白鹭' })
  expectCleared(page)
  put.mockRejectedValueOnce(new Error('暂时无法新增'))
  expect(await page.api.add('观察松鼠')).toBeNull()
  expectAlert(page, '暂时无法新增')
})

it('编辑保存失败时回滚并全局播报，重试成功后清除', async () => {
  const page = await screen()
  vi.spyOn(page.store, 'put').mockRejectedValueOnce(new Error('暂时无法保存'))
  expect(await page.api.update(entry.id, '林间慢跑')).toBe(false)
  expectAlert(page, '暂时无法保存')
  expect(page.api.entries[0]?.text).toBe(entry.text)

  expect(await page.api.update(entry.id, '林间慢跑')).toBe(true)
  expectCleared(page)
  expect(page.api.entries[0]?.text).toBe('林间慢跑')
})

it('编辑保存失败后成功新增清除错误，原记录保持不变', async () => {
  const page = await screen()
  vi.spyOn(page.store, 'put').mockRejectedValueOnce(new Error('暂时无法保存'))
  expect(await page.api.update(entry.id, '林间慢跑')).toBe(false)
  expectAlert(page, '暂时无法保存')

  expect(await page.api.add('观赏晚霞')).toMatchObject({ text: '观赏晚霞' })
  expectCleared(page)
  expect(page.api.entries).toContainEqual(entry)
})

async function screenWithEditConflict() {
  const page = await screen()
  expect(await page.api.update(entry.id, '林间慢跑')).toBe(true)
  page.render()
  await page.store.put({ ...entry, text: '沿溪漫步', updatedAt: Date.now() + 1 })
  await page.api.undoEdit()
  const html = expectAlert(page, EDIT_UNDO_CONFLICT, EDIT_UNDO_CONFLICT)
  expect(html).not.toContain('存储出错：')
  expect(page.api.entries[0]?.text).toBe('沿溪漫步')
  return page
}

it('编辑撤销冲突按原文播报，随后成功新增清除冲突', async () => {
  const page = await screenWithEditConflict()
  expect(await page.api.add('观赏晚霞')).toMatchObject({ text: '观赏晚霞' })
  expectCleared(page)
})

it('编辑撤销冲突后成功删除清除冲突原文', async () => {
  const page = await screenWithEditConflict()
  expect(await page.api.remove(entry.id)).toBe(1)
  expectCleared(page)
  expect(page.api.entries).toHaveLength(0)
})

it('编辑撤销冲突后成功复制清除冲突原文并显示成功提示', async () => {
  const page = await screenWithEditConflict()
  await page.duplicate()
  const html = expectCleared(page)
  expectCopyStatus(html)
  expect(page.api.entries).toHaveLength(2)
})

it('编辑撤销冲突后未修改时保留原文，成功保存修改后清除', async () => {
  const page = await screenWithEditConflict()
  expect(await page.api.update(entry.id, '沿溪漫步')).toBe(true)
  expectAlert(page, EDIT_UNDO_CONFLICT, EDIT_UNDO_CONFLICT)
  expect(await page.api.update(entry.id, '沿溪慢跑')).toBe(true)
  expectCleared(page)
  expect(page.api.entries[0]?.text).toBe('沿溪慢跑')
})

it.each(['删除', '编辑', '复制'])('另一条记录%s失败时由旧置顶提示播报，隐藏后全局播报最新错误', async action => {
  const page = await screen()
  await page.store.put({ ...entry, id: 'b', text: '河边观鸟', createdAt: now + 1, updatedAt: now + 1 })
  await page.api.reload()
  page.render()

  let nodes: JSX.Element[] = []
  const { EntryRow } = row
  vi.spyOn(row, 'EntryRow').mockImplementation(props => {
    const tree = EntryRow(props)
    if (props.entry.id === entry.id) nodes = elements(tree)
    return tree
  })
  const renderList = renderWithHooks(() => renderToStaticMarkup(page.timeline))
  function openActions() {
    const actions = () => nodes.find(node => node.props.onTogglePin)
    if (!actions()) {
      nodes.find(node => node.props.onClick)!.props.onClick()
      renderList()
    }
    return actions()!.props
  }

  renderList()
  const resume = failWrites(page.store, '暂时无法置顶')
  openActions().onTogglePin()
  await new Promise<void>(resolve => setTimeout(resolve, 0))
  resume()
  page.render()
  expect(page.api.error).toBe('暂时无法置顶')
  expect(renderList()).toContain('置顶失败，请重试')

  const message = `暂时无法${action}`
  const restore = failWrites(page.store, message)
  if (action === '删除') await page.api.remove('b')
  else if (action === '编辑') expect(await page.api.update('b', '河边写生')).toBe(false)
  else await page.timeline.props.onDuplicate('b')
  restore()

  const global = page.render()
  expect(page.api.error).toBe(message)
  expect(global).toMatch(/<div(?![^>]*\brole=)[^>]*>存储出错：/)
  expect(global).toContain(`>存储出错：${message}</div>`)
  expect(global).not.toContain('role="alert"')
  const list = renderList()
  expect(list.match(/role="alert"/g)).toHaveLength(1)
  expect(list).toMatch(/<p[^>]*role="alert"[^>]*>置顶失败，请重试<\/p>/)

  openActions().onEdit()
  expectAlert(page, message)
  expect(renderList()).not.toContain('置顶失败，请重试')
})

const source = { id: 'b', createdAt: now }
const notice = { ...entry, ...source, text: '湖畔写生' }

async function screenWithAddError() {
  const page = await screen()
  const put = vi.spyOn(page.store, 'put').mockRejectedValueOnce(new Error('暂时无法新增'))
  expect(await page.api.add('观察飞鸟')).toBeNull()
  expectAlert(page, '暂时无法新增')
  put.mockClear()
  return { page, put }
}

// 在通知保存函数的边界模拟保存结果，列表同步和错误状态由真实 hook 处理。
it('通知新增写入失败时更新全局错误，重试写入后清除', async () => {
  const { page, put } = await screenWithAddError()
  vi.spyOn(notifications, 'saveNotificationEntry').mockImplementation(async (store, text, origin, onInserted) => {
    const saved = { ...notice, ...origin, text }
    await store.put(saved)
    onInserted?.()
    return saved
  })
  put.mockRejectedValueOnce(new Error('暂时无法写入'))
  expect(await page.api.add(notice.text, source)).toBeNull()
  expectAlert(page, '暂时无法写入')
  expect(page.api.entries).toEqual([entry])

  expect(await page.api.add(notice.text, source)).toEqual(notice)
  expect(put).toHaveBeenCalledTimes(2)
  expectCleared(page)
  expect(page.api.entries).toContainEqual(notice)
})

it('已有通知记录同步到列表以及再次收到时均不清除旧错误', async () => {
  const { page, put } = await screenWithAddError()
  vi.spyOn(notifications, 'saveNotificationEntry').mockResolvedValue(notice)
  expect(await page.api.add(notice.text, source)).toEqual(notice)
  expectAlert(page, '暂时无法新增')
  expect(page.api.entries).toContainEqual(notice)

  expect(await page.api.add(notice.text, source)).toEqual(notice)
  expectAlert(page, '暂时无法新增')
  expect(page.api.entries).toHaveLength(2)
  expect(put).not.toHaveBeenCalled()
})

it('通知返回已删除记录时不恢复记录也不清除旧错误', async () => {
  const { page, put } = await screenWithAddError()
  const removed = { ...notice, deleteAfter: Date.now() + 60000 }
  vi.spyOn(notifications, 'saveNotificationEntry').mockResolvedValue(removed)
  expect(await page.api.add(notice.text, source)).toEqual(removed)
  expectAlert(page, '暂时无法新增')
  expect(page.api.entries).toEqual([entry])
  expect(put).not.toHaveBeenCalled()
})
