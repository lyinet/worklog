import { Children, isValidElement, useRef, useState, type JSX, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TagManagerSheet, type TagManagerSheetProps } from './TagManagerSheet'

vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof import('react')>()
  return {
    ...react,
    useState: vi.fn(react.useState),
    useRef: vi.fn(react.useRef),
    useEffect: vi.fn(),
    useMemo: (compute: () => unknown) => compute(),
  }
})

afterEach(() => { vi.resetAllMocks() })

function controls(node: ReactNode, type: 'button' | 'input'): JSX.Element[] {
  const matches: JSX.Element[] = []
  Children.forEach(node, (child) => {
    if (!isValidElement<{ children?: ReactNode }>(child)) return
    if (child.type === type) matches.push(child)
    else matches.push(...controls(child.props.children, type))
  })
  return matches
}

function openSheet(sourceTag = '写生') {
  const onRenameTag = vi.fn<TagManagerSheetProps['onRenameTag']>()
    .mockRejectedValue(new Error('暂时无法保存'))
  const props: TagManagerSheetProps = {
    entries: [
      { id: '1', text: `#${sourceTag} #水彩`, tags: [sourceTag, '水彩'], createdAt: 1, updatedAt: 1 },
    ],
    onClose: vi.fn(),
    onRenameTag,
  }
  const values: unknown[] = []
  const refs: { current: unknown }[] = []
  function render() {
    let stateIndex = 0
    let refIndex = 0
    vi.mocked(useState).mockImplementation((initial?: unknown) => {
      const index = stateIndex++
      if (!(index in values)) values[index] = initial
      return [values[index], (next: unknown) => { values[index] = next }]
    })
    vi.mocked(useRef).mockImplementation((initial: unknown) => {
      const index = refIndex++
      return refs[index] ??= { current: initial }
    })
    return TagManagerSheet(props)
  }

  function click(label: string) {
    const button = controls(render(), 'button').find((item) => renderToStaticMarkup(item).includes(label))
    if (!button || button.props.disabled) throw new Error(`没有可点击的按钮：${label}`)
    button.props.onClick()
  }
  function target() {
    const input = controls(render(), 'input').find((item) => item.props['aria-label'] === '目标标签')
    if (!input) throw new Error('未找到目标标签输入框')
    return input.props
  }
  function change(value: string) {
    target().onChange({ target: { value } })
  }
  function addTag(tag: string) {
    const index = props.entries.length + 1
    props.entries = [
      ...props.entries,
      { id: String(index), text: `#${tag}`, tags: [tag], createdAt: index, updatedAt: index },
    ]
  }
  async function submit(label: '确认重命名' | '确认合并') {
    click('下一步')
    const index = onRenameTag.mock.calls.length
    click(label)
    const result = onRenameTag.mock.results[index]
    if (result?.type !== 'return') throw new Error('未提交标签修改')
    await result.value.catch(() => undefined)
  }
  const html = () => renderToStaticMarkup(render())
  const alert = () => html().match(/<p role="alert"[^>]*>(.*?)<\/p>/)?.[1]
  click(`#${sourceTag}`)
  return { onRenameTag, target, change, addTag, click, submit, html, alert }
}

describe('标签管理保存失败提示', () => {
  it('重命名失败时显示规范化的目标，保留来源和原始草稿', async () => {
    const sheet = openSheet()
    sheet.change('#Sketch')
    await sheet.submit('确认重命名')

    expect(sheet.onRenameTag).toHaveBeenCalledWith('写生', 'sketch')
    expect(sheet.alert()).toBe('保存失败，未修改记录。请重试：#写生 重命名为 #sketch')
    expect(sheet.alert()).not.toContain('##')
    expect(sheet.html()).toMatch(/<label[^>]*>将 <span[^>]*>#写生<\/span> 改为/)
    expect(sheet.target().value).toBe('#Sketch')
  })

  it('合并失败时显示来源和已有目标，标签前只有一个井号', async () => {
    const sheet = openSheet()
    sheet.change('#水彩')
    await sheet.submit('确认合并')

    expect(sheet.alert()).toBe('保存失败，未修改记录。请重试：#写生 合并到 #水彩')
    expect(sheet.alert()).not.toContain('##')
    expect(sheet.target().value).toBe('#水彩')
  })

  it('长标签显示完整，提示段落允许在任意位置换行', async () => {
    const source = 'garden'.repeat(16)
    const target = 'meadow'.repeat(16)
    const sheet = openSheet(source)
    sheet.change(target)
    await sheet.submit('确认重命名')

    expect(sheet.alert()).toBe(`保存失败，未修改记录。请重试：#${source} 重命名为 #${target}`)
    const paragraph = sheet.html().match(/<p role="alert"[^>]*>/)?.[0]
    expect(paragraph).toContain('min-w-0')
    expect(paragraph).toContain('[overflow-wrap:anywhere]')
  })

  it('失败后编辑目标会清除提示', async () => {
    const sheet = openSheet()
    sheet.change('素描')
    await sheet.submit('确认重命名')
    expect(sheet.alert()).toBeDefined()

    sheet.change('速写')
    expect(sheet.alert()).toBeUndefined()
    expect(sheet.target().value).toBe('速写')
  })

  it('重试成功后回到列表并显示成功消息', async () => {
    const sheet = openSheet()
    sheet.change('素描')
    await sheet.submit('确认重命名')
    expect(sheet.alert()).toBeDefined()

    sheet.onRenameTag.mockResolvedValueOnce({
      kind: 'rename', sourceTag: '写生', targetTag: '素描', affectedCount: 1,
    })
    await sheet.submit('确认重命名')
    expect(sheet.onRenameTag).toHaveBeenNthCalledWith(2, '写生', '素描')
    expect(sheet.alert()).toBeUndefined()
    expect(sheet.html()).toContain('aria-label="查找标签"')
    expect(sheet.html()).toMatch(/<p role="status"[^>]*>已将 #写生 重命名为 #素描，修改了 1 条记录<\/p>/)
  })

  it('不改草稿连续失败两次仍提示同一操作，第三次成功后清除提示', async () => {
    const sheet = openSheet()
    sheet.change('#速写')
    for (let attempt = 1; attempt <= 2; attempt++) {
      await sheet.submit('确认重命名')
      expect(sheet.onRenameTag).toHaveBeenNthCalledWith(attempt, '写生', '速写')
      expect(sheet.alert()).toBe('保存失败，未修改记录。请重试：#写生 重命名为 #速写')
      expect(sheet.target().value).toBe('#速写')
    }

    sheet.onRenameTag.mockResolvedValueOnce({
      kind: 'rename', sourceTag: '写生', targetTag: '速写', affectedCount: 1,
    })
    await sheet.submit('确认重命名')
    expect(sheet.onRenameTag).toHaveBeenNthCalledWith(3, '写生', '速写')
    expect(sheet.alert()).toBeUndefined()
    expect(sheet.html()).toContain('已将 #写生 重命名为 #速写，修改了 1 条记录')
  })

  it('重命名失败后改填已有标签，再次失败时提示合并', async () => {
    const sheet = openSheet()
    sheet.change('速写')
    await sheet.submit('确认重命名')
    expect(sheet.alert()).toBe('保存失败，未修改记录。请重试：#写生 重命名为 #速写')

    sheet.change('水彩')
    await sheet.submit('确认合并')
    expect(sheet.onRenameTag).toHaveBeenNthCalledWith(2, '写生', '水彩')
    expect(sheet.alert()).toBe('保存失败，未修改记录。请重试：#写生 合并到 #水彩')
  })

  it('合并失败后改填新标签，再次失败时提示重命名', async () => {
    const sheet = openSheet()
    sheet.change('水彩')
    await sheet.submit('确认合并')
    expect(sheet.alert()).toBe('保存失败，未修改记录。请重试：#写生 合并到 #水彩')

    sheet.change('素描')
    await sheet.submit('确认重命名')
    expect(sheet.onRenameTag).toHaveBeenNthCalledWith(2, '写生', '素描')
    expect(sheet.alert()).toBe('保存失败，未修改记录。请重试：#写生 重命名为 #素描')
  })

  it('记录变化只更新预览，直到再次提交失败才更新提示中的操作', async () => {
    const sheet = openSheet()
    sheet.change('素描')
    await sheet.submit('确认重命名')

    sheet.addTag('素描')
    expect(sheet.html()).toContain('合并到 #素描 · 将修改 1 条记录')
    expect(sheet.alert()).toBe('保存失败，未修改记录。请重试：#写生 重命名为 #素描')

    await sheet.submit('确认合并')
    expect(sheet.alert()).toBe('保存失败，未修改记录。请重试：#写生 合并到 #素描')
  })

  it('合并失败后快速选择其他标签，先清除提示，再按新目标提示失败', async () => {
    const sheet = openSheet()
    sheet.addTag('油画')
    sheet.click('#水彩')
    await sheet.submit('确认合并')
    expect(sheet.alert()).toBe('保存失败，未修改记录。请重试：#写生 合并到 #水彩')

    sheet.click('#油画')
    expect(sheet.alert()).toBeUndefined()
    expect(sheet.target().value).toBe('油画')
    await sheet.submit('确认合并')
    expect(sheet.onRenameTag).toHaveBeenNthCalledWith(2, '写生', '油画')
    expect(sheet.alert()).toBe('保存失败，未修改记录。请重试：#写生 合并到 #油画')
  })

  it('失败后返回列表再选同一标签，提示消失且输入为空', async () => {
    const sheet = openSheet()
    sheet.change('素描')
    await sheet.submit('确认重命名')
    expect(sheet.alert()).toBeDefined()

    sheet.click('返回列表')
    expect(sheet.html()).toContain('aria-label="查找标签"')
    expect(sheet.alert()).toBeUndefined()
    sheet.click('#写生')
    expect(sheet.alert()).toBeUndefined()
    expect(sheet.target().value).toBe('')
  })

  it('再次确认时隐藏失败提示，返回修改后只保留草稿', async () => {
    const sheet = openSheet()
    sheet.change('#水彩')
    await sheet.submit('确认合并')
    expect(sheet.alert()).toBeDefined()

    sheet.click('下一步')
    expect(sheet.html()).toContain('将 #写生 合并到 #水彩？')
    expect(sheet.alert()).toBeUndefined()
    sheet.click('返回修改')
    expect(sheet.alert()).toBeUndefined()
    expect(sheet.target().value).toBe('#水彩')
    expect(sheet.onRenameTag).toHaveBeenCalledOnce()
  })

  it('按小写名称合并，提示保留下划线、连字符和数字，草稿保留大小写', async () => {
    const sheet = openSheet('art_2-day')
    sheet.addTag('lake_3-blue')
    sheet.change('#Lake_3-Blue')
    await sheet.submit('确认合并')

    expect(sheet.onRenameTag).toHaveBeenCalledWith('art_2-day', 'lake_3-blue')
    expect(sheet.alert()).toBe('保存失败，未修改记录。请重试：#art_2-day 合并到 #lake_3-blue')
    expect(sheet.target().value).toBe('#Lake_3-Blue')
  })

  it.each([
    { label: '中文', source: '山间写生'.repeat(14), target: '湖边水彩'.repeat(14) },
    { label: '无空格英文', source: 'meadow'.repeat(12), target: 'orchard'.repeat(10) },
  ])('$label长标签合并失败时完整显示来源和目标', async ({ source, target }) => {
    const sheet = openSheet(source)
    sheet.addTag(target)
    sheet.change(target)
    await sheet.submit('确认合并')

    expect(sheet.onRenameTag).toHaveBeenCalledWith(source, target)
    expect(sheet.alert()).toBe(`保存失败，未修改记录。请重试：#${source} 合并到 #${target}`)
    expect(sheet.target().value).toBe(target)
  })

  it('合并失败后直接重试成功，回到列表并显示合并结果', async () => {
    const sheet = openSheet()
    sheet.click('#水彩')
    await sheet.submit('确认合并')
    expect(sheet.alert()).toBeDefined()

    sheet.onRenameTag.mockResolvedValueOnce({
      kind: 'merge', sourceTag: '写生', targetTag: '水彩', affectedCount: 1,
    })
    await sheet.submit('确认合并')
    expect(sheet.onRenameTag).toHaveBeenNthCalledWith(2, '写生', '水彩')
    expect(sheet.alert()).toBeUndefined()
    expect(sheet.html()).toContain('aria-label="查找标签"')
    expect(sheet.html()).toMatch(/<p role="status"[^>]*>已将 #写生 合并到 #水彩，修改了 1 条记录<\/p>/)
  })
})
