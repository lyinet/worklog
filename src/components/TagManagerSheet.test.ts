import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { Entry } from '../domain/types'
import { TagManagerSheet } from './TagManagerSheet'

const entries: Entry[] = [
  { id: '1', text: '#API #AI', tags: ['api', 'ai'], createdAt: 1, updatedAt: 1 },
  { id: '2', text: '#API', tags: ['api'], createdAt: 2, updatedAt: 2 },
]

// 静态渲染没有输入事件，只预填面板中以空字符串初始化的查找状态。
let initialQuery = ''
vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof import('react')>()
  return {
    ...react,
    useState: (initial: unknown) => react.useState(initial === '' ? initialQuery : initial),
  }
})

function renderManager(records: readonly Entry[], query = '') {
  initialQuery = query
  return renderToStaticMarkup(createElement(TagManagerSheet, {
    entries: records, onClose: vi.fn(), onRenameTag: vi.fn(),
  }))
}

describe('TagManagerSheet 查找标签', () => {
  it('打开时查找框为空，按次数显示全部标签', () => {
    const html = renderManager(entries)
    expect(html).toMatch(/<input[^>]*aria-label="查找标签"[^>]*value=""/)
    expect(html).toContain('共 2 个标签')
    expect(html).toMatch(/>#api<.*>#ai</)
    expect(html).not.toContain('清除')
    expect(html).not.toContain('没有匹配的标签')
  })

  it('没有标签时保留添加提示，隐藏查找框', () => {
    const html = renderManager([])
    expect(html).toContain('还没有标签')
    expect(html).toContain('在记录里输入 #标签 即可添加')
    expect(html).not.toContain('aria-label="查找标签"')
    expect(html).not.toContain('没有匹配的标签')
  })

  it.each(['   ', '#', ' ＃ '])('规范化后为空时显示总数，仍可清除原始输入 %j', (query) => {
    const html = renderManager(entries, query)
    expect(html).toContain('共 2 个标签')
    expect(html).not.toContain('匹配')
    expect(html).toContain('aria-label="清除查找"')
  })

  it('按查询缩小列表并显示匹配数', () => {
    const html = renderManager(entries, '＃ API')
    expect(html).toContain('匹配 1 / 2 个标签')
    expect(html).toContain('>#api<')
    expect(html).not.toContain('>#ai<')
    expect(html).toContain('aria-label="清除查找"')
    expect(html).not.toContain('没有匹配的标签')
  })

  it('有效查询恰好匹配全部时仍显示匹配数', () => {
    expect(renderManager(entries, 'a')).toContain('匹配 2 / 2 个标签')
  })

  it('零匹配时显示快捷清除按钮，区别于没有标签', () => {
    const html = renderManager(entries, '不存在')
    expect(html).toContain('匹配 0 / 2 个标签')
    expect(html).toContain('没有匹配的标签')
    expect(html).toContain('aria-label="清除查找"')
    expect(html).toContain('>清除查找</button>')
    expect(html).not.toContain('还没有标签')
    expect(html).not.toContain('<li>')
  })
})
