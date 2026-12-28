import { useEffect, useRef } from 'react'
import { MAX_FILTER_PRESETS } from '../domain/filterPresets'
import { MAX_SNIPPETS } from '../domain/snippets'
import type { BackupDiff, Entry } from '../domain/types'

interface BackupImportPreviewProps {
  diff: BackupDiff
  busy: boolean
  onCancel: () => void
  onConfirm: () => void
}

function sampleText(entry: Entry) {
  const text = entry.text.trim() || '（空正文）'
  return (entry.pinned ? '已置顶 · ' : '') + (text.length > 60 ? text.slice(0, 60) + '…' : text)
}

export function BackupImportPreview({ diff, busy, onCancel, onConfirm }: BackupImportPreviewProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const panel = dialog.current
    if (!panel) return
    panel.showModal()
    return () => panel.close()
  }, [])

  useEffect(() => {
    if (!busy || 'closedBy' in HTMLDialogElement.prototype) return
    // 旧版 WebView 连按 Escape 时可能发出不可取消的关闭请求。
    // 两个按钮禁用后焦点可能回到 body，在按键触发原生关闭前拦截。
    function preventEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') event.preventDefault()
    }
    document.addEventListener('keydown', preventEscape)
    return () => document.removeEventListener('keydown', preventEscape)
  }, [busy])

  const rows = [
    ['新增', '本机没有，导入后新增', diff.added],
    ['更新', '备份修改时间更晚，覆盖本机', diff.updated],
    ['无变化', '备份较旧或时间相同，保留本机', diff.unchanged],
    ['保留本地', '备份里没有，原样保留', diff.localOnly],
  ] as const

  return (
    <dialog
      ref={dialog}
      aria-labelledby="backup-preview-title"
      aria-modal="true"
      aria-busy={busy}
      closedby={busy ? 'none' : 'closerequest'}
      onCancel={(event) => {
        // 兼容尚不支持 closedby 的浏览器。
        event.preventDefault()
        if (!busy) onCancel()
      }}
      className="fixed inset-0 m-0 h-full max-h-none w-full max-w-none items-end bg-transparent text-[#e6e6e8] open:flex backdrop:bg-black/60 backdrop:backdrop-blur-sm"
    >
      <div className="safe-bottom relative mx-auto flex max-h-[85dvh] w-full min-w-0 max-w-lg flex-col rounded-t-3xl border-t border-[#232326] bg-[#131315] p-4">
        <header className="mb-3 px-1">
          <h2 id="backup-preview-title" className="text-[17px] font-semibold">导入预览</h2>
          <p className="mt-1 text-[13px] leading-5 text-[#a1a1a8]">
            按记录 ID 比较，正文和置顶状态一起合并。确认时会重新核对本机记录
            {diff.snippets && (diff.filterPresets ? '、片段' : '和片段')}{diff.filterPresets && '和常用筛选'}。
          </p>
        </header>

        <div className="min-h-0 space-y-3 overflow-y-auto overscroll-contain text-[13px] leading-5">
          <dl className="divide-y divide-[#2b2b30] rounded-xl bg-[#1b1b1f] px-3">
            {rows.map(([label, description, count]) => (
              <div key={label} className="flex items-center justify-between gap-2 py-2.5">
                <dt className="flex items-center gap-2">
                  <span className="w-14 shrink-0 font-medium">{label}</span>
                  <span className="text-[12px] text-[#a1a1a8]">{description}</span>
                </dt>
                <dd className="shrink-0 font-medium tabular-nums">{count} 条</dd>
              </div>
            ))}
          </dl>
          {diff.skipped > 0 && (
            <div className="space-y-1 px-1 text-[#bdbdc4]">
              <p>预计跳过 {diff.skipped} 条{diff.unchanged > 0 && '（含无变化记录）'}</p>
              {diff.invalid > 0 && <p>坏条目 {diff.invalid} 条 · 数据不完整或格式有误</p>}
              {diff.blocked > 0 && <p>不会恢复 {diff.blocked} 条 · 本机已删除或正在等待撤销</p>}
              {diff.duplicates > 0 && <p>重复条目 {diff.duplicates} 条 · 备份内同一 ID 取最新一条，其余跳过</p>}
            </div>
          )}

          {diff.snippets === null && (
            <p className="px-1 text-[#e8b4b4]">无法读取本机常用片段，确认时会重试</p>
          )}
          {diff.snippets && (
            <section className="space-y-1 rounded-xl bg-[#1b1b1f] px-3 py-2.5">
              <h3 className="font-medium text-[#7ee2a8]">常用片段</h3>
              <p className="tabular-nums">
                新增 {diff.snippets.added} · 更新 {diff.snippets.updated} · 无变化 {diff.snippets.unchanged}
              </p>
              {diff.snippets.skipped > 0 && (
                <p className="text-[#bdbdc4]">跳过 {diff.snippets.skipped} 条（重复或已满 {MAX_SNIPPETS} 条）</p>
              )}
              {diff.snippets.invalid > 0 && (
                <p className="text-[#bdbdc4]">无效片段 {diff.snippets.invalid} 条，已忽略</p>
              )}
            </section>
          )}

          {diff.filterPresets === null && (
            <p className="px-1 text-[#e8b4b4]">无法读取本机常用筛选，确认时会重试</p>
          )}
          {diff.filterPresets && (
            <section className="space-y-1 rounded-xl bg-[#1b1b1f] px-3 py-2.5">
              <h3 className="font-medium text-[#7ee2a8]">常用筛选</h3>
              <p className="tabular-nums">
                新增 {diff.filterPresets.added} · 无变化 {diff.filterPresets.unchanged}
              </p>
              {diff.filterPresets.skipped > 0 && (
                <p className="text-[#bdbdc4]">
                  跳过 {diff.filterPresets.skipped} 条（重复或已满 {MAX_FILTER_PRESETS} 个）
                </p>
              )}
              {diff.filterPresets.invalid > 0 && (
                <p className="text-[#bdbdc4]">
                  无效常用筛选 {diff.filterPresets.invalid} 条，已忽略
                </p>
              )}
            </section>
          )}

          {diff.dayNotes === null && (
            <p className="px-1 text-[#e8b4b4]">无法读取本机每日备注，确认时会重试</p>
          )}
          {diff.dayNotes && (
            <section className="space-y-1 rounded-xl bg-[#1b1b1f] px-3 py-2.5">
              <h3 className="font-medium text-[#7ee2a8]">每日备注</h3>
              <p className="tabular-nums">
                新增 {diff.dayNotes.added} · 更新 {diff.dayNotes.updated} · 无变化 {diff.dayNotes.unchanged}
              </p>
              <p className="text-[#bdbdc4]">同一天保留较新的备注，时间相同保留本机。</p>
              {diff.dayNotes.duplicates > 0 && <p>重复备注 {diff.dayNotes.duplicates} 条，已忽略</p>}
              {diff.dayNotes.invalid > 0 && <p>无效备注 {diff.dayNotes.invalid} 条，已忽略</p>}
            </section>
          )}

          {diff.addedSamples.length > 0 && (
            <section className="space-y-2">
              <h3 className="px-1 font-medium text-[#7ee2a8]">新增样例</h3>
              <ul className="divide-y divide-[#2b2b30] rounded-xl border border-[#2b2b30] px-3">
                {diff.addedSamples.map((entry) => (
                  <li key={entry.id} className="break-all py-2">
                    <span className="mr-2 text-[12px] text-[#a1a1a8]">
                      {new Date(entry.updatedAt).toLocaleDateString('zh-CN')}
                    </span>
                    {sampleText(entry)}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {diff.updatedSamples.length > 0 && (
            <section className="space-y-2">
              <h3 className="px-1 font-medium text-[#7ee2a8]">更新样例</h3>
              <ul className="divide-y divide-[#2b2b30] rounded-xl border border-[#2b2b30] px-3">
                {diff.updatedSamples.map(({ local, incoming }) => (
                  <li key={incoming.id} className="space-y-1 break-all py-2">
                    <p className="text-[#a1a1a8]">本机 · {sampleText(local)}</p>
                    <p>备份 · {sampleText(incoming)}</p>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>

        <div className="mt-4 flex shrink-0 gap-3 text-[15px]">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="flex-1 rounded-xl bg-[#242429] py-3 disabled:opacity-40"
          >
            取消
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className="flex-1 rounded-xl bg-[#7ee2a8] py-3 font-medium text-[#102117] disabled:opacity-50"
          >
            {busy ? '导入中…' : '确认导入'}
          </button>
        </div>
      </div>
    </dialog>
  )
}
