import { Children, isValidElement, type ComponentProps, type ReactNode } from 'react'
import { NoteLineBreaks } from './NoteLineBreaks'

// 静态渲染不派发 DOM 事件。从本轮 JSX 取出开关与按钮的实际回调，供同一实例的下一轮渲染使用。
export function noteExportControls(view: ReactNode) {
  type Option = ComponentProps<typeof NoteLineBreaks>
  type ElementProps = { children?: ReactNode; 'aria-label'?: string; onClick?: () => void }
  const options: Option[] = []
  const buttons = new Map<string, () => void>()

  function visit(nodes: ReactNode) {
    Children.forEach(nodes, node => {
      if (isValidElement<Option>(node) && node.type === NoteLineBreaks) {
        options.push(node.props)
      } else if (isValidElement<ElementProps>(node)) {
        const { children, onClick } = node.props
        if (node.type === 'button' && onClick) {
          // 菜单下载按钮的主文案后还可能跟着分组提示。
          const label = node.props['aria-label'] ?? Children.toArray(children)[0]
          if (typeof label === 'string') buttons.set(label, onClick)
        }
        visit(children)
      }
    })
  }
  visit(view)
  return {
    option: options[0],
    click(label: string) {
      const action = buttons.get(label)
      if (!action) throw new Error('没有按钮：' + label)
      action()
    },
  }
}
