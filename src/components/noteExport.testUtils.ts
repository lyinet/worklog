import { Children, isValidElement, type ComponentProps, type ReactNode } from 'react'
import { NoteLineBreaks } from './NoteLineBreaks'

// 静态渲染不派发 DOM 事件。从本轮 JSX 取出开关与按钮的实际回调，供同一实例的下一轮渲染使用。
export function noteExportControls(view: ReactNode) {
  type Option = ComponentProps<typeof NoteLineBreaks>
  type ElementProps = { children?: ReactNode; 'aria-label'?: string; onClick?: () => void }
  type Input = {
    checked?: boolean
    disabled?: boolean
    onChange: (event: { currentTarget: { checked: boolean } | { value: string } }) => void
  }
  const options: Option[] = []
  const buttons = new Map<string, () => void>()
  const inputs = new Map<string, Input>()

  function visit(nodes: ReactNode, caption?: string) {
    Children.forEach(nodes, node => {
      if (isValidElement<Option>(node) && node.type === NoteLineBreaks) {
        options.push(node.props)
      } else if (isValidElement<ElementProps>(node)) {
        const { children, onClick, 'aria-label': ariaLabel } = node.props
        if (node.type === 'button' && onClick) {
          // 菜单按钮的主文案后可能跟着分组提示，总览日期在按钮的首个 span 内。
          const first = Children.toArray(children)[0]
          const label = ariaLabel ?? (isValidElement<ElementProps>(first) && first.type === 'span'
            ? Children.toArray(first.props.children)[0]
            : first)
          if (typeof label === 'string') buttons.set(label, onClick)
        }
        if ((node.type === 'input' || node.type === 'textarea') && isValidElement<Input>(node)) {
          const label = ariaLabel ?? caption
          if (label) inputs.set(label, node.props)
        }
        const text = node.type === 'label'
          ? Children.toArray(children).find(child => typeof child === 'string')
          : undefined
        visit(children, text)
      }
    })
  }
  visit(view)
  function input(label: string) {
    const field = inputs.get(label)
    if (!field) throw new Error('没有输入框：' + label)
    return field
  }
  return {
    option: options[0],
    input,
    hasButton: (label: string) => buttons.has(label),
    change(label: string, value: string | boolean) {
      const field = input(label)
      if (field.disabled) throw new Error('输入框已禁用：' + label)
      field.onChange({ currentTarget: typeof value === 'boolean' ? { checked: value } : { value } })
    },
    click(label: string) {
      const action = buttons.get(label)
      if (!action) throw new Error('没有按钮：' + label)
      action()
    },
  }
}
