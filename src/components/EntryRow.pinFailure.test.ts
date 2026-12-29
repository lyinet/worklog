import process from 'node:process'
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

it.each([
  ['置顶', false],
  ['取消置顶', true],
] as const)('时间线行连续两次%s失败均无未处理的拒绝，恢复后可第三次点击', async (_, pinned) => {
  const now = new Date(2026, 2, 4, 12).getTime()
  const onTogglePin = vi.fn<(id: string) => Promise<void>>()
    .mockRejectedValueOnce(new Error('暂时无法保存'))
    .mockRejectedValueOnce(new Error('再次保存失败'))
    .mockResolvedValueOnce(undefined)
  type RowProps = Parameters<typeof EntryRow>[0]
  const props: Partial<RowProps> = {
    entry: { id: 'a', text: '山景', tags: [], createdAt: now, updatedAt: now, pinned },
    rankedTags: [],
    onUpdate: vi.fn(),
    onTogglePin,
    onDelete: vi.fn(),
    onDuplicate: vi.fn(),
    onSaveAsSnippet: vi.fn(),
  }
  const render = renderWithHooks(() => EntryRow(props as RowProps))
  const first = elements(render())
  if (!first.some(item => item.props.onTogglePin)) {
    const expand = first.find(item => item.props['aria-expanded'] === false)
    if (!expand) throw new Error('未找到展开按钮')
    expand.props.onClick()
  }

  function actions() {
    const panel = elements(render()).find(item => item.props.onTogglePin)
    if (!panel) throw new Error('未找到置顶操作')
    return panel.props
  }

  const unhandled = vi.fn()
  process.on('unhandledRejection', unhandled)
  try {
    for (let attempt = 1; attempt <= 3; attempt++) {
      const panel = actions()
      expect(panel.pinned).toBe(pinned)
      expect(panel.busy).toBe(false)
      panel.onTogglePin()
      expect(onTogglePin).toHaveBeenCalledTimes(attempt)
      expect(onTogglePin).toHaveBeenNthCalledWith(attempt, 'a')
      expect(actions().busy).toBe(true)
      await new Promise(resolve => setTimeout(resolve, 0))
      expect(unhandled).not.toHaveBeenCalled()
      expect(actions().busy).toBe(false)
    }
  } finally {
    process.off('unhandledRejection', unhandled)
  }
})
