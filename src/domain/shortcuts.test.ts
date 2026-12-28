import { describe, expect, it } from 'vitest'
import { escapeTarget, matchShortcut } from './shortcuts'

const page = { panelOpen: false, searchOpen: false }
const search = { ...page, searchOpen: true }
const panel = { ...page, panelOpen: true }
const commands = [
  { key: '/' }, { key: 'n' }, { key: 'k', metaKey: true }, { key: 'K', ctrlKey: true },
]

describe('matchShortcut', () => {
  it('单键打开搜索或聚焦记录栏，允许 Shift', () => {
    expect(matchShortcut({ key: '/' }, page)).toBe('open-search')
    expect(matchShortcut({ key: '/', shiftKey: true }, search)).toBe('open-search')
    expect(matchShortcut({ key: 'n' }, page)).toBe('focus-capture')
    expect(matchShortcut({ key: 'N', shiftKey: true }, search)).toBe('focus-capture')
    expect(matchShortcut({ key: '?', shiftKey: true }, page)).toBeNull()
  })

  it.each(['input', 'TEXTAREA', 'select'])('在 %s 里不拦截单键', (tagName) => {
    for (const key of ['/', 'n']) {
      expect(matchShortcut({ key, target: { tagName } }, page)).toBeNull()
    }
  })

  it('在可编辑区域及其子元素中不拦截单键', () => {
    for (const key of ['/', 'n']) {
      expect(matchShortcut({ key, target: { isContentEditable: true } }, page)).toBeNull()
      expect(matchShortcut({ key, target: { tagName: 'SPAN' } }, { ...page, isEditable: true })).toBeNull()
    }
  })

  it.each(['metaKey', 'ctrlKey'] as const)('%s + K 在输入框也可用，同时按 Alt 则忽略', (modifier) => {
    const event = { key: 'k', [modifier]: true }
    expect(matchShortcut(event, page)).toBe('open-search')
    expect(matchShortcut({ ...event, key: 'K' }, { ...search, isEditable: true })).toBe('open-search')
    expect(matchShortcut({ ...event, altKey: true }, page)).toBeNull()
  })

  it.each(['metaKey', 'ctrlKey', 'altKey'] as const)('单键带 %s 时忽略', (modifier) => {
    for (const key of ['/', 'n']) expect(matchShortcut({ key, [modifier]: true }, page)).toBeNull()
  })

  it('有面板时不移动焦点，Escape 请求关闭最上层', () => {
    for (const event of commands) expect(matchShortcut(event, panel)).toBeNull()
    expect(matchShortcut({ key: 'Escape' }, panel)).toBe('close-topmost')
    expect(matchShortcut({ key: 'Escape' }, { ...panel, searchOpen: true })).toBe('close-topmost')
  })

  it('只有搜索时 Escape 可从输入框关闭搜索，无面板或搜索时忽略', () => {
    const event = { key: 'Escape', target: { tagName: 'INPUT' } }
    expect(matchShortcut(event, { ...search, isEditable: true })).toBe('close-topmost')
    expect(matchShortcut(event, { ...page, isEditable: true })).toBeNull()
  })

  it('周报的下拉框有焦点时 Escape 仍交给面板', () => {
    expect(matchShortcut(
      { key: 'Escape', target: { tagName: 'SELECT' } },
      { ...panel, searchOpen: true, isEditable: true },
    )).toBe('close-topmost')
  })

  it.each([...commands, { key: 'Escape' }])('输入法组合期间忽略 %o，兼容键码 229', (event) => {
    expect(matchShortcut({ ...event, isComposing: true }, search)).toBeNull()
    expect(matchShortcut({ ...event, keyCode: 229 }, search)).toBeNull()
  })

  it('面板打开时输入法的 Escape 不关闭面板', () => {
    expect(matchShortcut({ key: 'Escape', isComposing: true }, panel)).toBeNull()
    expect(matchShortcut({ key: 'Escape', keyCode: 229 }, panel)).toBeNull()
  })

  it('内部已消费的 Escape 不再关闭搜索或面板，其他已处理按键也放行', () => {
    expect(matchShortcut({ key: 'Escape', defaultPrevented: true }, search)).toBeNull()
    expect(matchShortcut({ key: 'Escape', defaultPrevented: true }, panel)).toBeNull()
    for (const event of commands) expect(matchShortcut({ ...event, defaultPrevented: true }, page)).toBeNull()
  })

  it('无关按键不触发动作', () => {
    expect(matchShortcut({ key: 'k' }, page)).toBeNull()
    expect(matchShortcut({ key: 'Enter' }, search)).toBeNull()
    expect(matchShortcut({ key: 'a', ctrlKey: true }, page)).toBeNull()
  })
})

describe('escapeTarget', () => {
  const base = { nativeDialogOpen: false, statsOpen: false, keptOpen: false, menuOpen: false, searchOpen: true }

  it.each([
    ['statsOpen', 'stats'], ['keptOpen', 'kept'], ['menuOpen', 'menu'],
  ] as const)('%s 优先于搜索，存在原生弹窗时交给弹窗自己处理', (flag, target) => {
    const context = { ...base, [flag]: true }
    expect(escapeTarget(context)).toBe(target)
    expect(escapeTarget({ ...context, nativeDialogOpen: true })).toBeNull()
  })

  it('没有面板时只关闭已打开的搜索', () => {
    expect(escapeTarget(base)).toBe('search')
    expect(escapeTarget({ ...base, searchOpen: false })).toBeNull()
  })

  it('多选优先于搜索，原生弹窗仍交给弹窗自己处理', () => {
    expect(escapeTarget({ ...base, selectionOpen: true })).toBe('selection')
    expect(escapeTarget({ ...base, selectionOpen: true, statsOpen: true })).toBe('stats')
    expect(escapeTarget({ ...base, selectionOpen: true, keptOpen: true })).toBe('kept')
    expect(escapeTarget({ ...base, selectionOpen: true, menuOpen: true })).toBe('menu')
    expect(escapeTarget({ ...base, selectionOpen: true, nativeDialogOpen: true })).toBeNull()
  })
})
