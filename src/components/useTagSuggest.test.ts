import { describe, expect, it } from 'vitest'
import { rankTagSuggestions } from '../domain/tagSuggest'
import { decideTagKey, tagSuggestionsForDraft } from './useTagSuggest'

const ranked = rankTagSuggestions([
  { id: 'a', text: '#api #app', tags: ['api', 'app'], createdAt: 1, updatedAt: 1 },
  { id: 'b', text: '#app #开发', tags: ['app', '开发'], createdAt: 2, updatedAt: 2 },
])

describe('tagSuggestionsForDraft', () => {
  it('两种输入框都按光标左侧前缀匹配，沿用频率顺序并排除其他位置的标签', () => {
    for (const mode of ['capture', 'edit'] as const) {
      const selection = { cursor: 3, selected: 0 }
      const result = tagSuggestionsForDraft('#AP旧 后文', ranked, selection, mode)
      expect(result.suggestions.map((item) => item.tag)).toEqual(['app', 'api'])
      expect(result.activeIndex).toBe(0)
      const excluded = tagSuggestionsForDraft('#AP旧 #app', ranked, selection, mode)
      expect(excluded.suggestions.map((item) => item.tag)).toEqual(['api'])
    }
  })

  it.each([
    ['正文 #ap', 1],
    ['#ap 正文', 4],
    ['#ap', null],
    ['word#ap', 7],
    ['https://example.com/?#ap', 24],
    ['#无匹配', 4],
  ] as const)('编辑 %s 时，光标在 %s 无候选', (text, cursor) => {
    const result = tagSuggestionsForDraft(text, ranked, { cursor, selected: 0 }, 'edit')
    expect(result.suggestions).toEqual([])
    expect(result.activeIndex).toBeNull()
  })

  it('只有记录栏提供常用标签，排除已有标签且不高亮', () => {
    const selection = { cursor: 0, selected: 0 }
    const capture = tagSuggestionsForDraft('做完 #app', ranked, selection, 'capture')
    expect(capture.tags).toEqual(['app'])
    expect(capture.suggestions.map((item) => item.tag)).toEqual(['开发', 'api'])
    expect(capture.activeIndex).toBeNull()
    expect(tagSuggestionsForDraft('', ranked, selection, 'edit').suggestions).toEqual([])
  })

  it('Esc 关闭后不会在活动词元上改为展示常用标签', () => {
    for (const mode of ['capture', 'edit'] as const) {
      const result = tagSuggestionsForDraft('#ap', ranked, { cursor: 3, selected: null }, mode)
      expect(result.suggestions).toEqual([])
      expect(result.activeIndex).toBeNull()
    }
  })

  it.each(['work#ap', 'v2#ap', 'https://a.com/#ap', 'https://a.com/?#ap', 'www.a.com/#ap'])(
    '多行记录中 %s 不开启补全，下一行的独立标签仍可补全',
    (fragment) => {
      const before = '第一行\n' + fragment
      const text = before + '\n#ap 后文'
      const at = (cursor: number) => tagSuggestionsForDraft(text, ranked, { cursor, selected: 0 }, 'edit')
      expect(at(before.length).suggestions).toEqual([])
      expect(at(before.length + '\n#ap'.length).suggestions.map((item) => item.tag)).toEqual(['app', 'api'])
    },
  )

  it('两种输入框都先匹配再截取，其他记录中排在六名以后的标签仍能命中', () => {
    const history = rankTagSuggestions([
      { id: 'old', createdAt: 1, updatedAt: 1, text: '#api', tags: ['api'] },
      { id: 'new', createdAt: 2, updatedAt: 2, text: '#a #b #c #d #e #f', tags: ['a', 'b', 'c', 'd', 'e', 'f'] },
    ], { limit: Infinity })
    for (const mode of ['capture', 'edit'] as const) {
      const result = tagSuggestionsForDraft('#ap', history, { cursor: 3, selected: 0 }, mode)
      expect(result.suggestions.map((item) => item.tag)).toEqual(['api'])
    }
  })
})

const open = { mode: 'edit', activeIndex: 0, count: 3, composing: false } as const
const closed = { ...open, activeIndex: null, count: 0 }

function key(key: string) {
  return {
    key, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false,
    keyCode: 0, nativeEvent: { isComposing: false },
  }
}

describe('decideTagKey', () => {
  it.each(['shiftKey', 'altKey', 'ctrlKey', 'metaKey'])('%s 加 Escape 或方向键始终交给系统', (modifier) => {
    for (const mode of ['edit', 'capture'] as const) {
      for (const context of [open, closed]) {
        for (const name of ['Escape', 'ArrowDown', 'ArrowUp']) {
          expect(decideTagKey({ ...key(name), [modifier]: true }, { ...context, mode })).toBe('default')
        }
      }
    }
  })

  it('上下键循环，Enter 和 Tab 接受，Esc 先关补全再取消编辑', () => {
    expect(decideTagKey(key('ArrowDown'), open)).toBe(1)
    expect(decideTagKey(key('ArrowDown'), { ...open, activeIndex: 2 })).toBe(0)
    expect(decideTagKey(key('ArrowUp'), open)).toBe(2)
    expect(decideTagKey(key('Enter'), open)).toBe('pick')
    expect(decideTagKey(key('Tab'), open)).toBe('pick')
    expect(decideTagKey(key('Escape'), open)).toBe('dismiss')
    expect(decideTagKey(key('Escape'), closed)).toBe('cancel')
  })

  it('Ctrl/Cmd+Enter 始终保存，补全关闭后普通 Enter 换行，Tab 移焦', () => {
    for (const context of [open, closed]) {
      expect(decideTagKey({ ...key('Enter'), ctrlKey: true }, context)).toBe('save')
      expect(decideTagKey({ ...key('Enter'), metaKey: true }, context)).toBe('save')
    }
    expect(decideTagKey(key('Enter'), closed)).toBe('default')
    expect(decideTagKey(key('Tab'), closed)).toBe('default')
  })

  it('记录栏保留修饰键和原生表单提交，常用标签不抢键盘', () => {
    const capture = { ...open, mode: 'capture' } as const
    expect(decideTagKey({ ...key('Tab'), shiftKey: true }, capture)).toBe('default')
    expect(decideTagKey({ ...key('Enter'), metaKey: true }, capture)).toBe('default')
    expect(decideTagKey(key('Enter'), { ...capture, activeIndex: null })).toBe('default')
    expect(decideTagKey(key('Escape'), { ...capture, activeIndex: null })).toBe('default')
  })

  it.each(['Enter', 'ArrowDown', 'ArrowUp', 'Tab', 'Escape'])('输入法组合期间放行 %s', (name) => {
    for (const context of [open, closed]) {
      expect(decideTagKey(key(name), { ...context, composing: true })).toBe('ime')
      expect(decideTagKey({ ...key(name), nativeEvent: { isComposing: true } }, context)).toBe('ime')
      expect(decideTagKey({ ...key(name), keyCode: 229 }, context)).toBe('ime')
    }
  })
})
