import { describe, expect, it } from 'vitest'
import { snippetBodyPreview } from './snippets'

describe('snippetBodyPreview', () => {
  it('保留单行短正文', () => {
    expect(snippetBodyPreview('今天完成了什么？')).toBe('今天完成了什么？')
  })

  it('合并多行正文和多余空白', () => {
    expect(snippetBodyPreview('第一行　\u00a0\t\n第二行\r 需要更多　 空白\r\n第三行')).toBe(
      '第一行 第二行 需要更多 空白 第三行',
    )
  })

  it('去掉首尾空白', () => {
    expect(snippetBodyPreview(' \n\t正文　 ')).toBe('正文')
  })

  it('保留恰好 40 个 UTF-16 单位的正文', () => {
    const body = 'a'.repeat(40)
    expect(snippetBodyPreview(body)).toBe(body)
  })

  it('把 41 个 UTF-16 单位截断到 40 个单位', () => {
    expect(snippetBodyPreview('a'.repeat(41))).toBe(`${'a'.repeat(39)}…`)
  })

  it('截断超长正文并保留省略号', () => {
    const preview = snippetBodyPreview('长'.repeat(100))
    expect(preview).toBe(`${'长'.repeat(39)}…`)
    expect(preview.length).toBe(40)
  })

  it('不拆开 emoji 和组合字符', () => {
    expect(snippetBodyPreview(`${'a'.repeat(34)}👩‍🚀zz`)).toBe(`${'a'.repeat(34)}👩‍🚀…`)
    expect(snippetBodyPreview(`${'a'.repeat(35)}👍🏽zz`)).toBe(`${'a'.repeat(35)}👍🏽…`)
    expect(snippetBodyPreview(`${'a'.repeat(35)}🇨🇦zz`)).toBe(`${'a'.repeat(35)}🇨🇦…`)
    expect(snippetBodyPreview(`${'a'.repeat(37)}e\u0301zz`)).toBe(`${'a'.repeat(37)}e\u0301…`)
  })

  it('保留中文和正文中的特殊字符', () => {
    expect(snippetBodyPreview('中文 <>&"\'')).toBe('中文 <>&"\'')
  })

  it('截断前恰好是空格时不保留结尾空格', () => {
    expect(snippetBodyPreview(`${'a'.repeat(38)} ${'b'.repeat(10)}`)).toBe(`${'a'.repeat(38)}…`)
  })

  it('不修改传入字符串', () => {
    const body = '  中文\n<内容>  '
    const original = body.slice()

    snippetBodyPreview(body)

    expect(body).toBe(original)
  })

  it('空白正文返回空字符串', () => {
    expect(snippetBodyPreview(' \n\t　')).toBe('')
  })
})
