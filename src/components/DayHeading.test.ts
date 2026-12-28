import { createElement, Fragment, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { indexDayNotes } from '../domain/dayNotes'
import { groupByDay } from '../domain/grouping'
import { useDayNotes } from '../state/useDayNotes'
import { DAY_NOTES_STORAGE_KEY } from '../storage/dayNotes'
import { renderDayHeading, useDayHeading } from './DayHeading'

type Props = Parameters<typeof useDayHeading>[0]
type Heading = ReturnType<typeof useDayHeading>
type Step = Partial<Props> | ((heading: Heading) => void)

const note = { day: '2026-12-28', text: '准备 API\r\n出差\n\n复盘', updatedAt: 1 }
const group = { key: note.day, label: '12月28日 周一', relative: '今天', entries: [] }
const defaults = { group, note, onSave: () => null }
const plainNoteClass = 'min-w-0 pb-2 text-[13px] leading-5 break-all text-[#a1a1a8]'

// 每一步触发一次重渲染，既可调用标题的处理函数，也可模拟时间线传入新属性。
function renderHeading(initial: Partial<Props>, ...steps: Step[]) {
  function Probe() {
    const [step, setStep] = useState(0)
    const [props, setProps] = useState<Props>({ ...defaults, ...initial })
    const heading = useDayHeading(props)
    const action = steps[step]
    if (!action) return renderDayHeading(heading)
    if (typeof action === 'function') action(heading)
    else setProps({ ...props, ...action })
    setStep(step + 1)
    return null
  }
  return renderToStaticMarkup(createElement(Probe))
}

const toggle = (heading: Heading) => heading.toggleFullText!()
const edit = (heading: Heading) => heading.startEdit!()
const change = (text: string) => (heading: Heading) => heading.changeDraft(text)
const save = (heading: Heading) => heading.save()
const cancel = (heading: Heading) => heading.cancel()

describe('日期标题下的每日备注', () => {
  it('没有备注时只显示标题和添加入口', () => {
    const html = renderHeading({ note: undefined })
    expect(html).toContain('aria-label="添加 2026-12-28 的备注"')
    expect(html).toMatch(/<h2\b.*<\/h2>$/)
    expect(html).not.toContain('备注全文')
  })

  it.each(['短备注', '字'.repeat(18), '🚀'.repeat(18)])('短单行「%s」沿用标题下的段落', text => {
    const html = renderHeading({ note: { ...note, text } })
    expect(html).toContain(`</h2><p class="${plainNoteClass}">${text}</p>`)
    expect(html).not.toContain('aria-controls')
    expect(html).not.toContain('aria-expanded')
    expect(html).not.toContain('备注全文')
  })

  it.each(['字'.repeat(19), '🚀'.repeat(19), '甲\n乙'])('「%s」可展开', text => {
    const props = { note: { ...note, text } }
    expect(renderHeading(props)).toContain('aria-expanded="false"')
    expect(renderHeading(props, toggle)).toContain('>' + text + '</p>')
  })

  it('只有备注的日期可反复展开和收起，全文保留换行及空行', () => {
    const preview = renderHeading({})
    expect(preview).toContain('>0 条</span>')
    expect(preview).toMatch(/<\/h2><div[^>]*><p[^>]*>准备 API 出差 复盘<\/p><button[^>]*>展开<\/button>/)
    expect(preview).toContain('aria-expanded="false"')
    expect(preview).toContain('aria-label="展开 2026-12-28 备注全文"')
    expect(preview).not.toContain('whitespace-pre-wrap')

    const full = renderHeading({}, toggle)
    expect(full).toContain('aria-label="编辑 2026-12-28 的备注"')
    expect(full).toContain('aria-expanded="true"')
    expect(full).toContain('aria-label="收起 2026-12-28 备注全文"')
    expect(full).toContain('>' + note.text + '</p>')
    expect(full).toMatch(/<\/p><button[^>]*>收起<\/button>/)
    expect(full).not.toContain('准备 API 出差 复盘')
    expect(renderHeading({}, toggle, toggle)).toBe(preview)
    expect(renderHeading({}, toggle, toggle, toggle)).toBe(full)
  })

  it('预览与全文高亮同一处，改查找词时仍展开', () => {
    const props = { highlightQuery: 'api 出差' }
    expect(renderHeading(props)).toMatch(/>准备 <mark[^>]*>API 出差<\/mark> 复盘<\/p>/)
    expect(renderHeading(props, toggle)).toMatch(/>准备 <mark[^>]*>API\r\n出差<\/mark>\n\n复盘<\/p>/)
    expect(renderHeading(props, toggle, { highlightQuery: '复盘' }))
      .toMatch(/>准备 API\r\n出差\n\n<mark[^>]*>复盘<\/mark><\/p>/)
    expect(renderHeading(props, toggle, toggle)).toBe(renderHeading(props))
  })

  it('390px 下正文可收缩，右侧按钮保持 36px 高、焦点可见并关联同一段正文', () => {
    const props = { note: { ...note, text: 'A'.repeat(200) } }
    for (const html of [renderHeading(props), renderHeading(props, toggle)]) {
      expect(html).toContain('<p id="note-text-2026-12-28"')
      expect(html).toMatch(/<\/p><button[^>]*aria-controls="note-text-2026-12-28"/)
      const row = html.match(/<\/h2><div class="([^"]+)"><p[^>]*class="([^"]+)">A+<\/p><button[^>]*class="([^"]+)"/)
      expect(row?.[1]?.split(' ')).toEqual(expect.arrayContaining(['flex', 'min-w-0']))
      expect(row?.[2]?.split(' ')).toEqual(expect.arrayContaining(['min-w-0', 'flex-1', 'break-all', 'py-1']))
      expect(row?.[3]?.split(' ')).toEqual(expect.arrayContaining([
        'h-9', 'shrink-0', 'whitespace-nowrap', 'pb-2', 'focus-visible:outline-2', 'focus-visible:outline-[#7ee2a8]',
      ]))
      expect(row?.[3]).not.toMatch(/-m[trbxy]?-/)
    }
    expect(renderHeading({}, toggle)).toMatch(/<p[^>]*whitespace-pre-wrap/)
  })
})

describe('展开后编辑每日备注', () => {
  it('打开编辑框即收起，草稿取自原文，取消后回到预览', () => {
    const html = renderHeading({}, toggle, edit, heading => {
      expect(heading.expanded).toBe(false)
      expect(heading.draft).toBe(note.text)
    })
    expect(html).toContain('<textarea aria-label="2026-12-28 的备注"')
    expect(html).toContain('>' + note.text + '</textarea>')
    expect(html).not.toContain('备注全文')
    expect(renderHeading({}, toggle, edit, change('未保存'), cancel)).toBe(renderHeading({}))
  })

  it('保存时传入原始草稿，同步新备注后仍收起', () => {
    const onSave = vi.fn<NonNullable<Props['onSave']>>(() => null)
    const next = { ...note, text: '发布\n验收', updatedAt: 2 }
    const html = renderHeading({ onSave }, toggle, edit, change(next.text), save, { note: next })
    expect(onSave).toHaveBeenCalledWith(note.day, next.text)
    expect(html).toBe(renderHeading({ note: next }))
    expect(html).toContain('>发布 验收</p>')
  })

  it('原文不变直接保存，即使版本未变也保持收起', () => {
    const onSave = vi.fn<NonNullable<Props['onSave']>>(() => null)
    const html = renderHeading({ onSave }, toggle, edit, save)
    expect(onSave).toHaveBeenCalledWith(note.day, note.text)
    expect(html).toBe(renderHeading({}))
  })

  it('编辑中进入多选只显示预览，退出后保留草稿，取消时不恢复展开', () => {
    const selection = { onSave: undefined }
    const steps = [toggle, edit, change('保留草稿'), selection]
    expect(renderHeading({}, ...steps)).toBe(renderHeading(selection))
    const resume = { onSave: defaults.onSave }
    const html = renderHeading({}, ...steps, resume)
    expect(html).toContain('>保留草稿</textarea>')
    expect(html).not.toContain('备注全文')
    expect(renderHeading({}, ...steps, resume, cancel)).toBe(renderHeading({}))
  })

  it('保存失败保留草稿和错误，随后取消也回到收起状态', () => {
    const props = { onSave: () => '保存失败' }
    const steps = [toggle, edit, change('草稿'), save]
    const html = renderHeading(props, ...steps)
    expect(html).toContain('>草稿</textarea>')
    expect(html).toMatch(/<p role="alert"[^>]*>保存失败<\/p>/)
    expect(html).not.toContain('备注全文')
    expect(renderHeading(props, ...steps, cancel)).toBe(renderHeading({}))
  })

  it('保存空文本清除备注，重新添加相同内容仍收起', () => {
    const onSave = vi.fn<NonNullable<Props['onSave']>>(() => null)
    const steps = [toggle, edit, change(''), save, { note: undefined }]
    const html = renderHeading({ onSave }, ...steps)
    expect(onSave).toHaveBeenCalledWith(note.day, '')
    expect(html).toBe(renderHeading({ note: undefined }))
    expect(renderHeading({ onSave }, ...steps, { note })).toBe(renderHeading({}))
  })
})

describe('日期标题的展开状态', () => {
  it.each([
    { change: '改写原文', next: { ...note, text: '另一个\n计划' } },
    { change: '只改更新时间', next: { ...note, updatedAt: 2 } },
    { change: '清除备注', next: undefined },
  ])('外部$change时收起，恢复同一版本也不重新展开', ({ next }) => {
    const update = { note: next }
    expect(renderHeading({}, toggle, update)).toBe(renderHeading(update))
    expect(renderHeading({}, toggle, update, { note })).toBe(renderHeading({}))
  })

  it('进入多选只保留单行预览，退出后仍收起', () => {
    const selection = { onSave: undefined }
    const html = renderHeading({}, toggle, selection)
    expect(html.endsWith(`</h2><p class="${plainNoteClass}">准备 API 出差 复盘</p>`)).toBe(true)
    expect(html).not.toMatch(/备注全文|的备注"|aria-expanded|aria-controls|note-text-/)
    expect(renderHeading({}, toggle, selection, { onSave: defaults.onSave })).toBe(renderHeading({}))
  })

  it('切换回看顺序、筛选后仍有当天记录时保持展开', () => {
    const now = new Date(2026, 11, 28, 12).getTime()
    const entries = [now, now - 1000].map(createdAt => ({
      id: String(createdAt), text: '联调', tags: [], createdAt, updatedAt: createdAt,
    }))
    const newest = { group: groupByDay(entries, now, 'newest')[0]! }
    const oldest = { group: groupByDay(entries, now, 'oldest')[0]!, note: { ...note }, onSave: () => null }
    const filtered = { group: groupByDay(entries.slice(1), now, 'oldest')[0]! }
    const html = renderHeading(newest, toggle, oldest, filtered)
    expect(html).toContain('>1 条</span>')
    expect(html).toContain('aria-expanded="true"')
  })

  it('筛掉日期后重新挂载同一天从收起开始', () => {
    expect(renderHeading({}, toggle)).toContain('aria-expanded="true"')
    // Timeline 按 group.key 挂载，日期从筛选结果消失后再出现是一个新的标题实例。
    expect(renderHeading({})).toContain('aria-expanded="false"')
  })

  it('展开一天不影响另一天，两天可以同时展开', () => {
    const other = { day: '2026-12-27', text: '整理\n文档', updatedAt: 1 }
    function Pair() {
      const [step, setStep] = useState(0)
      const today = useDayHeading(defaults)
      const yesterday = useDayHeading({
        ...defaults, group: { ...group, key: other.day, label: '12月27日 周日', relative: '昨天' }, note: other,
      })
      if (step === 0) toggle(today)
      else if (step === 1) {
        expect(today.expanded).toBe(true)
        expect(yesterday.expanded).toBe(false)
        toggle(yesterday)
      } else {
        return createElement(Fragment, null, renderDayHeading(today), renderDayHeading(yesterday))
      }
      setStep(step + 1)
      return null
    }
    const html = renderToStaticMarkup(createElement(Pair))
    expect(html).toContain('aria-label="收起 2026-12-28 备注全文"')
    expect(html).toContain('aria-label="收起 2026-12-27 备注全文"')
    expect(html).toContain('aria-controls="note-text-2026-12-27"')
  })
})

describe('日期标题与每日备注会话', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  const other = { day: '2026-12-27', text: '文档', updatedAt: 1 }

  // 在渲染外写入会话，再把各步读到的备注依次传给同一个标题。
  function setupSession() {
    let raw = JSON.stringify([note, other])
    const setItem = vi.fn((key: string, value: string) => {
      if (key === DAY_NOTES_STORAGE_KEY) raw = value
    })
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => key === DAY_NOTES_STORAGE_KEY ? raw : null,
      setItem,
    })

    const session: { actions?: ReturnType<typeof useDayNotes>['actions'] } = {}
    function Probe() {
      session.actions = useDayNotes().actions
      return null
    }
    renderToStaticMarkup(createElement(Probe))
    const { actions } = session
    if (!actions) throw new Error('每日备注会话未初始化')
    const read = () => indexDayNotes(actions.read())
    const initial = { note: read().get(note.day), onSave: actions.save }
    return { actions, read, initial, setItem }
  }

  it('展开不写入存储，同一会话修改另一天保持展开，改写当天才收起', () => {
    const { actions, read, initial, setItem } = setupSession()
    expect(actions.save(other.day, '整理文档')).toBeNull()
    const afterOther = read()
    expect(afterOther.get(other.day)?.text).toBe('整理文档')
    expect(actions.save(note.day, '发布\n验收')).toBeNull()
    const afterToday = read()

    const html = renderHeading(initial, toggle,
      { note: afterOther.get(note.day) },
      heading => { expect(heading.expanded).toBe(true) },
      { note: afterToday.get(note.day) },
    )
    expect(html).toContain('>发布 验收</p>')
    expect(html).toContain('aria-expanded="false"')
    expect(setItem).toHaveBeenCalledTimes(2)
  })

  it('会话清除当天备注再恢复同一版本，标题仍然收起', () => {
    const { actions, read, initial } = setupSession()
    const snapshot = actions.read()
    expect(actions.save(note.day, '')).toBeNull()
    const cleared = read()
    expect(cleared.has(note.day)).toBe(false)
    actions.restore(snapshot)
    const restored = read().get(note.day)
    expect(restored).toEqual(note)

    const html = renderHeading(initial, toggle,
      heading => { expect(heading.expanded).toBe(true) },
      { note: cleared.get(note.day) },
      heading => {
        expect(heading.note).toBeUndefined()
        expect(heading.expanded).toBe(false)
      },
      { note: restored },
    )
    expect(html).toContain('>准备 API 出差 复盘</p>')
    expect(html).toContain('aria-expanded="false"')
  })
})
