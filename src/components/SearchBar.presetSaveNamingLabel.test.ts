import { describe, expect, it } from 'vitest'
import { EMPTY_FILTERS } from '../domain/search'
import { buttonLabels, click, controls, session } from './SearchBar.preset.testUtils'

type View = ReturnType<typeof controls>

const morning = { ...EMPTY_FILTERS, query: '晨光' }
const morningConditions = '关键词 "晨光"'
const beginNaming = click('保存当前筛选')
const enterName = (view: View) => view.change('常用筛选名称', '林间')

function expectNamingButtons(view: View, conditions: string) {
  const labels = {
    保存: `保存常用筛选（${conditions}）`,
    取消: `取消保存常用筛选（${conditions}）`,
  }
  for (const [text, label] of Object.entries(labels)) {
    const button = view.buttons.get(label)
    expect(button?.props['aria-label']).toBe(label)
    expect(button?.props.children).toBe(text)
    expect(view.buttons.get(text)).toBe(button)
  }
}

function expectNamingClosed(view: View, hasConditions = true) {
  expect(view.value('常用筛选名称')).toBeUndefined()
  expect(view.buttons.has('保存')).toBe(false)
  expect(view.buttons.has('取消')).toBe(false)
  expect(buttonLabels(view.buttons).filter(label => /^(保存|取消保存)常用筛选（/.test(label))).toEqual([])
  expect(view.buttons.has('保存当前筛选')).toBe(hasConditions)
}

describe('搜索栏保存常用筛选时的按钮名称', () => {
  it('单个关键词出现在两个无障碍名称中，保留可见文字和按钮别名', () => {
    const app = session([], morning)
    app.open(beginNaming, view => expectNamingButtons(view, morningConditions))
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('按顺序读出关键词、标签和自选日期范围', () => {
    const { open, setItem } = session([], {
      ...morning,
      tags: ['松树'],
      customRange: { start: '2026-03-01', end: '2026-03-07' },
    })
    open(beginNaming, view => {
      expectNamingButtons(view, '关键词 "晨光" · #松树 · 2026-03-01 ~ 2026-03-07')
    })
    expect(setItem).not.toHaveBeenCalled()
  })

  it('切换多标签匹配方式和无标签时保留关键词、排除词、本周和置顶条件', () => {
    const app = session([], {
      ...morning, excludeQuery: '薄雾', tags: ['松树', '芦苇'], dateRange: 'thisWeek', pinnedOnly: true,
    })
    app.open(
      beginNaming,
      view => expectNamingButtons(view, '关键词 "晨光" · 排除：薄雾 · #松树 / #芦苇（满足任意） · 本周 · 仅看置顶'),
      click('满足全部'),
      view => expectNamingButtons(view, '关键词 "晨光" · 排除：薄雾 · #松树 + #芦苇（满足全部） · 本周 · 仅看置顶'),
      click('无标签'),
      view => expectNamingButtons(view, '关键词 "晨光" · 排除：薄雾 · 本周 · 仅看置顶 · 无标签'),
    )
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('静态按钮名称转义关键词中的特殊字符，保留中文、括号、表情和可见文字', () => {
    const app = session([], { ...EMPTY_FILTERS, query: `晨光（林间）<松> & "湖" '🌲'` })
    const html = app.open(beginNaming)
    const escaped = '关键词 &quot;晨光（林间）&lt;松&gt; &amp; \\&quot;湖\\&quot; &#x27;🌲&#x27;&quot;'
    const buttons = Array.from(
      html.matchAll(/<button [^>]*aria-label="([^"]*)"[^>]*>([^<]*)<\/button>/g),
      ([, label, text]) => [label, text],
    )
    expect(buttons).toContainEqual([`保存常用筛选（${escaped}）`, '保存'])
    expect(buttons).toContainEqual([`取消保存常用筛选（${escaped}）`, '取消'])
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('输入筛选名称后两个按钮仍读出原条件', () => {
    const app = session([], morning)
    app.open(beginNaming, enterName, view => {
      expect(view.value('常用筛选名称')).toBe('林间')
      expectNamingButtons(view, morningConditions)
    })
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('命名期间修改关键词后两个按钮都读出新条件', () => {
    const app = session([], morning)
    app.open(
      beginNaming,
      view => view.change('搜索记录或标签', '湖畔'),
      view => expectNamingButtons(view, '关键词 "湖畔"'),
    )
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('命名期间切换日期和标签，清除标签后保留日期，清空全部条件后关闭', () => {
    const app = session([{
      id: 'lake', name: '湖畔', filter: { ...EMPTY_FILTERS, tags: ['芦苇'], dateRange: 'thisWeek' },
    }], { ...EMPTY_FILTERS, tags: ['松树'], dayKey: '2026-03-03' })
    app.open(
      beginNaming, enterName,
      view => expectNamingButtons(view, '#松树 · 2026-03-03'),
      click('本周'),
      view => expectNamingButtons(view, '#松树 · 本周'),
      click('应用常用筛选：湖畔（#芦苇 · 本周）'),
      view => expectNamingButtons(view, '#芦苇 · 本周'),
      click('全部标签'),
      view => {
        expect(view.value('常用筛选名称')).toBe('林间')
        expectNamingButtons(view, '本周')
      },
      click('清空全部筛选'),
      view => expectNamingClosed(view, false),
    )
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('无效自选日期禁用保存，应用有效日期范围后恢复保存并更新两个名称', () => {
    const customRange = { start: '2026-03-01', end: '2026-03-07' }
    const app = session([{
      id: 'spring', name: '早春', filter: { ...EMPTY_FILTERS, customRange },
    }], { ...EMPTY_FILTERS, dateRange: 'thisWeek' })
    app.open(
      beginNaming, enterName, click('自选日期'),
      view => {
        expectNamingButtons(view, '自选日期（无效）')
        expect(view.buttons.get('保存')?.props.disabled).toBe(true)
        expect(view.buttons.get('取消')?.props.disabled).toBeFalsy()
      },
      click('应用常用筛选：早春（2026-03-01 ~ 2026-03-07）'),
      view => {
        expect(view.value('常用筛选名称')).toBe('林间')
        expectNamingButtons(view, '2026-03-01 ~ 2026-03-07')
        expect(view.buttons.get('保存')?.props.disabled).toBe(false)
      },
    )
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('取消后两个按钮消失，改变条件再打开时读出新条件', () => {
    const app = session([], morning)
    app.open(
      beginNaming, enterName, click('取消'), expectNamingClosed,
      click('仅看置顶'), beginNaming,
      view => {
        expect(view.value('常用筛选名称')).toBe('')
        expectNamingButtons(view, '关键词 "晨光" · 仅看置顶')
      },
    )
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('保存成功后关闭命名区并移除两个按钮', () => {
    const app = session([], morning)
    app.open(beginNaming, enterName, click('保存'), view => {
      expect(view.names).toContain('林间')
      expectNamingClosed(view)
    })
    expect(app.setItem).toHaveBeenCalledOnce()
  })

  it('组合输入期间两种 Enter 事件都保留命名区和条件，结束后按 Enter 保存一次', () => {
    const app = session([], morning)
    function expectComposing(view: View) {
      expect(view.value('常用筛选名称')).toBe('林间')
      expectNamingButtons(view, morningConditions)
      expect(app.setItem).not.toHaveBeenCalled()
    }
    app.open(
      beginNaming, enterName,
      view => view.keyDown('常用筛选名称', 'Enter', true),
      expectComposing,
      view => view.keyDown('常用筛选名称', 'Enter', false, 229),
      expectComposing,
      view => view.keyDown('常用筛选名称', 'Enter'),
      view => {
        expect(view.names).toEqual(['林间'])
        expectNamingClosed(view)
      },
    )
    expect(app.setItem).toHaveBeenCalledOnce()
  })

  it('按 Escape 取消命名，移除两个按钮且不写入存储', () => {
    const app = session([], morning)
    app.open(
      beginNaming, enterName,
      view => view.keyDown('常用筛选名称', 'Escape'),
      expectNamingClosed,
    )
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('空名称保存失败后保留两个按钮，修改关键词后读出新条件', () => {
    const app = session([], morning)
    app.open(
      beginNaming, click('保存'),
      view => {
        expect(view.messages).toEqual(['请输入名称（关键词 "晨光"）'])
        expectNamingButtons(view, morningConditions)
        view.change('搜索记录或标签', '湖畔')
      },
      view => expectNamingButtons(view, '关键词 "湖畔"'),
    )
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('渲染搜索栏和打开命名区都不写入存储', () => {
    const { open, setItem } = session([], morning)
    open()
    expect(setItem).not.toHaveBeenCalled()
    open(beginNaming, view => expectNamingButtons(view, morningConditions))
    expect(setItem).not.toHaveBeenCalled()
  })
})
