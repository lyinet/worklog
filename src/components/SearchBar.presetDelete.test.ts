import { describe, expect, it } from 'vitest'
import { normalizeFilterPreset, serializeFilterPresets } from '../domain/filterPresets'
import { EMPTY_FILTERS } from '../domain/search'
import { click, session } from './SearchBar.preset.testUtils'

const target = normalizeFilterPreset({
  id: 'a', name: '计划',
  filter: { query: '整理', excludeQuery: '完成', tag: '清单', dateRange: 'thisWeek', pinnedOnly: true },
})
const review = normalizeFilterPreset({ id: 'b', name: '复盘', filter: { query: '总结', tag: null } })
const added = normalizeFilterPreset({ id: 'c', name: '草稿', filter: { query: '待写', tag: null } })
const remove = click('删除常用筛选：计划（关键词 "整理" · 排除：完成 · #清单 · 本周 · 仅看置顶）')
const removeReview = click('删除常用筛选：复盘（关键词 "总结"）')

describe('搜索栏删除常用筛选', () => {
  it('点击旧标签的删除按钮后按最新顺序显示其他页面新增和修改的筛选', () => {
    const archive = normalizeFilterPreset({ id: 'd', name: '归档', filter: { query: '已整理', tag: null } })
    const app = session([target, review, archive])
    const changed = { ...review, name: '阶段复盘', filter: { ...review.filter, untaggedOnly: true } }
    app.open(
      view => {
        expect(view.names).toEqual(['计划', '复盘', '归档'])
        app.data.raw = serializeFilterPresets([archive, added, changed, target])
        remove(view)
      },
      view => {
        expect(view.names).toEqual(['归档', '草稿', '阶段复盘'])
        expect(view.filters).toEqual(EMPTY_FILTERS)
        expect(view.messages).toEqual(['已删除筛选：计划（关键词 "整理" · 排除：完成 · #清单 · 本周 · 仅看置顶）'])
        view.click('阶段复盘')
      },
      view => expect(view.filters).toEqual(changed.filter),
    )
    expect(app.data.raw).toBe(serializeFilterPresets([archive, added, changed]))
    expect(app.setItem).toHaveBeenCalledOnce()
  })

  it('重试前其他页面已删除目标时移除旧标签、同步列表并清除错误，不再写入', () => {
    const app = session([target, review])
    const latest = serializeFilterPresets([added])
    app.open(
      view => {
        app.getItem.mockImplementationOnce(() => { throw new Error('读取失败') })
        remove(view)
      },
      view => {
        expect(view.feedback).toBe('删除失败：计划（关键词 "整理" · 排除：完成 · #清单 · 本周 · 仅看置顶）')
        app.data.raw = latest
        remove(view)
      },
      view => {
        expect(view.names).toEqual(['草稿'])
        expect(view.messages).toEqual([])
        expect(view.buttons.has('撤销')).toBe(false)
      },
    )
    expect(app.setItem).not.toHaveBeenCalled()
    expect(app.data.raw).toBe(latest)
  })

  it.each(['JSON 损坏', '数据有损', '读取失败', '写入失败'])('%s时在标签行下方提示，恢复后可再次点击删除', fault => {
    const app = session([target, review])
    const valid = app.data.raw
    const raw = fault === 'JSON 损坏' ? '[{' : fault === '数据有损' ? JSON.stringify([target, review, review]) : valid
    app.open(
      view => {
        app.data.raw = raw
        if (fault === '读取失败') app.getItem.mockImplementationOnce(() => { throw new Error('无法读取') })
        if (fault === '写入失败') app.setItem.mockImplementationOnce(() => { throw new Error('无法写入') })
        remove(view)
      },
      view => {
        expect(view.names).toEqual(['计划', '复盘'])
        expect(view.feedback).toBe('删除失败：计划（关键词 "整理" · 排除：完成 · #清单 · 本周 · 仅看置顶）')
        expect(view.messages).toEqual(['删除失败：计划（关键词 "整理" · 排除：完成 · #清单 · 本周 · 仅看置顶）'])
        expect(view.buttons.has('撤销')).toBe(false)
        expect(app.data.raw).toBe(raw)
        expect(app.setItem).toHaveBeenCalledTimes(fault === '写入失败' ? 1 : 0)
        app.data.raw = valid
        remove(view)
      },
      view => {
        expect(view.names).toEqual(['复盘'])
        expect(view.messages).toEqual(['已删除筛选：计划（关键词 "整理" · 排除：完成 · #清单 · 本周 · 仅看置顶）'])
      },
    )
    expect(app.data.raw).toBe(serializeFilterPresets([review]))
  })

  it('后续删除写入失败保留上次撤销，重试成功才替换并清除错误', () => {
    const app = session([target, review])
    app.open(
      remove,
      view => {
        app.setItem.mockImplementationOnce(() => { throw new Error('写入失败') })
        removeReview(view)
      },
      view => {
        expect(view.messages).toEqual([
          '删除失败：复盘（关键词 "总结"）',
          '已删除筛选：计划（关键词 "整理" · 排除：完成 · #清单 · 本周 · 仅看置顶）',
        ])
        expect(view.buttons.has('撤销')).toBe(true)
        expect(app.data.raw).toBe(serializeFilterPresets([review]))
        removeReview(view)
      },
      view => {
        expect(view.messages).toEqual(['已删除筛选：复盘（关键词 "总结"）'])
        expect(app.data.raw).toBe('[]')
        view.click('撤销')
      },
      view => {
        expect(view.names).toEqual(['复盘'])
        expect(view.messages).toEqual([])
      },
    )
    expect(app.data.raw).toBe(serializeFilterPresets([review]))
  })

  it('后续删除读取失败时可以直接撤销上次删除，恢复成功清除错误', () => {
    const app = session([target, review])
    app.open(
      remove,
      view => {
        app.getItem.mockImplementationOnce(() => { throw new Error('读取失败') })
        removeReview(view)
      },
      view => {
        expect(view.messages).toEqual([
          '删除失败：复盘（关键词 "总结"）',
          '已删除筛选：计划（关键词 "整理" · 排除：完成 · #清单 · 本周 · 仅看置顶）',
        ])
        expect(app.setItem).toHaveBeenCalledOnce()
        view.click('撤销')
      },
      view => {
        expect(view.names).toEqual(['计划', '复盘'])
        expect(view.messages).toEqual([])
        expect(view.buttons.has('撤销')).toBe(false)
      },
    )
    expect(app.onRestore).toHaveBeenCalledExactlyOnceWith({ preset: target, index: 0 })
    expect(app.data.raw).toBe(serializeFilterPresets([target, review]))
  })

  it('其他页面已删除第二个目标时静默同步空列表，仍可撤销本页上次删除', () => {
    const app = session([target, review])
    app.open(
      remove,
      view => {
        app.data.raw = '[]'
        removeReview(view)
      },
      view => {
        expect(view.hasRow).toBe(false)
        expect(view.messages).toEqual(['已删除筛选：计划（关键词 "整理" · 排除：完成 · #清单 · 本周 · 仅看置顶）'])
        expect(app.setItem).toHaveBeenCalledOnce()
        expect(app.data.raw).toBe('[]')
        view.click('撤销')
      },
      view => {
        expect(view.names).toEqual(['计划'])
        expect(view.messages).toEqual([])
      },
    )
    expect(app.data.raw).toBe(serializeFilterPresets([target]))
    expect(app.setItem).toHaveBeenCalledTimes(2)
  })

  it('应用后删除最后一个筛选，保留搜索输入、排除词和全部筛选条件', () => {
    const app = session([target])
    app.open(
      click('计划'),
      view => {
        expect(view.buttons.get('计划')?.props['aria-pressed']).toBe(true)
        remove(view)
      },
      view => {
        expect(view.names).toEqual([])
        expect(view.value('搜索记录或标签')).toBe('整理')
        expect(view.value('排除')).toBe('完成')
        expect(view.filters).toEqual(target.filter)
        expect(view.buttons.has('保存当前筛选')).toBe(true)
        expect(view.messages).toEqual(['已删除筛选：计划（关键词 "整理" · 排除：完成 · #清单 · 本周 · 仅看置顶）'])
      },
    )
    expect(app.data.raw).toBe('[]')
  })

  it('尚无常用筛选时也显示保存失败，草稿保留，保存成功清除提示', () => {
    const app = session([], review.filter)
    app.setItem.mockImplementationOnce(() => { throw new Error('写入失败') })
    app.open(
      click('保存当前筛选'),
      view => view.change('常用筛选名称', '每周总结'),
      click('保存'),
      view => {
        expect(view.feedback).toBe('保存失败（关键词 "总结"）')
        expect(view.value('常用筛选名称')).toBe('每周总结')
        expect(app.data.raw).toBe('[]')
        view.click('保存')
      },
      view => {
        expect(view.names).toEqual(['每周总结'])
        expect(view.messages).toEqual([])
        expect(view.value('常用筛选名称')).toBeUndefined()
      },
    )
    expect(JSON.parse(app.data.raw)).toMatchObject([{ name: '每周总结', filter: review.filter }])
  })

  it('开始保存清除删除失败提示，取消保存清除名称校验提示', () => {
    const app = session([target], review.filter)
    app.setItem.mockImplementationOnce(() => { throw new Error('写入失败') })
    app.open(
      remove,
      view => {
        expect(view.feedback).toBe('删除失败：计划（关键词 "整理" · 排除：完成 · #清单 · 本周 · 仅看置顶）')
        view.click('保存当前筛选')
      },
      view => {
        expect(view.messages).toEqual([])
        view.click('保存')
      },
      view => {
        expect(view.feedback).toBe('请输入名称（关键词 "总结"）')
        view.click('取消')
      },
      view => {
        expect(view.messages).toEqual([])
        expect(view.buttons.has('保存当前筛选')).toBe(true)
        expect(view.names).toEqual(['计划'])
      },
    )
    expect(app.data.raw).toBe(serializeFilterPresets([target]))
  })

  it('删除同名筛选清除重名提示，保留正在输入的名称和筛选条件供再次保存', () => {
    const app = session([target], review.filter)
    app.open(
      click('保存当前筛选'),
      view => view.change('常用筛选名称', '计划'),
      click('保存'),
      view => {
        expect(view.feedback).toBe('名称已存在（关键词 "总结"）')
        remove(view)
      },
      view => {
        expect(view.messages).toEqual(['已删除筛选：计划（关键词 "整理" · 排除：完成 · #清单 · 本周 · 仅看置顶）'])
        expect(view.names).toEqual([])
        expect(view.value('常用筛选名称')).toBe('计划')
        expect(view.filters).toEqual(review.filter)
        view.click('保存')
      },
      view => {
        expect(view.names).toEqual(['计划'])
        expect(view.messages).toEqual([])
      },
    )
    expect(JSON.parse(app.data.raw)).toMatchObject([{ name: '计划', filter: review.filter }])
  })

  it('保存失败后清空唯一的搜索条件，标签行和提示一起隐藏', () => {
    const app = session([], review.filter)
    app.open(
      click('保存当前筛选'),
      click('保存'),
      view => {
        expect(view.feedback).toBe('请输入名称（关键词 "总结"）')
        view.click('清空全部筛选')
      },
      view => {
        expect(view.hasRow).toBe(false)
        expect(view.messages).toEqual([])
        expect(view.value('常用筛选名称')).toBeUndefined()
      },
    )
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('搜索栏删除后管理面板仍提示目标不存在，正常删除仍可撤销', () => {
    const app = session([target, review, added])
    app.open(remove)
    app.manage(
      view => {
        expect(view.buttons.has('删除常用筛选：计划（关键词 "整理" · 排除：完成 · #清单 · 本周 · 仅看置顶）')).toBe(false)
        app.data.raw = serializeFilterPresets([added])
        view.click('删除常用筛选：复盘（关键词 "总结"）')
      },
      view => {
        expect(view.messages).toEqual(['常用筛选不存在：复盘（关键词 "总结"）'])
        expect(view.buttons.has('撤销')).toBe(false)
        expect(app.setItem).toHaveBeenCalledOnce()
        view.click('删除常用筛选：草稿（关键词 "待写"）')
      },
      view => {
        expect(view.messages).toEqual(['已删除筛选：草稿（关键词 "待写"）'])
        expect(app.data.raw).toBe('[]')
        view.click('撤销')
      },
      view => {
        expect(view.messages).toEqual([])
        expect(view.buttons.has('删除常用筛选：草稿（关键词 "待写"）')).toBe(true)
      },
    )
    expect(app.data.raw).toBe(serializeFilterPresets([added]))
  })
})
