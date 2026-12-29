import { createElement, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { SnippetManagerSheet } from './SnippetManagerSheet'
import { click, controls, session } from './SnippetManagerSheet.testUtils'

const first = { id: 'a', label: '清单', body: '整理画笔', createdAt: 1, updatedAt: 1 }
const second = { id: 'b', label: '清单', body: '收好画纸', createdAt: 2, updatedAt: 2 }
const rows = ['片段：清单（整理画笔）', '片段：清单（收好画纸）']
const editSecond = click('编辑片段：清单（收好画纸）')
const deleteSecond = click('删除片段：清单（收好画纸）')
const labelField = '编辑片段名称：清单（收好画纸）'
const bodyField = '编辑片段内容：清单（收好画纸）'

describe('行分组和编辑标签的正文预览', () => {
  it('正文只有空白时，行分组和两个输入框只读出名称', () => {
    // 存储层拒绝空白正文，直接用组件属性打开编辑。
    function Probe() {
      const [opened, setOpened] = useState(false)
      const dialog = SnippetManagerSheet({
        snippets: [{ ...first, body: '  \n\t\u3000 ' }],
        onClose: vi.fn(), onAdd: vi.fn(), onUpdate: vi.fn(),
        onDelete: vi.fn(), onRestore: vi.fn(), onMove: vi.fn(),
      })
      if (!opened) {
        controls(dialog).click('编辑片段：清单')
        setOpened(true)
      }
      return dialog
    }
    const html = renderToStaticMarkup(createElement(Probe))
    expect(html).toContain('role="group" aria-label="片段：清单"')
    expect(html).toContain('aria-label="编辑片段名称：清单"')
    expect(html).toContain('aria-label="编辑片段内容：清单"')
    expect(html).not.toContain('（）')
  })

  it('合并多行空白，名称中的括号与正文预览各自保留', () => {
    const item = { ...first, label: '清单（画具）', body: '整理画笔  \n\n\t收好画纸\u3000 摆放颜料' }
    const app = session([item])
    const target = '清单（画具）（整理画笔 收好画纸 摆放颜料）'
    app.open(
      click('编辑片段：' + target),
      view => {
        expect(view.rows).toEqual(['片段：' + target])
        expect(view.value('编辑片段名称：' + target)).toBe(item.label)
        expect(view.value('编辑片段内容：' + target)).toBe(item.body)
      },
    )
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('四十个字符完整显示，四十一个字符只保留前三十九个和省略号', () => {
    const full = '画'.repeat(40)
    const longer = full + '纸'
    const truncated = '画'.repeat(39) + '…'
    const app = session([{ ...first, body: full }, { ...second, body: longer }])
    app.open(
      click(`编辑片段：清单（${truncated}）`),
      view => {
        expect(view.rows).toEqual([`片段：清单（${full}）`, `片段：清单（${truncated}）`])
        expect(view.value(`编辑片段名称：清单（${truncated}）`)).toBe(second.label)
        expect(view.value(`编辑片段内容：清单（${truncated}）`)).toBe(longer)
      },
    )
  })

  it('截断处的表情、零宽连接符序列和组合字符都按完整字素舍去', () => {
    const app = session([
      { ...first, body: '纸'.repeat(38) + '🌈色' },
      { ...second, body: '画'.repeat(36) + '👩‍🎨笔' },
      { ...first, id: 'c', body: '墨'.repeat(38) + 'e\u0301水' },
    ])
    app.open(view => {
      expect(view.rows).toEqual([
        `片段：清单（${'纸'.repeat(38)}…）`,
        `片段：清单（${'画'.repeat(36)}…）`,
        `片段：清单（${'墨'.repeat(38)}…）`,
      ])
    })
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('静态标签保留中文和表情，名称和正文中的特殊字符只转义一次', () => {
    const item = { ...first, label: `画🌷 <纸> & "笔" '墨'`, body: `收好 <颜料> & "画架" '纸' 🎨` }
    const escaped = '画🌷 &lt;纸&gt; &amp; &quot;笔&quot; &#x27;墨&#x27;'
      + '（收好 &lt;颜料&gt; &amp; &quot;画架&quot; &#x27;纸&#x27; 🎨）'
    const html = session([item]).open(click(`编辑片段：${item.label}（${item.body}）`))
    expect(html).toContain(`role="group" aria-label="片段：${escaped}"`)
    expect(html).toContain(`aria-label="编辑片段名称：${escaped}"`)
    expect(html).toContain(`aria-label="编辑片段内容：${escaped}"`)
  })
})

describe('管理器用正文预览区分同名片段', () => {
  it('行分组各自带正文预览，渲染不写存储', () => {
    const app = session([first, second])
    app.open(view => {
      expect(view.rows).toEqual(rows)
    })
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('改写名称和正文时两个输入框仍用打开时的预览，取消后关闭', () => {
    const app = session([first, second])
    const original = app.open()
    const html = app.open(
      editSecond,
      view => {
        expect(view.value(labelField)).toBe(second.label)
        expect(view.value(bodyField)).toBe(second.body)
        view.change(labelField, '画纸')
      },
      view => view.change(bodyField, '铺平画纸'),
      view => {
        expect(view.value(labelField)).toBe('画纸')
        expect(view.value(bodyField)).toBe('铺平画纸')
        view.click('取消')
      },
      view => {
        expect(view.rows).toEqual(rows)
      },
    )
    expect(html).not.toContain('aria-label="编辑片段名称：')
    expect(html).not.toContain('aria-label="编辑片段内容：')
    expect(html.match(/aria-label="[^"]*"/g)).toEqual(original.match(/aria-label="[^"]*"/g))
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('保存后关闭编辑表单，只更新所选行的预览', () => {
    const app = session([first, second])
    const html = app.open(
      editSecond,
      view => view.change(bodyField, '铺平画纸'),
      click('保存'),
      view => {
        expect(view.rows).toEqual(['片段：清单（整理画笔）', '片段：清单（铺平画纸）'])
      },
    )
    expect(html).not.toContain('aria-label="编辑片段名称：')
    expect(html).not.toContain('aria-label="编辑片段内容：')
    expect(app.setItem).toHaveBeenCalledOnce()
  })

  it('重新编辑用已保存的正文预览，撤销修改后再打开恢复原预览', () => {
    const app = session([first, second])
    const body = '铺平画纸\n  摆好画架'
    app.open(
      editSecond,
      view => view.change(bodyField, body),
      click('保存'),
      click('编辑片段：清单（铺平画纸 摆好画架）'),
      view => {
        expect(view.statuses).toEqual(['已修改片段：清单（铺平画纸 摆好画架）'])
        expect(view.value('编辑片段名称：清单（铺平画纸 摆好画架）')).toBe(second.label)
        expect(view.value('编辑片段内容：清单（铺平画纸 摆好画架）')).toBe(body)
        view.click('取消')
      },
      click('撤销修改'),
      editSecond,
      view => {
        expect(view.statuses).toEqual(['已撤销修改：清单（收好画纸）'])
        expect(view.rows).toEqual(rows)
        expect(view.value(labelField)).toBe(second.label)
        expect(view.value(bodyField)).toBe(second.body)
      },
    )
    expect(app.setItem).toHaveBeenCalledTimes(2)
  })

  it('冲突草稿保留打开时的标签，清除查找后行分组显示另一页保存的版本', () => {
    const app = session([first, second])
    const originalTarget = labelField.slice('编辑片段名称：'.length)
    const latest = { ...second, label: '画具', body: '折叠画布\n摆好画架', updatedAt: 3 }
    app.open(
      view => view.change('查找片段', '画纸'),
      editSecond,
      view => view.change(labelField, '纸张'),
      view => view.change(bodyField, '铺平画纸'),
      view => {
        app.otherTab([first, latest])
        view.click('保存')
      },
      view => {
        expect(view.alerts).toEqual(['这个片段已变化，请取消后重新编辑：' + originalTarget])
        expect(view.query).toBe('画纸')
        expect(view.rows).toEqual([])
        expect(view.value(labelField)).toBe('纸张')
        expect(view.value(bodyField)).toBe('铺平画纸')
        expect(view.disabled('保存')).toBe(true)
        view.click('清除查找')
      },
      view => {
        expect(view.rows).toEqual(['片段：清单（整理画笔）', '片段：画具（折叠画布 摆好画架）'])
        expect(view.value(labelField)).toBe('纸张')
        expect(view.value(bodyField)).toBe('铺平画纸')
        expect(view.disabled('保存')).toBe(true)
      },
    )
    expect(app.saved()).toEqual([first, latest])
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('删除和恢复显示同一段正文预览，撤销后原片段回到原位', () => {
    const app = session([first, second])
    app.open(
      click('删除片段：清单（整理画笔）'),
      view => {
        expect(view.rows).toEqual(['片段：清单（收好画纸）'])
        expect(view.statuses).toEqual(['已删除片段：清单（整理画笔）'])
        view.click('撤销')
      },
      view => {
        expect(view.rows).toEqual(rows)
        expect(view.statuses).toEqual(['已恢复片段：清单（整理画笔）'])
        expect(view.hasUndo).toBe(false)
      },
    )
    expect(app.setItem).toHaveBeenCalledTimes(2)
  })
})

describe('删除和撤销时的正文预览', () => {
  it('删除第二个同名片段再恢复，两次提示都对应第二个，第一个保持原样', () => {
    const app = session([first, second])
    app.open(
      deleteSecond,
      view => {
        expect(view.rows).toEqual(['片段：清单（整理画笔）'])
        expect(view.statuses).toEqual(['已删除片段：清单（收好画纸）'])
        expect(app.saved()).toEqual([first])
        view.click('撤销')
      },
      view => {
        expect(view.rows).toEqual(rows)
        expect(view.statuses).toEqual(['已恢复片段：清单（收好画纸）'])
        expect(view.hasUndo).toBe(false)
      },
    )
    expect(app.saved()).toEqual([first, second])
  })

  it('另一页改名和改正文后，按旧按钮删除和恢复都提示实际删除的版本', () => {
    const app = session([first, second])
    const latest = { ...second, label: '纸张', body: '铺平画纸\n  压住四角', updatedAt: 3 }
    app.open(
      view => {
        app.otherTab([first, latest])
        deleteSecond(view)
      },
      view => {
        expect(view.statuses).toEqual(['已删除片段：纸张（铺平画纸 压住四角）'])
        expect(app.saved()).toEqual([first])
        view.click('撤销')
      },
      view => {
        expect(view.statuses).toEqual(['已恢复片段：纸张（铺平画纸 压住四角）'])
        expect(view.rows).toEqual(['片段：清单（整理画笔）', '片段：纸张（铺平画纸 压住四角）'])
      },
    )
    expect(app.saved()).toEqual([first, latest])
  })

  it('连续删除同名片段时替换提示，只恢复最后删除的片段', () => {
    const app = session([first, second])
    app.open(
      deleteSecond,
      view => {
        expect(view.statuses).toEqual(['已删除片段：清单（收好画纸）'])
        view.click('删除片段：清单（整理画笔）')
      },
      view => {
        expect(view.rows).toEqual([])
        expect(view.statuses).toEqual(['已删除片段：清单（整理画笔）'])
        view.click('撤销')
      },
      view => {
        expect(view.statuses).toEqual(['已恢复片段：清单（整理画笔）'])
        expect(view.rows).toEqual(['片段：清单（整理画笔）'])
        expect(view.hasUndo).toBe(false)
      },
    )
    expect(app.saved()).toEqual([first])
  })

  it('成功修改另一个同名片段后，撤销只针对修改，删除提示不再出现', () => {
    const app = session([first, second])
    app.open(
      click('删除片段：清单（整理画笔）'),
      view => {
        expect(view.statuses).toEqual(['已删除片段：清单（整理画笔）'])
        editSecond(view)
      },
      view => view.change(bodyField, '裁剪画纸'),
      click('保存'),
      view => {
        expect(view.statuses).toEqual(['已修改片段：清单（裁剪画纸）'])
        expect(view.hasUndo).toBe(false)
        view.click('撤销修改')
      },
      view => {
        expect(view.statuses).toEqual(['已撤销修改：清单（收好画纸）'])
        expect(view.rows).toEqual(['片段：清单（收好画纸）'])
        expect(view.hasUndo).toBe(false)
      },
    )
    expect(app.onRestore).not.toHaveBeenCalled()
    expect(app.saved()).toEqual([{ ...second, updatedAt: expect.any(Number) }])
  })

  it('没有空格的长预览在删除和恢复提示中都允许换行', () => {
    const body = 'W'.repeat(40)
    const item = { ...first, body }
    const remove = click(`删除片段：清单（${body}）`)
    const deleted = session([item]).open(remove)
    expect(deleted).toMatch(/<p role="status"[^>]*\[overflow-wrap:anywhere\][^>]*>已删除片段：清单（W{40}）<\/p>/)
    const restored = session([item]).open(remove, click('撤销'))
    expect(restored).toMatch(/<p role="status"[^>]*\[overflow-wrap:anywhere\][^>]*>已恢复片段：清单（W{40}）<\/p>/)
  })
})

describe('查找和移动时的行分组', () => {
  it('按正文查找只显示命中行的预览，清除后恢复原顺序且不写存储', () => {
    const app = session([first, second])
    app.open(
      view => view.change('查找片段', ' 画纸 '),
      view => {
        expect(view.rows).toEqual(['片段：清单（收好画纸）'])
        view.click('清除查找')
      },
      view => {
        expect(view.rows).toEqual(rows)
      },
    )
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('上移和下移时行分组跟随对应的同名片段', () => {
    const app = session([first, second])
    app.open(
      click('上移片段：清单（收好画纸）'),
      view => {
        expect(view.rows).toEqual(['片段：清单（收好画纸）', '片段：清单（整理画笔）'])
        expect(app.saved()).toEqual([second, first])
        view.click('下移片段：清单（收好画纸）')
      },
      view => {
        expect(view.rows).toEqual(rows)
      },
    )
    expect(app.saved()).toEqual([first, second])
    expect(app.setItem).toHaveBeenCalledTimes(2)
  })
})
