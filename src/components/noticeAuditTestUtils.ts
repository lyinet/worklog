import { Children, isValidElement, useRef, useState, type JSX, type ReactNode } from 'react'
import { vi } from 'vitest'

export function elements(node: ReactNode): JSX.Element[] {
  const result: JSX.Element[] = []
  Children.forEach(node, child => {
    if (isValidElement<{ children?: ReactNode }>(child)) {
      result.push(child, ...elements(child.props.children))
    }
  })
  return result
}

// 让同一组件在逐次调用事件处理函数后保留状态和引用。
export function renderWithHooks<T>(component: () => T) {
  const states: unknown[] = []
  const refs: { current: unknown }[] = []
  return () => {
    let stateIndex = 0
    let refIndex = 0
    vi.mocked(useState).mockImplementation((initial?: unknown) => {
      const index = stateIndex++
      if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial
      return [states[index], (next: unknown) => {
        states[index] = typeof next === 'function' ? next(states[index]) : next
      }]
    })
    vi.mocked(useRef).mockImplementation((initial: unknown) => {
      const index = refIndex++
      return refs[index] ??= { current: initial }
    })
    return component()
  }
}
