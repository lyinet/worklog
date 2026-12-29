import { describe, expect, it } from 'vitest'
import { snippetBodyPreview, snippetPreviewText, type Snippet } from '../domain/snippets'
import { click, session } from './SnippetManagerSheet.testUtils'

const a = { id: 'a', label: '计划', body: '列出步骤', createdAt: 1, updatedAt: 2 }
const b = { id: 'b', label: '检查', body: '校对\n复查', createdAt: 3, updatedAt: 4 }
const c = { id: 'c', label: '总结', body: '记录结果', createdAt: 5, updatedAt: 6 }

const target = (snippet: Snippet) => snippetPreviewText(snippet.label, snippetBodyPreview(snippet.body))
const remove = (snippet: Snippet) => click(`删除片段：${target(snippet)}`)
const undo = click('撤销')

describe('常用片段管理器撤销删除', () => {
  it('按查找结果删除，提示和恢复用最新名称和完整列表位置，查找内容不变', () => {
    const app = session([a, b, c])
    const latest = { ...b, label: '检查清单', body: '新内容\n第二行', updatedAt: 12 }
    app.open(
      view => view.change('查找片段', ' 检查 '),
      view => {
        expect(view.rows).toEqual(['片段：检查（校对 复查）'])
        app.otherTab([c, a, latest])
        remove(b)(view)
      },
      view => {
        expect(view.statuses).toEqual(['已删除片段：检查清单（新内容 第二行）'])
        expect(view.text).toContain('没有匹配的片段')
        expect(view.query).toBe(' 检查 ')
        undo(view)
      },
      view => {
        expect(view.query).toBe(' 检查 ')
        expect(view.rows).toEqual(['片段：检查清单（新内容 第二行）'])
        expect(view.statuses).toEqual(['已恢复片段：检查清单（新内容 第二行）'])
        expect(view.hasUndo).toBe(false)
      },
    )
    expect(app.saved()).toEqual([c, a, latest])
  })

  it('删掉最后一个长名称片段后仍能撤销，空列表也保留查找框', () => {
    const long = { ...a, label: 'X'.repeat(48) }
    const app = session([long])
    app.open(
      view => view.change('查找片段', 'xx'),
      remove(long),
      view => {
        expect(view.text).toContain('还没有常用片段')
        expect(view.statuses).toEqual(['已删除片段：' + target(long)])
        expect(view.query).toBe('xx')
        expect(app.saved()).toEqual([])
        undo(view)
      },
      view => {
        expect(view.query).toBe('xx')
        expect(view.rows).toEqual(['片段：' + target(long)])
        expect(view.hasUndo).toBe(false)
      },
    )
    expect(app.saved()).toEqual([long])
  })

  it('只保留最近一次删除，旧按钮和重复点击都不能重复提交', () => {
    const app = session([a, b])
    let oldUndo!: () => void
    app.open(
      remove(a),
      view => {
        expect(view.statuses).toEqual(['已删除片段：计划（列出步骤）'])
        oldUndo = () => undo(view)
        remove(b)(view)
      },
      view => {
        expect(view.statuses).toEqual(['已删除片段：检查（校对 复查）'])
        oldUndo()
        expect(app.onRestore).not.toHaveBeenCalled()
        undo(view)
        undo(view)
      },
      view => expect(view.hasUndo).toBe(false),
    )
    expect(app.onRestore).toHaveBeenCalledExactlyOnceWith({ snippet: b, index: 0 })
    expect(app.saved()).toEqual([b])
    expect(app.setItem).toHaveBeenCalledTimes(3)
  })

  it('成功修改替换删除撤销，撤销修改时保留移动和新增的片段', () => {
    const app = session([a, b, c])
    app.open(
      remove(b),
      click('编辑片段：计划（列出步骤）'),
      view => view.change('编辑片段内容：计划（列出步骤）', '调整步骤'),
      click('保存'),
      view => {
        expect(view.hasUndo).toBe(false)
        expect(view.statuses).toEqual(['已修改片段：计划（调整步骤）'])
        view.click('上移片段：总结（记录结果）')
      },
      view => view.change('片段内容', '新增内容'),
      view => view.submit(),
      click('撤销修改'),
    )
    expect(app.saved()).toEqual([
      c, { ...a, updatedAt: expect.any(Number) },
      expect.objectContaining({ body: '新增内容' }),
    ])
  })

  it.each(['返回菜单', 'Escape', '关闭常用片段'])('从「%s」关闭再打开，撤销失效', (action) => {
    const app = session([a, b])
    let oldUndo!: () => void
    app.open(remove(a), view => {
      expect(view.hasUndo).toBe(true)
      oldUndo = () => undo(view)
      if (action === 'Escape') view.escape()
      else view.click(action)
    })
    expect(app.onClose).toHaveBeenCalledOnce()
    app.open(view => {
      expect(view.hasUndo).toBe(false)
      expect(view.statuses).toEqual([])
      expect(view.rows).toEqual(['片段：检查（校对 复查）'])
      oldUndo()
      expect(app.onRestore).not.toHaveBeenCalled()
    })
  })

  it.each([
    {
      reason: '满额', error: '最多保存 30 个片段，无法恢复',
      latest: Array.from({ length: 30 }, (_, i) => ({ ...c, id: String(i), body: '内容' + i, label: '名称' + i })),
    },
    { reason: '同 id', error: '已有相同片段，无法恢复', latest: [{ ...c, id: b.id }] },
    { reason: '同正文', error: '已有相同片段，无法恢复', latest: [{ ...c, body: ' ' + b.body + '\n' }] },
  ])('$reason 时提示冲突并显示最新片段，解除后可重试', ({ error, latest }) => {
    const app = session([b])
    app.open(
      remove(b),
      view => {
        app.otherTab(latest)
        undo(view)
      },
      view => {
        expect(view.alerts).toEqual([error + '：检查（校对 复查）'])
        expect(view.rows).toEqual(latest.map(item => '片段：' + target(item)))
        expect(view.statuses).toEqual(['已删除片段：检查（校对 复查）'])
        expect(app.saved()).toEqual(latest)
        expect(app.setItem).toHaveBeenCalledOnce()
        app.otherTab([c])
        undo(view)
      },
      view => {
        expect(view.alerts).toEqual([])
        expect(view.hasUndo).toBe(false)
      },
    )
    expect(app.saved()).toEqual([b, c])
  })

  it('首次删除写入失败时没有撤销提示，重试成功后吸顶背景覆盖面板留白', () => {
    const app = session([a])
    app.failOnce('写入')
    const html = app.open(remove(a), view => {
      expect(view.alerts).toEqual(['保存失败，请检查设备存储：计划（列出步骤）'])
      expect(view.statuses).toEqual([])
      expect(view.hasUndo).toBe(false)
      expect(view.rows).toEqual(['片段：计划（列出步骤）'])
      remove(a)(view)
    })
    expect(html).toContain('已删除片段：计划（列出步骤）')
    expect(html).not.toContain('role="alert"')
    const sticky = html.match(/class="(sticky [^"]*)"/)?.[1]?.split(' ')
    expect(sticky).toEqual(expect.arrayContaining(['top-0', '-mx-4', 'px-4', 'py-3', 'bg-[#131315]']))
  })

  describe.each([
    { action: '读取', error: '读取常用片段失败，请检查本地数据' },
    { action: '写入', error: '保存失败，请检查设备存储' },
  ])('$action 失败', ({ action, error }) => {
    it('后续删除失败不替换前一次成功删除的提示', () => {
      const app = session([a, b])
      app.open(
        remove(a),
        view => {
          app.failOnce(action)
          remove(b)(view)
        },
        view => {
          expect(view.alerts).toEqual([error + '：检查（校对 复查）'])
          expect(view.statuses).toEqual(['已删除片段：计划（列出步骤）'])
          expect(view.rows).toEqual(['片段：检查（校对 复查）'])
          undo(view)
        },
      )
      expect(app.saved()).toEqual([a, b])
    })

    it('撤销失败保持未恢复状态，再次点击后恢复', () => {
      const app = session([a, b])
      app.open(
        remove(b),
        view => {
          app.failOnce(action)
          undo(view)
        },
        view => {
          expect(view.alerts).toEqual([error + '：检查（校对 复查）'])
          expect(view.statuses).toEqual(['已删除片段：检查（校对 复查）'])
          expect(view.rows).toEqual(['片段：计划（列出步骤）'])
          expect(app.saved()).toEqual([a])
          undo(view)
        },
        view => {
          expect(view.alerts).toEqual([])
          expect(view.hasUndo).toBe(false)
          expect(view.rows).toEqual(['片段：计划（列出步骤）', '片段：检查（校对 复查）'])
        },
      )
      expect(app.saved()).toEqual([a, b])
    })
  })
})
