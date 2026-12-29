import { createElement, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { MAX_SNIPPETS } from '../domain/snippets'
import { SnippetManagerSheet } from './SnippetManagerSheet'
import { click, controls, session } from './SnippetManagerSheet.testUtils'

const first = { id: 'a', label: '花园', body: '整理花盆', createdAt: 1, updatedAt: 1 }
const second = { id: 'b', label: '花园', body: '浇水（早晨）\n  记录', createdAt: 2, updatedAt: 2 }
const target = '花园（浇水（早晨） 记录）'
const remove = click('删除片段：' + target)
const moveUp = click('上移片段：' + target)
const edit = click('编辑片段：' + target)

function interrupt(): never {
  throw new Error('操作中断')
}

describe('常用片段管理器失败提示', () => {
  it('另一页已删除目标时仍显示点击行的预览，区分同名片段并允许长提示换行', () => {
    const app = session([first, second])
    const html = app.open(
      view => {
        app.otherTab([first])
        remove(view)
      },
      view => {
        expect(view.alerts).toEqual(['片段已不存在：' + target])
        expect(view.rows).toEqual(['片段：花园（整理花盆）'])
      },
    )
    const classes = html.match(/<p role="alert" class="([^"]*)"/)?.[1]?.split(' ')
    expect(classes).toEqual(expect.arrayContaining(['min-w-0', '[overflow-wrap:anywhere]']))
  })

  it('删除失败后另一页改名并更新正文，刷新列表不改变原提示', () => {
    const app = session([second])
    const latest = { ...second, label: '花坛', body: '修剪\n枝叶', updatedAt: 3 }
    app.failOnce('写入')
    app.open(
      remove,
      view => {
        expect(view.alerts).toEqual(['保存失败，请检查设备存储：' + target])
        app.otherTab([latest])
        app.reload()
      },
      view => {
        expect(view.rows).toEqual(['片段：花坛（修剪 枝叶）'])
        expect(view.alerts).toEqual(['保存失败，请检查设备存储：' + target])
      },
    )
  })

  it('上移读取失败时显示所选片段，重试成功后清除提示', () => {
    const app = session([first, second])
    app.open(
      view => {
        app.failOnce('读取')
        moveUp(view)
      },
      view => {
        expect(view.alerts).toEqual(['读取常用片段失败，请检查本地数据：' + target])
        moveUp(view)
      },
      view => {
        expect(view.alerts).toEqual([])
        expect(view.statuses).toEqual(['已调整顺序'])
        expect(view.rows).toEqual(['片段：' + target, '片段：花园（整理花盆）'])
      },
    )
  })

  it('下移写入失败时保留被移动行名称中的括号并附上正文预览', () => {
    const moving = { ...first, label: '花园（南区）', body: '移栽\n  花苗' }
    const app = session([moving, second])
    app.failOnce('写入')
    app.open(
      click('下移片段：花园（南区）（移栽 花苗）'),
      view => {
        expect(view.alerts).toEqual(['保存失败，请检查设备存储：花园（南区）（移栽 花苗）'])
        expect(view.rows).toEqual(['片段：花园（南区）（移栽 花苗）', '片段：' + target])
      },
    )
  })

  it.each([
    { failure: '写入失败', reason: '保存失败，请检查设备存储' },
    { failure: '回调抛出异常', reason: '恢复失败，请重试' },
  ])('撤销修改$failure，提示和撤销条都显示修改后的名称和正文', ({ failure, reason }) => {
    const app = session([second])
    app.open(
      edit,
      view => view.change('编辑片段名称：' + target, '花园（春季）'),
      view => view.change('编辑片段内容：' + target, '育苗\n  移栽'),
      click('保存'),
      view => {
        if (failure === '写入失败') app.failOnce('写入')
        else app.onUndoEdit.mockImplementationOnce(interrupt)
        view.click('撤销修改')
      },
      view => {
        expect(view.alerts).toEqual([reason + '：花园（春季）（育苗 移栽）'])
        expect(view.statuses).toEqual(['已修改片段：花园（春季）（育苗 移栽）'])
        expect(view.hasEditUndo).toBe(true)
      },
    )
  })

  it.each([
    { situation: '编号已被占用', items: [second], reason: '已有相同片段，无法恢复' },
    {
      situation: '片段已满',
      items: Array.from({ length: MAX_SNIPPETS }, (_, index) => ({
        ...first, id: String(index), label: '花圃', body: '观察花苗' + index,
      })),
      reason: `最多保存 ${MAX_SNIPPETS} 个片段，无法恢复`,
    },
  ])('恢复时$situation，提示和撤销条都显示实际删除的版本', ({ items, reason }) => {
    const app = session([second])
    const latest = { ...second, label: '花圃', body: '松土\n播种', updatedAt: 3 }
    app.open(
      view => {
        app.otherTab([latest])
        remove(view)
      },
      view => {
        expect(app.saved()).toEqual([])
        expect(view.statuses).toEqual(['已删除片段：花圃（松土 播种）'])
        app.otherTab(items)
        view.click('撤销')
      },
      view => {
        expect(app.onRestore).toHaveBeenCalledWith({ snippet: latest, index: 0 })
        expect(view.alerts).toEqual([reason + '：花圃（松土 播种）'])
        expect(view.statuses).toEqual(['已删除片段：花圃（松土 播种）'])
        expect(view.hasUndo).toBe(true)
      },
    )
  })

  it.each([
    { action: '删除', reason: '删除失败，请重试' },
    { action: '上移', reason: '调整顺序失败，请重试' },
  ])('$action 回调抛出异常时显示点击行的预览', ({ action, reason }) => {
    function Probe() {
      const [clicked, setClicked] = useState(false)
      const dialog = SnippetManagerSheet({
        snippets: [first, second], onClose: interrupt, onAdd: interrupt, onUpdate: interrupt,
        onDelete: interrupt, onMove: interrupt, onRestore: interrupt,
      })
      const view = controls(dialog)
      if (!clicked) {
        view.click(action + '片段：' + target)
        setClicked(true)
      } else {
        expect(view.alerts).toEqual([reason + '：' + target])
      }
      return dialog
    }
    renderToStaticMarkup(createElement(Probe))
  })

  it('恢复回调抛出异常时显示已删除的片段并保留撤销条', () => {
    const app = session([second])
    app.open(
      remove,
      view => {
        app.onRestore.mockImplementationOnce(interrupt)
        view.click('撤销')
      },
      view => {
        expect(view.alerts).toEqual(['恢复失败，请重试：' + target])
        expect(view.statuses).toEqual(['已删除片段：' + target])
        expect(view.hasUndo).toBe(true)
      },
    )
  })

  it('编辑保存失败显示打开编辑时的片段预览', () => {
    const app = session([second])
    app.open(
      edit,
      view => view.change('编辑片段内容：' + target, '修剪枝叶'),
      view => {
        app.failOnce('写入')
        view.click('保存')
      },
      view => expect(view.alerts).toEqual(['保存失败，请检查设备存储：' + target]),
    )
  })

  it('删除另一行失败后保存遇到冲突，删除重试成功后仍显示冲突片段的原预览', () => {
    const app = session([first, second])
    const removeFirst = click('删除片段：花园（整理花盆）')
    const conflict = '这个片段已变化，请取消后重新编辑：' + target
    app.open(
      edit,
      view => view.change('编辑片段内容：' + target, '修剪枝叶'),
      view => {
        app.failOnce('写入')
        removeFirst(view)
      },
      view => {
        expect(view.alerts).toEqual(['保存失败，请检查设备存储：花园（整理花盆）'])
        app.otherTab([first, { ...second, body: '整理花架', updatedAt: 3 }])
        view.click('保存')
      },
      view => {
        expect(view.alerts).toEqual([conflict])
        expect(view.disabled('保存')).toBe(true)
        removeFirst(view)
      },
      view => {
        expect(view.statuses).toEqual(['已删除片段：花园（整理花盆）'])
        expect(view.alerts).toEqual([conflict])
      },
    )
  })

  it('上移失败后提交空白草稿，提示指向新增片段且不保存空片段', () => {
    const app = session([first, second])
    app.failOnce('写入')
    app.open(
      moveUp,
      view => {
        expect(view.alerts).toEqual(['保存失败，请检查设备存储：' + target])
        view.change('片段内容', '  \n  ')
      },
      view => view.submit(),
      view => expect(view.alerts).toEqual(['片段内容不能为空：新增片段']),
    )
    expect(app.saved()).toEqual([first, second])
  })
})
