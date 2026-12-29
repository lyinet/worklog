import { afterEach, expect, it, vi } from 'vitest'
import { groupByDay } from '../domain/grouping'
import type { Entry } from '../domain/types'
import { PinnedStrip } from './PinnedStrip'
import { elements, renderWithHooks } from './noticeAuditTestUtils'

vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof import('react')>()
  return {
    ...react,
    useState: vi.fn(react.useState),
    useRef: vi.fn(react.useRef),
    useMemo: (compute: () => unknown) => compute(),
  }
})

afterEach(() => { vi.resetAllMocks() })

const now = new Date(2026, 2, 4, 12).getTime()
const hill: Entry = { id: 'a', text: '山丘', tags: [], createdAt: now, updatedAt: now, pinned: true }
const pond: Entry = { ...hill, id: 'b', text: '池塘', createdAt: now - 1 }
const failure = '取消置顶失败，请重试'

function openStrip(entries: Entry[]) {
  let groups = groupByDay(entries, now)
  const onTogglePin = vi.fn<(id: string) => Promise<void>>()
    .mockRejectedValue(new Error('暂时无法保存'))
  const render = renderWithHooks(() => PinnedStrip({ groups, onJump: vi.fn(), onTogglePin }))

  function setEntries(next: Entry[]) {
    groups = groupByDay(next, now)
  }

  function row(entry: Entry) {
    for (const item of elements(render())) {
      if (item.type !== 'li') continue
      const children = elements(item)
      const button = children.find(child => child.props['aria-label'] === '取消置顶：' + entry.text)
      if (!button) continue
      return {
        unpin: button.props.onClick,
        alerts: children.filter(child => child.props.role === 'alert').map(child => child.props.children),
      }
    }
    return undefined
  }

  function toggleExpanded() {
    const button = elements(render()).find(item => item.props['aria-expanded'] !== undefined)
    if (!button) throw new Error('未找到展开或收起按钮')
    button.props.onClick()
  }

  return { render, setEntries, row, toggleExpanded }
}

it('从其他入口取消置顶再置顶，同一条记录不恢复旧提示', async () => {
  const { setEntries, row } = openStrip([hill, pond])
  await row(hill)!.unpin()
  expect(row(hill)?.alerts).toEqual([failure])

  setEntries([{ ...hill, pinned: false }, pond])
  expect(row(hill)).toBeUndefined()
  expect(row(pond)?.alerts).toEqual([])
  setEntries([hill, pond])
  expect(row(hill)?.alerts).toEqual([])
})

it('筛选后最后一条记录以未置顶状态回到分组，再置顶不恢复旧提示', async () => {
  const { render, setEntries, row } = openStrip([hill])
  await row(hill)!.unpin()
  expect(row(hill)?.alerts).toEqual([failure])

  setEntries([])
  expect(render()).toBeNull()
  setEntries([{ ...hill, pinned: false }])
  expect(render()).toBeNull()
  setEntries([hill])
  expect(row(hill)?.alerts).toEqual([])
})

it('筛选隐藏仍置顶的失败记录，清除筛选后只在原行恢复提示', async () => {
  const { setEntries, row } = openStrip([hill, pond])
  await row(hill)!.unpin()
  expect(row(hill)?.alerts).toEqual([failure])

  setEntries([pond])
  expect(row(hill)).toBeUndefined()
  expect(row(pond)?.alerts).toEqual([])
  setEntries([hill, pond])
  expect(row(hill)?.alerts).toEqual([failure])
  expect(row(pond)?.alerts).toEqual([])
})

it('筛选结果为空，清除筛选后仍置顶的记录保留失败提示', async () => {
  const { render, setEntries, row } = openStrip([hill])
  await row(hill)!.unpin()
  expect(row(hill)?.alerts).toEqual([failure])

  setEntries([])
  expect(render()).toBeNull()
  setEntries([hill])
  expect(row(hill)?.alerts).toEqual([failure])
})

it('其他记录移出分组时，仍在置顶列表的记录保留提示', async () => {
  const { setEntries, row } = openStrip([hill, pond])
  await row(pond)!.unpin()
  expect(row(pond)?.alerts).toEqual([failure])

  setEntries([{ ...pond }])
  expect(row(pond)?.alerts).toEqual([failure])
  setEntries([hill, pond])
  expect(row(hill)?.alerts).toEqual([])
  expect(row(pond)?.alerts).toEqual([failure])
})

it('第四条取消置顶失败后，收起再展开仍只在该行提示', async () => {
  const path = { ...hill, id: 'c', text: '小路', createdAt: now - 2 }
  const grove = { ...hill, id: 'd', text: '树林', createdAt: now - 3 }
  const { row, toggleExpanded } = openStrip([hill, pond, path, grove])
  expect(row(grove)).toBeUndefined()
  toggleExpanded()
  await row(grove)!.unpin()
  expect(row(grove)?.alerts).toEqual([failure])

  toggleExpanded()
  expect(row(grove)).toBeUndefined()
  for (const entry of [hill, pond, path]) expect(row(entry)?.alerts).toEqual([])
  toggleExpanded()
  expect(row(grove)?.alerts).toEqual([failure])
  for (const entry of [hill, pond, path]) expect(row(entry)?.alerts).toEqual([])
})
