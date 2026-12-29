import { describe, expect, it } from 'vitest'
import { snippetBodyPreview, snippetPreviewText } from '../domain/snippets'
import { click, session, type Step } from './SnippetManagerSheet.testUtils'

const a = { id: 'a', label: '计划', body: '列步骤\n  确认', createdAt: 1, updatedAt: 2 }
const b = { id: 'b', label: '清单', body: '检查材料', createdAt: 3, updatedAt: 4 }
const label = '编辑片段名称：计划（列步骤 确认）'
const body = '编辑片段内容：计划（列步骤 确认）'
const updatedLabelField = '编辑片段名称：计划（第一步 第二步）'
const updatedBodyField = '编辑片段内容：计划（第一步 第二步）'
const query = ' 计划 '
const conflict = '这个片段已变化，请取消后重新编辑：计划（列步骤 确认）'
const changedBody = '第一步\n\n  第二步'
const change = (field: string, value: string): Step => view => view.change(field, value)
const search = change('查找片段', query)
const edit = click('编辑片段：计划（列步骤 确认）')
const editChanged = click('编辑片段：计划（第一步 第二步）')
const save = click('保存')
const cancel = click('取消')
const undo = click('撤销修改')
const modify = [edit, change(body, changedBody), save]

describe('管理器保存和撤销修改', () => {
  it('保存后移出查找结果，提示用新名称，撤销后读屏提示成功并恢复匹配', () => {
    const app = session([a, b])
    expect(app.open()).toContain('<p role="status" class="sr-only"></p>')
    const html = app.open(
      search, edit, change(label, ' 复查 '), change(body, changedBody), save,
      view => {
        expect(view.query).toBe(query)
        expect(view.rows).toEqual([])
        expect(view.text).toContain('没有匹配的片段')
        expect(view.statuses).toEqual(['已修改片段：复查（第一步 第二步）'])
        expect(app.saved()).toEqual([{ ...a, label: '复查', body: changedBody, updatedAt: expect.any(Number) }, b])
        undo(view)
      },
      view => {
        expect(view.query).toBe(query)
        expect(view.rows).toEqual(['片段：计划（列步骤 确认）'])
        expect(view.statuses).toEqual(['已撤销修改：计划（列步骤 确认）'])
        expect(view.hasEditUndo).toBe(false)
        expect(view.hasUndo).toBe(false)
      },
    )
    expect(html).toMatch(/<p role="status"[^>]*>已撤销修改：计划（列步骤 确认）<\/p>/)
    expect(app.saved()).toEqual([{ ...a, updatedAt: expect.any(Number) }, b])
  })

  it.each([
    { action: '取消', content: '放弃这次编辑' },
    { action: '保存', content: changedBody + '\n' },
  ])('已有修改撤销时，$action 后不写入、不替换撤销', ({ action, content }) => {
    const app = session([a])
    app.open(
      ...modify, editChanged, change(updatedLabelField, ' 计划 '), change(updatedBodyField, content), click(action),
      view => {
        expect(view.value(updatedBodyField)).toBeUndefined()
        expect(view.statuses).toEqual(['已修改片段：计划（第一步 第二步）'])
        expect(app.setItem).toHaveBeenCalledOnce()
        undo(view)
      },
    )
    expect(app.saved()[0]?.body).toBe(a.body)
    expect(app.setItem).toHaveBeenCalledTimes(2)
  })

  it('复制保存版本为新片段时保留未保存编辑和修改撤销，撤销后两份草稿仍在', () => {
    const app = session([a, b])
    app.open(
      ...modify, editChanged, change(updatedBodyField, '未保存的改动'), click('复制为新片段'),
      view => {
        expect(view.statuses).toEqual(['已修改片段：计划（第一步 第二步）'])
        expect(view.value(updatedBodyField)).toBe('未保存的改动')
        expect(view.value('片段内容')).toBe(changedBody)
        expect(app.setItem).toHaveBeenCalledOnce()
        undo(view)
      },
      view => {
        expect(view.value(updatedBodyField)).toBe('未保存的改动')
        expect(view.value('片段名称')).toBe('计划（副本）')
        expect(view.value('片段内容')).toBe(changedBody)
        expect(view.hasEditUndo).toBe(false)
      },
    )
    expect(app.saved()).toEqual([{ ...a, updatedAt: expect.any(Number) }, b])
  })
})

describe('保存冲突', () => {
  it.each([
    { reason: '改名后不匹配', latest: [{ ...a, label: '改名' }, b], hidden: true },
    { reason: '正文变化', latest: [{ ...a, body: '其他内容' }, b], hidden: false },
    { reason: '仅创建时间变化', latest: [{ ...a, createdAt: 0 }, b], hidden: false },
    { reason: '仅更新时间变化', latest: [{ ...a, updatedAt: 8 }, b], hidden: false },
    { reason: '删除目标', latest: [b], hidden: true },
    { reason: '删除最后一条', latest: [], hidden: true },
  ])('另一页$reason 后保留查找和编辑草稿，取消不写入', ({ latest, hidden }) => {
    const app = session(latest.length ? [a, b] : [a])
    app.open(
      search, edit, change(label, '待保存'), change(body, changedBody),
      view => {
        app.otherTab(latest)
        save(view)
      },
      view => {
        expect(view.alerts).toEqual([conflict])
        expect(view.statuses).toEqual([])
        expect(view.query).toBe(query)
        const visible = hidden ? [] : latest.filter(item => item.id === a.id)
        expect(view.rows).toHaveLength(hidden ? 0 : 1)
        expect(view.rows).toEqual(visible.map(item =>
          `片段：${snippetPreviewText(item.label, snippetBodyPreview(item.body))}`,
        ))
        expect(view.value(label)).toBe('待保存')
        expect(view.value(body)).toBe(changedBody)
        expect(view.disabled('保存')).toBe(true)
        cancel(view)
      },
      view => {
        expect(view.alerts).toEqual([])
        expect(view.query).toBe(query)
        expect(view.value(body)).toBeUndefined()
      },
    )
    expect(app.saved()).toEqual(latest)
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('草稿未变也要检查冲突，保留删除撤销，取消后能按最新快照重新编辑', () => {
    const app = session([a, b])
    const latest = { ...a, label: '新计划', body: '另一页已改', updatedAt: 12 }
    app.open(
      click('删除片段：清单（检查材料）'), search, edit,
      view => {
        app.otherTab([latest])
        save(view)
      },
      view => {
        expect(view.alerts).toEqual([conflict])
        expect(view.statuses).toEqual(['已删除片段：清单（检查材料）'])
        expect(view.value(body)).toBe(a.body)
        expect(app.setItem).toHaveBeenCalledOnce()
        cancel(view)
      },
      click('编辑片段：新计划（另一页已改）'),
      view => {
        expect(view.value('编辑片段内容：新计划（另一页已改）')).toBe(latest.body)
        view.change('编辑片段名称：新计划（另一页已改）', '再改计划')
      },
      save,
      view => {
        expect(view.query).toBe(query)
        expect(view.statuses).toEqual(['已修改片段：再改计划（另一页已改）'])
        undo(view)
      },
    )
    expect(app.saved()).toEqual([{ ...latest, updatedAt: expect.any(Number) }])
  })
})

describe('只撤销最近一次成功的修改或删除', () => {
  it('连续修改只恢复到上一次，旧回调和渲染前重复点击均无效', () => {
    const app = session([a])
    let oldUndo!: () => void
    app.open(
      ...modify,
      view => {
        oldUndo = () => undo(view)
        editChanged(view)
      },
      change(updatedLabelField, '新计划'), save,
      view => {
        expect(view.statuses).toEqual(['已修改片段：新计划（第一步 第二步）'])
        oldUndo()
        expect(app.onUndoEdit).not.toHaveBeenCalled()
        undo(view)
        undo(view)
      },
      view => {
        expect(view.statuses).toEqual(['已撤销修改：计划（第一步 第二步）'])
        expect(view.hasEditUndo).toBe(false)
      },
    )
    expect(app.onUndoEdit).toHaveBeenCalledOnce()
    expect(app.setItem).toHaveBeenCalledTimes(3)
    expect(app.saved()).toEqual([{ ...a, body: changedBody, updatedAt: expect.any(Number) }])
  })

  it('修改和删除相互替换，同一轮渲染留下的旧按钮无法再提交', () => {
    const app = session([a, b])
    let restore!: () => void
    app.open(
      ...modify,
      view => {
        view.click('删除片段：清单（检查材料）')
        undo(view)
        expect(app.onUndoEdit).not.toHaveBeenCalled()
      },
      view => {
        expect(view.statuses).toEqual(['已删除片段：清单（检查材料）'])
        expect(view.hasEditUndo).toBe(false)
        restore = () => view.click('撤销')
        editChanged(view)
      },
      change(updatedBodyField, '下一次修改'),
      view => {
        save(view)
        restore()
        expect(app.onRestore).not.toHaveBeenCalled()
      },
      view => {
        expect(view.hasUndo).toBe(false)
        expect(view.statuses).toEqual(['已修改片段：计划（下一次修改）'])
        undo(view)
      },
    )
    expect(app.saved()).toEqual([{ ...a, body: changedBody, updatedAt: expect.any(Number) }])
  })

  it('后续删除写入失败、保存正文重复和取消编辑都保留修改撤销', () => {
    const app = session([a, b])
    app.open(
      ...modify,
      view => {
        app.failOnce('写入')
        view.click('删除片段：清单（检查材料）')
      },
      view => {
        expect(view.alerts).toEqual(['保存失败，请检查设备存储：清单（检查材料）'])
        expect(view.statuses).toEqual(['已修改片段：计划（第一步 第二步）'])
        editChanged(view)
      },
      change(updatedBodyField, b.body), save,
      view => {
        expect(view.alerts).toEqual(['已有相同内容的片段：计划（第一步 第二步）'])
        expect(view.value(updatedBodyField)).toBe(b.body)
        expect(view.statuses).toEqual(['已修改片段：计划（第一步 第二步）'])
        cancel(view)
      },
      undo,
    )
    expect(app.saved()).toEqual([{ ...a, updatedAt: expect.any(Number) }, b])
  })

  it.each(['返回菜单', '关闭常用片段', 'Esc'])('通过「%s」关闭时立即使修改撤销失效', action => {
    const app = session([a])
    let stale!: () => void
    app.open(...modify, view => {
      stale = () => undo(view)
      if (action === 'Esc') view.escape()
      else view.click(action)
    })
    expect(app.onClose).toHaveBeenCalledOnce()
    app.open(view => {
      expect(view.hasEditUndo).toBe(false)
      expect(view.statuses).toEqual([])
      stale()
    })
    expect(app.onUndoEdit).not.toHaveBeenCalled()
    expect(app.saved()[0]?.body).toBe(changedBody)
  })
})

describe('撤销冲突', () => {
  it.each(['修改', '删除'])('目标被另一页%s时提示无法撤销，保留查找和最新存储', action => {
    const app = session([a, b])
    const latest = action === '删除' ? [b] : [b, { ...a, label: '另一名称', body: '新内容' }]
    app.open(
      search, ...modify,
      view => {
        app.otherTab(latest)
        undo(view)
      },
      view => {
        expect(view.alerts).toEqual(['这个片段已变化，无法撤销：计划（第一步 第二步）'])
        expect(view.query).toBe(query)
        expect(view.rows).toEqual([])
        expect(view.statuses).toEqual(['已修改片段：计划（第一步 第二步）'])
      },
    )
    expect(app.setItem).toHaveBeenCalledOnce()
    expect(app.saved()).toEqual(latest)
  })

  it('原正文被其他片段占用时保留撤销，重复解除后可重试', () => {
    const app = session([a])
    app.open(
      ...modify,
      view => {
        app.otherTab([{ ...b, body: a.body }, ...app.saved()])
        undo(view)
      },
      view => {
        expect(view.alerts).toEqual(['已有相同片段，无法恢复：计划（第一步 第二步）'])
        expect(view.statuses).toEqual(['已修改片段：计划（第一步 第二步）'])
        expect(app.setItem).toHaveBeenCalledOnce()
        app.otherTab([b, app.saved()[1]!])
        undo(view)
      },
      view => {
        expect(view.alerts).toEqual([])
        expect(view.statuses).toEqual(['已撤销修改：计划（列步骤 确认）'])
      },
    )
    expect(app.saved()).toEqual([b, { ...a, updatedAt: expect.any(Number) }])
  })
})

describe.each(['保存', '撤销'])('管理器%s失败和重试', action => {
  const saving = action === '保存'
  const readError = '读取常用片段失败，请检查本地数据'
  it.each([
    { reason: '读取', error: readError },
    { reason: 'JSON 损坏', error: readError },
    { reason: '混入无效项', error: readError },
    { reason: '写入', error: '保存失败，请检查设备存储' },
  ])('$reason 失败后保留原撤销和草稿，修复后可以重试', ({ reason, error }) => {
    const app = session([a, b])
    const submit = saving ? save : undo
    const prepare = saving ? [editChanged, change(updatedLabelField, '新的计划')] : []
    let valid!: string
    app.open(
      search, ...modify, ...prepare,
      view => {
        valid = app.raw
        if (reason === 'JSON 损坏') app.raw = '['
        else if (reason === '混入无效项') app.raw = JSON.stringify([...app.saved(), null])
        else app.failOnce(reason)
        const before = app.raw
        submit(view)
        expect(app.raw).toBe(before)
      },
      view => {
        expect(view.query).toBe(query)
        expect(view.alerts).toEqual([error + '：计划（第一步 第二步）'])
        expect(view.statuses).toEqual(['已修改片段：计划（第一步 第二步）'])
        expect(app.setItem).toHaveBeenCalledTimes(reason === '写入' ? 2 : 1)
        if (saving) {
          expect(view.value(updatedLabelField)).toBe('新的计划')
          expect(view.value(updatedBodyField)).toBe(changedBody)
        }
        app.raw = valid
        submit(view)
      },
      view => {
        expect(view.alerts).toEqual([])
        expect(view.query).toBe(query)
        expect(view.statuses).toEqual([saving ? '已修改片段：新的计划（第一步 第二步）' : '已撤销修改：计划（列步骤 确认）'])
        expect(view.hasEditUndo).toBe(saving)
        expect(view.value(updatedLabelField)).toBeUndefined()
      },
    )
    const expected = saving ? { ...a, label: '新的计划', body: changedBody } : a
    expect(app.saved()).toEqual([{ ...expected, updatedAt: expect.any(Number) }, b])
  })
})

describe('管理器顶部提示', () => {
  it.each(['撤销修改', '保存冲突'])('%s时面板顶部无内边距，留白随拖动条滚走', mode => {
    const others = Array.from({ length: 24 }, (_, i) => ({
      ...b, id: String(i), label: '片段' + i, body: '内容' + i,
    }))
    const app = session([...others, a])
    const long = 'X'.repeat(48)
    const html = app.open(edit, change(label, long), view => {
      if (mode === '保存冲突') app.otherTab([...others, { ...a, updatedAt: 20 }])
      save(view)
    })
    expect(html).toContain(mode === '保存冲突' ? conflict : '已修改片段：' + long + '（列步骤 确认）')
    const panel = html.match(/class="([^"]*\boverflow-y-auto\b[^"]*)"/)?.[1]?.split(' ')
    expect(panel).toEqual(expect.arrayContaining(['px-4', 'pb-4', 'min-w-0']))
    expect(panel?.some(token => /^(p|py|pt)-/.test(token))).toBe(false)
    expect(html).toMatch(/class="[^"]*\bmt-4\b[^"]*\bh-1\b[^"]*\bw-9\b/)
    const sticky = html.match(/class="(sticky [^"]*)"/)?.[1]?.split(' ')
    expect(sticky).toEqual(expect.arrayContaining(['top-0', 'z-10', '-mx-4', 'px-4', 'bg-[#131315]']))
    if (mode === '撤销修改') expect(html).toContain('[overflow-wrap:anywhere]')
  })
})
