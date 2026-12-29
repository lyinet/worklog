import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import { groupByDay } from '../domain/grouping'
import { pinnedSummary } from '../domain/pinnedStrip'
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

function openStrip(texts = ['山景', '海边']) {
  const now = new Date(2026, 2, 4, 12).getTime()
  const groups = groupByDay(texts.map((text, index) => ({
    id: String(index), text, tags: [], createdAt: now - index, updatedAt: now, pinned: true,
  })), now)
  const onTogglePin = vi.fn<(id: string) => Promise<void>>()
    .mockRejectedValue(new Error('暂时无法保存'))
  const render = renderWithHooks(() => PinnedStrip({ groups, onJump: vi.fn(), onTogglePin }))

  function row(label: string) {
    const item = elements(render()).find(item =>
      item.type === 'li' && renderToStaticMarkup(item).includes('取消置顶：' + label))
    if (!item) throw new Error('未找到置顶记录')
    return item
  }
  function unpin(label: string) {
    const button = elements(row(label)).find(item => item.props['aria-label'] === '取消置顶：' + label)
    if (!button || button.props.disabled) throw new Error('无法取消置顶')
    return button.props.onClick()
  }
  const alerts = (label: string) => elements(row(label))
    .filter(item => item.props.role === 'alert').map(item => item.props.children)
  return { row, unpin, onTogglePin, alerts }
}

it('取消置顶失败只在对应摘要所在行提示，重试成功后消失', async () => {
  const { row, unpin, onTogglePin } = openStrip()
  await unpin('海边')
  expect(onTogglePin).toHaveBeenCalledWith('1')
  expect(renderToStaticMarkup(row('海边'))).toMatch(/<p role="alert"[^>]*>取消置顶失败，请重试<\/p>/)
  expect(renderToStaticMarkup(row('山景'))).not.toContain('role="alert"')
  onTogglePin.mockResolvedValueOnce(undefined)
  await unpin('海边')
  expect(onTogglePin).toHaveBeenCalledTimes(2)
  expect(renderToStaticMarkup(row('海边'))).not.toContain('role="alert"')
})

it('另一条取消置顶失败时只保留最新一行的提示', async () => {
  const { unpin, alerts, onTogglePin } = openStrip()
  await unpin('海边')
  expect(alerts('海边')).toEqual(['取消置顶失败，请重试'])
  await unpin('山景')
  expect(onTogglePin.mock.calls).toEqual([['1'], ['0']])
  expect(alerts('海边')).toEqual([])
  expect(alerts('山景')).toEqual(['取消置顶失败，请重试'])
})

it('同一行重试再次失败时不重复显示提示', async () => {
  const { unpin, alerts, onTogglePin } = openStrip()
  await unpin('山景')
  expect(alerts('山景')).toEqual(['取消置顶失败，请重试'])
  await unpin('山景')
  expect(onTogglePin.mock.calls).toEqual([['0'], ['0']])
  expect(alerts('山景')).toEqual(['取消置顶失败，请重试'])
  expect(alerts('海边')).toEqual([])
})

it('长记录的取消按钮使用摘要，失败提示不重复摘要', async () => {
  const text = '山间小路'.repeat(80)
  const label = pinnedSummary(text)
  const { unpin, alerts, row } = openStrip([text, '海边'])
  await unpin(label)
  expect(renderToStaticMarkup(row(label))).toMatch(/<span[^>]*truncate[^>]*>山间小路/)
  expect(alerts(label)).toEqual(['取消置顶失败，请重试'])
  expect(alerts('海边')).toEqual([])
})
