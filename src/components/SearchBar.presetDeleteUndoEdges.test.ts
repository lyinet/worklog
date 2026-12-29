import { describe, expect, it } from 'vitest'
import { normalizeFilterPreset } from '../domain/filterPresets'
import { EMPTY_FILTERS } from '../domain/search'
import { click, session } from './SearchBar.preset.testUtils'

const plan = normalizeFilterPreset({ id: 'a', name: '计划', filter: { query: '安排', tag: null } })
const review = normalizeFilterPreset({ id: 'b', name: '复盘', filter: { query: '总结', tag: null } })
const archive = normalizeFilterPreset({ id: 'c', name: '归档', filter: { query: '入库', tag: null } })
const current = normalizeFilterPreset({
  id: 'd', name: '待办', filter: { query: '整理', tag: null, excludeQuery: '完成', pinnedOnly: true },
}).filter
const name = '常用筛选名称'
const deleted = '已删除筛选：计划（关键词 "安排"）'
const currentConditions = '关键词 "整理" · 排除：完成 · 仅看置顶'
const restoreError = (message = '恢复失败') => `${message}：计划（关键词 "安排"）`
const removePlan = click('删除常用筛选：计划（关键词 "安排"）')
const removeReview = click('删除常用筛选：复盘（关键词 "总结"）')
const begin = click('保存当前筛选')
const undo = click('撤销')
const manage = click('管理常用筛选')

describe('撤销删除期间编辑常用筛选名称', () => {
  it('打开和输入不影响撤销，取消与 Escape 都结束本次命名', () => {
    const app = session([plan], current)
    app.open(
      removePlan, begin,
      view => {
        expect(view.messages).toEqual([deleted])
        expect(view.value(name)).toBe('')
        view.change(name, '本周')
      },
      view => {
        expect(view.messages).toEqual([deleted])
        expect(view.value(name)).toBe('本周')
        view.click('取消')
      },
      view => {
        expect(view.messages).toEqual([deleted])
        expect(view.value(name)).toBeUndefined()
        begin(view)
      },
      click('保存'),
      view => {
        expect(view.messages).toEqual([`请输入名称（${currentConditions}）`, deleted])
        const event = view.keyDown(name, 'Escape')
        expect(event.preventDefault).toHaveBeenCalledOnce()
        expect(event.stopPropagation).toHaveBeenCalledOnce()
      },
      view => {
        expect(view.value(name)).toBeUndefined()
        expect(view.messages).toEqual([deleted])
        expect(app.setItem).toHaveBeenCalledOnce()
        undo(view)
      },
      view => expect(view.names).toEqual(['计划']),
    )
  })

  it('命名期间只撤销最后一次删除，保留草稿和条件，名称框独立于横向滚动行', () => {
    const long = { ...archive, name: 'W'.repeat(24) }
    const app = session([plan, review, long], current)
    const html = app.open(
      removePlan, begin,
      view => view.change(name, '未完成'),
      removeReview,
      view => {
        expect(view.messages).toEqual(['已删除筛选：复盘（关键词 "总结"）'])
        expect(view.value(name)).toBe('未完成')
        undo(view)
      },
      view => {
        expect(view.names).toEqual(['复盘', long.name])
        expect(view.value(name)).toBe('未完成')
        expect(view.filters).toEqual(current)
        expect(view.messages).toEqual([])
      },
    )
    expect(JSON.parse(app.data.raw)).toEqual([review, long])
    expect(html).toMatch(/aria-label="常用筛选"><div class="[^"]*overflow-x-auto[^"]*"><span[^>]*>常用筛选/)
    expect(html).toMatch(/<button[^>]*\[overflow-wrap:anywhere\][^>]*>W{24}<\/button>/)
    expect(html).toMatch(/<\/button><\/span><\/div><span class="[^"]*w-full min-w-0[^"]*"><input[^>]*aria-label="常用筛选名称（[^\"]+）"/)
  })

  it('重名后改名清除校验，写入失败保留草稿和撤销，回车重试成功清除两者', () => {
    const app = session([plan, review], current)
    app.open(
      removePlan, begin,
      view => view.change(name, '复盘'),
      click('保存'),
      view => {
        expect(view.messages).toEqual([`名称已存在（${currentConditions}）`, deleted])
        view.change(name, '待办')
      },
      view => {
        expect(view.messages).toEqual([deleted])
        app.setItem.mockImplementationOnce(() => { throw new Error('写入失败') })
        view.keyDown(name, 'Enter')
      },
      view => {
        expect(view.messages).toEqual([`保存失败（${currentConditions}）`, deleted])
        expect(view.value(name)).toBe('待办')
        expect(JSON.parse(app.data.raw)).toEqual([review])
        view.keyDown(name, 'Enter')
      },
      view => {
        expect(view.names).toEqual(['复盘', '待办'])
        expect(view.value(name)).toBeUndefined()
        expect(view.messages).toEqual([])
        expect(view.buttons.has('撤销')).toBe(false)
      },
    )
    expect(app.setItem).toHaveBeenCalledTimes(3)
  })

  it('仍有标签时清空全部条件也结束命名，重新输入不唤回旧草稿或错误', () => {
    const app = session([plan, review], current)
    app.open(
      removePlan, begin,
      view => view.change(name, '复盘'),
      click('保存'),
      view => {
        expect(view.messages).toEqual([`名称已存在（${currentConditions}）`, deleted])
        view.click('清空全部筛选')
      },
      view => {
        expect(view.filters).toEqual(EMPTY_FILTERS)
        expect(view.hasRow).toBe(true)
        expect(view.value(name)).toBeUndefined()
        expect(view.messages).toEqual([deleted])
        view.change('搜索记录或标签', '新条件')
      },
      view => {
        expect(view.value(name)).toBeUndefined()
        expect(view.messages).toEqual([deleted])
        begin(view)
      },
      view => {
        expect(view.value(name)).toBe('')
        expect(view.messages).toEqual([deleted])
        undo(view)
      },
      view => expect(view.filters.query).toBe('新条件'),
    )
  })

  it('输入法组合中的 Enter 和 Escape 不提交也不取消，选词后可以正常保存', () => {
    const app = session([plan], current)
    app.open(
      removePlan, begin,
      view => view.change(name, '待办'),
      view => view.keyDown(name, 'Enter', true),
      view => {
        expect(view.value(name)).toBe('待办')
        expect(view.keyDown(name, 'Escape', true).preventDefault).not.toHaveBeenCalled()
      },
      view => view.keyDown(name, 'Enter', false, 229),
      view => {
        expect(view.messages).toEqual([deleted])
        expect(view.value(name)).toBe('待办')
        expect(app.setItem).toHaveBeenCalledOnce()
        view.click('保存')
      },
      view => {
        expect(view.messages).toEqual([])
        expect(view.buttons.has('撤销')).toBe(false)
      },
    )
    expect(JSON.parse(app.data.raw)).toMatchObject([{ name: '待办', filter: current }])
  })
})

describe('删除和恢复反馈与名称校验互不覆盖', () => {
  it('重名和删除失败同时显示，重试删除同名项只留下新撤销和原草稿', () => {
    const app = session([plan, review], current)
    app.open(
      removePlan, begin,
      view => view.change(name, '复盘'),
      click('保存'),
      view => {
        app.setItem.mockImplementationOnce(() => { throw new Error('写入失败') })
        removeReview(view)
      },
      view => {
        expect(view.messages).toEqual([`名称已存在（${currentConditions}）`, '删除失败：复盘（关键词 "总结"）', deleted])
        expect(view.buttons.has('撤销')).toBe(true)
        expect(JSON.parse(app.data.raw)).toEqual([review])
        removeReview(view)
      },
      view => {
        expect(view.messages).toEqual(['已删除筛选：复盘（关键词 "总结"）'])
        expect(view.value(name)).toBe('复盘')
        expect(view.names).toEqual([])
      },
    )
    expect(app.setItem).toHaveBeenCalledTimes(3)
  })

  it('改名只清除保存错误，保存成功再清除删除失败和上次撤销', () => {
    const app = session([plan, review], current)
    app.open(
      removePlan, begin, click('保存'),
      view => {
        app.getItem.mockImplementationOnce(() => { throw new Error('读取失败') })
        removeReview(view)
      },
      view => {
        expect(view.messages).toEqual([`请输入名称（${currentConditions}）`, '删除失败：复盘（关键词 "总结"）', deleted])
        view.change(name, '待办')
      },
      view => {
        expect(view.messages).toEqual(['删除失败：复盘（关键词 "总结"）', deleted])
        view.click('保存')
      },
      view => {
        expect(view.names).toEqual(['复盘', '待办'])
        expect(view.messages).toEqual([])
        expect(view.buttons.has('撤销')).toBe(false)
      },
    )
    expect(app.setItem).toHaveBeenCalledTimes(2)
  })

  it('跨页移动保留删除错误，改名或移除目标清除错误，改回原名也不再显示', () => {
    const app = session([plan, review, archive])
    app.open(
      removePlan,
      view => {
        app.setItem.mockImplementationOnce(() => { throw new Error('写入失败') })
        removeReview(view)
      },
      view => view.sync([archive, review]),
      view => {
        expect(view.messages).toEqual(['删除失败：复盘（关键词 "总结"）', deleted])
        view.sync([archive, { ...review, name: '周末复盘' }])
      },
      view => {
        expect(view.names).toEqual(['归档', '周末复盘'])
        expect(view.messages).toEqual([deleted])
        view.sync([archive, review])
      },
      view => {
        expect(view.messages).toEqual([deleted])
        app.getItem.mockImplementationOnce(() => { throw new Error('读取失败') })
        removeReview(view)
      },
      view => {
        expect(view.messages).toEqual(['删除失败：复盘（关键词 "总结"）', deleted])
        view.sync([archive])
      },
      view => {
        expect(view.messages).toEqual([deleted])
        undo(view)
      },
    )
    expect(JSON.parse(app.data.raw)).toEqual([plan, archive])
  })

  it('恢复写入失败仍保留名称校验，取消命名不抹掉恢复错误，重试不改条件', () => {
    const app = session([plan], current)
    app.open(
      removePlan, begin, click('保存'),
      view => {
        app.setItem.mockImplementationOnce(() => { throw new Error('写入失败') })
        undo(view)
      },
      view => {
        expect(view.messages).toEqual([`请输入名称（${currentConditions}）`, deleted, restoreError()])
        expect(view.value(name)).toBe('')
        expect(app.data.raw).toBe('[]')
        view.click('取消')
      },
      view => {
        expect(view.messages).toEqual([deleted, restoreError()])
        undo(view)
      },
      view => {
        expect(view.messages).toEqual([])
        expect(view.buttons.has('撤销')).toBe(false)
        expect(view.filters).toEqual(current)
      },
    )
    expect(app.onRestore).toHaveBeenCalledTimes(2)
    expect(JSON.parse(app.data.raw)).toEqual([plan])
  })

  it('修改搜索条件解除重复校验后不自动保存，切回相同条件也不复用旧错误', () => {
    const app = session([plan, review], review.filter)
    app.open(
      removePlan, begin,
      view => view.change(name, '另一份'),
      click('保存'),
      view => {
        expect(view.messages).toEqual(['筛选已保存（关键词 "总结"）', deleted])
        view.change('搜索记录或标签', '周总结')
      },
      view => {
        expect(view.messages).toEqual([deleted])
        expect(view.value(name)).toBe('另一份')
        view.change('搜索记录或标签', review.filter.query)
      },
      view => expect(view.messages).toEqual([deleted]),
    )
    expect(app.setItem).toHaveBeenCalledOnce()
    expect(JSON.parse(app.data.raw)).toEqual([review])
  })
})

describe('管理面板与搜索栏各自的撤销', () => {
  it('打开立即禁用旧回调，面板撤销自己的删除，关闭后只能用搜索栏的新按钮', () => {
    const app = session([plan, review], current)
    let oldUndo!: () => void
    app.open(
      removePlan, begin,
      view => view.change(name, '待办'),
      view => {
        oldUndo = () => undo(view)
        manage(view)
        oldUndo()
      },
      view => {
        expect(view.buttons.has('撤销')).toBe(false)
        expect(view.messages).toEqual([])
        oldUndo()
        expect(app.onRestore).not.toHaveBeenCalled()
        view.manager().click('删除常用筛选：复盘（关键词 "总结"）')
      },
      view => {
        expect(view.messages).toEqual([])
        expect(view.buttons.has('撤销')).toBe(false)
        expect(view.manager().messages).toEqual(['已删除筛选：复盘（关键词 "总结"）'])
        view.manager().click('撤销')
      },
      view => {
        expect(view.manager().buttons.has('撤销')).toBe(false)
        expect(JSON.parse(app.data.raw)).toEqual([review])
        view.manager().click('关闭')
      },
      view => {
        expect(view.messages).toEqual([deleted])
        expect(view.value(name)).toBe('待办')
        oldUndo()
        expect(app.onRestore).not.toHaveBeenCalled()
        undo(view)
      },
      view => {
        expect(view.messages).toEqual([])
        expect(view.value(name)).toBe('待办')
        expect(view.filters).toEqual(current)
      },
    )
    expect(app.onRestore).toHaveBeenCalledExactlyOnceWith({ preset: plan, index: 0 })
    expect(JSON.parse(app.data.raw)).toEqual([plan, review])
  })

  it('保留管理面板的删除和改名，解除重名后保留输入的名称，按原位置恢复', () => {
    const app = session([review, plan, archive], current)
    app.open(
      removePlan, begin,
      view => view.change(name, '复盘'),
      click('保存'),
      view => {
        expect(view.messages).toEqual([`名称已存在（${currentConditions}）`, deleted])
        manage(view)
      },
      view => {
        expect(view.messages).toEqual([])
        view.manager().click('删除常用筛选：归档（关键词 "入库"）')
      },
      view => view.manager().click('重命名常用筛选：复盘（关键词 "总结"）'),
      view => view.manager().change('重命名常用筛选：复盘（关键词 "总结"）', '周末复盘'),
      view => view.manager().click('保存'),
      view => {
        expect(view.manager().messages).toEqual(['已重命名筛选：周末复盘（关键词 "总结"）'])
        view.manager().click('关闭')
      },
      view => {
        expect(view.value(name)).toBe('复盘')
        expect(view.messages).toEqual([deleted])
        undo(view)
      },
      view => {
        expect(view.names).toEqual(['周末复盘', '计划'])
        expect(view.filters).toEqual(current)
        expect(view.messages).toEqual([])
      },
    )
    expect(JSON.parse(app.data.raw)).toEqual([{ ...review, name: '周末复盘' }, plan])
  })

  it('管理面板更新条件和移动后，搜索栏撤销只插回被删项', () => {
    const app = session([review, plan, archive], current)
    app.open(
      removePlan, manage,
      view => view.manager().click('重命名常用筛选：复盘（关键词 "总结"）'),
      view => view.manager().click('用当前搜索更新：复盘（关键词 "总结"）'),
      view => view.manager().click('更新'),
      view => {
        expect(view.manager().messages).toEqual(['已更新筛选：复盘（关键词 "整理" · 排除：完成 · 仅看置顶）'])
        view.manager().click('上移常用筛选：归档（关键词 "入库"）')
      },
      view => view.manager().click('关闭'),
      view => {
        expect(view.names).toEqual(['归档', '复盘'])
        expect(view.messages).toEqual([deleted])
        undo(view)
      },
      view => expect(view.filters).toEqual(current),
    )
    expect(JSON.parse(app.data.raw)).toEqual([archive, plan, { ...review, filter: current }])
  })

  it('面板打开期间跨页恢复完整快照，关闭后即使再次删除也不会复活旧撤销', () => {
    const app = session([plan, review])
    app.open(
      removePlan,
      view => {
        app.getItem.mockImplementationOnce(() => { throw new Error('读取失败') })
        undo(view)
      },
      view => {
        expect(view.messages).toEqual([deleted, restoreError()])
        manage(view)
      },
      view => {
        expect(view.messages).toEqual([])
        view.sync([review, plan])
      },
      view => {
        expect(view.manager().buttons.has('删除常用筛选：计划（关键词 "安排"）')).toBe(true)
        view.manager().click('关闭')
      },
      view => {
        expect(view.messages).toEqual([])
        expect(view.buttons.has('撤销')).toBe(false)
        view.sync([review])
      },
      view => {
        expect(view.messages).toEqual([])
        expect(view.buttons.has('撤销')).toBe(false)
      },
    )
    expect(app.setItem).toHaveBeenCalledOnce()
  })

  it('仅 ID、名称或条件相同都不算已恢复，冲突消失后撤销仍能重试', () => {
    const app = session([plan, review])
    app.open(
      removePlan, manage,
      view => view.sync([review, { ...archive, id: plan.id }]),
      view => view.manager().click('关闭'),
      view => {
        expect(view.messages).toEqual([deleted])
        undo(view)
      },
      view => {
        expect(view.messages).toEqual([deleted, restoreError('已有相同筛选，无法恢复')])
        view.sync([review, { ...archive, name: plan.name }])
      },
      view => {
        expect(view.messages).toEqual([deleted, restoreError('已有相同筛选，无法恢复')])
        view.sync([review, { ...archive, filter: plan.filter }])
      },
      view => {
        expect(view.messages).toEqual([deleted, restoreError('已有相同筛选，无法恢复')])
        expect(app.setItem).toHaveBeenCalledOnce()
        view.sync([review, archive])
      },
      view => {
        expect(view.messages).toEqual([deleted])
        undo(view)
      },
      view => {
        expect(view.messages).toEqual([])
        expect(view.buttons.has('撤销')).toBe(false)
      },
    )
    expect(JSON.parse(app.data.raw)).toEqual([plan, review, archive])
  })

  it('面板改名占用已删名称，搜索栏不覆盖，回面板解除冲突后清除错误', () => {
    const app = session([plan, review])
    app.open(
      removePlan, manage,
      view => view.manager().click('重命名常用筛选：复盘（关键词 "总结"）'),
      view => view.manager().change('重命名常用筛选：复盘（关键词 "总结"）', '计划'),
      view => view.manager().click('保存'),
      view => view.manager().click('关闭'),
      undo,
      view => {
        expect(view.messages).toEqual([deleted, restoreError('已有相同筛选，无法恢复')])
        expect(JSON.parse(app.data.raw)).toEqual([{ ...review, name: '计划' }])
        manage(view)
      },
      view => {
        expect(view.messages).toEqual([])
        expect(view.manager().buttons.has('撤销')).toBe(false)
        view.manager().click('删除常用筛选：计划（关键词 "总结"）')
      },
      view => view.manager().click('关闭'),
      view => {
        expect(view.hasRow).toBe(false)
        expect(view.messages).toEqual([deleted])
        undo(view)
      },
      view => expect(view.messages).toEqual([]),
    )
    expect(JSON.parse(app.data.raw)).toEqual([plan])
  })
})
