import { afterEach, expect, it, vi } from 'vitest'
import { EntryRow } from './EntryRow'
import { elements, renderWithHooks } from './noticeAuditTestUtils'

vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof import('react')>()
  return {
    ...react,
    useState: vi.fn(react.useState),
    useRef: vi.fn(react.useRef),
    useMemo: (compute: () => unknown) => compute(),
    useCallback: (callback: unknown) => callback,
    useEffect: vi.fn(),
    useId: () => 'row-a',
  }
})

afterEach(() => { vi.resetAllMocks() })

async function enterSelectionAfterFailure() {
  const now = new Date(2026, 2, 4, 12).getTime()
  type RowProps = Parameters<typeof EntryRow>[0]
  const props: Partial<RowProps> = {
    entry: { id: 'a', text: '山间小径', tags: [], createdAt: now, updatedAt: now, pinned: true },
    rankedTags: [],
    onUpdate: vi.fn(),
    onTogglePin: vi.fn<(id: string) => Promise<void>>().mockRejectedValue(new Error('暂时无法保存')),
    onDelete: vi.fn(),
    onDuplicate: vi.fn(),
    onSaveAsSnippet: vi.fn(),
  }
  let current = props as RowProps
  const render = renderWithHooks(() => EntryRow(current))
  const panel = () => elements(render()).find(item => item.props.onTogglePin)
  function alerts({ selectionMode, pinned }: { selectionMode: boolean; pinned: boolean }) {
    current = { ...current, selectionMode, entry: { ...current.entry, pinned } }
    return elements(render()).filter(item => item.props.role === 'alert').map(item => item.props.children)
  }

  if (!panel()) {
    const button = elements(render()).find(item => item.props['aria-label'] === '操作')
    if (!button) throw new Error('未找到操作按钮')
    button.props.onClick()
  }
  const actions = panel()
  if (!actions) throw new Error('未找到置顶操作')
  actions.props.onTogglePin()
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(alerts({ selectionMode: false, pinned: true })).toEqual(['取消置顶失败，请重试'])
  expect(alerts({ selectionMode: true, pinned: true })).toEqual([])
  return alerts
}

it('多选期间置顶状态未变，退出后仍提示未解决的取消置顶失败', async () => {
  const alerts = await enterSelectionAfterFailure()
  expect(alerts({ selectionMode: false, pinned: true })).toEqual(['取消置顶失败，请重试'])
})

it('多选期间取消置顶再置顶，退出后不恢复旧提示', async () => {
  const alerts = await enterSelectionAfterFailure()
  expect(alerts({ selectionMode: true, pinned: false })).toEqual([])
  expect(alerts({ selectionMode: true, pinned: true })).toEqual([])
  expect(alerts({ selectionMode: false, pinned: true })).toEqual([])
})
