interface ShortcutEvent {
  key: string
  metaKey?: boolean
  ctrlKey?: boolean
  altKey?: boolean
  shiftKey?: boolean
  isComposing?: boolean
  keyCode?: number
  defaultPrevented?: boolean
  target?: { tagName?: string; isContentEditable?: boolean } | null
}

interface ShortcutContext {
  isEditable?: boolean
  panelOpen: boolean
  searchOpen: boolean
}

type ShortcutAction = 'open-search' | 'focus-capture' | 'close-topmost'

interface EscapeContext {
  nativeDialogOpen: boolean
  statsOpen: boolean
  keptOpen: boolean
  menuOpen: boolean
  selectionOpen?: boolean
  searchOpen: boolean
}

/** 返回全局监听需要关闭的层。原生弹窗由浏览器发出 cancel，不能拦截按键。 */
export function escapeTarget(context: EscapeContext) {
  if (context.nativeDialogOpen) return null
  if (context.statsOpen) return 'stats'
  if (context.keptOpen) return 'kept'
  if (context.menuOpen) return 'menu'
  if (context.selectionOpen) return 'selection'
  if (context.searchOpen) return 'search'
  return null
}

export function matchShortcut(event: ShortcutEvent, context: ShortcutContext): ShortcutAction | null {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return null

  const key = event.key.toLowerCase()
  if (key === 'escape') return context.panelOpen || context.searchOpen ? 'close-topmost' : null
  if (context.panelOpen || event.altKey) return null
  if (event.metaKey || event.ctrlKey) return key === 'k' ? 'open-search' : null

  const target = event.target
  if (context.isEditable || target?.isContentEditable || /^(input|textarea|select)$/i.test(target?.tagName ?? '')) {
    return null
  }
  if (key === '/') return 'open-search'
  if (key === 'n') return 'focus-capture'
  return null
}
