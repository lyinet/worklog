import { describe, expect, it } from 'vitest'
import { syncFilterPresetsOnTagRename, type FilterPreset } from '../domain/filterPresets'
import { searchFiltersAfterRename } from '../domain/search'
import type { TagRenamePreview } from '../domain/tagManage'
import { click, session, type controls } from './SearchBar.preset.testUtils'

const grove: FilterPreset = {
  id: 'grove', name: '林间', filter: { query: '', tag: '松树' },
}
const lake: FilterPreset = {
  id: 'lake', name: '湖畔', filter: { query: '水面', tag: null },
}
const mist = { query: '薄雾', tag: null, pinnedOnly: true }
const mistConditions = '关键词 "薄雾" · 仅看置顶'
const nameInput = '常用筛选名称'

type View = ReturnType<typeof controls>
type Step = Parameters<ReturnType<typeof session>['open']>[number]

function expectChip(view: View, name: string, conditions: string, active = true) {
  expect(view.buttons.get(name)?.props).toMatchObject({
    children: name,
    'aria-label': `应用常用筛选：${name}（${conditions}）`,
    title: conditions,
    'aria-pressed': active,
  })
}

function expectLine(html: string, name: string, conditions: string) {
  expect(html.match(/当前常用筛选：/g)).toHaveLength(1)
  expect(html.replaceAll('&quot;', '"')).toContain(`>当前常用筛选：${name}（${conditions}）</p>`)
}

describe('搜索栏删除和撤销时的条件提示', () => {
  it('删除匹配项后移除按钮和说明，撤销后在原位恢复两处提示', () => {
    const presets = [grove, lake]
    const remove = click('删除常用筛选：林间（#松树）')
    const deleted = session(presets, grove.filter).open(remove, view => {
      expect(view.names).toEqual(['湖畔'])
      expect(view.buttons.has('应用常用筛选：林间（#松树）')).toBe(false)
    })
    expect(deleted).not.toContain('当前常用筛选：')

    const restored = session(presets, grove.filter).open(remove, click('撤销'), view => {
      expect(view.names).toEqual(['林间', '湖畔'])
      expectChip(view, '林间', '#松树')
    })
    expectLine(restored, '林间', '#松树')
  })

  it('删除其他筛选保留匹配项的提示', () => {
    const html = session([lake, grove], grove.filter).open(click('删除常用筛选：湖畔（关键词 "水面"）'), view => {
      expect(view.names).toEqual(['林间'])
      expectChip(view, '林间', '#松树')
    })
    expectLine(html, '林间', '#松树')
  })

  it('撤销时名称被其他条件占用，保留新按钮且不恢复旧说明', () => {
    const app = session([grove], grove.filter)
    const html = app.open(
      click('删除常用筛选：林间（#松树）'),
      view => view.sync([{ ...lake, name: '林间' }]),
      click('撤销'),
      view => {
        expect(view.messages).toContain('已有相同筛选，无法恢复')
        expect(view.names).toEqual(['林间'])
        expectChip(view, '林间', '关键词 "水面"', false)
      },
    )
    expect(html).not.toContain('当前常用筛选：')
    expect(app.setItem).toHaveBeenCalledTimes(1)
  })
})

describe('搜索栏保存和取消命名时的条件提示', () => {
  it('按 Enter 保存当前搜索后立即显示新筛选的名称和条件', () => {
    const app = session([lake], mist)
    const html = app.open(
      click('保存当前筛选'),
      view => view.change(nameInput, '晨景'),
      view => view.keyDown(nameInput, 'Enter'),
      view => {
        expect(view.value(nameInput)).toBeUndefined()
        expectChip(view, '晨景', mistConditions)
      },
    )
    expectLine(html, '晨景', mistConditions)
    expect(app.setItem).toHaveBeenCalledTimes(1)
  })

  it('重名提交失败时保留原按钮，不产生新说明', () => {
    const app = session([lake], mist)
    const failed = app.open(
      click('保存当前筛选'),
      view => view.change(nameInput, '湖畔'),
      click('保存'),
      view => {
        expect(view.messages).toContain('名称已存在')
        expect(view.value(nameInput)).toBe('湖畔')
        expect(view.names).toEqual(['湖畔'])
        expectChip(view, '湖畔', '关键词 "水面"', false)
      },
    )
    expect(failed).not.toContain('当前常用筛选：')
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('重复条件提交失败时仍显示原名称和条件', () => {
    const app = session([grove], grove.filter)
    const html = app.open(
      click('保存当前筛选'),
      view => view.change(nameInput, '林荫'),
      click('保存'),
      view => {
        expect(view.messages).toContain('筛选已保存')
        expect(view.value(nameInput)).toBe('林荫')
        expect(view.names).toEqual(['林间'])
        expectChip(view, '林间', '#松树')
      },
    )
    expectLine(html, '林间', '#松树')
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('输入新名称、点击取消或按 Escape 都保留原提示', () => {
    const app = session([grove], grove.filter)
    const begin = click('保存当前筛选')
    const draft = (view: View) => view.change(nameInput, '山林')
    const editing = app.open(begin, draft, view => {
      expect(view.value(nameInput)).toBe('山林')
      expectChip(view, '林间', '#松树')
    })
    expectLine(editing, '林间', '#松树')

    function checkClosed(view: View) {
      expect(view.value(nameInput)).toBeUndefined()
      expectChip(view, '林间', '#松树')
    }
    expectLine(app.open(begin, draft, click('取消'), checkClosed), '林间', '#松树')
    const escaped = app.open(begin, draft, view => view.keyDown(nameInput, 'Escape'), checkClosed)
    expectLine(escaped, '林间', '#松树')
    expect(app.setItem).not.toHaveBeenCalled()
  })
})

describe('管理面板操作后的搜索栏条件提示', () => {
  it('重命名后按钮和说明一起换名，条件保持不变', () => {
    const html = session([grove], grove.filter).open(
      click('管理常用筛选'),
      view => view.manager().click('重命名常用筛选：林间（#松树）'),
      view => view.manager().change('重命名常用筛选：林间（#松树）', '松林'),
      view => view.manager().click('保存'),
      view => view.manager().click('关闭'),
      view => {
        expect(view.buttons.has('应用常用筛选：林间（#松树）')).toBe(false)
        expectChip(view, '松林', '#松树')
      },
    )
    expectLine(html, '松林', '#松树')
  })

  it('用当前搜索更新后，两处提示都换成刚保存的条件', () => {
    const html = session([grove], mist).open(
      view => expectChip(view, '林间', '#松树', false),
      click('管理常用筛选'),
      view => view.manager().click('重命名常用筛选：林间（#松树）'),
      view => view.manager().click('用当前搜索更新：林间（#松树）'),
      view => view.manager().click('更新'),
      view => view.manager().click('关闭'),
      view => expectChip(view, '林间', mistConditions),
    )
    expectLine(html, '林间', mistConditions)
  })

  it('在面板删除匹配项后隐藏按钮和说明，面板内撤销后恢复', () => {
    function panelClick(action: RegExp): Step {
      return view => {
        const panel = view.manager()
        const undo = panel.buttons.get('撤销')
        const hasUndoAlias = [...panel.buttons].some(([name, button]) => name !== '撤销' && button === undo)
        const labels = [...panel.buttons.keys()].filter(label =>
          (!hasUndoAlias || label !== '撤销') && action.test(label),
        )
        const [label] = labels
        if (!label || labels.length !== 1) throw new Error(`无法确定面板按钮 ${action}`)
        panel.click(label)
      }
    }
    const remove: Step[] = [
      click('管理常用筛选'),
      panelClick(/^删除.*林间/),
      view => {
        expect(view.names).toEqual(['湖畔'])
        expect(view.buttons.has('林间')).toBe(false)
      },
    ]
    const deleted = session([grove, lake], grove.filter).open(...remove)
    expect(deleted).not.toContain('当前常用筛选：')

    const restored = session([grove, lake], grove.filter).open(
      ...remove,
      panelClick(/^撤销/),
      view => {
        expect(view.names).toEqual(['林间', '湖畔'])
        expectChip(view, '林间', '#松树')
      },
    )
    expectLine(restored, '林间', '#松树')
  })
})

describe('其他页面改动后重新载入的条件提示', () => {
  it('同一筛选改名后显示新名称，改成不匹配的条件后只更新按钮', () => {
    const app = session([grove], grove.filter)
    const renamed = { ...grove, name: '林边' }
    const html = app.open(
      view => view.sync([renamed]),
      view => {
        expect(view.buttons.has('林间')).toBe(false)
        expectChip(view, '林边', '#松树')
      },
    )
    expectLine(html, '林边', '#松树')

    const changed = app.open(
      view => view.sync([{ ...renamed, filter: mist }]),
      view => expectChip(view, '林边', mistConditions, false),
    )
    expect(changed).not.toContain('当前常用筛选：')

    const matched = app.open(
      view => {
        expectChip(view, '林边', mistConditions, false)
        view.sync([renamed])
      },
      view => expectChip(view, '林边', '#松树'),
    )
    expectLine(matched, '林边', '#松树')
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('删除后隐藏匹配项，恢复后重新显示原提示', () => {
    const app = session([grove, lake], grove.filter)
    const deleted = app.open(
      view => view.sync([lake]),
      view => expect(view.buttons.has('林间')).toBe(false),
    )
    expect(deleted).not.toContain('当前常用筛选：')

    const restored = app.open(
      view => view.sync([grove, lake]),
      view => expectChip(view, '林间', '#松树'),
    )
    expectLine(restored, '林间', '#松树')
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('新增与当前搜索匹配的筛选后，无需点击就显示提示', () => {
    const app = session([lake], grove.filter)
    const html = app.open(
      view => view.sync([lake, grove]),
      view => expectChip(view, '林间', '#松树'),
    )
    expectLine(html, '林间', '#松树')
    expect(app.setItem).not.toHaveBeenCalled()
  })
})

describe('标签同步后的搜索栏条件提示', () => {
  it('当前搜索和常用筛选都改用新标签后，两处提示不再包含旧标签', () => {
    const plan: TagRenamePreview = {
      kind: 'rename', sourceTag: '松树', targetTag: '青松', affectedCount: 1,
    }
    const app = session([grove], searchFiltersAfterRename(grove.filter, plan))
    const html = app.open(
      view => {
        expectChip(view, '林间', '#松树', false)
        view.sync(syncFilterPresetsOnTagRename([grove], plan))
      },
      view => expectChip(view, '林间', '#青松'),
    )
    expectLine(html, '林间', '#青松')
    expect(html).not.toContain('#松树')
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('合并标签使条件等价时，只显示去重后首个匹配项的名称和新标签', () => {
    const forest: FilterPreset = {
      id: 'forest', name: '林海',
      filter: { query: '', tag: '松树', tags: ['松树', '树木'], tagMatchMode: 'any' },
    }
    const plan: TagRenamePreview = {
      kind: 'merge', sourceTag: '松树', targetTag: '树木', affectedCount: 1,
    }
    const presets = [lake, grove, forest]
    const app = session(presets, searchFiltersAfterRename(grove.filter, plan))
    const html = app.open(
      view => {
        expectChip(view, '林间', '#松树', false)
        expectChip(view, '林海', '#松树 / #树木（满足任意）', false)
        view.sync(syncFilterPresetsOnTagRename(presets, plan))
      },
      view => {
        expect(view.names).toEqual(['湖畔', '林间'])
        expect(view.buttons.has('林海')).toBe(false)
        expectChip(view, '林间', '#树木')
      },
    )
    expectLine(html, '林间', '#树木')
    expect(html).not.toContain('#松树')
    expect(app.setItem).not.toHaveBeenCalled()
  })
})
