import { describe, expect, it } from 'vitest'
import {
  appendQuickTag,
  applyTagSuggestion,
  detectActiveTagToken,
  filterTagSuggestions,
  rankTagSuggestions,
  tagsOutsideToken,
} from './tagSuggest'
import { parseTags } from './tags'
import type { Entry } from './types'

describe('detectActiveTagToken', () => {
  it('行首或空白后的单个 # 也能开始补全', () => {
    expect(detectActiveTagToken('#', 1)).toEqual({ start: 0, end: 1, prefix: '' })
    expect(detectActiveTagToken('完成\n#', 4)).toEqual({ start: 3, end: 4, prefix: '' })
  })

  it('光标在词中只匹配左侧，替换范围覆盖整个标签', () => {
    const text = '改 #API-v2_测试/登录，完成'
    expect(detectActiveTagToken(text, 5)).toEqual({
      start: 2, end: text.indexOf('，'), prefix: 'ap',
    })
    expect(detectActiveTagToken(text, text.indexOf('，'))?.prefix).toBe('api-v2_测试/登录')
  })

  it('与标签解析共用标点边界，光标越过分隔符后退出', () => {
    for (const stop of [' ', '\t', '，', '。', '！', '、', '：', ')', ']', '”', '.']) {
      const text = '做完，#发布' + stop
      expect(detectActiveTagToken(text, text.length - 1)?.prefix).toBe('发布')
      expect(detectActiveTagToken(text, text.length)).toBeNull()
    }
  })

  it('普通正文、单词中的 # 和连续的 # 不触发', () => {
    for (const text of ['普通正文', 'foo#bar', '##', '#api 后文']) {
      expect(detectActiveTagToken(text, text.length)).toBeNull()
    }
  })

  it.each(['https://a.com#hash', 'http://a.com/#top', 'https://example.com/?#frag'])(
    'URL 片段不补全，光标紧跟 # 时也不触发（%s）',
    (url) => {
      expect(detectActiveTagToken(url, url.indexOf('#') + 1)).toBeNull()
      expect(detectActiveTagToken(url, url.length)).toBeNull()
    },
  )

  it('链接后另起的标签可以补全', () => {
    const text = '看 https://example.com/?#frag #后'
    expect(detectActiveTagToken(text, text.length)?.prefix).toBe('后')
  })

  it('光标在 # 前或越界时没有活动标签', () => {
    for (const cursor of [-1, 0, 5]) expect(detectActiveTagToken('#api', cursor)).toBeNull()
  })
})

function entry(createdAt: number, text: string): Entry {
  return { id: String(createdAt), text, tags: parseTags(text), createdAt, updatedAt: createdAt }
}

describe('rankTagSuggestions', () => {
  const entries = [
    entry(30, '#docs #app #Beta'),
    entry(20, '#API #App #测试'),
    { ...entry(10, '#api #Api #web-api'), updatedAt: 100 },
  ]

  it('按记录数、最近创建时间、字典序排名，记录顺序和编辑时间不影响结果', () => {
    expect(rankTagSuggestions(entries)).toEqual([
      { tag: 'app', count: 2, lastUsedAt: 30 },
      { tag: 'api', count: 2, lastUsedAt: 20 },
      { tag: 'beta', count: 1, lastUsedAt: 30 },
      { tag: 'docs', count: 1, lastUsedAt: 30 },
      { tag: '测试', count: 1, lastUsedAt: 20 },
      { tag: 'web-api', count: 1, lastUsedAt: 10 },
    ])
  })

  it('只匹配前缀，前缀和排除列表都忽略大小写', () => {
    const options = { prefix: 'AP', exclude: ['APP'], limit: 1 }
    expect(rankTagSuggestions(entries, options).map((s) => s.tag)).toEqual(['api'])
    expect(rankTagSuggestions(entries, { prefix: '测试' })[0]?.tag).toBe('测试')
    expect(rankTagSuggestions(entries, { prefix: '未知' })).toEqual([])
  })

  it('常用标签和空前缀先排除草稿标签，再截取数量', () => {
    const options = { exclude: ['APP', 'api'], limit: 1 }
    expect(rankTagSuggestions(entries, options)[0]?.tag).toBe('beta')
    expect(rankTagSuggestions(entries, { ...options, prefix: '' })).toHaveLength(1)
  })

  it('单条记录内归一化后只计一次，跨记录累加', () => {
    const repeated = { ...entry(10, ''), tags: ['后端API', '后端api', '后端API', '测试', '测试'] }
    expect(rankTagSuggestions([repeated, entry(20, '#后端Api')])).toEqual([
      { tag: '后端api', count: 2, lastUsedAt: 20 },
      { tag: '测试', count: 1, lastUsedAt: 10 },
    ])
  })

  it('默认最多 6 个，空历史返回空数组', () => {
    expect(rankTagSuggestions([entry(1, '#a #b #c #d #e #f #g')])).toHaveLength(6)
    expect(rankTagSuggestions([])).toEqual([])
  })

  it.each([0, -1])('limit 为 %i 时排名和筛选都返回空数组', (limit) => {
    expect(rankTagSuggestions(entries, { limit })).toEqual([])
    expect(filterTagSuggestions(rankTagSuggestions(entries), { prefix: 'ap', limit })).toEqual([])
  })
})

describe('草稿补全判重', () => {
  const ranked = rankTagSuggestions([
    entry(30, '#后端 #后端API'),
    entry(20, '#后续'),
    entry(10, '#后'),
  ])

  function candidates(text: string, cursor = text.length) {
    const token = detectActiveTagToken(text, cursor)
    if (!token) throw new Error('未检测到活动标签')
    return filterTagSuggestions(ranked, {
      prefix: token.prefix,
      exclude: tagsOutsideToken(text, token),
    }).map((item) => item.tag)
  }

  it('有前缀时仍排除其他位置的同名标签', () => {
    const tags = candidates('#后端 修 bug #后')
    expect(tags).not.toContain('后端')
    expect(tags).toContain('后续')
  })

  it('仅有活动标签时保留精确匹配和更长的候选', () => {
    expect(candidates('#后')).toEqual(expect.arrayContaining(['后', '后续']))
  })

  it('光标在中间标签内时跳过整个词元，前后已有标签都参与判重', () => {
    const text = '#后端Api 修 #后续 复查 #后端 #后'
    const start = text.indexOf('#后续')
    expect(candidates(text, start + 2)).toEqual(['后续'])
    expect(candidates(text, start + 1)).toEqual(['后续'])
  })

  it('同名标签在别处也出现时仍要排除', () => {
    expect(candidates('#后端API #后端aPi')).toEqual([])
  })
})

describe('applyTagSuggestion', () => {
  it('补全单个 #，规范化大小写并留出空格', () => {
    expect(applyTagSuggestion('写 #', 3, 'API')).toEqual({ text: '写 #api ', cursor: 7 })
  })

  it('替换词中光标右边的余文，不吞掉已有空白和正文', () => {
    expect(applyTagSuggestion('修 #ap旧版 完成', 5, 'api')).toEqual({
      text: '修 #api 完成', cursor: 7,
    })
    expect(applyTagSuggestion('#测\t后文', 2, '测试')).toEqual({ text: '#测试\t后文', cursor: 4 })
  })

  it('光标紧跟 # 时替换完整旧标签，前后其他标签不动', () => {
    expect(applyTagSuggestion('#a #旧 #b', 4, '新标签')).toEqual({
      text: '#a #新标签 #b', cursor: 8,
    })
  })

  it('保留标点，按输入框使用的 UTF-16 偏移放置光标', () => {
    const head = '✅ #发布/🚀 '
    expect(applyTagSuggestion('✅ #发。', 4, '发布/🚀')).toEqual({
      text: head + '。', cursor: head.length,
    })
  })

  it('没有活动标签时原样返回', () => {
    expect(applyTagSuggestion('foo#bar', 7, 'bug')).toEqual({ text: 'foo#bar', cursor: 7 })
  })
})

describe('appendQuickTag', () => {
  it('纯空格草稿不留前导空格，参数带 # 也只追加一个 #', () => {
    expect(appendQuickTag('   ', '#后端API')).toBe('#后端api ')
    expect(appendQuickTag('完成', '#测试')).toBe('完成 #测试 ')
  })

  it('中文与大小写混合的标签按规范化名称去重', () => {
    const text = '修复 #后端Api，已上线 '
    expect(appendQuickTag(text, '#后端API')).toBe(text)
  })

  it('适配空草稿、正文和已有尾部空格，点完可以接着写', () => {
    expect(appendQuickTag('', '#API')).toBe('#api ')
    expect(appendQuickTag('写完', '测试')).toBe('写完 #测试 ')
    expect(appendQuickTag('写完  ', '测试')).toBe('写完 #测试 ')
  })

  it('按 parseTags 判重，重复点选完全保留草稿', () => {
    const text = '修 #API，完成  '
    expect(appendQuickTag(text, 'api')).toBe(text)
    expect(appendQuickTag('#api-v2', 'api')).toBe('#api-v2 #api ')
  })
})
