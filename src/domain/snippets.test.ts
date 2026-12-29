import { describe, expect, it, vi } from 'vitest'
import { toJSON } from './export'
import { parseBackup } from './import'
import {
  addSnippet,
  canInsertSnippet,
  deleteSnippet,
  filterSnippets,
  insertSnippetAtCursor,
  MAX_SNIPPETS,
  MAX_SNIPPET_BODY_LENGTH,
  MAX_SNIPPET_LABEL_LENGTH,
  mergeSnippets,
  moveSnippet,
  normalizeSnippetQuery,
  parseSnippets,
  serializeSnippets,
  snippetLabel,
  tryParseSnippets,
  updateSnippet,
  type Snippet,
  type SnippetMoveDirection,
} from './snippets'

function snippet(id: string, body = id, changes: Partial<Snippet> = {}): Snippet {
  return { id, label: body, body, createdAt: 1, updatedAt: 1, ...changes }
}

describe('查找片段', () => {
  const byLabel = Object.freeze(snippet('z', '同步进度', { label: '每日 API 站会' }))
  const other = Object.freeze(snippet('a', '明天做什么？', { label: '计划' }))
  const byBody = Object.freeze(snippet('b', '检查\nOpenAPI 文档', { label: '复盘' }))
  const snippets = Object.freeze([byLabel, other, byBody])

  it('去掉首尾空白并转小写，保留中间空格', () => {
    expect(normalizeSnippetQuery('  API  站会\t')).toBe('api  站会')
  })

  it('名称或正文包含查询就命中，忽略大小写和首尾空白，保留手动顺序且不修改输入', () => {
    expect(filterSnippets(snippets, '  aPi\t')).toEqual([byLabel, byBody])
    expect(filterSnippets(snippets, '站会')).toEqual([byLabel])
    expect(filterSnippets(snippets, '文档')).toEqual([byBody])
  })

  it('名称和正文均未命中时返回空数组', () => {
    expect(filterSnippets(snippets, '周报')).toEqual([])
  })

  it.each(['', ' \t\n '])('查询 %j 为空时按原顺序返回浅拷贝', (query) => {
    const result = filterSnippets(snippets, query)
    expect(result).not.toBe(snippets)
    expect(result).toEqual(snippets)
    result.forEach((item, index) => expect(item).toBe(snippets[index]))
  })
})

describe('从记录生成片段', () => {
  it('预填和空名称保存都取第一条非空行，保留正文内部的换行与空行', () => {
    const body = ' \r\n\t\n  例行检查  \r\n\r\n第一项\n第二项\r第三项  '
    expect(snippetLabel(body)).toBe('例行检查')
    expect(addSnippet([], { label: '  ', body }).snippet).toMatchObject({
      label: '例行检查', body: '例行检查  \r\n\r\n第一项\n第二项\r第三项',
    })
  })

  it('名称刚好 48 个 UTF-16 代码单元时保留末尾的完整 emoji', () => {
    const label = '甲'.repeat(46) + '🌱'
    expect(snippetLabel(label + '\n下一行')).toBe(label)
  })

  it('没有字素分段器的旧环境也不会截断 emoji 代理对', () => {
    const prefix = '甲'.repeat(46)
    vi.stubGlobal('Intl', { Segmenter: undefined })
    try {
      expect(snippetLabel(prefix + '🌱末')).toBe(prefix + '…')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it.each([
    { name: '代理对跨界', count: 46, symbol: '🌱', keep: false },
    { name: '代理对恰好放下', count: 45, symbol: '🌱', keep: true },
    { name: '组合音标', count: 46, symbol: 'e\u0301', keep: false },
    { name: '零宽连接符', count: 44, symbol: '👩‍💻', keep: false },
  ])('预填和手动改名截断时保留完整字素（$name）', ({ count, symbol, keep }) => {
    const prefix = '甲'.repeat(count)
    const label = prefix + symbol + '结束'
    const expected = prefix + (keep ? symbol : '') + '…'
    expect(snippetLabel('\n  ' + label + '\n下一行')).toBe(expected)
    expect(addSnippet([], { body: '检查', label }).snippet?.label).toBe(expected)
  })

  it('正文去掉首尾空白后恰好 500 字可保存，多一个字拒绝且不截断', () => {
    const body = '甲'.repeat(249) + '\n' + '乙'.repeat(250)
    expect(addSnippet([], { body: '  ' + body + '\t' }).snippet?.body).toBe(body)
    expect(addSnippet([], { body: body + '末' })).toMatchObject({
      ok: false, error: 'body-too-long', snippets: [],
    })
  })
})

describe('snippets', () => {
  it('新增时去首尾空白，空名称回退到第一行并截断名称', () => {
    const result = addSnippet([], {
      label: `  ${'很长的名称'.repeat(20)}  `,
      body: '  每日站会\n昨天完成了什么  ',
    }, { now: 10, makeId: () => 'one' })
    expect(result.ok).toBe(true)
    expect(result.snippet).toMatchObject({
      id: 'one', body: '每日站会\n昨天完成了什么', createdAt: 10, updatedAt: 10,
    })
    expect(result.snippet?.label).toHaveLength(MAX_SNIPPET_LABEL_LENGTH)

    const fallback = addSnippet([], { body: '  站会同步\n下一行' }, { makeId: () => 'two' })
    expect(fallback.snippet?.label).toBe('站会同步')
  })

  it('拒绝空内容、过长内容、重复内容和超过数量上限', () => {
    expect(addSnippet([], { body: '   ' }).error).toBe('empty-body')
    expect(addSnippet([], { body: 'x'.repeat(MAX_SNIPPET_BODY_LENGTH + 1) }).error).toBe('body-too-long')

    const first = snippet('one', '同一内容')
    expect(addSnippet([first], { body: '  同一内容  ' }).error).toBe('duplicate-body')
    const full = Array.from({ length: MAX_SNIPPETS }, (_, index) => snippet(String(index)))
    expect(addSnippet(full, { body: '新增' }).error).toBe('limit-reached')
  })

  it('编辑保留 id 和创建时间，禁止改成重复内容，删除返回新列表', () => {
    const initial = [snippet('one', '原内容'), snippet('two', '另一内容')]
    const updated = updateSnippet(initial, 'one', { body: '  新内容  ' }, { now: 20 })
    expect(updated.ok).toBe(true)
    expect(updated.snippets).toEqual([
      snippet('one', '新内容', { label: '新内容', updatedAt: 20 }),
      initial[1],
    ])
    expect(initial[0]?.body).toBe('原内容')
    expect(updateSnippet(initial, 'one', { body: '另一内容' }).error).toBe('duplicate-body')
    expect(updateSnippet(initial, 'missing', { body: '新内容' }).error).toBe('not-found')

    const deleted = deleteSnippet(initial, 'one')
    expect(deleted.ok).toBe(true)
    expect(deleted.snippets).toEqual([initial[1]])
    expect(initial).toHaveLength(2)
    expect(deleteSnippet(initial, 'missing').error).toBe('not-found')
  })

  it('解析损坏内容安全回退，丢弃坏元素、重复内容并限制数量', () => {
    expect(parseSnippets('{bad')).toEqual([])
    expect(parseSnippets(JSON.stringify({ id: 'one' }))).toEqual([])
    const raw = JSON.stringify([
      { id: 'bad', label: '坏', body: 1, createdAt: 1, updatedAt: 1 },
      { id: 'one', label: '', body: '  保留  ', createdAt: 1, updatedAt: 2 },
      { id: 'two', label: '重复', body: '保留', createdAt: 3, updatedAt: 3 },
      { id: 'three', label: '超长', body: 'x'.repeat(MAX_SNIPPET_BODY_LENGTH + 1), createdAt: 1, updatedAt: 1 },
      { id: 'one', label: '重复 id', body: '别的', createdAt: 4, updatedAt: 4 },
    ])
    expect(parseSnippets(raw)).toEqual([
      { id: 'one', label: '保留', body: '保留', createdAt: 1, updatedAt: 2 },
    ])

    const many = Array.from({ length: MAX_SNIPPETS + 2 }, (_, index) => ({
      id: String(index), label: '', body: String(index), createdAt: index, updatedAt: index,
    }))
    expect(parseSnippets(JSON.stringify(many))).toHaveLength(MAX_SNIPPETS)
  })

  it('合并前区分空列表和损坏数据，普通解析仍回退为空数组', () => {
    expect(tryParseSnippets(null)).toEqual([])
    expect(tryParseSnippets('[]')).toEqual([])
    for (const raw of ['', '{bad', 'null', '{}']) {
      expect(tryParseSnippets(raw)).toBeNull()
      expect(parseSnippets(raw)).toEqual([])
    }
  })

  it('序列化是稳定字段顺序，序列化后可往返', () => {
    const values = [snippet('one', '内容', { label: '名称', createdAt: 10, updatedAt: 11 })]
    const serialized = serializeSnippets(values)
    expect(serialized).toBe('[{"id":"one","label":"名称","body":"内容","createdAt":10,"updatedAt":11}]')
    expect(parseSnippets(serialized)).toEqual(values)
  })

  it('组合输入期间禁止插入，组合结束后允许插入', () => {
    expect(canInsertSnippet({ composing: true })).toBe(false)
    expect(canInsertSnippet({ composing: false })).toBe(true)
  })
})

describe('moveSnippet', () => {
  const a = snippet('a')
  const b = snippet('b', '站会', { createdAt: 2, updatedAt: 3 })
  const c = snippet('c', '复盘', { createdAt: 4, updatedAt: 4 })
  const d = snippet('d', '计划', { createdAt: 5, updatedAt: 5 })

  it('上移、下移只交换相邻项，不修改原数组和片段字段', () => {
    const initial = [a, b, c]
    const before = structuredClone(initial)
    expect(moveSnippet(initial, 'b', 'up')).toEqual([b, a, c])
    expect(moveSnippet(initial, 'b', 'down')).toEqual([a, c, b])
    expect(initial).toEqual(before)
  })

  it.each([
    { name: '首项上移', list: [a, b], id: 'a', direction: 'up' },
    { name: '末项下移', list: [a, b], id: 'b', direction: 'down' },
    { name: '未知 id', list: [a, b], id: 'missing', direction: 'down' },
    { name: '无效方向', list: [a, b], id: 'a', direction: 'left' as SnippetMoveDirection },
    { name: '单项上移', list: [a], id: 'a', direction: 'up' },
    { name: '单项下移', list: [a], id: 'a', direction: 'down' },
    { name: '空列表', list: [], id: 'a', direction: 'up' },
  ] as const)('$name 时保持原顺序', ({ list, id, direction }) => {
    const before = structuredClone(list)
    expect(moveSnippet(list, id, direction)).toEqual(before)
    expect(list).toEqual(before)
  })

  it('编辑已移动的片段时在新位置替换', () => {
    const moved = moveSnippet([a, b, c], 'c', 'up')
    const draft = { label: '周报', body: '本周进展' }
    const result = updateSnippet(moved, 'c', draft, { now: 5 })
    expect(result.snippets).toEqual([a, { ...c, ...draft, updatedAt: 5 }, b])
  })

  it('删除片段后其余片段保持手动顺序', () => {
    const moved = moveSnippet([a, b, c, d], 'b', 'up')
    expect(deleteSnippet(moved, 'c').snippets).toEqual([b, a, d])
  })

  it('新增片段追加在手动排序的列表末尾', () => {
    const moved = moveSnippet([a, b, c], 'b', 'down')
    const result = addSnippet(moved, { body: '计划' }, { now: 5, makeId: () => 'd' })
    expect(result.snippets).toEqual([a, c, b, d])
  })

  it('移动后仍序列化为原有字段的 JSON 数组，读取时保留手动顺序', () => {
    const serialized = serializeSnippets(moveSnippet([a, b, c], 'b', 'up'))
    expect(JSON.parse(serialized)).toStrictEqual([b, a, c])
    expect(parseSnippets(serialized)).toEqual([b, a, c])
  })

  it('导出 JSON 备份再解析仍保留手动顺序', () => {
    const json = toJSON([], moveSnippet([a, b, c], 'c', 'up'))
    expect(JSON.parse(json).snippets).toEqual([a, c, b])
    expect(parseBackup(json).snippets).toEqual([a, c, b])
  })
})

describe('mergeSnippets', () => {
  it('原位更新严格较新的版本，保留本机独有、同时间和较新的版本，末尾追加新片段', () => {
    const local = [snippet('a'), snippet('b'), snippet('c'), snippet('d')]
    const newer = snippet('a', '新版', { updatedAt: 2 })
    const added = snippet('e')
    const incoming = [added, newer, snippet('c', '同时间'), snippet('d', '更旧', { updatedAt: 0 })]
    const before = structuredClone({ local, incoming })
    expect(mergeSnippets(local, incoming)).toEqual({
      merged: [newer, ...local.slice(1), added], added: 1, updated: 1, unchanged: 2, skipped: 0,
    })
    expect({ local, incoming }).toEqual(before)
  })

  it('新增和更新都不能与其他片段正文重复，冲突时保留原片段', () => {
    const local = [snippet('a'), snippet('b')]
    const incoming = [snippet('a', 'b', { updatedAt: 2 }), snippet('c', 'a')]
    expect(mergeSnippets(local, incoming)).toEqual({
      merged: local, added: 0, updated: 0, unchanged: 0, skipped: 2,
    })
  })

  it('备份内同 id 只算最新一条，时间相同优先第一条，重复正文跳过', () => {
    const newest = snippet('a', '新版', { updatedAt: 2 })
    const incoming = [snippet('a'), newest, snippet('a', '同时间', { updatedAt: 2 }), snippet('b', '新版')]
    expect(mergeSnippets([], incoming)).toEqual({
      merged: [newest], added: 1, updated: 0, unchanged: 0, skipped: 3,
    })
  })

  it('同批新增与更新争用同一正文时，只保留先成功合并的一条', () => {
    const local = snippet('a', '原文')
    const update = snippet('a', '同一正文', { updatedAt: 2 })
    const add = snippet('b', '同一正文')
    expect(mergeSnippets([local], [add, update])).toEqual({
      merged: [local, add], added: 1, updated: 0, unchanged: 0, skipped: 1,
    })
    expect(mergeSnippets([local], [update, add])).toEqual({
      merged: [update], added: 0, updated: 1, unchanged: 0, skipped: 1,
    })
  })

  it('每次更新都核对已合并的正文，旧正文可复用，新正文不可重复', () => {
    const local = [snippet('a'), snippet('b'), snippet('c')]
    const first = snippet('a', '新正文', { updatedAt: 2 })
    const conflict = snippet('b', '新正文', { updatedAt: 3 })
    const reuse = snippet('c', 'a', { updatedAt: 2 })
    expect(mergeSnippets(local, [first, conflict, reuse])).toEqual({
      merged: [first, local[1], reuse], added: 0, updated: 2, unchanged: 0, skipped: 1,
    })
  })

  it('本机已有 30 条时仍可原位更新，新增不会挤掉本机片段', () => {
    const local = Array.from({ length: MAX_SNIPPETS }, (_, i) => snippet(String(i)))
    const updated = snippet('0', '新正文', { updatedAt: 2 })
    expect(mergeSnippets(local, [snippet('超额'), updated])).toEqual({
      merged: [updated, ...local.slice(1)], added: 0, updated: 1, unchanged: 0, skipped: 1,
    })
  })

  it('达到上限后跳过新增，仍允许更新同 id 片段', () => {
    const local = Array.from({ length: MAX_SNIPPETS - 1 }, (_, i) => snippet(String(i)))
    const updated = snippet('0', '0', { label: '新名称', updatedAt: 2 })
    const added = snippet('最后一个')
    expect(mergeSnippets(local, [added, snippet('超额'), updated])).toEqual({
      merged: [updated, ...local.slice(1), added], added: 1, updated: 1, unchanged: 0, skipped: 1,
    })
  })
})

describe('insertSnippetAtCursor', () => {
  it('在开头、中间、末尾插入并把光标放在片段之后', () => {
    expect(insertSnippetAtCursor('原文', 0, 0, '开头')).toEqual({ text: '开头原文', caret: 2 })
    expect(insertSnippetAtCursor('甲乙', 1, 1, '中')).toEqual({ text: '甲中乙', caret: 2 })
    expect(insertSnippetAtCursor('原文', 2, 2, '末尾')).toEqual({ text: '原文末尾', caret: 4 })
  })

  it('替换选区，开头和末尾选区安全处理', () => {
    expect(insertSnippetAtCursor('hello world', 6, 11, 'there')).toEqual({ text: 'hello there', caret: 11 })
    expect(insertSnippetAtCursor('abcdef', 5, 2, 'X')).toEqual({ text: 'ab X f', caret: 5 })
    expect(insertSnippetAtCursor('abc', 0, 1, 'x')).toEqual({ text: 'x bc', caret: 2 })
    expect(insertSnippetAtCursor('abc', 2, 3, 'x')).toEqual({ text: 'ab x', caret: 4 })
  })

  it('null 选区追加到末尾，越界夹紧，NaN 安全处理', () => {
    expect(insertSnippetAtCursor('abc', null, null, 'x')).toEqual({ text: 'abc x', caret: 5 })
    expect(insertSnippetAtCursor('abc', 99, 99, 'x')).toEqual({ text: 'abc x', caret: 5 })
    expect(insertSnippetAtCursor('abc', -99, -99, 'x')).toEqual({ text: 'x abc', caret: 2 })
    expect(insertSnippetAtCursor('abc', Number.NaN, 1, 'x')).toEqual({ text: 'abc x', caret: 5 })
    expect(insertSnippetAtCursor('abc', 1, Number.NaN, 'x')).toEqual({ text: 'abc x', caret: 5 })
  })

  it('把各种换行各自转成一个空格，中文边界不补空格', () => {
    expect(insertSnippetAtCursor('前后', 1, 1, ' 一\r\n\r二\n三 ')).toEqual({ text: '前一  二 三后', caret: 7 })
    expect(insertSnippetAtCursor('前 ', 2, 2, '后')).toEqual({ text: '前 后', caret: 3 })
    expect(insertSnippetAtCursor('你好', 1, 1, '世界')).toEqual({ text: '你世界好', caret: 3 })
  })

  it('只在 ASCII 字母数字和标签边界补空格，保留原有标签', () => {
    expect(insertSnippetAtCursor('hello', 5, 5, 'world')).toEqual({ text: 'hello world', caret: 11 })
    expect(insertSnippetAtCursor('hello #', 7, 7, 'tag')).toEqual({ text: 'hello #tag', caret: 10 })
    expect(insertSnippetAtCursor('hello', 5, 5, '#tag')).toEqual({ text: 'hello #tag', caret: 10 })
    expect(insertSnippetAtCursor('#标签', 0, 0, '片段')).toEqual({ text: '片段 #标签', caret: 3 })
    expect(insertSnippetAtCursor('左边右边', 2, 4, '中')).toEqual({ text: '左边中', caret: 3 })
  })
})
