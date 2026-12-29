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

function nextTurn() {
  return new Promise<void>(resolve => setTimeout(resolve, 0))
}

function createRow(pinned: boolean, id = 'a') {
  const now = new Date(2026, 2, 4, 12).getTime()
  const onTogglePin = vi.fn<(id: string) => Promise<void>>()
    .mockResolvedValue(undefined)
    .mockRejectedValueOnce(new Error('暂时无法保存'))
  type RowProps = Parameters<typeof EntryRow>[0]
  const props: Partial<RowProps> = {
    entry: { id, text: '林间小路', tags: [], createdAt: now, updatedAt: now, pinned },
    rankedTags: [],
    onUpdate: vi.fn(),
    onTogglePin,
    onDelete: vi.fn(),
    onDuplicate: vi.fn(),
    onSaveAsSnippet: vi.fn(),
  }
  return { props: props as RowProps, onTogglePin }
}

function openActions(render: () => ReturnType<typeof EntryRow>) {
  const panel = () => elements(render()).find(item => item.props.onTogglePin)
  const alerts = () => elements(render())
    .filter(item => item.props.role === 'alert').map(item => item.props.children)

  function toggleActions() {
    const button = elements(render()).find(item => item.props['aria-label'] === '操作')
    if (!button) throw new Error('未找到操作按钮')
    button.props.onClick()
  }

  function actions() {
    const current = panel()
    if (!current) throw new Error('未找到置顶操作')
    return current.props
  }

  if (!panel()) toggleActions()
  return { actions, alerts, panel, toggleActions }
}

function openRow(pinned: boolean) {
  const { props, onTogglePin } = createRow(pinned)
  let current = props
  const render = renderWithHooks(() => EntryRow(current))
  function setProps(changes: Partial<typeof props>) {
    current = { ...current, ...changes }
  }
  return { initialEntry: props.entry, setProps, onTogglePin, ...openActions(render) }
}

const pinCases = [
  ['置顶', false, '置顶失败，请重试'],
  ['取消置顶', true, '取消置顶失败，请重试'],
] as const

it.each(pinCases)('时间线行%s失败后提示并恢复操作，重试开始时清除提示，成功后不再显示', async (_, pinned, message) => {
  const { actions, alerts, onTogglePin } = openRow(pinned)
  const unhandled = vi.fn()
  process.on('unhandledRejection', unhandled)
  try {
    expect(alerts()).toEqual([])
    const first = actions()
    first.onTogglePin()
    first.onTogglePin()
    expect(onTogglePin).toHaveBeenCalledTimes(1)
    expect(actions().busy).toBe(true)
    await nextTurn()

    expect(unhandled).not.toHaveBeenCalled()
    expect(actions().busy).toBe(false)
    expect(actions().pinned).toBe(pinned)
    expect(alerts()).toEqual([message])

    actions().onTogglePin()
    expect(onTogglePin).toHaveBeenCalledTimes(2)
    expect(actions().busy).toBe(true)
    expect(alerts()).toEqual([])
    await nextTurn()
    expect(actions().busy).toBe(false)
    expect(alerts()).toEqual([])
  } finally {
    process.off('unhandledRejection', unhandled)
  }
})

it.each(pinCases)('连续两次%s失败都重新显示一条提示，第三次成功后清除', async (_, pinned, message) => {
  const { actions, alerts, onTogglePin } = openRow(pinned)
  onTogglePin.mockRejectedValueOnce(new Error('再次保存失败'))

  for (let attempt = 1; attempt <= 2; attempt++) {
    actions().onTogglePin()
    expect(alerts()).toEqual([])
    await nextTurn()
    expect(alerts()).toEqual([message])
  }

  actions().onTogglePin()
  await nextTurn()
  expect(onTogglePin).toHaveBeenCalledTimes(3)
  expect(alerts()).toEqual([])
})

it('收起时间线行的操作区后仍能看到置顶失败提示，重新展开后可以重试', async () => {
  const { actions, alerts, onTogglePin, panel, toggleActions } = openRow(false)
  actions().onTogglePin()
  await nextTurn()
  toggleActions()
  expect(panel()).toBeUndefined()
  expect(alerts()).toEqual(['置顶失败，请重试'])

  toggleActions()
  expect(alerts()).toEqual(['置顶失败，请重试'])
  expect(actions().busy).toBe(false)
  actions().onTogglePin()
  await nextTurn()
  expect(onTogglePin).toHaveBeenCalledTimes(2)
  expect(alerts()).toEqual([])
})

it.each(pinCases)('%s失败后，外部改变置顶状态再切回也不会恢复旧提示', async (_, pinned, message) => {
  const { initialEntry, setProps, actions, alerts } = openRow(pinned)
  actions().onTogglePin()
  await nextTurn()
  expect(alerts()).toEqual([message])

  setProps({ entry: { ...initialEntry, pinned: !pinned } })
  expect(alerts()).toEqual([])
  expect(actions().pinned).toBe(!pinned)
  setProps({ entry: initialEntry })
  expect(alerts()).toEqual([])
  expect(actions().pinned).toBe(pinned)
})

it('同一行切换到另一条未置顶记录再切回时，旧提示不会重现', async () => {
  const { initialEntry, setProps, actions, alerts } = openRow(false)
  actions().onTogglePin()
  await nextTurn()
  expect(alerts()).toEqual(['置顶失败，请重试'])

  setProps({ entry: { ...initialEntry, id: 'b', text: '河边步道' } })
  expect(alerts()).toEqual([])
  setProps({ entry: initialEntry })
  expect(alerts()).toEqual([])
})

it('进入多选后不显示行内操作和之前的置顶失败提示', async () => {
  const { setProps, actions, alerts, panel } = openRow(false)
  actions().onTogglePin()
  await nextTurn()
  expect(alerts()).toEqual(['置顶失败，请重试'])

  setProps({ selectionMode: true })
  expect(panel()).toBeUndefined()
  expect(alerts()).toEqual([])
})

it('两行分别失败时各自保留提示，重试成功只清除本行提示', async () => {
  const first = createRow(false, 'a')
  const second = createRow(true, 'b')
  const render = renderWithHooks(() => [EntryRow(first.props), EntryRow(second.props)] as const)
  const a = openActions(() => render()[0])
  const b = openActions(() => render()[1])

  a.actions().onTogglePin()
  await nextTurn()
  expect(a.alerts()).toEqual(['置顶失败，请重试'])
  expect(b.alerts()).toEqual([])

  b.actions().onTogglePin()
  await nextTurn()
  expect(a.alerts()).toEqual(['置顶失败，请重试'])
  expect(b.alerts()).toEqual(['取消置顶失败，请重试'])

  a.actions().onTogglePin()
  await nextTurn()
  expect(a.alerts()).toEqual([])
  expect(b.alerts()).toEqual(['取消置顶失败，请重试'])
})
