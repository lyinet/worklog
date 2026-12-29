import { createElement, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { toggleEntryPin } from '../domain/entries'
import { groupByDay } from '../domain/grouping'
import { hideRemoval, initialRemovalState, undoRemoval } from '../domain/removal'
import { applyFilters } from '../domain/search'
import { dayKey } from '../domain/time'
import type { Entry, ReviewOrder } from '../domain/types'
import { entryRowId } from './entryJump'
import { usePinnedStrip } from './PinnedStrip'
import { Timeline } from './Timeline'

const now = new Date(2026, 2, 4, 12).getTime()
const yesterday = new Date(2026, 2, 3, 12).getTime()

function entry(id: string, changes: Partial<Entry> = {}): Entry {
  return { id, text: id, tags: [], createdAt: now, updatedAt: now, pinned: true, ...changes }
}

function renderTimeline(entries: Entry[], highlightQuery = '', reviewOrder: ReviewOrder = 'newest') {
  return renderToStaticMarkup(createElement(Timeline, {
    groups: groupByDay(entries, now, reviewOrder),
    reviewOrder,
    onReviewOrderChange: vi.fn(),
    preserveLineBreaks: false,
    onPreserveLineBreaksChange: vi.fn(),
    rankedTags: [],
    onUpdate: vi.fn(),
    onTogglePin: vi.fn(),
    onDuplicate: vi.fn(),
    onSaveAsSnippet: vi.fn(),
    onDelete: vi.fn(),
    onTagClick: vi.fn(),
    onTryRecord: vi.fn(),
    highlightQuery,
  }))
}

function pinnedSection(html: string) {
  const strip = html.match(/<section aria-label="置顶"[^>]*>[\s\S]*?<\/section>/)?.[0]
  if (!strip) throw new Error('没有置顶区')
  return strip
}

type Strip = ReturnType<typeof usePinnedStrip>

// 每次渲染执行一步，可切换筛选结果，同时保留同一快捷区的状态。
function renderStrip(entries: Entry[], options: {
  onJump?: (id: string) => void
  onTogglePin?: (id: string) => Promise<void>
  steps?: ((strip: Strip) => Entry[] | void)[]
} = {}) {
  const { onJump = vi.fn(), onTogglePin = vi.fn(), steps = [] } = options
  let result!: Strip
  function Probe() {
    const [current, setCurrent] = useState(entries)
    const [step, setStep] = useState(0)
    result = usePinnedStrip({ groups: groupByDay(current, now), onJump, onTogglePin })
    const action = steps[step]
    if (action) {
      const next = action(result)
      if (next) setCurrent(next)
      setStep(step + 1)
    }
    return null
  }
  renderToStaticMarkup(createElement(Probe))
  return result
}

describe('时间线置顶区', () => {
  it('空时间线和筛选后只剩普通记录时都不渲染', () => {
    const empty = renderTimeline([])
    expect(empty).toContain('还没有记录')
    expect(empty).not.toContain('置顶')
    const filtered = applyFilters([entry('重要'), entry('普通', { pinned: false })], {
      query: '普通', tag: null,
    })
    const html = renderTimeline(filtered)
    expect(html).toContain('>普通<')
    expect(html).not.toContain('置顶')
  })

  it('快捷区按创建时间倒序，保留各日期行，只有日期行带跳转目标', () => {
    const html = renderTimeline([
      entry('old', { text: '昨日联调', createdAt: yesterday }),
      entry('other', { text: '普通记录', pinned: false }),
      entry('new', { text: '今日发布' }),
    ])
    const strip = pinnedSection(html)
    const days = html.replace(strip, '')
    expect(html.indexOf(strip)).toBeLessThan(html.indexOf('今天'))
    expect(strip).toContain('>置顶<')
    expect(strip).toContain('>2 条<')
    expect(strip).toMatch(/>今日发布<.*>昨日联调</)
    expect(strip).not.toContain('普通记录')
    expect(strip).not.toContain('id="entry-')
    expect(strip).not.toContain('展开全部')
    expect(days).toMatch(/今天.*id="entry-new" tabindex="-1".*>今日发布<.*昨天.*id="entry-old" tabindex="-1".*>昨日联调</)
    expect(html.match(/>今日发布</g)).toHaveLength(2)
    expect(html.match(/>昨日联调</g)).toHaveLength(2)
  })

  it('从早到晚时快捷区仍从新到旧，日期行中的置顶跟随日内时间', () => {
    const html = renderTimeline([
      entry('new', { text: '今日发布' }),
      entry('early', { pinned: false, createdAt: yesterday - 1 }),
      entry('old', { text: '昨日联调', createdAt: yesterday }),
      entry('late', { pinned: false, createdAt: yesterday + 1 }),
    ], '', 'oldest')
    expect(pinnedSection(html)).toMatch(/>今日发布<.*>昨日联调</)
    expect(html).toMatch(/昨天.*id="entry-early".*id="entry-old".*id="entry-late".*今天.*id="entry-new"/)
  })

  it('同文记录按 id 定位，每个目标只在日期行出现一次，保留键盘焦点样式', () => {
    const entries = [entry('a[#1]:b', { text: '发布' }), entry('a', { text: '发布', createdAt: yesterday })]
    const html = renderTimeline(entries)
    const ids = Array.from(html.matchAll(/ id="(entry-[^"]+)"/g), (match) => match[1])
    expect(ids).toEqual(entries.map((item) => entryRowId(item.id)))
    expect(pinnedSection(html)).not.toContain(' id=')
    for (const id of ids) {
      expect(html).toContain(`id="${id}" tabindex="-1" class="focus-visible:outline-2`)
    }
  })

  it('超过三条只显示前三条和剩余条数，折叠不影响日期分组', () => {
    const html = renderTimeline([1, 2, 3, 4].map((n) => entry(`任务${n}`, { createdAt: now + n })))
    const strip = pinnedSection(html)
    expect(strip).toContain('>4 条<')
    expect(strip).toMatch(/<button[^>]*aria-expanded="false"[^>]*>.*还有 1 条.*展开全部<\/button>/)
    expect(strip).toMatch(/>任务4<.*>任务3<.*>任务2</)
    expect(strip).not.toContain('任务1')
    expect(html).toContain('id="entry-任务1"')
    expect(html).toContain('>任务1<')
  })

  it('仅用首个非空行作单行摘要，跳转和取消置顶是两个独立按钮', () => {
    const summary = '完成联调'.repeat(50)
    const html = renderTimeline([entry('a', { text: `\n  \r\n ${summary}  \r\n等待发布` })])
    const strip = pinnedSection(html)
    expect(strip).toContain(`class="block truncate">${summary}</span>`)
    expect(strip).toContain('min-w-0 flex-1')
    expect(strip).toContain('shrink-0 whitespace-nowrap')
    expect(strip).not.toContain('等待发布')
    expect(strip).toContain(`</button><button type="button" aria-label="取消置顶：${summary}"`)
    expect(html).toContain('等待发布')
  })

  it('置顶摘要有关键词时渲染 mark', () => {
    const html = renderTimeline([entry('a', { text: '完成联调' })], '联调')
    expect(pinnedSection(html)).toContain('<mark')
    expect(pinnedSection(renderTimeline([entry('a', { text: '完成联调' })]))).not.toContain('<mark')
  })

  it.each([0, 3])('展开后筛选到 %i 条置顶，再清除筛选时默认收起', (count) => {
    const entries = [1, 2, 3, 4, 5].map((n) => entry(String(n), { tags: n <= count ? ['开发'] : [] }))
    entries.push(entry('普通', { pinned: false, tags: ['开发'] }))
    const filtered = applyFilters(entries, { tag: '开发', query: '' })
    const strip = renderStrip(entries, {
      steps: [
        (s) => s.toggleExpanded(),
        (s) => {
          expect(s.items).toHaveLength(5)
          return filtered
        },
        (s) => {
          expect(s.canExpand).toBe(false)
          expect(s.items).toHaveLength(count)
          return entries
        },
      ],
    })
    expect(strip.expanded).toBe(false)
    expect(strip.items).toHaveLength(3)
    expect(strip.hiddenCount).toBe(2)
    if (!count) expect(renderTimeline(filtered)).not.toContain('aria-label="置顶"')
  })

  it('取消置顶后仍超过三条时保持展开，降到三条后恢复第四条时收起', () => {
    const entries = ['a', 'b', 'c', 'd', 'e'].map((id) => entry(id))
    const four = entries.map((item) => item.id === 'a' ? toggleEntryPin(item, now) : item)
    const three = four.map((item) => item.id === 'b' ? toggleEntryPin(item, now) : item)
    const strip = renderStrip(entries, {
      steps: [
        (s) => s.toggleExpanded(),
        () => four,
        (s) => {
          expect(s.items.map((item) => item.id)).toEqual(['b', 'c', 'd', 'e'])
          return three
        },
        () => four,
      ],
    })
    expect(strip.items.map((item) => item.id)).toEqual(['b', 'c', 'd'])
    expect(strip.hiddenCount).toBe(1)
  })

  it('撤销窗口里的置顶记录从快捷区和日期行同时消失，撤销后同时恢复', () => {
    const initial = initialRemovalState([entry('a'), entry('b', { pinned: false })])
    const hidden = hideRemoval(initial, 'a', now).state
    const filters = { query: '', tag: null }
    const html = renderTimeline(applyFilters(hidden.entries, filters))
    expect(html).not.toContain('aria-label="置顶"')
    expect(html).not.toContain('id="entry-a"')
    expect(html).toContain('id="entry-b"')
    const restored = renderTimeline(applyFilters(undoRemoval(hidden, now + 1).state.entries, filters))
    expect(pinnedSection(restored)).toContain('取消置顶：a')
    expect(restored).toContain('id="entry-a"')
  })

  it('与关键词、标签、日期范围、精确日及仅看置顶同步', () => {
    const tag = '开发'
    const tagged = { tags: [tag] }
    const entries = [
      entry('联调完成', tagged),
      entry('评审', tagged),
      entry('联调其他项目'),
      entry('联调准备', { ...tagged, createdAt: yesterday }),
      entry('联调复盘', { ...tagged, createdAt: new Date(2026, 2, 5, 12).getTime() }),
      entry('联调普通记录', { ...tagged, pinned: false }),
    ]
    const filters = { query: '联调', tag, dateRange: 'today', pinnedOnly: true, now } as const
    const range = pinnedSection(renderTimeline(applyFilters(entries, filters)))
    expect(range).toContain('>2 条<')
    expect(range).toMatch(/>联调复盘<.*>联调完成</)
    const exact = pinnedSection(renderTimeline(applyFilters(entries, { ...filters, dayKey: dayKey(now) })))
    expect(exact).toContain('>1 条<')
    expect(exact).toContain('>联调完成<')
    expect(exact).not.toMatch(/评审|其他项目|准备|复盘|普通记录/)
  })

  it('跳转和取消置顶各自只触发对应回调，取消后日期行仍在', async () => {
    let current = entry('a', { text: '联调' })
    const onJump = vi.fn()
    const onTogglePin = vi.fn(async () => { current = toggleEntryPin(current, now) })
    const item = renderStrip([current], { onJump, onTogglePin }).items[0]!
    item.jump()
    expect(onJump).toHaveBeenCalledWith('a')
    expect(onTogglePin).not.toHaveBeenCalled()
    await item.unpin()
    expect(onTogglePin).toHaveBeenCalledExactlyOnceWith('a')
    expect(onJump).toHaveBeenCalledTimes(1)
    const html = renderTimeline([current])
    expect(html).not.toContain('置顶')
    expect(html).toContain('id="entry-a"')
    expect(html).toContain('>联调<')
  })

  it('写入完成前同一条连点或重新渲染都只提交一次，不锁住其他条目', async () => {
    let finish!: () => void
    const pending = new Promise<void>((resolve) => { finish = resolve })
    const onTogglePin = vi.fn((id: string) => id === 'a' ? pending : Promise.resolve())
    const requests: Promise<void>[] = []
    const strip = renderStrip([entry('a'), entry('b')], {
      onTogglePin,
      steps: [(s) => {
        const first = s.items[0]!
        requests.push(first.unpin(), first.unpin())
      }],
    })
    expect(strip.items.map((item) => item.busy)).toEqual([true, false])
    await strip.items[0]!.unpin()
    await strip.items[1]!.unpin()
    expect(onTogglePin.mock.calls).toEqual([['a'], ['b']])
    finish()
    await Promise.all(requests)
    await strip.items[0]!.unpin()
    expect(onTogglePin.mock.calls).toEqual([['a'], ['b'], ['a']])
  })

  it('取消置顶回调拒绝时处理异常并释放锁，允许重试', async () => {
    const onTogglePin = vi.fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error('写入失败'))
      .mockResolvedValueOnce(undefined)
    const item = renderStrip([entry('a')], { onTogglePin }).items[0]!
    await expect(item.unpin()).resolves.toBeUndefined()
    await item.unpin()
    expect(onTogglePin).toHaveBeenCalledTimes(2)
  })
})
