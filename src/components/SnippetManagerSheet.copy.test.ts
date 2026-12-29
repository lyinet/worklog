import {
  Children, createElement, isValidElement, useLayoutEffect, useState,
  type DependencyList, type JSX, type ReactNode,
} from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Snippet } from '../domain/snippets'
import { useSnippets, type UseSnippets } from '../state/useSnippets'
import { SnippetManagerSheet } from './SnippetManagerSheet'

// 服务端渲染不挂载输入框。在每次渲染后接好新增正文的 ref，再执行真实的布局回调。
vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof import('react')>()
  return { ...react, useLayoutEffect: vi.fn() }
})
afterEach(() => { vi.clearAllMocks() })

const source = { id: 'a', label: '清单', body: '检查  材料\n\n  整理', createdAt: 1, updatedAt: 2 }
const other = { id: 'b', label: '计划', body: '列出步骤', createdAt: 3, updatedAt: 4 }
const latest = { ...source, label: '新清单', body: '新增项目\n重新排序 🌱', updatedAt: 5 }
const question = '替换新增片段中的内容？'
const readError = '读取常用片段失败，请检查本地数据'
const editLabel = '编辑片段名称：清单（检查 材料 整理）'
const editBody = '编辑片段内容：清单（检查 材料 整理）'

function controls(dialog: JSX.Element) {
  const buttons = new Map<string, JSX.Element>()
  const fields = new Map<string, JSX.Element>()
  const rows = new Map<string, string[]>()
  const notices: string[] = []
  let form!: JSX.Element
  function visit(nodes: ReactNode, row?: string[]) {
    Children.forEach(nodes, node => {
      if (!isValidElement<{ children?: ReactNode; role?: string; 'aria-label'?: string }>(node)) return
      const { children, role, 'aria-label': label } = node.props
      if (node.type === 'li' && label) {
        const actions: string[] = []
        rows.set(label, actions)
        visit(children, actions)
        return
      }
      if ((role === 'alert' || role === 'status') && children != null) notices.push(Children.toArray(children).join(''))
      if (node.type === 'button') {
        const text = Children.toArray(children).join('')
        buttons.set(label ?? text, node)
        row?.push(text)
      }
      if ((node.type === 'input' || node.type === 'textarea') && label) fields.set(label, node)
      if (node.type === 'form') form = node
      visit(children, row)
    })
  }
  visit(dialog)
  function field(name: string) {
    const input = fields.get(name)
    if (!input) throw new Error('没有输入框 ' + name)
    return input.props
  }
  return {
    rows, notices, fields, buttons, field,
    draft: { label: field('片段名称').value, body: field('片段内容').value },
    click(name: string) {
      const button = buttons.get(name)
      if (!button || button.props.disabled) throw new Error('无法点击 ' + name)
      expect(button.props.type).toBe('button')
      button.props.onClick()
    },
    submit() {
      const preventDefault = vi.fn()
      form.props.onSubmit({ preventDefault })
      expect(preventDefault).toHaveBeenCalledOnce()
    },
  }
}

type Step = (view: ReturnType<typeof controls>) => void

function session(initial: Snippet[] = [source, other]) {
  let raw = JSON.stringify(initial)
  const getItem = vi.fn(() => raw)
  const setItem = vi.fn((_key: string, value: string) => { raw = value })
  const onAdd = vi.fn<UseSnippets['add']>()
  const body = { value: '', focus: vi.fn(), setSelectionRange: vi.fn(), form: { scrollIntoView: vi.fn() } }

  function open(...steps: Step[]) {
    let previousDeps: DependencyList | undefined
    function Probe() {
      const [index, setIndex] = useState(0)
      const api = useSnippets({ getItem, setItem })
      const dialog = SnippetManagerSheet({
        snippets: api.snippets, readCopyDraft: api.readCopyDraft, onClose: vi.fn(),
        onAdd: onAdd.mockImplementation(api.add), onUpdate: api.update,
        onDelete: api.remove, onRestore: api.restore, onMove: api.move,
      })
      const view = controls(dialog)
      body.value = view.draft.body
      view.field('片段内容').ref.current = body
      const [layout, deps] = vi.mocked(useLayoutEffect).mock.lastCall!
      if (!deps || !previousDeps || deps.some((value, i) => !Object.is(value, previousDeps?.[i]))) layout()
      previousDeps = deps
      const step = steps[index]
      if (step) {
        step(view)
        setIndex(index + 1)
      }
      return dialog
    }
    renderToStaticMarkup(createElement(Probe))
  }
  return {
    open, onAdd, getItem, setItem, body,
    saved: () => JSON.parse(raw) as Snippet[],
    otherTab(items: Snippet[]) { raw = JSON.stringify(items) },
    expectFocus(text: string) {
      expect(body.form.scrollIntoView).toHaveBeenCalledOnce()
      expect(body.focus).toHaveBeenCalledOnce()
      expect(body.setSelectionRange).toHaveBeenCalledExactlyOnceWith(text.length, text.length)
    },
  }
}

const click = (name: string): Step => view => view.click(name)
const change = (name: string, value: string): Step => view => view.field(name).onChange({ target: { value } })
const edit = click('编辑片段：清单（检查 材料 整理）')
const copy = click('复制为新片段')

describe('复制已保存的片段', () => {
  it('每行仍只有四个操作，进入编辑后可复制，未改动时关闭编辑并定位到新增正文末尾', () => {
    const app = session()
    app.open(
      view => {
        expect(view.rows.size).toBe(2)
        for (const actions of view.rows.values()) expect(actions).toEqual(['上移', '下移', '编辑', '删除'])
        edit(view)
      },
      view => {
        expect(view.rows.get('片段：清单（检查 材料 整理）')).toContain('复制为新片段')
        copy(view)
      },
      view => {
        expect(view.draft).toEqual({ label: '清单（副本）', body: source.body })
        expect(view.fields.has(editBody)).toBe(false)
        expect(view.buttons.has('编辑片段：清单（检查 材料 整理）')).toBe(true)
        app.expectFocus(source.body)
      },
    )
    expect(app.onAdd).not.toHaveBeenCalled()
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it.each([
    { field: editLabel, value: '未保存名称' },
    { field: editBody, value: '未保存\n正文' },
  ])('保留对 $field 的未保存修改，预填使用另一页保存的版本', ({ field, value }) => {
    const app = session()
    app.open(
      edit, change(field, value),
      view => {
        app.otherTab([other, latest])
        copy(view)
      },
      view => {
        expect(view.field(field).value).toBe(value)
        expect(view.buttons.has('保存')).toBe(true)
        expect(view.draft).toEqual({ label: '新清单（副本）', body: latest.body })
        app.expectFocus(latest.body)
      },
    )
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('修改再还原后即使列表已刷新，也按打开编辑时的内容判断并关闭', () => {
    const app = session()
    app.open(
      edit, change(editBody, '暂改'), change(editBody, source.body),
      view => {
        app.otherTab([latest, other])
        view.click('删除片段：计划（列出步骤）')
      },
      copy,
      view => {
        expect(view.buttons.has('编辑片段：新清单（新增项目 重新排序 🌱）')).toBe(true)
        expect(view.buttons.has('保存')).toBe(false)
        expect(view.draft.body).toBe(latest.body)
        app.expectFocus(latest.body)
      },
    )
  })

  it('原样提交提示重复并保留副本，改完再提交只追加一次', () => {
    const app = session()
    app.open(
      edit, copy, view => view.submit(),
      view => {
        expect(view.notices).toContain('已有相同内容的片段：清单（副本）（检查 材料 整理）')
        expect(view.draft).toEqual({ label: '清单（副本）', body: source.body })
        expect(app.setItem).not.toHaveBeenCalled()
        change('片段内容', '改过的正文')(view)
      },
      view => view.submit(),
      view => {
        expect(view.draft).toEqual({ label: '', body: '' })
        expect(view.notices).toContain('已添加片段')
      },
    )
    expect(app.setItem).toHaveBeenCalledOnce()
    expect(app.saved()).toEqual([
      source, other, expect.objectContaining({ label: '清单（副本）', body: '改过的正文' }),
    ])
  })

  it('满额时仍可复制，提交才提示上限并保留两个表单的修改', () => {
    const items = Array.from({ length: 29 }, (_, i) => ({
      ...other, id: String(i), label: '名称' + i, body: '正文' + i,
    }))
    const app = session([source, ...items])
    app.open(
      edit, change(editLabel, '尚未保存'), copy,
      view => {
        expect(view.draft.body).toBe(source.body)
        expect(view.notices).toEqual([])
        change('片段内容', '新的内容')(view)
      },
      view => view.submit(),
      view => {
        expect(view.notices).toContain('最多保存 30 个片段：清单（副本）（新的内容）')
        expect(view.field(editLabel).value).toBe('尚未保存')
        expect(view.draft).toEqual({ label: '清单（副本）', body: '新的内容' })
        app.expectFocus(source.body)
      },
    )
    expect(app.setItem).not.toHaveBeenCalled()
  })
})

describe('替换已有新增草稿', () => {
  it('发起复制时来源已被删除，直接显示错误并保留两边的草稿', () => {
    const app = session()
    app.open(
      change('片段内容', '新增草稿'), edit, change(editLabel, '未保存名称'),
      view => {
        app.otherTab([other])
        copy(view)
      },
      view => {
        expect(view.notices).toEqual(['片段已不存在：清单（检查 材料 整理）'])
        expect(view.buttons.has('替换')).toBe(false)
        expect(view.draft.body).toBe('新增草稿')
        expect(view.field(editLabel).value).toBe('未保存名称')
      },
    )
    expect(app.body.focus).not.toHaveBeenCalled()
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it.each([
    { field: '片段名称', value: '草稿名', label: '草稿名', body: '' },
    { field: '片段内容', value: '已有\n内容', label: '', body: '已有\n内容' },
    { field: '片段内容', value: '  ', label: '', body: '  ' },
  ])('只有 $field 有内容「$value」也须确认，取消保留两边的输入', ({ field, value, label, body }) => {
    const app = session()
    app.open(
      change(field, value), edit, change(editLabel, '修改名称'), change(editBody, '修改内容'), copy,
      view => {
        expect(view.notices).toContain(question)
        expect(view.draft).toEqual({ label, body })
        expect(view.buttons.get('替换')?.props.type).toBe('button')
        view.click('取消')
      },
      view => {
        expect(view.notices).not.toContain(question)
        expect(view.buttons.has('替换')).toBe(false)
        expect(view.draft).toEqual({ label, body })
        expect(view.field(editLabel).value).toBe('修改名称')
        expect(view.field(editBody).value).toBe('修改内容')
      },
    )
    expect(app.body.focus).not.toHaveBeenCalled()
    expect(app.onAdd).not.toHaveBeenCalled()
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it('确认时重新读取，保存冲突时保留来源编辑和副本，不覆盖另一页的修改', () => {
    const app = session()
    app.open(
      change('片段内容', '之前的草稿'), edit, change(editBody, '待保存'), copy,
      view => {
        expect(view.notices).toContain(question)
        expect(app.body.focus).not.toHaveBeenCalled()
        app.otherTab([other, latest])
        view.click('替换')
      },
      view => {
        expect(view.draft).toEqual({ label: '新清单（副本）', body: latest.body })
        expect(view.notices).not.toContain(question)
        expect(view.field(editBody).value).toBe('待保存')
        expect(app.setItem).not.toHaveBeenCalled()
        app.expectFocus(latest.body)
        view.click('保存')
      },
      view => {
        expect(view.draft.body).toBe(latest.body)
        expect(view.notices).toContain('这个片段已变化，请取消后重新编辑：清单（检查 材料 整理）')
        expect(view.field(editBody).value).toBe('待保存')
      },
    )
    expect(app.onAdd).not.toHaveBeenCalled()
    expect(app.setItem).not.toHaveBeenCalled()
    expect(app.saved()).toEqual([other, latest])
  })

  it.each([
    { reason: '来源删除', read: () => JSON.stringify([other]), error: '片段已不存在' },
    { reason: '读取抛错', read: () => { throw new Error('无法读取') }, error: readError },
    { reason: 'JSON 损坏', read: () => '[', error: readError },
    { reason: '另有坏项', read: () => JSON.stringify([latest, null]), error: readError },
  ])('确认时$reason，保留双方草稿并允许重新发起复制', ({ read, error }) => {
    const app = session()
    app.open(
      change('片段名称', '已有名称'), change('片段内容', '已有内容'), edit, change(editBody, '本地编辑'), copy,
      view => {
        expect(view.notices).toContain(question)
        app.getItem.mockImplementationOnce(read)
        view.click('替换')
      },
      view => {
        expect(view.notices).toEqual([error + '：清单（检查 材料 整理）'])
        expect(view.draft).toEqual({ label: '已有名称', body: '已有内容' })
        expect(view.field(editBody).value).toBe('本地编辑')
        expect(view.buttons.has('替换')).toBe(false)
        expect(app.body.focus).not.toHaveBeenCalled()
        copy(view)
      },
      view => {
        expect(view.notices).toEqual([question])
        view.click('替换')
      },
      view => {
        expect(view.draft.body).toBe(source.body)
        expect(view.field(editBody).value).toBe('本地编辑')
        app.expectFocus(source.body)
      },
    )
    expect(app.onAdd).not.toHaveBeenCalled()
    expect(app.setItem).not.toHaveBeenCalled()
  })

  it.each([
    ['查找片段', '清单'],
    ['片段名称', '新的草稿名'],
    ['片段内容', '新的正文'],
    [editLabel, '新的来源名'],
    [editBody, '新的来源正文'],
  ])('修改「%s」后清除旧确认', (name, value) => {
    const app = session()
    app.open(
      change('片段内容', '已有草稿'), edit, copy,
      view => {
        expect(view.notices).toContain(question)
        change(name, value)(view)
      },
      view => {
        expect(view.field(name).value).toBe(value)
        expect(view.notices).not.toContain(question)
        expect(view.buttons.has('替换')).toBe(false)
        expect(view.buttons.has('复制为新片段')).toBe(true)
      },
    )
    expect(app.setItem).not.toHaveBeenCalled()
  })
})

it('复制后保留查找和待撤销的删除，撤销时副本也不丢失', () => {
  const app = session()
  app.open(
    click('删除片段：计划（列出步骤）'), change('查找片段', ' 清单 '), edit, copy,
    view => {
      expect(view.field('查找片段').value).toBe(' 清单 ')
      expect(view.notices).toContain('已删除片段：计划（列出步骤）')
      expect(app.setItem).toHaveBeenCalledOnce()
      view.click('撤销')
    },
    view => {
      expect(view.field('查找片段').value).toBe(' 清单 ')
      expect(view.buttons.has('撤销')).toBe(false)
      expect(view.draft).toEqual({ label: '清单（副本）', body: source.body })
      app.expectFocus(source.body)
    },
  )
  expect(app.saved()).toEqual([source, other])
  expect(app.setItem).toHaveBeenCalledTimes(2)
})
