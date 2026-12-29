import { createElement, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { SnippetManagerSheet } from './SnippetManagerSheet'
import { click, controls, session, type Step } from './SnippetManagerSheet.testUtils'

const original = { id: 'a', label: '画室', body: '整理画纸\n  清洗画笔', createdAt: 1, updatedAt: 1 }
const other = { id: 'b', label: '展台', body: '摆放画框', createdAt: 2, updatedAt: 2 }
const target = '画室（整理画纸 清洗画笔）'
const editLabel = '编辑片段名称：' + target
const editBody = '编辑片段内容：' + target
const edit = click('编辑片段：' + target)
const change = (field: string, value: string): Step => view => view.change(field, value)

describe('编辑保存和复制失败提示', () => {
  it.each([
    { reason: '写入失败', body: '收起颜料', error: '保存失败，请检查设备存储' },
    { reason: '正文重复', body: other.body, error: '已有相同内容的片段' },
    { reason: '正文为空', body: '', error: '片段内容不能为空' },
  ])('保存时$reason，提示指向原片段并保留编辑草稿', ({ reason, body, error }) => {
    const app = session([original, other])
    app.open(
      edit, change(editLabel, '画架'), change(editBody, body),
      view => {
        if (reason === '写入失败') app.failOnce('写入')
        view.click('保存')
      },
      view => {
        expect(view.alerts).toEqual([error + '：' + target])
        expect(view.value(editLabel)).toBe('画架')
        expect(view.value(editBody)).toBe(body)
        expect(view.disabled('保存')).toBeFalsy()
      },
    )
    expect(app.saved()).toEqual([original, other])
  })

  it.each([
    { reason: '来源已删除', error: '片段已不存在' },
    { reason: '读取失败', error: '读取常用片段失败，请检查本地数据' },
  ])('复制时$reason，提示指向打开编辑时的来源并保留两份草稿', ({ reason, error }) => {
    const app = session([original, other])
    app.open(
      change('片段内容', '摆好花瓶'), edit, change(editBody, '收起画纸'),
      view => {
        if (reason === '来源已删除') app.otherTab([other])
        else app.failOnce('读取')
        view.click('复制为新片段')
      },
      view => {
        expect(view.alerts).toEqual([error + '：' + target])
        expect(view.value(editBody)).toBe('收起画纸')
        expect(view.value('片段内容')).toBe('摆好花瓶')
      },
    )
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('确认替换期间刷新了来源，替换读取失败仍指向打开编辑时的版本并保留两份草稿', () => {
    const app = session([original])
    app.open(
      edit, change(editLabel, '画架'), change(editBody, '收起画纸'),
      change('片段名称', '布展'), change('片段内容', '挂画'),
      click('复制为新片段'),
      view => {
        expect(view.statuses).toEqual(['替换新增片段中的内容？'])
        app.otherTab([{ ...original, label: '画廊', body: '调换展品', updatedAt: 2 }])
        app.reload()
      },
      view => {
        expect(view.rows).toEqual(['片段：画廊（调换展品）'])
        app.failOnce('读取')
        view.click('替换')
      },
      view => {
        expect(view.alerts).toEqual(['读取常用片段失败，请检查本地数据：' + target])
        expect(view.statuses).toEqual([])
        expect(view.value(editLabel)).toBe('画架')
        expect(view.value(editBody)).toBe('收起画纸')
        expect(view.value('片段名称')).toBe('布展')
        expect(view.value('片段内容')).toBe('挂画')
      },
    )
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('冲突后另一页再次修改并刷新列表，提示仍保留原名称和正文中的特殊字符', () => {
    const source = { ...original, label: '画室（东）', body: '画纸（厚）\n  <花瓶> & "画框"' }
    const sourceTarget = '画室（东）（画纸（厚） <花瓶> & "画框"）'
    const conflict = '这个片段已变化，请取消后重新编辑：' + sourceTarget
    const app = session([source])
    const html = app.open(
      click('编辑片段：' + sourceTarget),
      change('编辑片段内容：' + sourceTarget, '整理画具'),
      view => {
        app.otherTab([{ ...source, label: '画廊', body: '布置展厅', updatedAt: 2 }])
        view.click('保存')
      },
      view => {
        expect(view.rows).toEqual(['片段：画廊（布置展厅）'])
        expect(view.alerts).toEqual([conflict])
        app.otherTab([{ ...source, label: '展台', body: '摆放展品', updatedAt: 3 }])
        app.reload()
      },
      view => {
        expect(view.rows).toEqual(['片段：展台（摆放展品）'])
        expect(view.alerts).toEqual([conflict])
        expect(view.value('编辑片段内容：' + sourceTarget)).toBe('整理画具')
      },
    )
    const alertTag = html.match(/<p\b[^>]*role="alert"[^>]*>/)?.[0]
    expect(alertTag).toContain('min-w-0')
    expect(alertTag).toContain('[overflow-wrap:anywhere]')
  })

  it('取消冲突后清除提示，重新编辑保存失败时使用新打开的快照', () => {
    const app = session([original])
    const latest = { ...original, label: '版画', body: '调墨\n拓印', updatedAt: 2 }
    const latestTarget = '版画（调墨 拓印）'
    app.open(
      edit, change(editBody, '整理画架'),
      view => {
        app.otherTab([latest])
        view.click('保存')
      },
      view => {
        expect(view.alerts).toEqual(['这个片段已变化，请取消后重新编辑：' + target])
        view.click('取消')
      },
      view => {
        expect(view.alerts).toEqual([])
        view.click('编辑片段：' + latestTarget)
      },
      change('编辑片段内容：' + latestTarget, ''),
      click('保存'),
      view => expect(view.alerts).toEqual(['片段内容不能为空：' + latestTarget]),
    )
    expect(app.saved()).toEqual([latest])
  })

  it.each([
    { action: '改名并修改正文', latest: [{ ...original, label: '画展', body: '布置展厅', updatedAt: 3 }] },
    { action: '删除片段', latest: [] },
  ])('另一页$action 后，保存冲突和新增成功后保留的冲突都指向原快照', ({ latest }) => {
    const app = session([original])
    const conflict = '这个片段已变化，请取消后重新编辑：' + target
    app.open(
      edit, change(editLabel, '画架'), change(editBody, '收起颜料'),
      view => {
        app.otherTab(latest)
        view.click('保存')
      },
      view => {
        expect(view.alerts).toEqual([conflict])
        expect(view.disabled('保存')).toBe(true)
        view.change('片段内容', '摆好花瓶')
      },
      view => view.submit(),
      view => {
        expect(view.statuses).toEqual(['已添加片段'])
        expect(view.alerts).toEqual([conflict])
        expect(view.value(editLabel)).toBe('画架')
        expect(view.value(editBody)).toBe('收起颜料')
        expect(view.disabled('保存')).toBe(true)
      },
    )
  })
})

describe('新增失败提示', () => {
  it.each([
    {
      reason: '名称留空', label: '', body: '摊开画纸\n  调好颜料',
      target: '摊开画纸（摊开画纸 调好颜料）',
    },
    {
      reason: '名称全是空白', label: ' \t　 ', body: '清点画框\n挂好画作',
      target: '清点画框（清点画框 挂好画作）',
    },
    {
      reason: '名称和正文含括号', label: '展台（西）', body: '木框（小）\n纸张 & 画布',
      target: '展台（西）（木框（小） 纸张 & 画布）',
    },
  ])('$reason 时，重复提示使用提交时的草稿名称和预览，继续输入后保持不变', ({ label, body, target }) => {
    const app = session([{ ...original, body }])
    const alert = '已有相同内容的片段：' + target
    app.open(
      change('片段名称', label), change('片段内容', body),
      view => view.submit(),
      view => {
        expect(view.alerts).toEqual([alert])
        expect(view.value('片段名称')).toBe(label)
        view.change('片段名称', '画廊')
      },
      change('片段内容', '摆放花瓶'),
      view => expect(view.alerts).toEqual([alert]),
    )
  })

  it('正文只有空白时只显示去掉首尾空白的名称', () => {
    const app = session([])
    app.open(
      change('片段名称', '  画册  '), change('片段内容', ' \n　 '),
      view => view.submit(),
      view => expect(view.alerts).toEqual(['片段内容不能为空：画册']),
    )
  })

  it('写入失败提示里的长名称与重试成功后保存的截断名称一致', () => {
    const app = session([])
    const label = '山水画册'.repeat(16)
    let alerts: string[] = []
    app.open(
      change('片段名称', label), change('片段内容', '装订画页'),
      view => {
        app.failOnce('写入')
        view.submit()
      },
      view => {
        alerts = view.alerts
        expect(view.value('片段名称')).toBe(label)
        view.submit()
      },
      view => {
        expect(view.alerts).toEqual([])
        expect(view.statuses).toEqual(['已添加片段'])
      },
    )
    const [saved] = app.saved()
    expect(saved?.label).toMatch(/…$/)
    expect(alerts).toEqual(['保存失败，请检查设备存储：' + saved?.label + '（装订画页）'])
  })

  it.each([
    { reason: '正文为空', body: '', alert: '片段内容不能为空：布展' },
    { reason: '正文重复', body: other.body, alert: '已有相同内容的片段：布展（摆放画框）' },
    { reason: '写入失败', body: '布置展厅\n  挂画', alert: '保存失败，请检查设备存储：布展（布置展厅 挂画）' },
  ])('新增时$reason，提示指向提交的草稿并保留输入', ({ reason, body, alert }) => {
    const app = session([other])
    app.open(
      change('片段名称', '布展'), change('片段内容', body),
      view => {
        if (reason === '写入失败') app.failOnce('写入')
        view.submit()
      },
      view => {
        expect(view.alerts).toEqual([alert])
        expect(view.value('片段名称')).toBe('布展')
        expect(view.value('片段内容')).toBe(body)
      },
    )
    expect(app.saved()).toEqual([other])
  })
})

it('保存、复制和新增回调依次抛错时，提示跟随操作对象并保留两份草稿', () => {
  function interrupt(): never {
    throw new Error('操作中断')
  }

  const steps: Step[] = [
    edit, change(editBody, '收起画纸'),
    change('片段名称', '布展'), change('片段内容', '挂画'),
    click('保存'),
    view => {
      expect(view.alerts).toEqual(['保存失败，请重试：' + target])
      view.click('复制为新片段')
    },
    view => {
      expect(view.alerts).toEqual(['读取常用片段失败，请检查本地数据：' + target])
      view.submit()
    },
    view => {
      expect(view.alerts).toEqual(['保存失败，请重试：布展（挂画）'])
      expect(view.value(editBody)).toBe('收起画纸')
      expect(view.value('片段名称')).toBe('布展')
      expect(view.value('片段内容')).toBe('挂画')
    },
  ]

  function Probe() {
    const [index, setIndex] = useState(0)
    const dialog = SnippetManagerSheet({
      snippets: [original], onClose: interrupt, readCopyDraft: interrupt,
      onAdd: interrupt, onUpdate: interrupt, onDelete: interrupt, onRestore: interrupt, onMove: interrupt,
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
