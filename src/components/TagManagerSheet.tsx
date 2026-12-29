import { useEffect, useMemo, useRef, useState } from 'react'
import {
  collectTags,
  filterManagedTags,
  normalizeManagedTagQuery,
  previewTagRename,
  type TagRenamePreview,
} from '../domain/tagManage'
import type { Entry } from '../domain/types'

export interface TagManagerSheetProps {
  entries: readonly Entry[]
  onClose: () => void
  onRenameTag: (sourceTag: string, targetTag: string) => Promise<TagRenamePreview>
}

type View =
  | { step: 'list'; focusTag?: string; message?: string }
  | {
      step: 'edit' | 'confirm'
      sourceTag: string
      input: string
      failed?: boolean
      failedPlan?: TagRenamePreview
    }
  | { step: 'saving'; preview: TagRenamePreview }

const primary = 'rounded-xl bg-[#7ee2a8] py-3 text-[15px] font-medium text-[#0b0b0c] disabled:opacity-40'
const secondary = 'rounded-xl bg-[#1b1b1f] py-3 text-[15px] text-[#c9c9ce] disabled:opacity-40'

function actionText(plan: TagRenamePreview) {
  return plan.kind === 'merge' ? '合并到' : '重命名为'
}

function failureText(plan?: TagRenamePreview) {
  if (!plan) return '保存失败，未修改记录。请重试。'
  return `保存失败，未修改记录。请重试：#${plan.sourceTag} ${actionText(plan)} #${plan.targetTag}`
}

export function TagManagerSheet({ entries, onClose, onRenameTag }: TagManagerSheetProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const listFocus = useRef<HTMLButtonElement>(null)
  const queryInput = useRef<HTMLInputElement>(null)
  const submitting = useRef(false)
  const [view, setView] = useState<View>({ step: 'list' })
  const [tagQuery, setTagQuery] = useState('')
  const tags = useMemo(() => collectTags(entries), [entries])
  const visibleTags = useMemo(() => filterManagedTags(tags, tagQuery), [tags, tagQuery])
  const hasQuery = tags.length > 0 && normalizeManagedTagQuery(tagQuery) !== ''
  const focusTag = view.step === 'list' && view.focusTag && visibleTags.some(({ tag }) => tag === view.focusTag)
    ? view.focusTag
    : visibleTags[0]?.tag
  const saving = view.step === 'saving'
  // 确认前始终按最新记录预览。开始保存后，乐观更新会移除源标签，沿用已确认的摘要。
  // 只在目标输入处识别全角前缀。已有标签名本身可以以 ＃ 开头。
  const check = view.step === 'edit' || view.step === 'confirm'
    ? previewTagRename(tags, view.sourceTag, view.input.replace(/^＃/u, '#'))
    : null
  const preview = saving ? view.preview : check && 'kind' in check ? check : null
  const error = check && 'error' in check ? check.error : null

  // 使用原生模态框，将键盘焦点留在面板内，并支持 Escape 关闭。
  useEffect(() => {
    const panel = dialog.current
    if (!panel) return
    if (!panel.open) panel.showModal()
    return () => {
      if (panel.open) panel.close()
    }
  }, [])

  useEffect(() => {
    if (view.step === 'list') listFocus.current?.focus()
  }, [view.step])

  function clearQuery() {
    setTagQuery('')
    queryInput.current?.focus()
  }

  function edit(sourceTag: string, input = '') {
    setView({ step: 'edit', sourceTag, input })
  }

  function requestClose() {
    if (!submitting.current) onClose()
  }

  async function save(plan: TagRenamePreview) {
    // 同一次渲染内连续触发时，按钮的 disabled 可能还没生效。
    if (view.step !== 'confirm' || submitting.current) return
    submitting.current = true
    setView({ step: 'saving', preview: plan })
    try {
      const result = await onRenameTag(plan.sourceTag, plan.targetTag)
      setTagQuery('')
      setView({
        step: 'list',
        focusTag: result.targetTag,
        message: `已将 #${result.sourceTag} ${actionText(result)} #${result.targetTag}，修改了 ${result.affectedCount} 条记录`,
      })
    } catch {
      setView({ ...view, step: 'edit', failed: true, failedPlan: plan })
    } finally {
      submitting.current = false
    }
  }

  return (
    <dialog
      ref={dialog}
      role="dialog"
      aria-modal="true"
      aria-labelledby="tag-manager-title"
      aria-describedby={view.step === 'confirm' && preview ? 'tag-confirm' : undefined}
      aria-busy={saving}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && event.repeat) event.preventDefault()
      }}
      onCancel={(event) => {
        event.preventDefault()
        requestClose()
      }}
      className="fixed inset-0 m-0 h-full max-h-none w-full max-w-none items-end bg-transparent text-[#e6e6e8] open:flex backdrop:bg-black/60 backdrop:backdrop-blur-sm"
    >
      <button
        type="button"
        tabIndex={-1}
        aria-label="关闭标签管理"
        disabled={saving}
        onClick={requestClose}
        className="absolute inset-0"
      />
      <div className="safe-bottom relative max-h-[85dvh] w-full overflow-y-auto overscroll-contain rounded-t-3xl border-t border-[#232326] bg-[#131315] p-4">
        <div className="mx-auto mb-3 h-1 w-9 rounded-full bg-[#2f2f34]" />
        <div className="mb-3 flex items-center justify-between px-1">
          <h2 id="tag-manager-title" className="text-[15px] font-semibold text-[#f2f2f4]">标签管理</h2>
          {view.step === 'list' && (
            <span aria-live="polite" className="text-[13px] text-[#a1a1a8]">
              {hasQuery ? `匹配 ${visibleTags.length} / ${tags.length} 个标签` : `共 ${tags.length} 个标签`}
            </span>
          )}
        </div>

        {view.step === 'list' ? (
          <>
            {view.message && (
              <p role="status" className="mb-3 rounded-xl bg-[#14201a] px-3 py-2 text-[13px] break-all text-[#7ee2a8]">
                {view.message}
              </p>
            )}
            {tags.length === 0 ? (
              <div className="py-12 text-center">
                <p className="text-[15px]">还没有标签</p>
                <p className="mt-1 text-[13px] text-[#a1a1a8]">在记录里输入 #标签 即可添加</p>
              </div>
            ) : (
              <>
                <div className="relative mb-3">
                  <input
                    ref={queryInput}
                    type="text"
                    aria-label="查找标签"
                    value={tagQuery}
                    placeholder="查找标签"
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    onChange={(event) => setTagQuery(event.target.value)}
                    className="w-full rounded-xl border border-[#2f2f34] bg-[#1b1b1f] py-2.5 pr-16 pl-3 text-[16px] text-[#f2f2f4] outline-none placeholder:text-[#8b8b90] focus:border-[#7ee2a8]"
                  />
                  {tagQuery && (
                    <button
                      type="button"
                      aria-label="清除查找"
                      onClick={clearQuery}
                      className="absolute inset-y-0 right-1 px-2 text-[13px] text-[#c9c9ce]"
                    >
                      清除
                    </button>
                  )}
                </div>
                {visibleTags.length > 0 && (
                  <p className="mb-2 px-1 text-[13px] text-[#a1a1a8]">选择要重命名或合并的标签</p>
                )}
                {visibleTags.length === 0 ? (
                  <div className="rounded-xl border border-[#232326] py-10 text-center">
                    <p className="text-[15px]">没有匹配的标签</p>
                    <button
                      type="button"
                      ref={listFocus}
                      onClick={clearQuery}
                      className="mt-3 rounded-lg bg-[#1b1b1f] px-3 py-2 text-[13px] text-[#c9c9ce]"
                    >
                      清除查找
                    </button>
                  </div>
                ) : (
                  <ul className="max-h-[54dvh] divide-y divide-[#232326] overflow-y-auto rounded-xl border border-[#232326]">
                    {visibleTags.map(({ tag, count }) => (
                      <li key={tag}>
                        <button
                          type="button"
                          ref={tag === focusTag ? listFocus : undefined}
                          onClick={() => edit(tag)}
                          className="flex w-full items-center gap-3 px-3 py-3 text-left active:bg-[#1b1b1f]"
                        >
                          <span className="flex-1 break-all text-[15px] text-[#7ee2a8]">#{tag}</span>
                          <span className="text-[13px] tabular-nums text-[#a1a1a8]">{count} 条记录</span>
                          <span aria-hidden="true" className="mr-1 size-2 rotate-45 border-t border-r border-[#8b8b90]" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
            <button
              type="button"
              ref={tags.length === 0 ? listFocus : undefined}
              onClick={onClose}
              className={`mt-3 w-full ${secondary}`}
            >
              返回菜单
            </button>
          </>
        ) : view.step === 'edit' || (view.step === 'confirm' && !preview) ? (
          <>
            <label className="block text-[14px] text-[#c9c9ce]">
              将 <span className="break-all text-[#7ee2a8]">#{view.sourceTag}</span> 改为
              <input
                autoFocus
                aria-label="目标标签"
                aria-describedby="tag-preview"
                aria-invalid={!!view.input && !!error}
                enterKeyHint="next"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                value={view.input}
                placeholder="输入新标签名，# 可省略"
                onChange={(event) => edit(view.sourceTag, event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.keyCode === 229) return
                  event.preventDefault()
                  if (preview && !event.repeat) setView({ ...view, step: 'confirm' })
                }}
                className="mt-2 w-full rounded-xl border border-[#2f2f34] bg-[#1b1b1f] px-3 py-3 text-[16px] text-[#f2f2f4] outline-none placeholder:text-[#8b8b90] focus:border-[#7ee2a8]"
              />
            </label>
            <p id="tag-preview" aria-live="polite" className="mt-2 text-[13px] break-all text-[#a1a1a8]">
              {preview ? (
                <span className="text-[#7ee2a8]">
                  {actionText(preview)} #{preview.targetTag} · 将修改 {preview.affectedCount} 条记录
                </span>
              ) : view.input ? (
                <span className="text-[#e8b4b4]">{error}</span>
              ) : '标签名不能含空格，英文会转为小写'}
            </p>
            {tags.length > 1 && (
              <div className="mt-4">
                <h3 className="mb-2 text-[13px] text-[#c9c9ce]">快速合并到已有标签</h3>
                <div className="flex max-h-32 flex-wrap gap-2 overflow-y-auto">
                  {tags.map(({ tag }) => tag !== view.sourceTag && (
                    <button
                      key={tag}
                      type="button"
                      aria-pressed={preview?.targetTag === tag}
                      onClick={() => edit(view.sourceTag, tag.startsWith('＃') ? `#${tag}` : tag)}
                      className="max-w-full rounded-full border border-[#2a2a2e] px-3 py-2 text-[13px] break-all text-[#c9c9ce] aria-pressed:border-[#2f4a3c] aria-pressed:bg-[#14201a] aria-pressed:text-[#7ee2a8]"
                    >
                      #{tag}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {view.failed && (
              <p role="alert" className="mt-3 min-w-0 text-[13px] text-[#e8b4b4] [overflow-wrap:anywhere]">
                {failureText(view.failedPlan)}
              </p>
            )}
            <div className="mt-4 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setView({ step: 'list', focusTag: view.sourceTag })}
                className={secondary}
              >
                返回列表
              </button>
              <button
                type="button"
                disabled={!preview}
                onClick={() => setView({ ...view, step: 'confirm' })}
                className={primary}
              >
                下一步
              </button>
            </div>
          </>
        ) : preview && (
          <>
            <div id="tag-confirm" className="rounded-xl border border-[#2f4a3c] bg-[#14201a] p-3">
              <p className="break-all text-[15px] text-[#7ee2a8]">
                将 #{preview.sourceTag} {actionText(preview)} #{preview.targetTag}？
              </p>
              <p className="mt-2 text-[13px] leading-5 text-[#c9c9ce]">
                将改写 {preview.affectedCount} 条记录的正文，自动去重，无法撤销。
              </p>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <button
                type="button"
                autoFocus
                aria-describedby="tag-confirm"
                disabled={saving}
                onClick={() => view.step === 'confirm' && edit(view.sourceTag, view.input)}
                className={secondary}
              >
                返回修改
              </button>
              <button
                type="button"
                aria-describedby="tag-confirm"
                disabled={saving}
                onClick={() => void save(preview)}
                className={primary}
              >
                {saving ? '保存中…' : preview.kind === 'merge' ? '确认合并' : '确认重命名'}
              </button>
            </div>
          </>
        )}
      </div>
    </dialog>
  )
}
