import { createElement, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { SnippetManagerSheet } from './SnippetManagerSheet'
import { click, controls, session, type Step } from './SnippetManagerSheet.testUtils'

const first = { id: 'a', label: '画具', body: '摆好画架', createdAt: 1, updatedAt: 1 }
const second = { id: 'b', label: '画具', body: '洗净画笔\n  晾干', createdAt: 2, updatedAt: 2 }
const third = { id: 'c', label: '画具', body: '铺平画纸', createdAt: 3, updatedAt: 3 }
const easel = '画具（摆好画架）'
const brush = '画具（洗净画笔 晾干）'
const paper = '画具（铺平画纸）'
const editBrush = click('编辑片段：' + brush)
const labelField = '编辑片段名称：' + brush
const bodyField = '编辑片段内容：' + brush

function expectList(view: ReturnType<typeof controls>, ...targets: string[]) {
  expect(view.rows).toEqual(targets.map(target => '片段：' + target))
  const labels = view.buttonLabels.filter(label => /^(上移|下移|编辑|删除)片段：/.test(label))
  expect(labels).toEqual(targets.flatMap(target =>
    ['上移', '下移', '编辑', '删除'].map(action => action + '片段：' + target),
  ))
}

describe('修改、撤销和复制时的片段标识', () => {
  it('重命名并改正文后用保存的版本提示，撤销后用恢复的版本提示', () => {
    const app = session([first, second])
    const saved = '画笔（拭干笔杆 放回笔筒）'
    app.open(
      editBrush,
      view => view.change(labelField, ' 画笔 '),
      view => view.change(bodyField, '拭干笔杆\n  放回笔筒'),
      click('保存'),
      view => {
        expectList(view, easel, saved)
        expect(view.statuses).toEqual(['已修改片段：' + saved])
        view.click('编辑片段：' + saved)
      },
      view => {
        expect(view.value('编辑片段名称：' + saved)).toBe('画笔')
        expect(view.value('编辑片段内容：' + saved)).toBe('拭干笔杆\n  放回笔筒')
        view.click('取消')
      },
      click('撤销修改'),
      view => {
        expectList(view, easel, brush)
        expect(view.statuses).toEqual(['已撤销修改：' + brush])
        expect(view.hasEditUndo).toBe(false)
      },
    )
    expect(app.setItem).toHaveBeenCalledTimes(2)
  })

  it('同名片段修改前后的长预览各自截断，撤销条和成功提示都允许换行', () => {
    const item = { ...second, body: '纸'.repeat(41) }
    const original = '画具（' + '纸'.repeat(39) + '…）'
    const steps: Step[] = [
      click('编辑片段：' + original),
      view => view.change('编辑片段内容：' + original, '笔'.repeat(41)),
      click('保存'),
    ]
    const saved = session([first, item]).open(...steps)
    expect(saved).toMatch(/<p role="status"[^>]*\[overflow-wrap:anywhere\][^>]*>已修改片段：画具（笔{39}…）<\/p>/)
    const restored = session([first, item]).open(...steps, click('撤销修改'))
    expect(restored).toMatch(/<p role="status"[^>]*\[overflow-wrap:anywhere\][^>]*>已撤销修改：画具（纸{39}…）<\/p>/)
  })

  it('修改前后正文只有空白时，两次提示都只保留对应的名称', () => {
    // 存储层拒绝空白正文，直接提供修改前后的片段。
    const before = { ...first, body: ' \n\t' }
    const after = { ...before, label: '画架', body: '\u3000 ' }
    const steps: Step[] = [
      click('编辑片段：画具'),
      view => view.change('编辑片段名称：画具', after.label),
      click('保存'),
      view => {
        expect(view.statuses).toEqual(['已修改片段：画架'])
        view.click('撤销修改')
      },
      view => expect(view.statuses).toEqual(['已撤销修改：画具']),
    ]
    function Probe() {
      const [index, setIndex] = useState(0)
      const dialog = SnippetManagerSheet({
        snippets: [index === 3 ? after : before],
        onUpdate: vi.fn().mockReturnValue({ ok: true, edited: { before, after } }),
        onUndoEdit: vi.fn().mockReturnValue({ ok: true }),
        onClose: vi.fn(), onAdd: vi.fn(), onDelete: vi.fn(), onRestore: vi.fn(), onMove: vi.fn(),
      })
      const step = steps[index]
      if (step) {
        step(controls(dialog))
        setIndex(index + 1)
      }
      return dialog
    }
    renderToStaticMarkup(createElement(Probe))
  })

  it('确认替换新增草稿时原标签不变，添加后副本使用自己的正文预览', () => {
    const app = session([first, second])
    app.open(
      view => view.change('片段内容', '收好颜料'),
      editBrush, click('复制为新片段'),
      view => {
        expect(view.rows).toEqual(['片段：' + easel, '片段：' + brush])
        expect(view.value(labelField)).toBe(second.label)
        expect(view.value(bodyField)).toBe(second.body)
        expect(view.value('片段内容')).toBe('收好颜料')
        view.click('替换')
      },
      view => {
        expectList(view, easel, brush)
        expect(view.value('片段名称')).toBe('画具（副本）')
        expect(view.value('片段内容')).toBe(second.body)
        expect(app.setItem).not.toHaveBeenCalled()
        view.change('片段内容', '洗净画笔\n  收进笔袋')
      },
      view => view.submit(),
      view => expectList(view, easel, brush, '画具（副本）（洗净画笔 收进笔袋）'),
    )
    expect(app.setItem).toHaveBeenCalledOnce()
  })
})

describe('列表变化后的片段标识', () => {
  it('连续删除时用最后一次实际删除的版本提示，撤销按删除时的位置恢复', () => {
    const app = session([first, second, third])
    const latest = { ...second, label: '画笔', body: '分开摆放\n  晾干', updatedAt: 4 }
    const target = '画笔（分开摆放 晾干）'
    app.open(
      click('删除片段：' + easel),
      view => {
        expectList(view, brush, paper)
        expect(view.statuses).toEqual(['已删除片段：' + easel])
        app.otherTab([third, latest])
        view.click('删除片段：' + brush)
      },
      view => {
        expectList(view, paper)
        expect(view.statuses).toEqual(['已删除片段：' + target])
        view.click('撤销')
      },
      view => {
        expectList(view, paper, target)
        expect(view.statuses).toEqual(['已恢复片段：' + target])
        expect(view.hasUndo).toBe(false)
      },
    )
    expect(app.saved()).toEqual([third, latest])
    expect(app.setItem).toHaveBeenCalledTimes(3)
  })

  it('上移后查找只保留匹配项的标签，清除后可以按原标签下移', () => {
    const app = session([{ ...first, label: '画架' }, second, third])
    const stand = '画架（摆好画架）'
    app.open(
      click('上移片段：' + paper),
      view => {
        expectList(view, stand, paper, brush)
        view.change('查找片段', '画具')
      },
      view => {
        expectList(view, paper, brush)
        for (const target of [paper, brush]) {
          expect(view.disabled('上移片段：' + target)).toBe(true)
          expect(view.disabled('下移片段：' + target)).toBe(true)
        }
        view.click('清除查找')
      },
      view => {
        expectList(view, stand, paper, brush)
        expect(view.disabled('上移片段：' + paper)).toBe(false)
        expect(view.disabled('下移片段：' + paper)).toBe(false)
        view.click('下移片段：' + paper)
      },
      view => {
        expectList(view, stand, brush, paper)
        expect(view.disabled('下移片段：' + paper)).toBe(true)
      },
    )
    expect(app.setItem).toHaveBeenCalledTimes(2)
  })

  it('导入和撤回后重新载入，同一编号只改名称或只改正文都会刷新标签', () => {
    const app = session([first, second])
    const imported = [{ ...second, body: '收起画笔' }, third, { ...first, label: '画架' }]
    app.open(
      view => {
        expectList(view, easel, brush)
        app.otherTab(imported)
        app.reload()
      },
      view => {
        expectList(view, '画具（收起画笔）', paper, '画架（摆好画架）')
        view.click('编辑片段：画具（收起画笔）')
      },
      view => {
        expect(view.value('编辑片段名称：画具（收起画笔）')).toBe('画具')
        expect(view.value('编辑片段内容：画具（收起画笔）')).toBe('收起画笔')
        view.click('取消')
      },
      () => {
        app.otherTab([first, second])
        app.reload()
      },
      view => expectList(view, easel, brush),
    )
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('另一页改动在重新载入后显示，已打开的编辑框仍标识原片段', () => {
    const app = session([first, second])
    const latest = { ...second, label: '笔筒', body: '竖放画笔', updatedAt: 4 }
    app.open(
      editBrush,
      view => {
        app.otherTab([latest, first])
        view.change(bodyField, '擦干画笔')
      },
      view => {
        expect(view.rows).toEqual(['片段：' + easel, '片段：' + brush])
        app.reload()
      },
      view => {
        expect(view.rows).toEqual(['片段：笔筒（竖放画笔）', '片段：' + easel])
        expect(view.value(labelField)).toBe(second.label)
        expect(view.value(bodyField)).toBe('擦干画笔')
        view.click('取消')
      },
      view => expectList(view, '笔筒（竖放画笔）', easel),
    )
    expect(app.setItem).not.toHaveBeenCalled()
  })
})

describe('冲突时的片段标识', () => {
  it('保存时目标已删除，独立草稿保留原标签，剩余同名片段的操作仍指向自身', () => {
    const app = session([first, second])
    const originalTarget = labelField.slice('编辑片段名称：'.length)
    app.open(
      editBrush,
      view => view.change(labelField, '笔筒'),
      view => view.change(bodyField, '收起画笔'),
      view => {
        app.otherTab([first])
        view.click('保存')
      },
      view => {
        expect(view.alerts).toEqual(['这个片段已变化，请取消后重新编辑：' + originalTarget])
        expect(view.statuses).toEqual([])
        expectList(view, easel)
        expect(view.value(labelField)).toBe('笔筒')
        expect(view.value(bodyField)).toBe('收起画笔')
        expect(view.disabled('保存')).toBe(true)
        view.click('取消')
      },
      view => {
        expect(view.value(bodyField)).toBeUndefined()
        expectList(view, easel)
      },
    )
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('撤销修改时目标已变化或消失，列表显示最新内容，撤销条仍标识本次保存', () => {
    const app = session([first, second])
    const latest = { ...second, label: '画笔', body: '平放晾干', updatedAt: 4 }
    app.open(
      editBrush,
      view => view.change(bodyField, '擦干笔杆'),
      click('保存'),
      view => {
        expectList(view, easel, '画具（擦干笔杆）')
        app.otherTab([latest, first])
        view.click('撤销修改')
      },
      view => {
        expect(view.alerts).toEqual(['这个片段已变化，无法撤销：画具（擦干笔杆）'])
        expect(view.statuses).toEqual(['已修改片段：画具（擦干笔杆）'])
        expectList(view, '画笔（平放晾干）', easel)
        app.otherTab([first])
        view.click('撤销修改')
      },
      view => {
        expect(view.alerts).toEqual(['这个片段已变化，无法撤销：画具（擦干笔杆）'])
        expect(view.statuses).toEqual(['已修改片段：画具（擦干笔杆）'])
        expectList(view, easel)
      },
    )
    expect(app.setItem).toHaveBeenCalledOnce()
  })

  it('撤销删除遇到同编号或同正文时保留删除预览，列表缩短后重试按实际位置显示', () => {
    const app = session([first, second, third])
    app.open(
      click('删除片段：' + paper),
      view => {
        app.otherTab([{ ...third, body: '裁剪画纸' }])
        view.click('撤销')
      },
      view => {
        expect(view.alerts).toEqual(['已有相同片段，无法恢复：' + paper])
        expect(view.statuses).toEqual(['已删除片段：' + paper])
        expectList(view, '画具（裁剪画纸）')
        app.otherTab([{ ...second, label: '纸张', body: third.body }])
        view.click('撤销')
      },
      view => {
        expect(view.alerts).toEqual(['已有相同片段，无法恢复：' + paper])
        expect(view.statuses).toEqual(['已删除片段：' + paper])
        expectList(view, '纸张（铺平画纸）')
        app.otherTab([first])
        view.click('撤销')
      },
      view => {
        expect(view.alerts).toEqual([])
        expect(view.statuses).toEqual(['已恢复片段：' + paper])
        expectList(view, easel, paper)
      },
    )
    expect(app.saved()).toEqual([first, third])
    expect(app.setItem).toHaveBeenCalledTimes(2)
  })
})
