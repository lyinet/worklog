import { useEffect } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import { PinnedStrip } from '../components/PinnedStrip'
import { elements, renderWithHooks } from '../components/noticeAuditTestUtils'
import { groupByDay } from '../domain/grouping'
import type { Entry } from '../domain/types'
import { MemoryStore } from '../storage/types'
import { useEntries } from './useEntries'

vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof import('react')>()
  return {
    ...react,
    useState: vi.fn(react.useState),
    useRef: vi.fn(react.useRef),
    useMemo: (compute: () => unknown) => compute(),
    useCallback: (callback: unknown) => callback,
    useEffect: vi.fn(),
  }
})

const cleanups: Array<() => void> = []

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  vi.resetAllMocks()
})

const now = new Date(2026, 2, 4, 12).getTime()
const mountain: Entry = { id: 'a', text: '山景', tags: [], createdAt: now, updatedAt: now, pinned: true }
const coast: Entry = { ...mountain, id: 'b', text: '海边', createdAt: now - 1 }

async function setup(...entries: Entry[]) {
  const store = new MemoryStore()
  await store.putMany(entries.map(entry => ({ ...entry })))

  const render = renderWithHooks(() => {
    const api = useEntries(store)
    const strip = PinnedStrip({
      groups: groupByDay(api.entries, now),
      onJump: vi.fn(),
      onTogglePin: api.togglePin,
    })
    return { api, strip }
  })
  const view = () => render().api
  const strip = () => render().strip
  view()
  for (const [effect] of vi.mocked(useEffect).mock.calls) {
    const cleanup = effect()
    if (cleanup) cleanups.push(cleanup)
  }
  await vi.waitFor(() => expect(view().entries).toStrictEqual(entries))
  return { api: view(), store, view, strip }
}

it.each([
  ['置顶', false],
  ['取消置顶', true],
] as const)('单条%s连续两次写入失败都保留原记录，第三次可以保存', async (_, pinned) => {
  const original = { ...mountain, pinned }
  const { api, store, view } = await setup(original)
  const put = vi.spyOn(store, 'put')
  for (const cause of [new Error('暂时无法保存'), new Error('再次保存失败')]) {
    put.mockRejectedValueOnce(cause)
    await expect(api.togglePin('a')).rejects.toBe(cause)
    expect(view().error).toBe(cause.message)
    expect(view().entries).toStrictEqual([original])
    expect(await store.all()).toStrictEqual([original])
  }

  await expect(api.togglePin('a')).resolves.toBeUndefined()
  expect(view().error).toBeNull()
  expect(Boolean(view().entries[0]!.pinned)).toBe(!pinned)
  expect(await store.all()).toStrictEqual(view().entries)
})

it.each([
  ['置顶', false],
  ['取消置顶', true],
] as const)('批量%s写入失败时仍拒绝，重试成功后返回更新和跳过的条数', async (_, pinned) => {
  const originals = [mountain, coast].map(entry => ({ ...entry, pinned }))
  const { api, store, view } = await setup(...originals)
  const cause = new Error('暂时无法保存')
  vi.spyOn(store, 'putMany').mockRejectedValueOnce(cause)

  await expect(api.batchSetPinned(['a', 'b'], !pinned)).rejects.toBe(cause)
  expect(view().error).toBe(cause.message)
  expect(view().entries).toStrictEqual(originals)
  expect(await store.all()).toStrictEqual(originals)

  await expect(api.batchSetPinned(['a', 'b'], !pinned)).resolves.toStrictEqual({
    updatedCount: 2, skippedCount: 0,
  })
  expect(view().error).toBeNull()
  expect(view().entries.map(entry => Boolean(entry.pinned))).toEqual([!pinned, !pinned])
  expect(await store.all()).toStrictEqual(view().entries)
})

const failureLabel = '取消置顶失败，请重试'

async function openStrip(...entries: Entry[]) {
  const { store, view, strip } = await setup(...entries)
  vi.spyOn(store, 'put')
    .mockRejectedValueOnce(new Error('暂时无法保存'))
    .mockRejectedValueOnce(new Error('再次保存失败'))

  function row(entry: Entry) {
    const item = elements(strip()).find(item =>
      item.type === 'li' && renderToStaticMarkup(item).includes('取消置顶：' + entry.text))
    if (!item) throw new Error('未找到置顶记录')
    return item
  }

  function unpinButton(entry: Entry) {
    const button = elements(row(entry)).find(item =>
      item.props['aria-label'] === '取消置顶：' + entry.text)
    if (!button) throw new Error('未找到取消置顶按钮')
    return button
  }

  const alerts = (entry: Entry) => elements(row(entry))
    .filter(item => item.props.role === 'alert').map(item => item.props.children)
  return { store, view, strip, unpinButton, alerts }
}

it('取消置顶每次重试都清除提示，再次失败时恢复提示，成功后移出置顶区', async () => {
  const { store, view, strip, unpinButton, alerts } = await openStrip(mountain)
  for (let attempt = 0; attempt < 2; attempt++) {
    const button = unpinButton(mountain)
    expect(button.props.disabled).toBe(false)
    const pending = button.props.onClick()
    expect(unpinButton(mountain).props.disabled).toBe(true)
    expect(alerts(mountain)).toEqual([])
    await pending
    expect(view().entries).toStrictEqual([mountain])
    expect(alerts(mountain)).toEqual([failureLabel])
  }

  expect(unpinButton(mountain).props.disabled).toBe(false)
  const retry = unpinButton(mountain).props.onClick()
  expect(alerts(mountain)).toEqual([])
  await retry
  expect(strip()).toBeNull()
  expect((await store.all())[0]!.pinned).toBeFalsy()
})

it('两条记录依次取消置顶失败时，只有最后失败的行显示提示', async () => {
  const { store, view, unpinButton, alerts } = await openStrip(mountain, coast)
  await unpinButton(mountain).props.onClick()
  expect(alerts(mountain)).toEqual([failureLabel])
  expect(alerts(coast)).toEqual([])

  const pending = unpinButton(coast).props.onClick()
  expect(alerts(mountain)).toEqual([])
  expect(alerts(coast)).toEqual([])
  await pending
  expect(alerts(mountain)).toEqual([])
  expect(alerts(coast)).toEqual([failureLabel])
  expect(view().entries).toStrictEqual([mountain, coast])
  expect(await store.all()).toStrictEqual([mountain, coast])
})
