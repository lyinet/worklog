import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { RichText } from './RichText'

function render(text: string, highlightQuery = '') {
  return renderToStaticMarkup(createElement(RichText, {
    text,
    highlightQuery,
    onTagClick: vi.fn(),
  }))
}

describe('RichText 关键词高亮', () => {
  it('普通文本有关键词时渲染 mark，关键词为空时不渲染', () => {
    expect(render('完成联调', '联调')).toContain('<mark')
    expect(render('完成联调')).not.toContain('<mark')
    expect(render('完成联调', '  \t  ')).not.toContain('<mark')
  })

  it('#标签 内命中时保留 button，并把 mark 放在 button 内', () => {
    const html = render('完成 #联调', '联调')
    const button = html.match(/<button[\s\S]*?<\/button>/)?.[0]
    expect(button).toBeDefined()
    expect(button).toContain('<mark')
    expect(html).toContain('完成 ')
  })

  it('跨普通文本和标签边界命中时两侧都高亮，标签 button 仍保留', () => {
    const html = render('完成 #上线', '成 #上')
    const button = html.match(/<button[\s\S]*?<\/button>/)?.[0]
    expect(html.match(/<mark/g)).toHaveLength(2)
    expect(html).toContain('>完<mark')
    expect(button).toBeDefined()
    expect(button).toContain('<mark')
    expect(button).toContain('#上')
  })
})
