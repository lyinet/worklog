import { createElement, useState } from 'react'
import type { ChangeEvent, FocusEvent, KeyboardEvent, SyntheticEvent } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { editEntry } from '../domain/entries'
import type { Entry } from '../domain/types'
import { CaptureBar } from './CaptureBar'
import { EntryEditor } from './EntryEditor'
import { useEntryActions } from './EntryRow'
import { TagSuggestBar, tagOptionHandlers } from './TagSuggestBar'
import * as tagSuggest from './useTagSuggest'

const rankedTags = [
  { tag: 'app', count: 5, lastUsedAt: 1 },
  { tag: 'api', count: 3, lastUsedAt: 2 },
]
const initialText = '完成 #ap旧 后文'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('编辑框和记录栏', () => {
  it('编辑时展示原文和操作，未定位光标前不展开补全或常用标签', () => {
    const html = renderToStaticMarkup(createElement(EntryEditor, {
      initialText, createdAt: 0, rankedTags, busy: false, onSave: vi.fn(), onCancel: vi.fn(),
    }))
    expect(html).toContain(`>${initialText}</textarea>`)
    expect(html).toContain('aria-label="编辑记录"')
    expect(html).toContain('role="combobox"')
    expect(html).toContain('aria-autocomplete="list"')
    expect(html).toContain('aria-expanded="false"')
    expect(html).not.toContain('aria-controls')
    expect(html).not.toContain('aria-activedescendant')
    expect(html).not.toContain('常用')
    expect(html).toContain('>保存</button>')
    expect(html).toContain('>取消</button>')
    expect(html).toContain('记录时间')
    expect(html).not.toContain('datetime-local')
    expect(html).not.toContain('复制为新记录')
  })

  it('恢复编辑时保留恢复提示', () => {
    const html = renderToStaticMarkup(createElement(EntryEditor, {
      initialText, createdAt: 0, rankedTags, busy: false, onSave: vi.fn(), onCancel: vi.fn(), restored: true,
    }))
    expect(html).toContain('已恢复未保存的修改')
  })

  it('空白正文禁用保存按钮，快捷键仍通知记录行结束编辑', () => {
    // 服务端渲染没有 DOM 事件，从编辑框实际使用的 hook 取出键盘处理器。
    const hook = vi.spyOn(tagSuggest, 'useTagSuggest')
    const onSave = vi.fn()
    try {
      const html = renderToStaticMarkup(createElement(EntryEditor, {
        initialText: '  ', createdAt: 10, restoredCreatedAt: 50, rankedTags,
        busy: false, onSave, onCancel: vi.fn(),
      }))
      expect(html).toMatch(/<button[^>]*disabled[^>]*>保存<\/button>/)
      const suggest = hook.mock.results[0]!.value
      press('Enter', { ctrlKey: true }).run(suggest)
      press('Enter', { metaKey: true }).run(suggest)
      expect(onSave).toHaveBeenCalledTimes(2)
      expect(onSave).toHaveBeenCalledWith('  ', 50)
    } finally {
      hook.mockRestore()
    }
  })

  it('记录栏仍是单行 combobox，初始空草稿不能提交', () => {
    const html = renderToStaticMarkup(createElement(CaptureBar, {
      rankedTags, inputRef: { current: null }, onAdd: vi.fn(),
    }))
    expect(html).toMatch(/<input[^>]+role="combobox"[^>]+aria-autocomplete="list"[^>]+aria-expanded="false"/)
    expect(html).toContain('aria-label="记录工作"')
    expect(html).toMatch(/<button type="submit" disabled=""/)
  })

  it('记录栏首次渲染就恢复草稿、预览标签并允许提交', () => {
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => key === 'worklog.captureDraft.v1' ? '完成 #联调' : null,
    })
    const html = renderToStaticMarkup(createElement(CaptureBar, {
      rankedTags, inputRef: { current: null }, onAdd: vi.fn(),
    }))
    expect(html).toMatch(/<input[^>]+value="完成 #联调"/)
    expect(html).toContain('>#联调</span>')
    expect(html).toMatch(/<button type="submit"(?![^>]*disabled=)[^>]*>记下<\/button>/)
  })

  it('长标签保留可读全文，候选行可收缩、横向滚动，按钮内截断显示', () => {
    const tag = '超长标签'.repeat(50)
    const html = renderToStaticMarkup(createElement(TagSuggestBar, {
      id: 'tags', activeIndex: 0, onPick: vi.fn(),
      suggestions: [{ tag, count: 1, lastUsedAt: 1 }, ...rankedTags],
    }))
    expect(html).toMatch(/role="listbox"[^>]+min-w-0[^>]+overflow-x-auto/)
    expect(html).toMatch(/role="option"[^>]+max-w-full/)
    expect(html).toContain(`class="min-w-0 truncate">#${tag}</span>`)
    expect(html).not.toContain('touch-none')
  })
})

type Suggest = ReturnType<typeof tagSuggest.useTagSuggest>
const cursor = '完成 #ap'.length

function selectAt(selectionStart: number, selectionEnd = selectionStart) {
  const currentTarget = { selectionStart, selectionEnd }
  return (s: Suggest) => s.inputProps.onSelect({ currentTarget } as SyntheticEvent<HTMLTextAreaElement>)
}

function change(value: string, position = value.length) {
  const currentTarget = { value, selectionStart: position, selectionEnd: position }
  return (s: Suggest) => s.inputProps.onChange({ currentTarget } as ChangeEvent<HTMLTextAreaElement>)
}

function press(key: string, options: { ctrlKey?: boolean; metaKey?: boolean; keyCode?: number; isComposing?: boolean } = {}) {
  const preventDefault = vi.fn()
  const event = {
    key, ...options, nativeEvent: { isComposing: !!options.isComposing }, preventDefault: () => preventDefault(),
  } as KeyboardEvent<HTMLTextAreaElement>
  return { preventDefault, run: (s: Suggest) => s.inputProps.onKeyDown(event) }
}

/** 服务端没有焦点事件。每轮渲染只派发一步，让后续事件读到新草稿和选区。 */
function renderSteps(mode: 'edit' | 'capture', ...steps: ((s: Suggest) => void)[]) {
  const input = {
    value: initialText, focus: vi.fn(), setSelectionRange: vi.fn(),
  }
  const onCancel = vi.fn()
  const onSave = vi.fn()
  const inputRef = { current: input as unknown as HTMLTextAreaElement }
  const actions = [selectAt(mode === 'edit' ? cursor : 0), ...steps]
  let result: Suggest
  function Probe() {
    const suggest = tagSuggest.useTagSuggest(mode === 'edit'
      ? { mode, initialText, inputRef, rankedTags, onSave, onCancel }
      : { mode, inputRef, rankedTags },
    )
    const [step, setStep] = useState(0)
    const action = actions[step]
    if (action) {
      action(suggest)
      setStep(step + 1)
    }
    result = suggest
    input.value = suggest.text
    return createElement(TagSuggestBar, suggest.listProps)
  }
  const html = renderToStaticMarkup(createElement(Probe))
  return { html, suggest: result!, input, onCancel, onSave }
}

describe('编辑框补全交互', () => {
  it.each(['mouse', 'touch', 'pen'])('%s 按下保留焦点，只有 click 才选中候选', (pointerType) => {
    const preventDefault = vi.fn()
    const frame = vi.fn()
    vi.stubGlobal('requestAnimationFrame', frame)
    const { suggest, onSave, onCancel } = renderSteps('edit',
      (s) => {
        const button = tagOptionHandlers('api', s.listProps.onPick)
        button.onPointerDown({ pointerType, preventDefault })
        if (pointerType === 'mouse') button.onMouseDown({ preventDefault })
        expect(preventDefault).toHaveBeenCalledOnce()
        expect(frame).not.toHaveBeenCalled()
        const relatedTarget = { parentElement: { id: s.listProps.id } }
        s.onBlur({ relatedTarget } as FocusEvent<HTMLElement>)
      },
      (s) => {
        expect(s.inputProps['aria-expanded']).toBe(true)
        tagOptionHandlers('api', s.listProps.onPick).onClick()
      },
    )
    expect(frame).toHaveBeenCalledOnce()
    expect(suggest.text).toBe('完成 #api 后文')
    expect(onSave).not.toHaveBeenCalled()
    expect(onCancel).not.toHaveBeenCalled()
  })

  it.each([
    [' 后文', ' 后文'],
    ['  后文', '  后文'],
    ['\t后文', '\t后文'],
    ['\n后文', '\n后文'],
    ['，后文', ' ，后文'],
  ])('多行中替换光标两边的词元，保留后缀 %j 和其他行', (tail, expectedTail) => {
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => frames.push(fn))
    const before = '第一行 #app\n📝 完成 '
    const after = '\n最后一行 #开发'
    const draft = before + '#AP待替换' + tail + after
    const { suggest, input } = renderSteps('edit',
      change(draft, before.length + '#AP'.length),
      press('Enter').run,
    )
    expect(suggest.text).toBe(before + '#api' + expectedTail + after)
    const position = before.length + '#api '.length
    frames.forEach((fn) => fn(0))
    expect(input.setSelectionRange).toHaveBeenCalledWith(position, position)
    expect(suggest.inputProps['aria-expanded']).toBe(false)
  })

  it('方向键切换的高亮与 listbox 和选项 id 对应', () => {
    const down = press('ArrowDown')
    const { html, suggest } = renderSteps('edit', down.run)
    const { inputProps, listProps } = suggest
    expect(down.preventDefault).toHaveBeenCalledOnce()
    expect(inputProps['aria-expanded']).toBe(true)
    expect(inputProps['aria-controls']).toBe(listProps.id)
    expect(inputProps['aria-activedescendant']).toBe(`${listProps.id}-1`)
    expect(html).toContain(`id="${listProps.id}" role="listbox"`)
    expect(html).toContain(`id="${listProps.id}-1" type="button" role="option" aria-selected="true"`)
    expect(html).not.toContain('常用')
  })

  it.each(['Enter', 'Tab', '点选'])('%s 替换整个活动词元，写入后光标落在空格后，不保存', (key) => {
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => frames.push(fn))
    const accept = press(key)
    const { suggest, input, onSave, onCancel } = key === '点选'
      ? renderSteps('edit', (s) => s.listProps.onPick('api'))
      : renderSteps('edit', press('ArrowDown').run, accept.run)
    if (key !== '点选') expect(accept.preventDefault).toHaveBeenCalledOnce()
    expect(onSave).not.toHaveBeenCalled()
    expect(onCancel).not.toHaveBeenCalled()
    expect(suggest.text).toBe('完成 #api 后文')
    expect(suggest.inputProps['aria-expanded']).toBe(false)
    expect(input.setSelectionRange).not.toHaveBeenCalled()
    frames.forEach((fn) => fn(0))
    const position = '完成 #api '.length
    expect(input.focus).toHaveBeenCalledOnce()
    expect(input.setSelectionRange).toHaveBeenCalledWith(position, position)
  })

  it('从词中插入点改为选中一段文字后，列表和高亮引用都消失', () => {
    const { suggest, html } = renderSteps('edit', selectAt(cursor - 1, cursor))
    expect(html).toBe('')
    expect(suggest.inputProps['aria-expanded']).toBe(false)
    expect(suggest.inputProps['aria-activedescendant']).toBeUndefined()
  })

  it('连续两次 Escape 先关闭再退出，原地 selectionchange 不重新展开', () => {
    const dismiss = press('Escape')
    const cancel = press('Escape')
    const { onCancel, suggest } = renderSteps('edit', dismiss.run, selectAt(cursor), cancel.run)
    expect(dismiss.preventDefault).toHaveBeenCalledOnce()
    expect(cancel.preventDefault).toHaveBeenCalledOnce()
    expect(suggest.inputProps['aria-expanded']).toBe(false)
    expect(onCancel).toHaveBeenCalledOnce()
  })

  it('Ctrl+Enter 在补全打开时直接保存原草稿', () => {
    const save = press('Enter', { ctrlKey: true })
    const { onSave } = renderSteps('edit', save.run)
    expect(save.preventDefault).toHaveBeenCalledOnce()
    expect(onSave).toHaveBeenCalledWith(initialText)
  })
})

describe.each(['edit', 'capture'] as const)('%s 共享交互', (mode) => {
  it('第一次 Escape 只关闭，原地选区通知不重开，移动或编辑同一词元可重开', () => {
    const escape = press('Escape')
    const dismiss = [change('#ap'), press('ArrowDown').run, escape.run, selectAt(3)]
    const { html, suggest, onCancel } = renderSteps(mode, ...dismiss)
    expect(escape.preventDefault).toHaveBeenCalledOnce()
    expect(onCancel).not.toHaveBeenCalled()
    expect(html).toBe('')
    expect(suggest.inputProps['aria-expanded']).toBe(false)
    expect(suggest.inputProps['aria-controls']).toBeUndefined()
    expect(suggest.inputProps['aria-activedescendant']).toBeUndefined()
    for (const action of [selectAt(2), change('#app'), change('#AP')]) {
      const reopened = renderSteps(mode, ...dismiss, action)
      expect(reopened.suggest.listProps.activeIndex).toBe(0)
      expect(reopened.suggest.inputProps['aria-expanded']).toBe(true)
    }
  })

  it('连续选词时清除上轮计时，组合中和刚结束时都不抢按键和点选', () => {
    vi.useFakeTimers()
    vi.stubGlobal('window', { setTimeout, clearTimeout })
    const frame = vi.fn()
    vi.stubGlobal('requestAnimationFrame', frame)
    const { suggest, onSave, onCancel } = renderSteps(mode, change('#ap'))
    const { inputProps, listProps } = suggest
    inputProps.onCompositionStart()
    inputProps.onCompositionEnd()
    expect(vi.getTimerCount()).toBe(1)
    inputProps.onCompositionStart()
    expect(vi.getTimerCount()).toBe(0)
    for (const end of [false, true]) {
      if (end) inputProps.onCompositionEnd()
      expect(suggest.isComposing()).toBe(true)
      for (const event of [
        press('Enter'), press('Enter', { ctrlKey: true }), press('Tab'),
        press('ArrowDown'), press('ArrowUp'), press('Escape'),
      ]) {
        event.run(suggest)
        expect(event.preventDefault).not.toHaveBeenCalled()
      }
      listProps.onPick('app')
    }
    expect(frame).not.toHaveBeenCalled()
    expect(onCancel).not.toHaveBeenCalled()
    expect(onSave).not.toHaveBeenCalled()
    vi.runAllTimers()
    expect(suggest.isComposing()).toBe(false)
    const save = press('Enter', { ctrlKey: true })
    save.run(suggest)
    if (mode === 'edit') expect(onSave).toHaveBeenCalledWith('#ap')
    else expect(save.preventDefault).not.toHaveBeenCalled()
  })

  it.each([{ isComposing: true }, { keyCode: 229 }])(
    '只有原生信号 %j 时也放行按键，保护同一轮的点选、提交和取消',
    (signal) => {
      vi.useFakeTimers()
      vi.stubGlobal('window', { setTimeout, clearTimeout })
      const frame = vi.fn()
      vi.stubGlobal('requestAnimationFrame', frame)
      const { suggest, onSave, onCancel } = renderSteps(mode, change('#ap'))
      for (const key of ['Enter', 'Process', 'Escape', 'ArrowUp', 'ArrowDown', 'Tab']) {
        const event = press(key, signal)
        event.run(suggest)
        expect(event.preventDefault).not.toHaveBeenCalled()
        expect(suggest.isComposing()).toBe(true)
        suggest.listProps.onPick('api')
        press('Enter', { ctrlKey: true }).run(suggest)
        press('Escape').run(suggest)
        vi.runAllTimers()
        expect(suggest.isComposing()).toBe(false)
      }
      expect(frame).not.toHaveBeenCalled()
      expect(onSave).not.toHaveBeenCalled()
      expect(onCancel).not.toHaveBeenCalled()
    },
  )
})

describe('记录栏补全回归', () => {
  it('Enter 先接受高亮标签，再放行表单提交，清空后拦截空提交', () => {
    vi.stubGlobal('requestAnimationFrame', vi.fn())
    const pick = press('Enter')
    const submit = press('Enter')
    const empty = press('Enter')
    const { suggest } = renderSteps('capture',
      change('完成 #ap'), press('ArrowDown').run, pick.run, submit.run,
      (s) => {
        expect(s.text).toBe('完成 #api ')
        expect(s.isComposing()).toBe(false)
        s.clearDraft()
      },
      empty.run,
    )
    expect(pick.preventDefault).toHaveBeenCalledOnce()
    expect(submit.preventDefault).not.toHaveBeenCalled()
    expect(empty.preventDefault).toHaveBeenCalledOnce()
    expect(suggest.text).toBe('')
    expect(suggest.listProps.activeIndex).toBeNull()
  })

  it('Esc 后保留原草稿，下一次 Enter 可提交', () => {
    const escape = press('Escape')
    const enter = press('Enter')
    const { suggest } = renderSteps('capture', change('完成 #ap'), escape.run, enter.run)
    expect(escape.preventDefault).toHaveBeenCalledOnce()
    expect(enter.preventDefault).not.toHaveBeenCalled()
    expect(suggest.text).toBe('完成 #ap')
    expect(suggest.listProps.suggestions).toEqual([])
  })

  it('聚焦空草稿后可点选常用标签，追加空格并排除已选标签', () => {
    vi.stubGlobal('requestAnimationFrame', vi.fn())
    const { suggest, html } = renderSteps('capture', (s) => s.listProps.onPick('app'))
    expect(suggest.text).toBe('#app ')
    expect(suggest.inputProps['aria-expanded']).toBe(false)
    expect(html).toContain('aria-label="常用标签"')
    expect(html).toContain('#api')
    expect(html).not.toContain('#app')
  })

  it('只收到 229 的 Enter 也交给输入法，阻止同轮隐式提交', () => {
    vi.useFakeTimers()
    vi.stubGlobal('window', { setTimeout, clearTimeout })
    const { suggest } = renderSteps('capture')
    const enter = press('Enter', { keyCode: 229 })
    enter.run(suggest)
    expect(enter.preventDefault).not.toHaveBeenCalled()
    expect(suggest.isComposing()).toBe(true)
    vi.runAllTimers()
    expect(suggest.isComposing()).toBe(false)
  })
})

describe('保存编辑', () => {
  const entry = {
    id: 'a', text: '原文 #app', tags: ['app'], createdAt: 10, updatedAt: 20, pinned: true,
  }

  function renderSave(onUpdate: (id: string, text: string) => Promise<boolean | void>, original = entry) {
    const onSaved = vi.fn()
    let save: ReturnType<typeof useEntryActions>['save']
    function Probe() {
      save = useEntryActions(original, onUpdate, onSaved).save
      return null
    }
    renderToStaticMarkup(createElement(Probe))
    return { save: save!, onSaved }
  }

  it.each(['', ' \n ', entry.text, '  ' + entry.text + '  '])('空白或未改动的 %j 不写入', async (draft) => {
    const onUpdate = vi.fn()
    const { save, onSaved } = renderSave(onUpdate)
    await save(draft)
    expect(onUpdate).not.toHaveBeenCalled()
    expect(onSaved).toHaveBeenCalledOnce()
  })

  it('textarea 将导入记录中的 CRLF 转为 LF 后直接保存不写入', async () => {
    const onUpdate = vi.fn()
    const { save } = renderSave(onUpdate, { ...entry, text: '第一行\r\n原文 #app' })
    await save('第一行\n原文 #app')
    expect(onUpdate).not.toHaveBeenCalled()
  })

  it('空白正文即使改过时间也只结束编辑，不写入', async () => {
    const onUpdate = vi.fn()
    const { save, onSaved } = renderSave(onUpdate)
    await save('  ', 50)
    expect(onUpdate).not.toHaveBeenCalled()
    expect(onSaved).toHaveBeenCalledOnce()
  })

  it('正文不变时也能单独保存记录时间', async () => {
    const onUpdate = vi.fn()
    const { save, onSaved } = renderSave(onUpdate)
    await save(entry.text, 50)
    expect(onUpdate).toHaveBeenCalledOnce()
    expect(onUpdate).toHaveBeenCalledWith(entry.id, entry.text, 50)
    expect(onSaved).toHaveBeenCalledOnce()
  })

  it('快捷键和按钮连续保存只写一次，沿用原 id、置顶和递增时间戳', async () => {
    let updated: Entry = entry
    const onUpdate = vi.fn(async (_id: string, text: string) => {
      updated = editEntry(updated, text, 15)
    })
    const { save, onSaved } = renderSave(onUpdate)
    const draft = '改完 #api '
    await Promise.all([save(draft), save(draft)])
    expect(onUpdate).toHaveBeenCalledOnce()
    expect(onUpdate).toHaveBeenCalledWith(entry.id, draft)
    expect(onSaved).toHaveBeenCalledOnce()
    expect(updated).toMatchObject({ text: '改完 #api', tags: ['api'], pinned: true, updatedAt: 21 })
  })

  it('失败时不退出编辑，释放保存锁后可以重试', async () => {
    const onUpdate = vi.fn().mockRejectedValueOnce(new Error('写入失败')).mockResolvedValueOnce(undefined)
    const { save, onSaved } = renderSave(onUpdate)
    await expect(save('修改')).rejects.toThrow('写入失败')
    expect(onSaved).not.toHaveBeenCalled()
    await save('修改')
    expect(onUpdate).toHaveBeenCalledTimes(2)
    expect(onSaved).toHaveBeenCalledOnce()
  })

  it('更新返回 false 时不退出编辑，保留输入以便重试', async () => {
    const onUpdate = vi.fn().mockResolvedValue(false)
    const { save, onSaved } = renderSave(onUpdate)

    await save('修改')

    expect(onSaved).not.toHaveBeenCalled()
    expect(onUpdate).toHaveBeenCalledWith(entry.id, '修改')
  })
})
