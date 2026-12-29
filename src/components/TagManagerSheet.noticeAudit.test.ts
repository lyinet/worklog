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

function openSheet(source = '写生') {
  const onRenameTag = vi.fn<TagManagerSheetProps['onRenameTag']>()
    .mockRejectedValue(new Error('暂时无法保存'))
  const tags = [source, '水彩', '＃水彩']
  const props: TagManagerSheetProps = {
    entries: [{ id: '1', text: tags.map(tag => '#' + tag).join(' '), tags, createdAt: 1, updatedAt: 1 }],
    onClose: vi.fn(),
    onRenameTag,
  }
  const render = renderWithHooks(() => TagManagerSheet(props))

  function get(matches: (item: JSX.Element) => boolean) {
    const item = elements(render()).find(matches)
    if (!item) throw new Error('未找到标签管理控件')
    return item
  }
  const target = () => get(item => item.props['aria-label'] === '目标标签').props
  const change = (value: string) => target().onChange({ target: { value } })
  const button = (label: string) => get(item => item.type === 'button' && renderToStaticMarkup(item).includes(label))
  function click(label: string) {
    const item = button(label)
    expect(item.props.disabled).toBeFalsy()
    item.props.onClick()
  }
  async function confirm(label: '确认合并' | '确认重命名') {
    click(label)
    const result = onRenameTag.mock.results[0]
    if (result?.type !== 'return') throw new Error('未提交标签修改')
    await result.value.catch(() => undefined)
  }
  click('#' + source)
  return { props, onRenameTag, get, target, change, button, click, confirm, html: () => renderToStaticMarkup(render()) }
}

describe('标签管理提示与目标输入', () => {
  it('初始输入不标错，校验原因显示在目标输入关联的预览段落', () => {
    const sheet = openSheet()
    expect(sheet.target()['aria-invalid']).toBe(false)
    function checkError(value: string, reason: string) {
      sheet.change(value)
      expect(sheet.target()['aria-invalid']).toBe(true)
      expect(sheet.target()['aria-describedby']).toBe('tag-preview')
      const preview = sheet.get(item => item.props.id === 'tag-preview')
      expect(preview.props['aria-live']).toBe('polite')
      expect(renderToStaticMarkup(preview)).toContain('>' + reason + '<')
      expect(sheet.button('下一步').props.disabled).toBe(true)
    }
    checkError('＃', '请输入标签名')
    checkError('水 彩', '标签名不能含空白、# 或分隔标点')
    checkError('＃写生', '新旧标签相同')
    sheet.props.entries = []
    checkError('山景', '没有可修改的记录')
  })

  it('手输全角前缀与查找一致，合并预览、确认、提交和成功提示指向同一目标', async () => {
    const sheet = openSheet()
    sheet.change('＃水彩')
    expect(sheet.html()).toContain('合并到 #水彩 · 将修改 1 条记录')
    sheet.click('下一步')
    expect(sheet.get(item => item.type === 'dialog').props['aria-describedby']).toBe('tag-confirm')
    expect(sheet.button('返回修改').props['aria-describedby']).toBe('tag-confirm')
    const confirmation = renderToStaticMarkup(sheet.get(item => item.props.id === 'tag-confirm'))
    expect(confirmation).toContain('将 #写生 合并到 #水彩？')
    expect(confirmation).toContain('将改写 1 条记录的正文，自动去重，无法撤销。')
    sheet.onRenameTag.mockResolvedValueOnce({
      kind: 'merge', sourceTag: '写生', targetTag: '水彩', affectedCount: 1,
    })
    await sheet.confirm('确认合并')
    expect(sheet.onRenameTag).toHaveBeenCalledWith('写生', '水彩')
    expect(sheet.get(item => item.props.role === 'status').props.children)
      .toBe('已将 #写生 合并到 #水彩，修改了 1 条记录')
  })

  it('重命名保存失败独立播报，不把有效目标标为输入错误', async () => {
    const sheet = openSheet()
    sheet.change('＃山景')
    sheet.click('下一步')
    await sheet.confirm('确认重命名')
    expect(sheet.get(item => item.props.role === 'alert').props.children)
      .toBe('保存失败，未修改记录。请重试：#写生 重命名为 #山景')
    expect(sheet.target().value).toBe('＃山景')
    expect(sheet.target()['aria-describedby']).toBe('tag-preview')
    expect(sheet.target()['aria-invalid']).toBe(false)
    sheet.change('海边')
    expect(sheet.html()).not.toContain('role="alert"')
  })

  it('快速合并保留已有来源和目标名称开头的全角井号', async () => {
    const sheet = openSheet('＃写生')
    sheet.click('#＃水彩')
    expect(sheet.button('#＃水彩').props['aria-pressed']).toBe(true)
    expect(sheet.button('#水彩').props['aria-pressed']).toBe(false)
    expect(sheet.html()).toContain('合并到 #＃水彩 · 将修改 1 条记录')
    sheet.click('下一步')
    await sheet.confirm('确认合并')
    expect(sheet.onRenameTag).toHaveBeenCalledWith('＃写生', '＃水彩')
    expect(sheet.get(item => item.props.role === 'alert').props.children)
      .toBe('保存失败，未修改记录。请重试：#＃写生 合并到 #＃水彩')
  })

  it('全角前缀选中普通标签，合并失败后保留原始草稿和预览关联', async () => {
    const sheet = openSheet()
    sheet.change('水彩')
    const preview = () => renderToStaticMarkup(sheet.get(item => item.props.id === 'tag-preview'))
    const plain = preview()
    sheet.change('＃水彩')
    expect(preview()).toBe(plain)
    expect(sheet.button('#水彩').props['aria-pressed']).toBe(true)
    expect(sheet.button('#＃水彩').props['aria-pressed']).toBe(false)
    sheet.click('下一步')
    await sheet.confirm('确认合并')
    expect(sheet.get(item => item.props.role === 'alert').props.children)
      .toBe('保存失败，未修改记录。请重试：#写生 合并到 #水彩')
    expect(sheet.target().value).toBe('＃水彩')
    expect(sheet.target()['aria-describedby']).toBe('tag-preview')
    expect(sheet.target()['aria-invalid']).toBe(false)
    expect(preview()).toBe(plain)
  })

  it('手输半角前缀后保留标签名中的全角井号', async () => {
    const sheet = openSheet()
    sheet.change('#＃水彩')
    expect(sheet.button('#＃水彩').props['aria-pressed']).toBe(true)
    expect(sheet.button('#水彩').props['aria-pressed']).toBe(false)
    sheet.click('下一步')
    expect(sheet.html()).toContain('将 #写生 合并到 #＃水彩？')
    await sheet.confirm('确认合并')
    expect(sheet.onRenameTag).toHaveBeenCalledExactlyOnceWith('写生', '＃水彩')
    expect(sheet.target().value).toBe('#＃水彩')
  })

  it('全角前缀后的英文在重命名确认和成功提示中转为小写，返回修改时保留原样', async () => {
    const sheet = openSheet()
    sheet.props.entries = [
      ...sheet.props.entries,
      { id: '2', text: '#写生', tags: ['写生'], createdAt: 2, updatedAt: 2 },
    ]
    sheet.change('＃Sketch')
    sheet.click('下一步')
    const confirmation = renderToStaticMarkup(sheet.get(item => item.props.id === 'tag-confirm'))
    expect(confirmation).toContain('将 #写生 重命名为 #sketch？')
    expect(confirmation).toContain('将改写 2 条记录的正文，自动去重，无法撤销。')
    sheet.click('返回修改')
    expect(sheet.target().value).toBe('＃Sketch')
    sheet.click('下一步')
    sheet.onRenameTag.mockResolvedValueOnce({
      kind: 'rename', sourceTag: '写生', targetTag: 'sketch', affectedCount: 2,
    })
    await sheet.confirm('确认重命名')
    expect(sheet.onRenameTag).toHaveBeenCalledExactlyOnceWith('写生', 'sketch')
    expect(sheet.get(item => item.props.role === 'status').props.children)
      .toBe('已将 #写生 重命名为 #sketch，修改了 2 条记录')
  })

  it.each(['＃ 水彩', '＃，水彩', '＃#水彩'])('全角前缀后有非法字符时保留草稿并阻止提交「%s」', value => {
    const sheet = openSheet()
    sheet.change(value)
    expect(sheet.target().value).toBe(value)
    expect(sheet.target()['aria-invalid']).toBe(true)
    expect(renderToStaticMarkup(sheet.get(item => item.props.id === 'tag-preview')))
      .toContain('>标签名不能含空白、# 或分隔标点<')
    expect(sheet.button('下一步').props.disabled).toBe(true)
    expect(sheet.onRenameTag).not.toHaveBeenCalled()
  })
})
