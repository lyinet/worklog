import { describe, expect, it } from 'vitest'
import { normalizeFilterPreset, serializeFilterPresets, type FilterPreset } from '../domain/filterPresets'
import { EMPTY_FILTERS } from '../domain/search'
import { describeSearchConditions } from '../domain/summary'
import { click, session } from './SearchBar.preset.testUtils'

const plan = normalizeFilterPreset({
  id: 'a', name: '计划',
  filter: {
    query: '整理', excludeQuery: '完成', tag: '清单', tags: ['清单', '待办'], tagMatchMode: 'all',
    customRange: { start: '2026-03-01', end: '2026-03-07' }, pinnedOnly: true,
  },
})
const review = normalizeFilterPreset({
  id: 'b', name: '复盘', filter: { query: '总结', tag: null, dateRange: 'thisWeek' },
})
const archive = normalizeFilterPreset({
  id: 'c', name: '归档', filter: { query: '入库', tag: null, untaggedOnly: true },
})
const added = normalizeFilterPreset({ id: 'd', name: '草稿', filter: { query: '待写', tag: null } })
const remove = (preset: FilterPreset) =>
  click(`删除常用筛选：${preset.name}（${describeSearchConditions(preset.filter) ?? '无筛选条件'}）`)
const undo = click('撤销')
const deletedMessage = (preset: FilterPreset) =>
  `已删除筛选：${preset.name}（${describeSearchConditions(preset.filter) ?? '无筛选条件'}）`
const restoreErrorMessage = (preset: FilterPreset, message = '恢复失败') =>
  `${message}：${preset.name}（${describeSearchConditions(preset.filter) ?? '无筛选条件'}）`

describe('搜索栏撤销删除常用筛选', () => {
  it('首位、中间和末位都按原位置恢复完整筛选，成功后撤销入口消失', () => {
    const initial = [plan, review, archive]
    for (const [index, preset] of initial.entries()) {
      const app = session(initial)
      app.open(
        remove(preset),
        view => {
          expect(view.messages).toEqual([deletedMessage(preset)])
          expect(JSON.parse(app.data.raw)).toEqual(initial.filter(item => item !== preset))
          undo(view)
        },
        view => {
          expect(view.names).toEqual(['计划', '复盘', '归档'])
          expect(view.messages).toEqual([])
          expect(view.buttons.has('撤销')).toBe(false)
        },
      )
      expect(app.onRestore).toHaveBeenCalledExactlyOnceWith({ preset, index })
      expect(JSON.parse(app.data.raw)).toEqual(initial)
      expect(app.setItem).toHaveBeenCalledTimes(2)
    }
  })

  it('点旧标签时按删除瞬间的名称、条件和位置记录，撤销保留后来跨页新增、改名和排序', () => {
    const app = session([plan, review, archive])
    const latest = { ...review, name: '阶段复盘', filter: { ...review.filter, query: '阶段小结' } }
    const renamed = { ...plan, name: '新计划' }
    app.open(
      view => {
        app.data.raw = serializeFilterPresets([archive, plan, latest])
        remove(review)(view)
      },
      view => {
        expect(view.names).toEqual(['归档', '计划'])
        expect(view.messages).toEqual([deletedMessage(latest)])
        app.data.raw = serializeFilterPresets([renamed, added, archive])
        undo(view)
      },
      view => expect(view.names).toEqual(['新计划', '草稿', '阶段复盘', '归档']),
    )
    expect(app.onRestore).toHaveBeenCalledExactlyOnceWith({ preset: latest, index: 2 })
    expect(JSON.parse(app.data.raw)).toEqual([renamed, added, latest, archive])
  })

  it('其他页面删除前面的筛选后，原位置超出当前长度时追加到末尾', () => {
    const app = session([plan, review, archive])
    app.open(
      remove(archive),
      view => {
        app.data.raw = serializeFilterPresets([review])
        undo(view)
      },
      view => expect(view.names).toEqual(['复盘', '归档']),
    )
    expect(JSON.parse(app.data.raw)).toEqual([review, archive])
  })

  it('没有搜索条件时删除最后一个筛选，标签行消失后仍可撤销', () => {
    const app = session([plan])
    app.open(
      remove(plan),
      view => {
        expect(view.hasRow).toBe(false)
        expect(view.messages).toEqual([deletedMessage(plan)])
        expect(app.data.raw).toBe('[]')
        undo(view)
      },
      view => {
        expect(view.names).toEqual(['计划'])
        expect(view.filters).toEqual(EMPTY_FILTERS)
        expect(view.messages).toEqual([])
        expect(view.buttons.has('撤销')).toBe(false)
      },
    )
    expect(JSON.parse(app.data.raw)).toEqual([plan])
  })

  it('长名称提示允许任意位置换行，撤销按钮不收缩', () => {
    const long = { ...plan, name: 'W'.repeat(24) }
    const html = session([long]).open(remove(long))
    expect(html.replaceAll('&quot;', '"')).toContain(deletedMessage(long))
    expect(html).toMatch(/<p role="status" class="[^"]*min-w-0[^"]*\[overflow-wrap:anywhere\][^"]*">已删除筛选/)
    expect(html).toMatch(/<button[^>]*class="[^"]*shrink-0[^"]*">撤销<\/button>/)
  })

  it('撤销不覆盖删除后修改的关键词、排除词或其余搜索条件', () => {
    const app = session([plan])
    const current = { ...plan.filter, query: ' 新关键词 ', excludeQuery: ' 忽略 ' }
    app.open(
      click('计划'),
      remove(plan),
      view => view.change('搜索记录或标签', current.query),
      view => view.change('排除', current.excludeQuery),
      view => {
        expect(view.filters).toEqual(current)
        undo(view)
      },
      view => {
        expect(view.filters).toEqual(current)
        expect(view.value('搜索记录或标签')).toBe(current.query)
        expect(view.value('排除')).toBe(current.excludeQuery)
        expect(view.buttons.get('计划')?.props['aria-pressed']).toBe(false)
      },
    )
    expect(JSON.parse(app.data.raw)).toEqual([plan])
  })
})

describe('搜索栏撤销机会的保留与清除', () => {
  it('连续删除只保留最后一次，旧回调失效，双击撤销只恢复一次', () => {
    const app = session([plan, review, archive])
    let firstUndo!: () => void
    app.open(
      remove(plan),
      view => {
        firstUndo = () => undo(view)
        remove(review)(view)
        firstUndo()
      },
      view => {
        expect(view.messages).toEqual([deletedMessage(review)])
        firstUndo()
        expect(app.onRestore).not.toHaveBeenCalled()
        undo(view)
        undo(view)
      },
      view => {
        expect(view.names).toEqual(['复盘', '归档'])
        expect(view.buttons.has('撤销')).toBe(false)
        expect(view.messages).toEqual([])
      },
    )
    expect(app.onRestore).toHaveBeenCalledExactlyOnceWith({ preset: review, index: 0 })
    expect(app.setItem).toHaveBeenCalledTimes(3)
    expect(JSON.parse(app.data.raw)).toEqual([review, archive])
  })

  it('保存失败保留名称草稿和撤销，重试保存成功清除两种提示并使旧回调失效', () => {
    const app = session([plan], review.filter)
    app.open(
      remove(plan),
      click('保存当前筛选'),
      view => view.change('常用筛选名称', '每周总结'),
      view => {
        app.setItem.mockImplementationOnce(() => { throw new Error('写入失败') })
        view.click('保存')
      },
      view => {
        expect(view.messages).toEqual(['保存失败（关键词 "总结" · 本周）', deletedMessage(plan)])
        expect(view.value('常用筛选名称')).toBe('每周总结')
        expect(app.data.raw).toBe('[]')
        view.click('保存')
        undo(view)
      },
      view => {
        expect(view.messages).toEqual([])
        expect(view.buttons.has('撤销')).toBe(false)
        expect(view.value('常用筛选名称')).toBeUndefined()
        expect(view.names).toEqual(['每周总结'])
      },
    )
    expect(app.onRestore).not.toHaveBeenCalled()
    expect(JSON.parse(app.data.raw)).toMatchObject([{ name: '每周总结', filter: review.filter }])
  })

  it('取消保存清除校验错误，清空条件隐藏保存提示，都不影响撤销', () => {
    const app = session([plan], review.filter)
    app.open(
      remove(plan),
      click('保存当前筛选'),
      click('保存'),
      view => {
        expect(view.messages).toEqual(['请输入名称（关键词 "总结" · 本周）', deletedMessage(plan)])
        view.click('取消')
      },
      view => {
        expect(view.messages).toEqual([deletedMessage(plan)])
        view.click('保存当前筛选')
      },
      click('保存'),
      click('清空全部筛选'),
      view => {
        expect(view.hasRow).toBe(false)
        expect(view.messages).toEqual([deletedMessage(plan)])
        undo(view)
      },
      view => {
        expect(view.names).toEqual(['计划'])
        expect(view.messages).toEqual([])
        expect(view.filters).toEqual(EMPTY_FILTERS)
      },
    )
  })

  it('应用其他筛选清除撤销，保留仍在编辑的名称及其校验提示', () => {
    const app = session([plan, review], archive.filter)
    app.open(
      remove(plan),
      click('保存当前筛选'),
      view => view.change('常用筛选名称', '复盘'),
      click('保存'),
      view => {
        expect(view.messages).toEqual(['名称已存在（关键词 "入库" · 无标签）', deletedMessage(plan)])
        view.click('复盘')
      },
      view => {
        expect(view.filters).toEqual(review.filter)
        expect(view.buttons.has('撤销')).toBe(false)
        expect(view.value('常用筛选名称')).toBe('复盘')
        expect(view.messages).toEqual(['名称已存在（关键词 "总结" · 本周）'])
        view.click('取消')
      },
      view => expect(view.messages).toEqual([]),
    )
    expect(app.setItem).toHaveBeenCalledOnce()
  })

  it('应用其他筛选同时清除撤销及恢复错误，旧回调无法再写入', () => {
    const app = session([plan, review])
    app.open(
      remove(plan),
      view => {
        app.getItem.mockImplementationOnce(() => { throw new Error('读取失败') })
        undo(view)
      },
      view => {
        expect(view.messages).toEqual([deletedMessage(plan), restoreErrorMessage(plan)])
        view.click('复盘')
        undo(view)
      },
      view => {
        expect(view.messages).toEqual([])
        expect(view.buttons.has('撤销')).toBe(false)
        expect(view.filters).toEqual(review.filter)
      },
    )
    expect(app.onRestore).toHaveBeenCalledOnce()
    expect(app.setItem).toHaveBeenCalledOnce()
    expect(JSON.parse(app.data.raw)).toEqual([review])
  })

  it('关闭再打开搜索栏时撤销不会跟随存储重新出现', () => {
    const app = session([plan, review])
    app.open(remove(plan), view => expect(view.buttons.has('撤销')).toBe(true))
    app.open(view => {
      expect(view.names).toEqual(['复盘'])
      expect(view.messages).toEqual([])
      expect(view.buttons.has('撤销')).toBe(false)
    })
    expect(app.setItem).toHaveBeenCalledOnce()
  })
})

describe('搜索栏撤销失败后重试', () => {
  it.each([
    { reason: 'ID', conflict: { ...added, id: plan.id } },
    { reason: '名称', conflict: { ...added, name: plan.name } },
    { reason: '条件', conflict: { ...added, filter: plan.filter } },
  ])('另一页面新增相同$reason的筛选时拒绝覆盖，冲突解除后可恢复', ({ conflict }) => {
    const app = session([review, plan])
    const latest = serializeFilterPresets([conflict, review])
    app.open(
      remove(plan),
      view => {
        app.data.raw = latest
        undo(view)
      },
      view => {
        expect(view.names).toEqual([conflict.name, '复盘'])
        expect(view.messages).toEqual([deletedMessage(plan), restoreErrorMessage(plan, '已有相同筛选，无法恢复')])
        expect(app.data.raw).toBe(latest)
        expect(app.setItem).toHaveBeenCalledOnce()
        app.data.raw = serializeFilterPresets([review])
        undo(view)
      },
      view => {
        expect(view.names).toEqual(['复盘', '计划'])
        expect(view.messages).toEqual([])
        expect(view.buttons.has('撤销')).toBe(false)
      },
    )
    expect(app.setItem).toHaveBeenCalledTimes(2)
    expect(JSON.parse(app.data.raw)).toEqual([review, plan])
  })

  it('最新列表已满 20 个时不写入，腾出一个位置后恢复且保留其余 19 个', () => {
    const full = Array.from({ length: 20 }, (_, index) => normalizeFilterPreset({
      id: 'extra-' + index, name: '筛选' + index, filter: { query: '内容' + index, tag: null },
    }))
    const latest = serializeFilterPresets(full)
    const app = session([plan])
    app.open(
      remove(plan),
      view => {
        app.data.raw = latest
        undo(view)
      },
      view => {
        expect(view.names).toEqual(full.map(item => item.name))
        expect(view.messages).toEqual([deletedMessage(plan), restoreErrorMessage(plan, '最多保存 20 个常用筛选，无法恢复')])
        expect(app.data.raw).toBe(latest)
        expect(app.setItem).toHaveBeenCalledOnce()
        app.data.raw = serializeFilterPresets(full.slice(1))
        undo(view)
      },
      view => {
        expect(view.messages).toEqual([])
        expect(view.buttons.has('撤销')).toBe(false)
      },
    )
    expect(JSON.parse(app.data.raw)).toEqual([plan, ...full.slice(1)])
  })

  it.each(['读取失败', '写入失败', 'JSON 损坏', '数据有损'])('恢复时%s不改存储，标签行为空仍能看到错误和重试入口', fault => {
    const app = session([plan])
    const raw = fault === 'JSON 损坏' ? '[{' : fault === '数据有损' ? JSON.stringify([review, review]) : '[]'
    let failedUndo!: () => void
    app.open(
      remove(plan),
      view => {
        app.data.raw = raw
        if (fault === '读取失败') app.getItem.mockImplementationOnce(() => { throw new Error('无法读取') })
        if (fault === '写入失败') app.setItem.mockImplementationOnce(() => { throw new Error('无法写入') })
        failedUndo = () => undo(view)
        failedUndo()
        failedUndo()
      },
      view => {
        expect(view.hasRow).toBe(false)
        expect(view.messages).toEqual([deletedMessage(plan), restoreErrorMessage(plan)])
        expect(app.data.raw).toBe(raw)
        expect(app.setItem).toHaveBeenCalledTimes(fault === '写入失败' ? 2 : 1)
        app.data.raw = serializeFilterPresets([added])
        failedUndo()
        expect(app.onRestore).toHaveBeenCalledOnce()
        undo(view)
      },
      view => {
        expect(view.names).toEqual(['计划', '草稿'])
        expect(view.messages).toEqual([])
        expect(view.buttons.has('撤销')).toBe(false)
      },
    )
    expect(app.onRestore).toHaveBeenCalledTimes(2)
    expect(JSON.parse(app.data.raw)).toEqual([plan, added])
  })
})
