type ClearNotice = { message: string; undo?: () => void }

// 顶部提示会离开原行。清除和撤销失败都使用清除时的日期。
export function showDayNoteClearNotice<T extends { day: string }>(
  cleared: T,
  pending: { current: T | null },
  setNotice: (notice: ClearNotice | null) => void,
  restore: (note: T) => string | null | undefined,
) {
  const { day } = cleared
  pending.current = cleared
  setNotice({
    message: `已清除 ${day} 的备注`,
    undo() {
      // 先消费当前快照，重复点击和被替换的旧按钮都不能再次恢复。
      if (pending.current !== cleared) return
      pending.current = null
      const error = restore(cleared)
      setNotice(error ? { message: `${error}：${day}` } : null)
    },
  })
}
