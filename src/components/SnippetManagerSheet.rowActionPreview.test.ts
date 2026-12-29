import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { SnippetManagerSheet } from './SnippetManagerSheet'
import { click, session, type Step } from './SnippetManagerSheet.testUtils'

const first = { id: 'a', label: '清单', body: '整理画笔', createdAt: 1, updatedAt: 1 }
const second = { id: 'b', label: '清单', body: '收好画纸', createdAt: 2, updatedAt: 2 }
const actions = ['上移', '下移', '编辑', '删除']

function rowActions(html: string) {
  const button = /<button [^>]*aria-label="((?:上移|下移|编辑|删除)片段：[^"]+)"[^>]*>([^<]*)<\/button>/g
  return Array.from(html.matchAll(button), ([tag, label, text]) => ({
    label, text, disabled: tag.includes(' disabled='),
  }))
}

function actionLabels(html: string) {
  return rowActions(html).map(button => button.label)
}

function disabledLabels(html: string) {
  return rowActions(html).filter(button => button.disabled).map(button => button.label)
}

function expectedLabels(preview: string, name = '清单') {
  return actions.map(action => `${action}片段：${name}（${preview}）`)
}

const initialLabels = [...expectedLabels('整理画笔'), ...expectedLabels('收好画纸')]

describe('常用片段管理器行操作按钮的正文预览', () => {
  it('同名片段的四个操作都能按正文区分', () => {
    const html = session([first, second]).open()
    expect(actionLabels(html)).toEqual(initialLabels)
  })

  it('正文只有空白时四个操作只读出名称，不加空括号', () => {
    // 存储层会拒绝空白正文，直接传给组件验证回退。
    const html = renderToStaticMarkup(createElement(SnippetManagerSheet, {
      snippets: [{ ...first, body: '  \n\t\u3000 ' }],
      onClose: vi.fn(), onAdd: vi.fn(), onUpdate: vi.fn(),
      onDelete: vi.fn(), onRestore: vi.fn(), onMove: vi.fn(),
    }))
    expect(actionLabels(html)).toEqual([
      '上移片段：清单', '下移片段：清单', '编辑片段：清单', '删除片段：清单',
    ])
  })

  it('多行正文的连续空白合并为一个空格', () => {
    const html = session([{ ...first, body: '整理画笔  \n\n  收好画纸\t摆放颜料' }]).open()
    expect(actionLabels(html)).toEqual(expectedLabels('整理画笔 收好画纸 摆放颜料'))
  })

  it('正文恰好四十个字符时完整显示', () => {
    const body = '画'.repeat(40)
    expect(actionLabels(session([{ ...first, body }]).open())).toEqual(expectedLabels(body))
  })

  it('正文四十一个字符时保留前面三十九个字符和省略号', () => {
    const html = session([{ ...first, body: '画'.repeat(41) }]).open()
    expect(actionLabels(html)).toEqual(expectedLabels('画'.repeat(39) + '…'))
  })

  it('截断点落在表情、零宽连接符序列或组合字符中间时舍去整个字素', () => {
    const html = session([
      { ...first, body: '画'.repeat(38) + '🌈色' },
      { ...second, body: '纸'.repeat(36) + '👩‍🎨画' },
      { ...first, id: 'c', body: '笔'.repeat(38) + 'e\u0301墨' },
    ]).open()
    expect(actionLabels(html)).toEqual([
      ...expectedLabels('画'.repeat(38) + '…'),
      ...expectedLabels('纸'.repeat(36) + '…'),
      ...expectedLabels('笔'.repeat(38) + '…'),
    ])
  })

  it('静态标签保留中文和表情，并转义正文中的特殊字符', () => {
    const html = session([{ ...first, body: `画🌷 <纸> & "笔" '墨'` }]).open()
    expect(actionLabels(html)).toEqual(expectedLabels('画🌷 &lt;纸&gt; &amp; &quot;笔&quot; &#x27;墨&#x27;'))
  })

  it('名称中的括号保留，正文预览另用一对括号', () => {
    const html = session([{ ...first, label: '清单（画具）' }]).open()
    expect(actionLabels(html)).toEqual(expectedLabels('整理画笔', '清单（画具）'))
  })

  it('每行的可见按钮文字仍为上移、下移、编辑、删除', () => {
    const html = session([first, second]).open()
    expect(rowActions(html).map(button => button.text)).toEqual([...actions, ...actions])
  })

  it('只禁用首项上移和末项下移', () => {
    const html = session([first, second]).open()
    expect(disabledLabels(html)).toEqual([
      '上移片段：清单（整理画笔）',
      '下移片段：清单（收好画纸）',
    ])
  })

  it('查找时两行都禁止移动，仍可编辑和删除', () => {
    const html = session([first, second]).open(view => view.change('查找片段', '清单'))
    expect(rowActions(html).map(button => button.disabled)).toEqual([
      true, true, false, false,
      true, true, false, false,
    ])
  })

  it('渲染同名片段的行操作不写入存储', () => {
    const app = session([first, second])
    app.open()
    expect(app.setItem).not.toHaveBeenCalled()
  })
})

describe('行操作名称随片段变化', () => {
  const editFirst = click('编辑片段：清单（整理画笔）')
  const changeBody: Step = view => view.change('编辑片段内容：清单（整理画笔）', '清洗画笔\n  晾干')
  const save = click('保存')

  it('保存正文后只更新被编辑的同名片段的四个操作', () => {
    const app = session([first, second])
    const html = app.open(editFirst, changeBody, save)
    expect(actionLabels(html)).toEqual([
      ...expectedLabels('清洗画笔 晾干'),
      ...expectedLabels('收好画纸'),
    ])
    expect(app.setItem).toHaveBeenCalledOnce()
  })

  it('重命名后四个操作使用新名称并保留原正文预览', () => {
    const app = session([first, second])
    const html = app.open(editFirst, view => view.change('编辑片段名称：清单（整理画笔）', '画具'), save)
    expect(actionLabels(html)).toEqual([
      ...expectedLabels('整理画笔', '画具'),
      ...expectedLabels('收好画纸'),
    ])
    expect(app.setItem).toHaveBeenCalledOnce()
  })

  it('撤销修改后恢复原预览，仍能按原名称和预览打开编辑', () => {
    const app = session([first, second])
    const html = app.open(
      editFirst, changeBody, save, click('撤销修改'),
      editFirst,
      view => {
        expect(view.value('编辑片段内容：清单（整理画笔）')).toBe(first.body)
        view.click('取消')
      },
    )
    expect(actionLabels(html)).toEqual(initialLabels)
    expect(app.setItem).toHaveBeenCalledTimes(2)
  })

  it('复制后用副本名称和新正文生成四个操作，原片段不变', () => {
    const app = session([first])
    const html = app.open(
      editFirst, click('复制为新片段'),
      view => {
        expect(view.value('片段名称')).toBe('清单（副本）')
        expect(view.value('片段内容')).toBe(first.body)
        expect(app.setItem).not.toHaveBeenCalled()
        view.change('片段内容', '整理画笔\n补充颜料')
      },
      view => view.submit(),
    )
    expect(actionLabels(html)).toEqual([
      ...expectedLabels('整理画笔'),
      ...expectedLabels('整理画笔 补充颜料', '清单（副本）'),
    ])
    expect(app.setItem).toHaveBeenCalledOnce()
  })

  it('删除同名片段后只留下另一行的四个操作', () => {
    const app = session([first, second])
    const html = app.open(click('删除片段：清单（整理画笔）'))
    expect(actionLabels(html)).toEqual(expectedLabels('收好画纸'))
    expect(app.setItem).toHaveBeenCalledOnce()
  })

  it('撤销删除后按原顺序恢复同名片段的正文预览', () => {
    const app = session([first, second])
    const html = app.open(click('删除片段：清单（整理画笔）'), click('撤销'))
    expect(actionLabels(html)).toEqual(initialLabels)
    expect(app.setItem).toHaveBeenCalledTimes(2)
  })

  it('上移和下移时四个操作跟随片段，移动按钮按新位置禁用', () => {
    const app = session([first, second])
    const movedUp = app.open(click('上移片段：清单（收好画纸）'))
    expect(actionLabels(movedUp)).toEqual([
      ...expectedLabels('收好画纸'),
      ...expectedLabels('整理画笔'),
    ])
    expect(disabledLabels(movedUp)).toEqual([
      '上移片段：清单（收好画纸）',
      '下移片段：清单（整理画笔）',
    ])
    expect(app.setItem).toHaveBeenCalledOnce()

    const movedDown = app.open(click('下移片段：清单（收好画纸）'))
    expect(actionLabels(movedDown)).toEqual(initialLabels)
    expect(disabledLabels(movedDown)).toEqual([
      '上移片段：清单（整理画笔）',
      '下移片段：清单（收好画纸）',
    ])
    expect(app.setItem).toHaveBeenCalledTimes(2)
  })

  it('按正文查找只显示匹配行的原操作名称，清除后恢复全部且不写入', () => {
    const app = session([first, second])
    const search: Step = view => view.change('查找片段', '画纸')
    const filtered = app.open(search)
    expect(actionLabels(filtered)).toEqual(expectedLabels('收好画纸'))
    expect(disabledLabels(filtered)).toEqual([
      '上移片段：清单（收好画纸）',
      '下移片段：清单（收好画纸）',
    ])

    const cleared = app.open(search, click('清除查找'))
    expect(actionLabels(cleared)).toEqual(initialLabels)
    expect(disabledLabels(cleared)).toEqual([
      '上移片段：清单（整理画笔）',
      '下移片段：清单（收好画纸）',
    ])
    expect(app.setItem).not.toHaveBeenCalled()
  })
})
