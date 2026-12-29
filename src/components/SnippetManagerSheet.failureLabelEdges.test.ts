import { describe, expect, it } from 'vitest'
import { MAX_SNIPPETS, MAX_SNIPPET_BODY_LENGTH } from '../domain/snippets'
import { click, session, type Step } from './SnippetManagerSheet.testUtils'

const boat = { id: 'a', label: '纸艺', body: '折纸船\n  装船帆', createdAt: 1, updatedAt: 1 }
const strip = { id: 'b', label: '纸艺', body: '裁纸条', createdAt: 2, updatedAt: 2 }
const latest = { ...boat, label: '折纸', body: '折纸鹤', updatedAt: 3 }
const boatTarget = '纸艺（折纸船 装船帆）'
const stripTarget = '纸艺（裁纸条）'
const editBoat = click('编辑片段：' + boatTarget)
const editBody = '编辑片段内容：' + boatTarget
const conflict = '这个片段已变化，请取消后重新编辑：' + boatTarget
const change = (field: string, value: string): Step => view => view.change(field, value)

describe('常用片段管理器失败提示的边界', () => {
  it('片段已满时用提交的首行和正文预览，继续输入不改变提示', () => {
    const items = Array.from({ length: MAX_SNIPPETS }, (_, index) => ({
      ...boat, id: String(index), body: '折纸图样' + index,
    }))
    const app = session(items)
    const alert = `最多保存 ${MAX_SNIPPETS} 个片段：折纸盒（折纸盒 装盒盖）`
    app.open(
      change('片段内容', '折纸盒\n  装盒盖'),
      view => view.submit(),
      view => {
        expect(view.alerts).toEqual([alert])
        view.change('片段内容', '折纸花')
      },
      view => expect(view.alerts).toEqual([alert]),
    )
    expect(app.saved()).toEqual(items)
  })

  it('正文超长时截短名称和预览，括号和特殊字符按原文显示并允许换行', () => {
    const label = '纸艺（<舟> & 帆）' + '纸'.repeat(50)
    const body = '折纸（<船> & 桨）' + '舟'.repeat(MAX_SNIPPET_BODY_LENGTH)
    const target = label.slice(0, 47) + '…（' + body.slice(0, 39) + '…）'
    const html = session([]).open(
      change('片段名称', label), change('片段内容', body),
      view => view.submit(),
      view => {
        expect(view.alerts).toEqual([`片段内容不能超过 ${MAX_SNIPPET_BODY_LENGTH} 字：${target}`])
        expect(view.value('片段内容')).toBe(body)
      },
    )
    const alert = html.match(/<p role="alert"[^>]*>[^<]*<\/p>/)?.[0]
    expect(alert).toContain('纸艺（&lt;舟&gt; &amp; 帆）')
    expect(alert).toContain('折纸（&lt;船&gt; &amp; 桨）')
    expect(alert).toContain('min-w-0')
    expect(alert).toContain('[overflow-wrap:anywhere]')
  })

  it('查找时禁用排序，删除失败后切换匹配行仍显示被点击的同名片段', () => {
    const app = session([boat, strip])
    const alert = '保存失败，请检查设备存储：' + stripTarget
    app.open(
      change('查找片段', '纸艺'),
      view => {
        expect(view.disabled('下移片段：' + boatTarget)).toBe(true)
        expect(view.disabled('上移片段：' + stripTarget)).toBe(true)
        view.change('查找片段', '裁纸条')
      },
      view => {
        expect(view.rows).toEqual(['片段：' + stripTarget])
        app.failOnce('写入')
        view.click('删除片段：' + stripTarget)
      },
      view => {
        expect(view.alerts).toEqual([alert])
        view.change('查找片段', '折纸船')
      },
      view => {
        expect(view.rows).toEqual(['片段：' + boatTarget])
        expect(view.alerts).toEqual([alert])
        view.click('清除查找')
      },
      click('上移片段：' + stripTarget),
      view => expect(view.alerts).toEqual([]),
    )
  })

  it('另一页改动后不再匹配查找，保留的草稿和冲突提示仍指向打开时的片段', () => {
    const app = session([boat, strip])
    app.open(
      change('查找片段', '纸船'), editBoat, change(editBody, '折纸桥'),
      () => {
        app.otherTab([latest, strip])
        app.reload()
      },
      view => {
        expect(view.rows).toEqual([])
        expect(view.text).toContain('没有匹配的片段')
        expect(view.value(editBody)).toBe('折纸桥')
        view.click('保存')
      },
      view => {
        expect(view.alerts).toEqual([conflict])
        expect(view.disabled('保存')).toBe(true)
        view.click('清除查找')
      },
      view => {
        expect(view.rows).toEqual(['片段：折纸（折纸鹤）', '片段：' + stripTarget])
        expect(view.alerts).toEqual([conflict])
        expect(view.value(editBody)).toBe('折纸桥')
      },
    )
  })

  it('导入后保留原删除失败提示，撤回导入后保留导入片段的编辑失败提示和草稿', () => {
    const app = session([strip])
    // 用导入和撤回后的列表模拟管理器重新载入。
    app.failOnce('写入')
    app.open(
      click('删除片段：' + stripTarget),
      view => {
        expect(view.alerts).toEqual(['保存失败，请检查设备存储：' + stripTarget])
        app.otherTab([strip, boat])
        app.reload()
      },
      view => {
        expect(view.rows).toEqual(['片段：' + stripTarget, '片段：' + boatTarget])
        expect(view.alerts).toEqual(['保存失败，请检查设备存储：' + stripTarget])
        editBoat(view)
      },
      change(editBody, '折纸桥'),
      view => {
        expect(view.alerts).toEqual([])
        app.failOnce('写入')
        view.click('保存')
      },
      view => {
        expect(view.alerts).toEqual(['保存失败，请检查设备存储：' + boatTarget])
        app.otherTab([strip])
        app.reload()
      },
      view => {
        expect(view.rows).toEqual(['片段：' + stripTarget])
        expect(view.alerts).toEqual(['保存失败，请检查设备存储：' + boatTarget])
        expect(view.value(editBody)).toBe('折纸桥')
        view.click('保存')
      },
      view => expect(view.alerts).toEqual([conflict]),
    )
    expect(app.saved()).toEqual([strip])
  })

  it('确认替换期间来源被删除，提示指向原来源并保留两份草稿', () => {
    const app = session([boat, strip])
    app.open(
      change('片段内容', '折纸盒'), editBoat, change(editBody, '折纸桥'),
      click('复制为新片段'),
      view => {
        expect(view.statuses).toEqual(['替换新增片段中的内容？'])
        app.otherTab([strip])
        app.reload()
      },
      click('替换'),
      view => {
        expect(view.alerts).toEqual(['片段已不存在：' + boatTarget])
        expect(view.statuses).toEqual([])
        expect(view.value('片段内容')).toBe('折纸盒')
        expect(view.value(editBody)).toBe('折纸桥')
      },
    )
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('冲突期间删除另一行失败先提示该行，重试成功后恢复原冲突，取消后清除', () => {
    const app = session([boat, strip])
    const removeStrip = click('删除片段：' + stripTarget)
    app.open(
      editBoat, change(editBody, '折纸桥'),
      view => {
        app.otherTab([latest, strip])
        view.click('保存')
      },
      view => {
        expect(view.alerts).toEqual([conflict])
        expect(view.disabled('编辑片段：' + stripTarget)).toBe(true)
        app.failOnce('写入')
        removeStrip(view)
      },
      view => {
        expect(view.alerts).toEqual(['保存失败，请检查设备存储：' + stripTarget])
        expect(view.disabled('保存')).toBe(true)
        removeStrip(view)
      },
      view => {
        expect(view.alerts).toEqual([conflict])
        expect(view.statuses).toEqual(['已删除片段：' + stripTarget])
        expect(view.value(editBody)).toBe('折纸桥')
        view.click('取消')
      },
      view => {
        expect(view.alerts).toEqual([])
        expect(view.hasUndo).toBe(true)
        expect(view.buttonLabels).toContain('编辑片段：折纸（折纸鹤）')
      },
    )
  })

  it('撤销修改遇到跨页冲突，再次载入后提示和撤销条仍用修改后的快照', () => {
    const app = session([boat])
    const status = '已修改片段：纸船（装彩帆）'
    const alert = '这个片段已变化，无法撤销：纸船（装彩帆）'
    app.open(
      editBoat, change('编辑片段名称：' + boatTarget, '纸船'), change(editBody, '装彩帆'),
      click('保存'),
      view => {
        expect(view.statuses).toEqual([status])
        app.otherTab([latest])
        view.click('撤销修改')
      },
      view => {
        expect(view.alerts).toEqual([alert])
        expect(view.statuses).toEqual([status])
        app.otherTab([{ ...latest, body: '折纸星', updatedAt: 4 }])
        app.reload()
      },
      view => {
        expect(view.rows).toEqual(['片段：折纸（折纸星）'])
        expect(view.alerts).toEqual([alert])
        expect(view.statuses).toEqual([status])
        expect(view.hasEditUndo).toBe(true)
      },
    )
  })

  it('撤销删除写入失败时保留撤销条，重试成功后清除失败提示和撤销条', () => {
    const app = session([boat, strip])
    app.open(
      click('删除片段：' + boatTarget),
      view => {
        app.failOnce('写入')
        view.click('撤销')
      },
      view => {
        expect(view.alerts).toEqual(['保存失败，请检查设备存储：' + boatTarget])
        expect(view.statuses).toEqual(['已删除片段：' + boatTarget])
        expect(view.hasUndo).toBe(true)
        view.click('撤销')
      },
      view => {
        expect(view.alerts).toEqual([])
        expect(view.statuses).toEqual(['已恢复片段：' + boatTarget])
        expect(view.hasUndo).toBe(false)
      },
    )
    expect(app.saved()).toEqual([boat, strip])
  })
})
