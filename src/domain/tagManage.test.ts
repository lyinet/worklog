import { describe, expect, it } from 'vitest'
import {
  activeTagAfterRename,
  addTagToEntry,
  batchUpdateTagInEntries,
  collectTags,
  filterManagedTags,
  normalizeManagedTagQuery,
  previewTagRename,
  removeTagFromEntry,
  renameTagInEntries,
  validateTagName,
} from './tagManage'
import { parseTags } from './tags'
import type { Entry } from './types'

function entry(text: string, id = '1'): Entry {
  return { id, text, tags: parseTags(text), createdAt: 10, updatedAt: 20 }
}

describe('collectTags', () => {
  it('每条记录只计一次，先按条数降序，同数按标签名升序', () => {
    expect(collectTags([
      entry('完成#后端API，#后端api #Beta #AI #ai'),
      entry('修复#后端Api。 #AI #beta', '2'),
      entry('上线#后端api', '3'),
    ])).toEqual([
      { tag: '后端api', count: 3 },
      { tag: 'ai', count: 2 },
      { tag: 'beta', count: 2 },
    ])
  })

  it('不把网址锚点或备份中已失效的标签索引列为可编辑标签', () => {
    expect(collectTags([])).toEqual([])
    expect(collectTags([{ ...entry('看 https://a.com/#api'), tags: ['api', '旧'] }])).toEqual([])
  })
})

describe('filterManagedTags', () => {
  const tags = [
    { tag: '后端api联调', count: 3 },
    { tag: 'ai', count: 2 },
    { tag: 'api文档', count: 1 },
  ]

  it('按名称子串匹配并保持原有排序，不修改输入数组', () => {
    expect(filterManagedTags(tags, ' API ')).toEqual([
      { tag: '后端api联调', count: 3 },
      { tag: 'api文档', count: 1 },
    ])
    expect(tags).toEqual([
      { tag: '后端api联调', count: 3 },
      { tag: 'ai', count: 2 },
      { tag: 'api文档', count: 1 },
    ])
  })

  it.each(['#AI', '＃AI', ' # AI ', ' ＃　Ai '])('忽略一个开头的井号并且不区分大小写 %j', (query) => {
    expect(filterManagedTags(tags, query)).toEqual([{ tag: 'ai', count: 2 }])
  })

  it('只去掉一个前导井号', () => {
    expect(filterManagedTags(tags, '##AI')).toEqual([])
  })

  it('查询为空或只有井号时返回全部标签', () => {
    for (const query of ['', '   ', '#', ' ＃ ']) {
      expect(normalizeManagedTagQuery(query)).toBe('')
      expect(filterManagedTags(tags, query)).toEqual(tags)
    }
  })

  it('没有匹配时返回空数组', () => {
    expect(filterManagedTags(tags, '不存在')).toEqual([])
  })
})

describe('validateTagName', () => {
  it('去掉前导 #，保留斜杠、连字符、下划线和中文', () => {
    expect(validateTagName('#后端/API-v2_登录')).toEqual({ tag: '后端/api-v2_登录' })
    expect(validateTagName('AI')).toEqual({ tag: 'ai' })
  })

  it.each([
    '', '#', ' ', '##old', '# old', 'old ', 'a b', 'a\nb', 'a\tb', 'a#b', '#a。', 'a，b',
    'a:b', 'a?', '“a”', '[a]', 'a\u3000b', 'a\u00a0b', 'a\r\nb', '#a;b', 'a"b',
  ])(
    '拒绝空标签、空白和分隔标点 %j',
    (name) => {
      expect(validateTagName(name)).toHaveProperty('error')
      expect(() => renameTagInEntries([entry('#x')], 'x', name)).toThrow()
    },
  )
})

describe('批量标签纯逻辑', () => {
  it('追加到末尾，空文本也不留多余空格，并保持 tags 与正文一致', () => {
    const original = entry('完成联调\n下一步', 'add')
    const updated = addTagToEntry(original, '#API', 30)
    expect(updated.text).toBe('完成联调\n下一步 #api')
    expect(updated.tags).toEqual(parseTags(updated.text))
    expect(updated.updatedAt).toBe(30)
    expect(updated).not.toBe(original)
    expect(original.text).toBe('完成联调\n下一步')
    expect(addTagToEntry(entry(''), '发布', 30).text).toBe('#发布')
    expect(addTagToEntry(original, '回拨', 10).updatedAt).toBe(21)
  })

  it('已有标签按大小写判断并原样返回，时间戳也不变', () => {
    const original = entry('完成 #Api', 'same')
    expect(addTagToEntry(original, '#API', 999)).toBe(original)
    expect(original.updatedAt).toBe(20)
  })

  it('移除所有行内出现，清理横向空白并保留换行', () => {
    const original = entry('#old  开头\n中间 #OLD  文字 #old\n结尾 #old', 'remove')
    const updated = removeTagFromEntry(original, '#OLD', 30)
    expect(updated.text).toBe('开头\n中间 文字\n结尾')
    expect(updated.tags).toEqual(parseTags(updated.text))
    expect(updated.updatedAt).toBe(30)
    expect(original.text).toContain('#old')
    expect(removeTagFromEntry(entry('没有这个标签'), 'old', 999)).toEqual(entry('没有这个标签'))
  })

  it('网址片段不算可编辑标签', () => {
    const original = entry('看 https://x.com/#tag')
    expect(removeTagFromEntry(original, 'tag', 999)).toBe(original)
    const added = addTagToEntry(original, '#tag', 30)
    expect(added.text).toBe('看 https://x.com/#tag #tag')
    expect(added).not.toBe(original)
  })

  it('网址片段保留时，移除行内标签后的 tags 仍由 parseTags 推导', () => {
    const original = entry('https://x.com/#work #work')
    const updated = removeTagFromEntry(original, 'work', 30)
    expect(updated.text).toBe('https://x.com/#work')
    expect(updated.tags).toEqual(parseTags(updated.text))
    expect(updated.tags).toEqual(['work'])
  })

  it('重复添加或移除不存在的标签保持同一对象和时间戳，批量计入跳过', () => {
    const existing = entry('#old', 'existing')
    const missing = entry('正文', 'missing')
    expect(addTagToEntry(existing, 'OLD', 999)).toBe(existing)
    expect(removeTagFromEntry(missing, 'old', 999)).toBe(missing)
    expect(batchUpdateTagInEntries([existing], ['existing'], 'add', 'old', 999)).toMatchObject({
      updatedCount: 0, skippedCount: 1, changed: [],
    })
    expect(batchUpdateTagInEntries([missing], ['missing'], 'remove', 'old', 999)).toMatchObject({
      updatedCount: 0, skippedCount: 1, changed: [],
    })
  })

  it('批量统计改动和跳过，忽略不存在的 id', () => {
    const entries = [entry('#old', 'a'), entry('正文', 'b'), entry('https://x.com/#old', 'c')]
    const added = batchUpdateTagInEntries(entries, ['a', 'b', 'missing'], 'add', '#OLD', 30)
    expect(added.updatedCount).toBe(1)
    expect(added.skippedCount).toBe(1)
    expect(added.changed).toHaveLength(1)
    expect(added.entries[1]?.text).toBe('正文 #old')

    const removed = batchUpdateTagInEntries(entries, ['a', 'c', 'missing'], 'remove', 'old', 30)
    expect(removed.updatedCount).toBe(1)
    expect(removed.skippedCount).toBe(1)
    expect(removed.entries[0]?.text).toBe('')
    expect(removed.entries[2]).toBe(entries[2])
  })

  it.each(['', '#', 'a b', 'a,b', 'a#b'])('批量操作拒绝非法标签 %j', (rawTag) => {
    expect(() => addTagToEntry(entry('正文'), rawTag)).toThrow()
    expect(() => removeTagFromEntry(entry('#a'), rawTag)).toThrow()
    for (const mode of ['add', 'remove'] as const) {
      expect(() => batchUpdateTagInEntries([entry('正文')], ['1'], mode, rawTag)).toThrow()
    }
  })
})

describe('previewTagRename', () => {
  const entries = [entry('#Old #OLD #new'), entry('完成#old', '2'), entry('#New', '3')]
  const tags = collectTags(entries)

  it('空集合没有可改写记录，预览和执行均拒绝', () => {
    expect(previewTagRename([], 'old', 'new')).toEqual({ error: '没有可修改的记录' })
    expect(() => renameTagInEntries([], 'old', 'new')).toThrow('没有可修改的记录')
  })

  it('新名字是重命名，已有名字是合并，只计包含源标签的记录', () => {
    expect(previewTagRename(tags, '#OLD', '#新API')).toEqual({
      kind: 'rename', sourceTag: 'old', targetTag: '新api', affectedCount: 2,
    })
    expect(previewTagRename(tags, 'Old', '#NEW')).toEqual({
      kind: 'merge', sourceTag: 'old', targetTag: 'new', affectedCount: 2,
    })
  })

  it.each([['old', '#OLD'], ['old', 'a,b'], ['missing', 'new'], ['', 'new']])(
    '预览和执行都拒绝无效变更 %s → %s',
    (source, target) => {
      expect(previewTagRename(tags, source, target)).toHaveProperty('error')
      expect(() => renameTagInEntries(entries, source, target)).toThrow()
    },
  )
})

describe('activeTagAfterRename', () => {
  it.each(['#Old', 'OLD', '  #oLd  ', 'old'])('迁移命中的筛选 %j', (filter) => {
    const { preview } = renameTagInEntries([entry('#old #new')], '#Old', '#NEW')
    expect(activeTagAfterRename(filter, preview)).toBe('new')
  })

  it.each([null, '#Old2', '其他', 'New'])('不覆盖已清除或切换的筛选 %j', (filter) => {
    const { preview } = renameTagInEntries([entry('#old')], 'old', 'new')
    expect(activeTagAfterRename(filter, preview)).toBe(filter)
  })
})

describe('renameTagInEntries', () => {
  it('按完整标签匹配，兼容紧贴中文的 # 和正则特殊字符，保留周围正文', () => {
    const original = entry('做完#AI，复查 #aiops #AI-v2 #ai/支付。')
    const { changed } = renameTagInEntries([original], 'ai', '#模型', 30)
    expect(changed[0]?.text).toBe('做完#模型，复查 #aiops #AI-v2 #ai/支付。')
    expect(changed[0]?.tags).toEqual(['模型', 'aiops', 'ai-v2', 'ai/支付'])
    expect(renameTagInEntries([entry('用#C++。')], 'c++', '$&').changed[0]?.text).toBe('用#$&。')
  })

  it.each([
    'https://example.com/a#old', 'http://a.com/#Old', 'https://a.com/?#old',
    '?#old', '?page=1#old', '/page#old', '//example.com#old', 'www.example.com#old',
    'https://a.com/v(2)#old', 'https://[::1]:8080#old', 'https://a.com/?ids=1,2#old',
    'https://a.com/x;param=y#old',
  ])('链接 %s 不参与替换或去重，同条内的真实标签仍然改写', (link) => {
    const urlOnly = entry(link)
    const mixed = entry('见' + link + '，处理#OLD。', '2')
    expect(() => renameTagInEntries([urlOnly], 'old', 'new')).toThrow()
    const { entries, changed, preview } = renameTagInEntries([urlOnly, mixed], 'old', 'new')
    expect(entries[0]).toBe(urlOnly)
    expect(preview.affectedCount).toBe(1)
    expect(changed).toHaveLength(1)
    expect(changed[0]?.text).toBe('见' + link + '，处理#new。')
    expect(changed[0]?.tags).toEqual(parseTags('见' + link + '，处理#new。'))
  })

  it('目标名只在链接中出现时仍为重命名，不吞掉正文中的新标签', () => {
    const { changed, preview } = renameTagInEntries([entry('https://a.com/#new #old')], 'old', 'new')
    expect(preview.kind).toBe('rename')
    expect(changed[0]?.text).toBe('https://a.com/#new #new')
  })

  it.each([
    '链接(https://a.com/x#old)还有',
    '[文档](https://a.com/x#old)',
    'https://a.com/x?q=1#old,',
    '[https://a.com#OLD]',
    '{http://a.com/x#old}',
    '"https://a.com/x#old"',
    "'https://a.com/x#old'",
    'https://a.com/x#old;',
    'https://a.com/x#old,done',
    'https://a.com/x#old(完成)',
    'https://a.com/x#old,https://b.com/#old;',
    '见(https://a.com/x)完成',
    '链接(https://a.com/x#new)还有',
    'https://a.com/x#old\r\n完成',
  ])('链接边界之后的标签可改写，链接原文不变 %j', (prefix) => {
    const input = entry(prefix + '#old')
    expect(collectTags([input])).toEqual([{ tag: 'old', count: 1 }])
    const { changed, preview } = renameTagInEntries([input], 'old', 'NEW')
    expect(preview).toMatchObject({ kind: 'rename', affectedCount: 1 })
    expect(changed[0]?.text).toBe(prefix + '#new')
    expect(changed[0]?.tags).toEqual(parseTags(prefix + '#new'))
  })

  it('链接终止后保留中文正文、斜杠标签与同前缀标签', () => {
    const input = entry('链接(https://a.com/x#old)完成#old，发布#上线/支付#old2。')
    const { changed } = renameTagInEntries([input], 'old', 'new')
    expect(changed[0]?.text).toBe('链接(https://a.com/x#old)完成#new，发布#上线/支付#old2。')
    const merged = renameTagInEntries(changed, '#上线/支付', '#New')
    expect(merged.changed[0]?.text).toBe('链接(https://a.com/x#old)完成#new，发布#old2。')
  })

  it('斜杠标签后可以紧跟新标签，链接中的多个 # 则全部保留', () => {
    const text = '看 https://example.org/a#old#old，完成#上线/支付#old。'
    const { changed } = renameTagInEntries([entry(text)], 'old', '复查')
    expect(changed[0]?.text).toBe('看 https://example.org/a#old#old，完成#上线/支付#复查。')
  })

  it.each([
    ['#old #new', '#new'],
    ['#new #OLD，完成', '#new，完成'],
    ['#old#old#new', '#new'],
    ['记录 #Old  #OLD  #new  完成 #old', '记录 #new 完成'],
    ['保留  正文 #old #old\r\n#new 复查\n  下一行', '保留  正文 #new\r\n复查\n  下一行'],
    ['完成#old。\n#OLD\n再确认', '完成#new。\n\n再确认'],
    ['#old\n  #old  \n  #old  复查', '#new\n\n  复查'],
    ['#New #old #NEW #Old', '#new'],
    ['#Old #nEW #Old #NEW', '#new'],
    ['#New  保留  排版  #old\t #NEW。\n#OLD', '#new  保留  排版。\n'],
    ['#old\t#nEw\r\n#Old  正文\r\n  #NEW  \r\n#old', '#new\r\n正文\r\n\r\n'],
    ['\n#new\n#OLD\n#old\n', '\n#new\n\n\n'],
    ['\t #Old #new \t', '#new'],
    [' #OLD \t\r\n下一行\n#old ', '#new\r\n下一行\n'],
    ['#Old\u3000#old\u3000复查\u00a0#New', '#new 复查'],
    ['#New\t#old\r正文  #Old \r\t#new\t保留缩进', '#new\r正文\r\t保留缩进'],
    ['#old\u2028#OLD \u2029#new', '#new\u2028\u2029'],
  ])('只合拢重复标签留下的空白 %j', (text, expected) => {
    const { changed } = renameTagInEntries([entry(text)], '#Old', 'NEW')
    expect(changed[0]?.text).toBe(expected)
    expect(changed[0]?.tags).toEqual(['new'])
  })

  it('只写实际变化的记录，保留顺序、置顶和时间字段，时钟回拨也严格递增', () => {
    const pinned = { ...entry('#old #其他'), pinned: true, updatedAt: 50 }
    const untouched = entry('#NEW #new #older', '2')
    const third = { ...entry('#OLD', '3'), tags: ['旧索引'] }
    const { entries, changed } = renameTagInEntries([pinned, untouched, third], 'old', 'new', 30)
    expect(entries).toEqual([
      { ...pinned, text: '#new #其他', tags: ['new', '其他'], updatedAt: 51 },
      untouched,
      { ...third, text: '#new', tags: ['new'], updatedAt: 30 },
    ])
    expect(entries[1]).toBe(untouched)
    expect(changed).toEqual([entries[0], entries[2]])
    expect(pinned.text).toBe('#old #其他')
    expect(pinned.updatedAt).toBe(50)
  })
})
