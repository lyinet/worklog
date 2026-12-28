import { describe, expect, it } from 'vitest'
import type { Entry } from './types'
import { editEntry, toggleEntryPin } from './entries'
import { toJSON } from './export'
import { importSummary, mergeEntries, parseBackup } from './import'
import { normalizeFilterPreset, type FilterPreset } from './filterPresets'

const now = new Date(2026, 4, 6, 12, 0).getTime()
const DAY = 24 * 60 * 60 * 1000

function entry(partial: Partial<Entry> & Pick<Entry, 'id'>): Entry {
  return {
    text: '一条记录',
    tags: [],
    createdAt: now - DAY,
    updatedAt: now - DAY,
    ...partial,
  }
}

function backup(entries: unknown[], version: unknown = 1): string {
  return JSON.stringify({ version, exportedAt: new Date(now).toISOString(), entries })
}

describe('parseBackup', () => {
  it('完整备份往返保留全部每日备注，包括没有记录的日期，仅写入约定字段', () => {
    const entries = [entry({ id: 'a' })]
    const dayNotes = [
      { day: '2026-05-05', text: '出差\n发版', updatedAt: now },
      { day: '2026-05-01', text: '假期', updatedAt: now - DAY },
    ]
    const json = toJSON(entries, [], [], dayNotes.map(note => ({ ...note, extra: true })))
    expect(JSON.parse(json)).toMatchObject({ version: 1, entries, snippets: [], filterPresets: [] })
    expect(JSON.parse(json).dayNotes).toStrictEqual(dayNotes)
    expect(parseBackup(json, now)).toMatchObject({ entries, invalid: 0, dayNotes, dayNotesInvalid: 0 })
    expect(parseBackup(toJSON([], [], [], []), now).dayNotes).toEqual([])
  })

  it('旧备份、筛选备份或非数组每日备注不影响记录，也不补空数组', () => {
    const entries = [entry({ id: 'a' })]
    expect(JSON.parse(toJSON(entries))).not.toHaveProperty('dayNotes')
    for (const dayNotes of [undefined, {}, '坏字段', null]) {
      const json = JSON.stringify({ version: 1, entries, dayNotes })
      expect(parseBackup(json, now)).toStrictEqual({ entries, invalid: 0 })
    }
  })

  it('每日备注损坏逐项跳过，单独计数，不影响合法记录、片段和筛选', () => {
    const entries = [entry({ id: 'a' })]
    const good = { day: '2026-05-05', text: '发版', updatedAt: now }
    const dayNotes = [
      null, {}, { ...good, day: '2026-02-30' }, { ...good, text: 3 }, { ...good, text: '\n' },
      { ...good, updatedAt: '早' }, { ...good, text: '长'.repeat(201) }, { ...good, text: ' 发版 ' },
    ]
    const json = JSON.stringify({ version: 1, entries, snippets: [], filterPresets: [], dayNotes })
    expect(parseBackup(json, now)).toEqual({
      entries, invalid: 0, snippets: [], snippetsInvalid: 0, filterPresets: [], filterPresetsInvalid: 0,
      dayNotes: [good], dayNotesInvalid: 7,
    })
  })

  it('改到未来的记录时间可通过 JSON 备份往返', () => {
    const original = entry({ id: 'a', pinned: true })
    const edited = editEntry(original, original.text, now, now + 60_000)
    expect(edited.createdAt).toBe(now + 60_000)
    expect(parseBackup(toJSON([edited]), now).entries).toStrictEqual([edited])
  })

  it('筛选 JSON 备份只保留记录且可按 version 1 解析', () => {
    const selected = [
      entry({
        id: 'selected',
        text: '第一行\n第二行 #项目',
        tags: ['项目', 'api'],
        pinned: true,
      }),
    ]
    const parsedJson = JSON.parse(toJSON(selected))

    expect(parsedJson).toEqual({
      version: 1,
      exportedAt: expect.any(String),
      entries: selected,
    })
    expect(parsedJson).not.toHaveProperty('snippets')
    expect(parsedJson).not.toHaveProperty('filterPresets')
    expect(parseBackup(JSON.stringify(parsedJson), now)).toEqual({
      entries: selected,
      invalid: 0,
    })
  })

  it('导出常用筛选时只保留规范化字段，不传时省略字段', () => {
    const preset: FilterPreset = normalizeFilterPreset({
      id: 'p',
      name: '  联调  ',
      filter: { query: '  api ', tag: '接口', tags: ['接口'], tagMatchMode: 'any' },
    })
    expect(JSON.parse(toJSON([], undefined, [preset]))).toMatchObject({
      filterPresets: [{
        id: 'p', name: '联调',
        filter: expect.objectContaining({ query: 'api', tags: ['接口'], tag: '接口' }),
      }],
    })
    expect(parseBackup(toJSON([], undefined, [preset]), now)).toEqual({
      entries: [], invalid: 0, filterPresets: [preset], filterPresetsInvalid: 0,
    })
    expect(JSON.parse(toJSON([]))).not.toHaveProperty('filterPresets')
  })

  it('JSON 备份往返保留自选日期，损坏的区间不影响其他条件', () => {
    const customRange = { start: '2026-12-03', end: '2026-12-18' }
    const filterPresets = [
      { id: 'custom', name: '自选', filter: { customRange } },
      { id: 'partial', name: '联调', filter: { query: '联调', customRange: { start: 1 } } },
    ]
    const parsed = parseBackup(JSON.stringify({ version: 1, entries: [], filterPresets }), now)
    expect(parsed.filterPresetsInvalid).toBe(0)
    expect(parsed.filterPresets?.[0]?.filter.customRange).toEqual(customRange)
    expect(parsed.filterPresets?.[1]?.filter.query).toBe('联调')
    expect(parsed.filterPresets?.[1]?.filter).not.toHaveProperty('customRange')
    expect(parseBackup(toJSON([], undefined, parsed.filterPresets), now)).toEqual(parsed)
  })

  it('备份往返保留去年、今年和旧预设的时间范围，未知范围回退为全部', () => {
    const filterPresets = [
      { id: 'last', name: '上周', filter: { dateRange: 'lastWeek' } },
      { id: 'yesterday', name: '昨天', filter: { dateRange: 'yesterday' } },
      { id: 'recent7', name: '最近 7 天', filter: { dateRange: 'recent7' } },
      { id: 'week', name: '本周', filter: { dateRange: 'thisWeek' } },
      { id: 'month', name: '本月', filter: { dateRange: 'thisMonth' } },
      { id: 'last-month', name: '上月', filter: { dateRange: 'lastMonth' } },
      { id: 'this-year', name: '今年', filter: { dateRange: 'thisYear' } },
      { id: 'last-year', name: '去年', filter: { dateRange: 'lastYear' } },
      { id: 'unknown', name: '联调', filter: { dateRange: 'unknown', query: '联调' } },
    ]
    const parsed = parseBackup(JSON.stringify({ version: 1, entries: [], filterPresets }), now)
    expect(parsed.filterPresetsInvalid).toBe(0)
    expect(parsed.filterPresets?.map(({ filter }) => filter.dateRange)).toEqual([
      'lastWeek', 'yesterday', 'recent7', 'thisWeek', 'thisMonth', 'lastMonth', 'thisYear', 'lastYear', 'all',
    ])
    expect(parsed.filterPresets?.at(-1)?.filter.query).toBe('联调')
    const exported = toJSON([], undefined, parsed.filterPresets)
    expect(parseBackup(exported, now).filterPresets).toEqual(parsed.filterPresets)
  })

  it('空筛选数组和空片段数组都保留，非数组筛选不影响片段解析和计数', () => {
    const json = toJSON([], [], [])
    expect(JSON.parse(json)).toMatchObject({ snippets: [], filterPresets: [] })
    expect(parseBackup(json)).toStrictEqual({
      entries: [], invalid: 0, snippets: [], snippetsInvalid: 0, filterPresets: [], filterPresetsInvalid: 0,
    })
    const snippet = { id: 's', label: '项目', body: '进度', createdAt: 1, updatedAt: 2 }
    for (const filterPresets of [null, true, '[]', {}]) {
      const text = JSON.stringify({ version: 1, entries: [], snippets: [snippet, null], filterPresets })
      expect(parseBackup(text)).toStrictEqual({ entries: [], invalid: 0, snippets: [snippet], snippetsInvalid: 1 })
    }
  })

  it('旧备份没有筛选，坏筛选项单独忽略且记录照常解析', () => {
    const valid = entry({ id: 'a' })
    const good = normalizeFilterPreset({
      id: 'p', name: '联调', filter: { query: 'api', tag: null },
    })
    expect(parseBackup(toJSON([valid]), now)).toEqual({ entries: [valid], invalid: 0 })
    expect(parseBackup(JSON.stringify({
      version: 1,
      entries: [valid],
      filterPresets: [good, null, { id: 'bad' }, { ...good, name: '' }, {
        ...good, id: 'empty', name: '空筛选', filter: { query: '', tag: null },
      }],
    }), now)).toEqual({
      entries: [valid], invalid: 0, filterPresets: [good], filterPresetsInvalid: 4,
    })
  })

  it('round-trips old and pinned records in the same version 1 export', () => {
    const legacy = entry({ id: 'a', text: '调通 #api', tags: ['api'] })
    const pinned = entry({ id: 'b', pinned: true })
    const unpinned = entry({ id: 'c', pinned: false })
    const json = toJSON([legacy, pinned, unpinned])
    expect(JSON.parse(json)).toMatchObject({ version: 1, entries: [legacy, pinned, unpinned] })
    expect(JSON.parse(json)).not.toHaveProperty('snippets')
    expect(parseBackup(json, now)).toStrictEqual({
      entries: [legacy, pinned, entry({ id: 'c' })],
      invalid: 0,
    })
  })

  it('版本 1 只导出片段的五个存储字段，记录和片段都可还原', () => {
    const entries = [entry({ id: 'a' })]
    const snippet = { id: 'a', label: '站会', body: '进度\n#项目', createdAt: 1, updatedAt: 2 }
    const withExtra = { ...snippet, extra: '仅本机' }
    const json = toJSON(entries, [withExtra])
    expect(JSON.parse(json)).toEqual({
      version: 1, exportedAt: expect.any(String), entries, snippets: [snippet],
    })
    expect(parseBackup(json, now)).toStrictEqual({
      entries, invalid: 0, snippets: [snippet], snippetsInvalid: 0,
    })
  })

  it('空片段数组保留，非数组按无片段处理', () => {
    const json = toJSON([], [])
    expect(JSON.parse(json)).toStrictEqual({ version: 1, exportedAt: expect.any(String), entries: [], snippets: [] })
    expect(parseBackup(json)).toStrictEqual({
      entries: [], invalid: 0, snippets: [], snippetsInvalid: 0,
    })
    const entries = [entry({ id: 'a' })]
    for (const snippets of [null, true, '[]', {}]) {
      expect(parseBackup(JSON.stringify({ version: 1, entries, snippets }), now))
        .toStrictEqual({ entries, invalid: 0 })
    }
  })

  it('按本机规则规范化片段，非法片段与非法记录分开统计', () => {
    const good = { id: 'a', label: '', body: '  进度\n#项目  ', createdAt: 0, updatedAt: 1 }
    const bad = [
      null, { ...good, id: '' }, { ...good, id: 1 }, { ...good, label: null },
      { ...good, body: 3 }, { ...good, body: '  ' }, { ...good, body: '字'.repeat(501) },
      { ...good, createdAt: '1' }, { ...good, updatedAt: null },
    ]
    const json = JSON.stringify({ version: 1, entries: [null], snippets: [...bad, good] })
    expect(parseBackup(json)).toStrictEqual({
      entries: [], invalid: 1, snippetsInvalid: bad.length,
      snippets: [{ ...good, label: '进度', body: '进度\n#项目' }],
    })
  })

  it.each([undefined, false, 'yes', 'true', 1, null, {}])('omits the pinned key for %j', (pinned) => {
    const valid = entry({ id: 'a' })
    const parsed = parseBackup(backup([{ ...valid, pinned }]), now)
    expect(parsed).toStrictEqual({ entries: [valid], invalid: 0 })
    expect(parsed.entries[0]).not.toHaveProperty('pinned')
  })

  it('skips bad entries and counts them', () => {
    const good = entry({ id: 'ok', text: '正常' })
    const bad = [
      null,
      'not an object',
      { ...good, id: '' },
      { ...good, id: 42 },
      { ...good, text: 3 },
      { ...good, tags: 'api' },
      { ...good, tags: ['api', 7] },
      { ...good, createdAt: 'yesterday' },
      { ...good, updatedAt: Number.NaN },
      { ...good, updatedAt: Infinity },
      { ...good, createdAt: 0 },
      { ...good, createdAt: 1700000000 },
      { ...good, createdAt: now + 30 * DAY },
      { ...good, updatedAt: good.createdAt - 1 },
    ]
    const result = parseBackup(backup([...bad, good]), now)
    expect(result.entries).toEqual([good])
    expect(result.invalid).toBe(bad.length)
  })

  it('drops extra fields so a deletion marker cannot be restored', () => {
    const pinned = entry({ id: 'a', pinned: true })
    const e = { ...pinned, deleteAfter: now + 5000, extra: 'x' }
    const result = parseBackup(backup([e]), now)
    expect(result.entries[0]).toEqual(pinned)
    expect(result.entries[0]).not.toHaveProperty('deleteAfter')
  })

  it('accepts an empty entries array', () => {
    expect(parseBackup(backup([]), now)).toEqual({ entries: [], invalid: 0 })
  })

  it('throws readable errors for broken JSON', () => {
    expect(() => parseBackup('{oops', now)).toThrow(/JSON 解析失败/)
    expect(() => parseBackup('null', now)).toThrow(/顶层应该是一个对象/)
    expect(() => parseBackup('[]', now)).toThrow(/顶层应该是一个对象/)
  })

  it('throws readable errors for a wrong structure', () => {
    expect(() => parseBackup(backup([], 2), now)).toThrow(/version 必须是 1/)
    expect(() => parseBackup(JSON.stringify({ entries: [] }), now)).toThrow(/version 必须是 1/)
    expect(() => parseBackup(JSON.stringify({ version: 1 }), now)).toThrow(/entries 应该是数组/)
    expect(() => parseBackup(JSON.stringify({ version: 1, entries: {} }), now)).toThrow(
      /entries 应该是数组/,
    )
  })

  it('allows a modest future timestamp for clock skew', () => {
    const e = entry({ id: 'a', createdAt: now + 60_000, updatedAt: now + 60_000 })
    expect(parseBackup(backup([e]), now).invalid).toBe(0)
  })
})

describe('mergeEntries', () => {
  it.each([now + 1, now, now - 1000])(
    'restores a newer unpin made at %i and rejects a stale pin after a JSON round trip',
    (unpinTime) => {
      const legacy = entry({ id: 'a', createdAt: now - 100, updatedAt: now - 100 })
      const pinned = toggleEntryPin(legacy, now)
      const unpinned = toggleEntryPin(pinned, unpinTime)
      const pinBackup = parseBackup(toJSON([pinned]), now)
      const unpinBackup = parseBackup(toJSON([unpinned]), now)
      expect(unpinBackup.invalid).toBe(0)
      expect(unpinBackup.entries[0]).not.toHaveProperty('pinned')
      const restored = mergeEntries([legacy], pinBackup.entries)
      expect(restored.merged).toStrictEqual([pinned])
      const cleared = mergeEntries(restored.merged, unpinBackup.entries)
      expect(cleared).toMatchObject({ updated: 1, skipped: 0 })
      expect(cleared.merged).toStrictEqual([unpinned])
      expect(mergeEntries(cleared.merged, pinBackup.entries).merged).toStrictEqual([unpinned])
    },
  )

  it('adds new ids and keeps the existing order-independent list', () => {
    const existing = [entry({ id: 'a', createdAt: now - 3 * DAY })]
    const incoming = [entry({ id: 'b', createdAt: now - DAY })]
    const result = mergeEntries(existing, incoming)
    expect(result.added).toBe(1)
    expect(result.updated).toBe(0)
    expect(result.skipped).toBe(0)
    expect(result.merged.map((e) => e.id)).toEqual(['b', 'a'])
  })

  it('keeps the newer version on id conflict', () => {
    const old = entry({ id: 'a', text: '旧', updatedAt: now - 2 * DAY })
    const newer = entry({ id: 'a', text: '新', updatedAt: now - DAY })
    const result = mergeEntries([old], [newer])
    expect(result).toMatchObject({ added: 0, updated: 1, skipped: 0 })
    expect(result.merged[0]).toBe(newer)
  })

  it('skips an incoming entry that is older than the existing one', () => {
    const current = entry({ id: 'a', text: '当前', updatedAt: now - DAY })
    const stale = entry({ id: 'a', text: '旧备份', updatedAt: now - 5 * DAY })
    const result = mergeEntries([current], [stale])
    expect(result).toMatchObject({ added: 0, updated: 0, skipped: 1 })
    expect(result.merged[0]).toBe(current)
  })

  it('treats an equal updatedAt as a skip (no needless write)', () => {
    const current = entry({ id: 'a', text: '当前' })
    const same = entry({ id: 'a', text: '另一份备份' })
    expect(mergeEntries([current], [same])).toMatchObject({ updated: 0, skipped: 1 })
    expect(mergeEntries([current], [same]).merged[0]).toBe(current)
  })

  it('counts duplicate ids in one backup only once', () => {
    const e1 = entry({ id: 'a', text: '第一份', updatedAt: now - 3 * DAY })
    const e2 = entry({ id: 'a', text: '较新的一份', updatedAt: now - DAY })
    const e3 = entry({ id: 'a', text: '最旧的', updatedAt: now - 5 * DAY })
    const result = mergeEntries([], [e1, e2, e3])
    expect(result).toMatchObject({ added: 1, updated: 0, skipped: 2 })
    expect(result.merged).toEqual([e2])
  })

  it('handles an id collision with both existing and repeated incoming records', () => {
    const current = entry({ id: 'a', text: '当前', updatedAt: now - 4 * DAY })
    const newer = entry({ id: 'a', text: '较新', updatedAt: now - DAY })
    const stale = entry({ id: 'a', text: '较旧', updatedAt: now - 2 * DAY })
    const result = mergeEntries([current], [stale, newer])
    expect(result).toMatchObject({ added: 0, updated: 1, skipped: 1 })
    expect(result.merged[0]).toBe(newer)
    expect(result.added + result.updated + result.skipped).toBe(2)
  })

  it('keeps extra existing entries untouched', () => {
    const a = entry({ id: 'a' })
    const b = entry({ id: 'b' })
    const c = entry({ id: 'c' })
    const result = mergeEntries([a, b], [c])
    expect(result.merged).toHaveLength(3)
    expect(result.merged).toEqual(expect.arrayContaining([a, b, c]))
  })

  it('keeps added + updated + skipped equal to the incoming row count', () => {
    const existing = [entry({ id: 'a' }), entry({ id: 'b' })]
    const incoming = [
      entry({ id: 'c' }),
      { ...entry({ id: 'a' }), updatedAt: now + 60_000 },
      { ...entry({ id: 'b' }), updatedAt: now - 5 * DAY },
      entry({ id: 'd' }),
    ]
    const r = mergeEntries(existing, incoming)
    expect(r.added + r.updated + r.skipped).toBe(incoming.length)
    expect([...r.winners.keys()].sort()).toEqual(['a', 'c', 'd'])
  })

  it('returns a sorted copy and does not mutate inputs', () => {
    const existing = [entry({ id: 'a', createdAt: now - 3 * DAY })]
    const incoming = [entry({ id: 'b', createdAt: now - DAY })]
    const result = mergeEntries(existing, incoming)
    expect(existing).toHaveLength(1)
    expect(incoming).toHaveLength(1)
    expect(result.merged[0]?.id).toBe('b')
    result.merged.pop()
    expect(mergeEntries(existing, incoming).merged).toHaveLength(2)
  })
})

describe('importSummary', () => {
  it('adds invalid entries into the skipped count', () => {
    const parsed = { entries: [entry({ id: 'a' })], invalid: 2 }
    const merged = { merged: [], added: 2, updated: 1, skipped: 3, winners: new Map() }
    expect(importSummary(parsed, merged)).toEqual({ added: 2, updated: 1, skipped: 5 })
  })

  it('moves ignored winning ids out of added/updated into skipped', () => {
    const parsed = { entries: [], invalid: 1 }
    const merged = {
      merged: [],
      added: 2,
      updated: 1,
      skipped: 0,
      winners: new Map([
        ['new-a', false],
        ['new-b', false],
        ['old-a', true],
      ]),
    }
    expect(importSummary(parsed, merged, new Set(['new-a', 'old-a']))).toEqual({
      added: 1,
      updated: 0,
      skipped: 3,
    })
  })
})
