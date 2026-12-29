import type { JSX } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TagManagerSheet, type TagManagerSheetProps } from './TagManagerSheet'
import { elements, renderWithHooks } from './noticeAuditTestUtils'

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

function openSheet() {
  const onClose = vi.fn()
  const onRenameTag = vi.fn<TagManagerSheetProps['onRenameTag']>()
    .mockRejectedValue(new Error('暂时无法保存'))
  const tags = ['写生', '水彩', '＃水彩']
  const entries = [{ id: '1', text: '#写生 #水彩 #＃水彩', tags, createdAt: 1, updatedAt: 1 }]
  const render = renderWithHooks(() => TagManagerSheet({ entries, onClose, onRenameTag }))

  function get(matches: (item: JSX.Element) => boolean) {
    const item = elements(render()).find(matches)
    if (!item) throw new Error('未找到标签管理控件')
    return item
  }
  const dialog = () => render().props
  const backdrop = () => get(item => item.props['aria-label'] === '关闭标签管理').props
  const target = () => get(item => item.props['aria-label'] === '目标标签').props
  const change = (value: string) => target().onChange({ target: { value } })
  const button = (label: string) => get(item => item.type === 'button' && renderToStaticMarkup(item).includes(label)).props
  const alert = () => elements(render()).find(item => item.props.role === 'alert')?.props.children
  const html = () => renderToStaticMarkup(render())

  function click(label: string) {
    const control = button(label)
    expect(control.disabled).toBeFalsy()
    control.onClick()
  }
  async function confirm(label: '确认合并' | '确认重命名') {
    const index = onRenameTag.mock.calls.length
    click(label)
    const result = onRenameTag.mock.results[index]
    if (result?.type !== 'return') throw new Error('未提交标签修改')
    await result.value.catch(() => undefined)
  }
  function cancel() {
    const preventDefault = vi.fn()
    dialog().onCancel({ preventDefault })
    expect(preventDefault).toHaveBeenCalledOnce()
  }
  click('#写生')
  return { onClose, onRenameTag, dialog, backdrop, target, change, button, alert, html, click, confirm, cancel }
}

describe('标签管理失败后的目标与确认摘要', () => {
  it('全角前缀后的英文按小写提交，连续失败保留原稿和完整的特殊字符', async () => {
    const sheet = openSheet()
    sheet.change('＃Lake_2-🌿')
    for (let attempt = 1; attempt <= 2; attempt++) {
      expect(sheet.html()).toContain('重命名为 #lake_2-🌿 · 将修改 1 条记录')
      sheet.click('下一步')
      expect(sheet.button('确认重命名')['aria-describedby']).toBe('tag-confirm')
      expect(sheet.html()).toContain('将 #写生 重命名为 #lake_2-🌿？')
      await sheet.confirm('确认重命名')
      expect(sheet.onRenameTag).toHaveBeenNthCalledWith(attempt, '写生', 'lake_2-🌿')
      expect(sheet.alert()).toBe('保存失败，未修改记录。请重试：#写生 重命名为 #lake_2-🌿')
      expect(sheet.target().value).toBe('＃Lake_2-🌿')
      expect(sheet.target()['aria-invalid']).toBe(false)
      expect(sheet.target()['aria-describedby']).toBe('tag-preview')
    }
  })

  it('合并失败后快速改选带全角井号的标签，重试成功仍指向新目标', async () => {
    const sheet = openSheet()
    sheet.change('＃水彩')
    sheet.click('下一步')
    await sheet.confirm('确认合并')
    expect(sheet.alert()).toBe('保存失败，未修改记录。请重试：#写生 合并到 #水彩')

    sheet.click('#＃水彩')
    expect(sheet.alert()).toBeUndefined()
    expect(sheet.target().value).toBe('#＃水彩')
    expect(sheet.button('#水彩')['aria-pressed']).toBe(false)
    expect(sheet.button('#＃水彩')['aria-pressed']).toBe(true)
    expect(sheet.html()).toContain('合并到 #＃水彩 · 将修改 1 条记录')
    sheet.click('下一步')
    expect(sheet.button('确认合并')['aria-describedby']).toBe('tag-confirm')
    expect(sheet.html()).toContain('将 #写生 合并到 #＃水彩？')
    await sheet.confirm('确认合并')
    expect(sheet.onRenameTag).toHaveBeenNthCalledWith(2, '写生', '＃水彩')
    expect(sheet.alert()).toBe('保存失败，未修改记录。请重试：#写生 合并到 #＃水彩')

    sheet.onRenameTag.mockResolvedValueOnce({
      kind: 'merge', sourceTag: '写生', targetTag: '＃水彩', affectedCount: 1,
    })
    sheet.click('下一步')
    await sheet.confirm('确认合并')
    expect(sheet.onRenameTag).toHaveBeenNthCalledWith(3, '写生', '＃水彩')
    expect(sheet.alert()).toBeUndefined()
    expect(sheet.html()).toContain('已将 #写生 合并到 #＃水彩，修改了 1 条记录')
  })

  it('失败后改填含全角空格或不换行空格的名称，只显示校验原因', async () => {
    const sheet = openSheet()
    sheet.change('山景')
    sheet.click('下一步')
    await sheet.confirm('确认重命名')
    expect(sheet.alert()).toBeDefined()
    for (const draft of ['＃水\u3000彩', '＃水\u00a0彩']) {
      sheet.change(draft)
      expect(sheet.alert()).toBeUndefined()
      expect(sheet.target().value).toBe(draft)
      expect(sheet.target()['aria-invalid']).toBe(true)
      expect(sheet.html()).toContain('标签名不能含空白、# 或分隔标点')
      expect(sheet.button('下一步').disabled).toBe(true)
    }
    expect(sheet.onRenameTag).toHaveBeenCalledOnce()
  })
})

describe('标签管理的键盘与关闭操作', () => {
  it('失败后组合输入、键码 229 和重复 Enter 都保留编辑状态，普通 Enter 才进入确认', async () => {
    const sheet = openSheet()
    sheet.change('＃水彩')
    sheet.click('下一步')
    await sheet.confirm('确认合并')

    function enter(isComposing: boolean, keyCode: number, repeat: boolean) {
      const preventDefault = vi.fn()
      sheet.target().onKeyDown({ key: 'Enter', nativeEvent: { isComposing }, keyCode, repeat, preventDefault })
      return preventDefault
    }
    expect(enter(true, 13, false)).not.toHaveBeenCalled()
    expect(enter(false, 229, false)).not.toHaveBeenCalled()
    expect(enter(false, 13, true)).toHaveBeenCalledOnce()
    expect(sheet.target().value).toBe('＃水彩')
    expect(sheet.alert()).toBe('保存失败，未修改记录。请重试：#写生 合并到 #水彩')

    expect(enter(false, 13, false)).toHaveBeenCalledOnce()
    expect(sheet.alert()).toBeUndefined()
    expect(sheet.dialog()['aria-describedby']).toBe('tag-confirm')
    const preventDefault = vi.fn()
    sheet.dialog().onKeyDown({ key: 'Enter', repeat: true, preventDefault })
    expect(preventDefault).toHaveBeenCalledOnce()
    expect(sheet.onRenameTag).toHaveBeenCalledOnce()
    sheet.click('返回修改')
    expect(sheet.alert()).toBeUndefined()
    expect(sheet.target().value).toBe('＃水彩')
  })

  it('编辑、确认和保存失败后，Escape 与背景都能关闭面板', async () => {
    for (const stage of ['编辑', '确认', '失败']) {
      const sheet = openSheet()
      sheet.change('山景')
      if (stage !== '编辑') sheet.click('下一步')
      if (stage === '失败') {
        await sheet.confirm('确认重命名')
        expect(sheet.alert()).toBeDefined()
      }
      expect(sheet.dialog()['aria-busy']).toBe(false)
      sheet.cancel()
      expect(sheet.onClose).toHaveBeenCalledOnce()
      expect(sheet.backdrop().disabled).toBe(false)
      sheet.backdrop().onClick()
      expect(sheet.onClose).toHaveBeenCalledTimes(2)
    }
  })

  it('保存开始即阻止背景和 Escape 关闭，忙碌期间保留摘要，失败后恢复可操作状态', async () => {
    const sheet = openSheet()
    expect(sheet.dialog()['aria-labelledby']).toBe('tag-manager-title')
    expect(sheet.html()).toMatch(/<h2 id="tag-manager-title"[^>]*>标签管理<\/h2>/)
    sheet.change('山景')
    sheet.click('下一步')
    const backdrop = sheet.backdrop()
    const saving = sheet.confirm('确认重命名')
    // 当前事件处理结束前，背景按钮还没有重新渲染。
    backdrop.onClick()
    expect(sheet.onClose).not.toHaveBeenCalled()
    expect(sheet.dialog()['aria-busy']).toBe(true)
    expect(sheet.backdrop().disabled).toBe(true)
    expect(sheet.button('保存中…').disabled).toBe(true)
    expect(sheet.button('保存中…')['aria-describedby']).toBe('tag-confirm')
    expect(sheet.html()).toContain('将 #写生 重命名为 #山景？')
    sheet.cancel()
    expect(sheet.onClose).not.toHaveBeenCalled()

    await saving
    expect(sheet.dialog()['aria-busy']).toBe(false)
    expect(sheet.dialog()['aria-describedby']).toBeUndefined()
    expect(sheet.alert()).toBe('保存失败，未修改记录。请重试：#写生 重命名为 #山景')
    expect(sheet.backdrop().disabled).toBe(false)
    sheet.cancel()
    expect(sheet.onClose).toHaveBeenCalledOnce()
  })
})
