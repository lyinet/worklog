import { describe, expect, it } from 'vitest'
import { splitHighlight, splitTagHighlight } from './highlight'

function joined(parts: ReturnType<typeof splitHighlight>) {
  return parts.map((part) => part.text).join('')
}

describe('splitHighlight', () => {
  it('大小写不敏感并保留原文大小写', () => {
    const parts = splitHighlight('Release release', 'RELEASE')
    expect(parts).toEqual([
      { text: 'Release', match: true },
      { text: ' ', match: false },
      { text: 'release', match: true },
    ])
  })

  it('高亮多次出现并合并相邻命中', () => {
    expect(splitHighlight('one one', 'one')).toEqual([
      { text: 'one', match: true },
      { text: ' ', match: false },
      { text: 'one', match: true },
    ])
    expect(splitHighlight('aaa', 'aa')).toEqual([{ text: 'aaa', match: true }])
    expect(splitHighlight('aaaa', 'aa')).toEqual([{ text: 'aaaa', match: true }])
  })

  it('查询里的空格按整体子串匹配，不拆成多个词', () => {
    expect(splitHighlight('foo bar foobar bar foo', 'foo bar')).toEqual([
      { text: 'foo bar', match: true },
      { text: ' foobar bar foo', match: false },
    ])
  })

  it.each(['.', '*', '+', '?', '(', ')', '[', ']', '\\', '$', '^'])('按字面匹配正则元字符 %s', (query) => {
    const text = `前 ${query} 后`
    const parts = splitHighlight(text, query)
    expect(parts.filter((part) => part.match).map((part) => part.text)).toEqual([query])
    expect(joined(parts)).toBe(text)
  })

  it('支持中文关键词和 emoji，且不切开代理对', () => {
    const text = '今天完成联调 😀，明天继续联调 😀'
    const parts = splitHighlight(text, '联调')
    expect(parts.filter((part) => part.match).map((part) => part.text)).toEqual(['联调', '联调'])
    expect(joined(parts)).toBe(text)

    const emojiParts = splitHighlight('😀a😀', '😀')
    expect(emojiParts).toEqual([
      { text: '😀', match: true },
      { text: 'a', match: false },
      { text: '😀', match: true },
    ])
    expect(joined(emojiParts)).toBe('😀a😀')
  })

  it('空查询和纯空白查询不产生命中', () => {
    expect(splitHighlight('原文', '')).toEqual([{ text: '原文', match: false }])
    expect(splitHighlight('原文', '  \t  ')).toEqual([{ text: '原文', match: false }])
    expect(splitHighlight('', '词')).toEqual([{ text: '', match: false }])
  })

  it('大小写扩展时保留原文，避免错位切片', () => {
    const text = 'İstanbul'
    const parts = splitHighlight(text, 'i')
    expect(parts).toEqual([{ text, match: false }])
    expect(joined(parts)).toBe(text)
  })

  it('标签高亮可按去掉开头 # 的关键词兜底', () => {
    expect(splitTagHighlight('标签', '#标签')).toEqual([{ text: '标签', match: true }])
  })
})
