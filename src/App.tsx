import { usePinFailures } from './components/usePinFailures'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { BackupImportResult } from './components/BackupImportResult'
import {
  batchDateStep, formatBatchDateFeedback, reconcileBatchSelection, type BatchDateDraft, type MovedSelection,
} from './components/batchDate'
import { BatchTagBar, formatBatchPinFeedback } from './components/BatchTagBar'
import { CaptureBar } from './components/CaptureBar'
import { copyTextToClipboard } from './components/clipboard'
import { consumeEntryHash, decideEntryJump, parseEntryHash, scheduleEntryJump } from './components/entryJump'
import { EntryToSnippetSheet } from './components/EntryToSnippetSheet'
import { FilterPresetManagerSheet } from './components/FilterPresetManagerSheet'
import { KeptEntriesSheet } from './components/KeptEntriesSheet'
import { MenuSheet, type MenuSheetHandle } from './components/MenuSheet'
import { SearchBar } from './components/SearchBar'
import { StatsSheet } from './components/StatsSheet'
import { Timeline, type TimelineHandle } from './components/Timeline'
import { TopBar } from './components/TopBar'
import { UndoBar } from './components/UndoBar'
import { groupByDay } from './domain/grouping'
import { collectTags, validateTagName } from './domain/tagManage'
import {
  applyFilters,
  EMPTY_FILTERS,
  hasActiveFilters,
  matchingDayNotes,
  mergeSearchFilters,
  searchFiltersAfterRename,
  type SearchFilters,
} from './domain/search'
import { escapeTarget, matchShortcut } from './domain/shortcuts'
import { computeStats, summarize } from './domain/stats'
import { formatSelectedEntriesMarkdown, formatSelectedEntriesPlainText } from './domain/summary'
import { rankTagSuggestions } from './domain/tagSuggest'
import { decideEditDraftRecovery } from './domain/editDraftRecovery'
import { EDIT_UNDO_CONFLICT, useEntries } from './state/useEntries'
import { useFilterPresets } from './state/useFilterPresets'
import { useImportUndo } from './state/useImportUndo'
import { useNotificationReplies } from './state/useNotificationReplies'
import { useSnippets } from './state/useSnippets'
import { createStore } from './storage/idb'
import { clearEditDraft, loadEditDraft, type EditDraft } from './storage/editDraft'
import { loadReviewOrder, saveReviewOrder } from './storage/reviewOrder'
import { MemoryStore } from './storage/types'

/** 原生壳里手动拉起软键盘；浏览器里什么都不做。 */
async function showNativeKeyboard(): Promise<void> {
  try {
    const { Capacitor } = await import('@capacitor/core')
    if (!Capacitor.isNativePlatform()) return
    const { Keyboard } = await import('@capacitor/keyboard')
    await Keyboard.show()
  } catch {
    // 键盘没弹出来不影响记录本身，静默失败
  }
}

function makeStore() {
  try {
    return createStore()
  } catch {
    // Private mode / no IndexedDB: keep the app usable, just not persistent.
    return new MemoryStore()
  }
}

export default function App() {
  const store = useMemo(makeStore, [])
  const {
    entries,
    dayNotes,
    dayNotesUnsaved,
    saveDayNote,
    clearDayNote,
    undoClearDayNote,
    readDayNoteCopySource,
    copyDayNote,
    status,
    error,
    add,
    readSavedEntry,
    duplicate,
    update,
    pendingEdit,
    undoEdit,
    togglePin,
    renameTag,
    batchUpdateTag,
    batchSetPinned,
    batchSetDate,
    pendingDateChange,
    undoDateChange,
    remove,
    removeMany,
    undoRemove,
    pendingRemoval,
    clearAll,
    pendingClear,
    undoClear,
    previewBackup,
    importBackup,
    undoImport,
  } = useEntries(store)
  const snippets = useSnippets()
  const [entrySnippet, setEntrySnippet] = useState<{ id: string; trigger: HTMLButtonElement } | 'saved' | null>(null)
  const filterPresets = useFilterPresets()
  const backup = useImportUndo(importBackup, undoImport, snippets.reload, filterPresets.reload)
  const notificationReplyMessage = useNotificationReplies(add, status, !(store instanceof MemoryStore))

  const captureInputRef = useRef<HTMLInputElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const menuButtonRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<MenuSheetHandle>(null)
  const timelineRef = useRef<TimelineHandle>(null)
  const [pendingJumpId, setPendingJumpId] = useState<string | null>(null)

  // 桌面小部件带 ?focus=capture 启动：等首帧渲染完再聚焦输入框。
  // WebView 里 focus() 只给焦点、不会拉起软键盘，原生壳要额外调 Keyboard.show()。
  useEffect(() => {
    if (!new URLSearchParams(window.location.search).has('focus')) return
    // WebView 里首次渲染时输入连接还没建立，立刻 showSoftInput 会被丢掉，
    // 所以聚焦和唤起键盘各重试几次，覆盖慢设备 / 冷启动的时序。
    const timers = [0, 250, 700].map((delay) =>
      window.setTimeout(() => {
        captureInputRef.current?.focus()
        void showNativeKeyboard()
      }, delay),
    )
    return () => timers.forEach(clearTimeout)
  }, [])

  const [searching, setSearching] = useState(false)
  const [filters, setFilters] = useState(EMPTY_FILTERS)
  const [reviewOrder, setReviewOrder] = useState(() => loadReviewOrder())
  // 筛选无结果时会卸载时间线，日报选项在本页内继续保留。
  const [preserveDayCopyLineBreaks, setPreserveDayCopyLineBreaks] = useState(false)
  const [duplicateId, setDuplicateId] = useState<string | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [filterPresetManagerOpen, setFilterPresetManagerOpen] = useState(false)
  const [keptEntryIds, setKeptEntryIds] = useState<string[] | null>(null)
  const [selectionMode, setSelectionMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [deleteSelection, setDeleteSelection] = useState<readonly string[] | null>(null)
  const [dateDraft, setDateDraft] = useState<BatchDateDraft | null>(null)
  const movedSelection = useRef<MovedSelection | null>(null)
  const [batchTagInput, setBatchTagInput] = useState('')
  const [batchFeedback, setBatchFeedback] = useState<{ message: string; error: boolean } | null>(null)
  const [batchBusy, setBatchBusy] = useState(false)
  const batchBusyRef = useRef(false)
  const [restoredEdit, setRestoredEdit] = useState<EditDraft | null>(null)
  const editRecoveryChecked = useRef(false)
  // 仅开发期：?stats=1 直接展开统计面板，方便截图自查
  const [statsOpen, setStatsOpen] = useState(
    () => import.meta.env.DEV && new URLSearchParams(window.location.search).has('stats'),
  )

  const summary = useMemo(() => summarize(entries), [entries])
  const editableTags = useMemo(() => collectTags(entries), [entries])
  // 记录和编辑共用完整排名，搜索筛选不影响候选。匹配前缀后再取前 6 个。
  const rankedTags = useMemo(() => rankTagSuggestions(entries, { limit: Infinity }), [entries])
  // 跨日或跨月后即使记录没变，再次打开也要按当前时间统计。
  const stats = useMemo(() => (statsOpen ? computeStats(entries) : null), [entries, statsOpen])
  const { filtered, matchedNotes, now } = useMemo(() => {
    const search = { ...filters, now: Date.now() }
    return {
      filtered: applyFilters(entries, search),
      matchedNotes: matchingDayNotes(dayNotes, search),
      now: search.now,
    }
  }, [entries, dayNotes, filters])
  const visibleIds = useMemo(() => new Set(filtered.map((entry) => entry.id)), [filtered])
  const selectedIdSet = new Set(selectedIds)
  const hiddenCount = selectedIds.filter(id => !visibleIds.has(id)).length
  // 备注可先于记录加载。此时即使搜索命中备注，时间线也还没有可跳转的标题。
  const groups = useMemo(
    () => status === 'loading' ? [] : groupByDay(filtered, now, reviewOrder, matchedNotes.keys()),
    [status, filtered, now, reviewOrder, matchedNotes],
  )
  const hasFilter = hasActiveFilters(filters)
  const highlightQuery = searching && filters.query.trim() ? filters.query : ''

  useEffect(() => {
    if (status !== 'ready' || editRecoveryChecked.current) return
    editRecoveryChecked.current = true
    const decision = decideEditDraftRecovery(loadEditDraft(), entries, visibleIds)
    if (decision.kind === 'drop') clearEditDraft()
    else if (decision.kind === 'restore') setRestoredEdit(decision)
  }, [entries, status, visibleIds])

  const handleRestoredEdit = useCallback((id: string) => {
    setRestoredEdit((current) => current?.entryId === id ? null : current)
  }, [])

  function clearDraftIfOwnedBy(id: string) {
    if (loadEditDraft()?.entryId === id) clearEditDraft()
  }

  async function handleDelete(id: string) {
    if (await remove(id) > 0) clearDraftIfOwnedBy(id)
  }

  async function handleClearAll() {
    const clearedIds = new Set(entries.map((entry) => entry.id))
    if (await clearAll()) {
      const draft = loadEditDraft()
      if (draft && clearedIds.has(draft.entryId)) clearEditDraft()
    }
  }

  useEffect(() => {
    // 乐观更新可能让记录暂时不符合筛选，等写入完成再清理，失败时仍可重试。
    if (batchBusy) return
    const next = reconcileBatchSelection(selectedIds, visibleIds, entries, filters, movedSelection.current)
    movedSelection.current = next.moved
    if (next.selectedIds !== selectedIds) setSelectedIds(next.selectedIds)
  }, [selectedIds, visibleIds, entries, filters, batchBusy])

  function openSelection() {
    setSelectionMode(true)
    setSelectedIds([])
    setBatchFeedback(null)
  }

  function closeSelection() {
    setSelectionMode(false)
    setSelectedIds([])
    setDeleteSelection(null)
    setDateDraft(null)
    movedSelection.current = null
    setBatchFeedback(null)
  }

  function toggleSelection() {
    if (selectionMode) closeSelection()
    else openSelection()
  }

  function toggleEntrySelection(id: string) {
    if (!visibleIds.has(id)) return
    setSelectedIds((current) => current.includes(id)
      ? current.filter((selectedId) => selectedId !== id)
      : [...current, id])
  }

  async function runBatch(
    action: () => Promise<string | null | undefined>,
    failureMessage = '批量操作失败，数据未修改。请重试。',
  ) {
    if (batchBusyRef.current) return
    if (selectedIds.length === 0) {
      setBatchFeedback({ message: '请先选择记录', error: true })
      return
    }
    batchBusyRef.current = true
    setDeleteSelection(null)
    setDateDraft(draft => draft && { targetDate: draft.targetDate })
    setBatchBusy(true)
    setBatchFeedback(null)
    try {
      const message = await action()
      if (message === undefined) return
      setBatchFeedback({ message: message ?? failureMessage, error: message === null })
    } catch {
      setBatchFeedback({ message: failureMessage, error: true })
    } finally {
      batchBusyRef.current = false
      setBatchBusy(false)
    }
  }

  function handleBatchTag(mode: 'add' | 'remove') {
    const validation = validateTagName(batchTagInput)
    if ('error' in validation) {
      setBatchFeedback({ message: validation.error, error: true })
      return
    }
    return runBatch(async () => {
      const result = await batchUpdateTag(selectedIds, mode, validation.tag)
      const verb = mode === 'add' ? '添加' : '移除'
      const message = result.updatedCount === 0
        ? `所选记录无需${verb} #${validation.tag}`
        : mode === 'add'
          ? `已为 ${result.updatedCount} 条记录添加 #${validation.tag}`
          : `已从 ${result.updatedCount} 条记录移除 #${validation.tag}`
      const skipped = result.skippedCount > 0 ? `，跳过 ${result.skippedCount} 条` : ''
      return message + skipped
    })
  }

  function handleBatchPin(pinned: boolean) {
    return runBatch(async () => {
      const { updatedCount, skippedCount } = await batchSetPinned(selectedIds, pinned)
      return formatBatchPinFeedback(pinned, updatedCount, skippedCount)
    })
  }

  function handleDateInputChange(value: string | null) {
    setDeleteSelection(null)
    setBatchFeedback(null)
    setDateDraft(value === null ? null : { targetDate: value })
  }

  function handleBatchDate() {
    if (!dateDraft || batchBusyRef.current || selectedIds.length === 0) return
    const step = batchDateStep(dateDraft, selectedIds)
    if (step.kind === 'invalid') {
      setBatchFeedback({ message: step.message, error: true })
      return
    }
    if (step.kind === 'confirm') {
      setBatchFeedback(null)
      setDateDraft(step.draft)
      return
    }
    return runBatch(async () => {
      const { updatedCount, skippedCount, movedVersions } = await batchSetDate(selectedIds, step.targetDate)
      if (updatedCount > 0) movedSelection.current = { filters, versions: movedVersions }
      setDateDraft(step.draft)
      return formatBatchDateFeedback(step.targetDate, updatedCount, skippedCount)
    }, '改日期失败，数据未修改。请重试。')
  }

  function handleCopySelected(format: 'markdown' | 'plain') {
    return runBatch(async () => {
      const selected = (hiddenCount ? entries : filtered).filter((entry) => selectedIdSet.has(entry.id))
      const text = format === 'plain'
        ? formatSelectedEntriesPlainText(selected)
        : formatSelectedEntriesMarkdown(selected)
      if (!text || !(await copyTextToClipboard(text))) return null
      return format === 'plain'
        ? `已复制 ${selected.length} 条记录的纯文本`
        : `已复制 ${selected.length} 条记录`
    }, '复制失败，请重试。')
  }

  function handleDeleteSelected() {
    return runBatch(async () => {
      const ids = selectedIds
      const removed = await removeMany(ids)
      if (removed === 0) return null
      const draft = loadEditDraft()
      if (draft && ids.includes(draft.entryId)) clearEditDraft()
      closeSelection()
    }, '未能删除所选记录，请重试。')
  }

  async function handleDuplicate(id: string) {
    const copy = await duplicate(id)
    if (copy) setDuplicateId(copy.id)
  }

  useEffect(() => {
    if (!duplicateId) return
    const timer = window.setTimeout(() => setDuplicateId(null), 3000)
    return () => window.clearTimeout(timer)
  }, [duplicateId])

  useEffect(() => {
    if (entrySnippet !== 'saved') return
    const timer = window.setTimeout(() => setEntrySnippet(null), 3000)
    return () => window.clearTimeout(timer)
  }, [entrySnippet])

  function updateFilters(changes: Partial<SearchFilters>) {
    setFilters((current) => mergeSearchFilters(current, changes))
  }

  function clearFilters() {
    setFilters(EMPTY_FILTERS)
  }

  function openSearch() {
    setSearching(true)
    requestAnimationFrame(() => searchInputRef.current?.focus())
  }

  function closeSearch() {
    setSearching(false)
    clearFilters()
  }

  function closeStats() {
    setStatsOpen(false)
    // 菜单里的统计入口已卸载，返回仍在页面上的「更多」。
    requestAnimationFrame(() => menuButtonRef.current?.focus())
  }

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      const { key, metaKey, ctrlKey, altKey, shiftKey, isComposing, keyCode, defaultPrevented, target } = event
      const action = matchShortcut({
        key, metaKey, ctrlKey, altKey, shiftKey, isComposing, keyCode, defaultPrevented,
        target: target instanceof HTMLElement
          ? { tagName: target.tagName, isContentEditable: target.isContentEditable }
          : null,
      }, {
        isEditable: !!document.activeElement?.closest('input, textarea, select, [contenteditable]'),
        panelOpen: menuOpen || statsOpen || keptEntryIds !== null || selectionMode,
        searchOpen: searching,
      })
      if (!action) return
      if (action === 'close-topmost') {
        const layer = escapeTarget({
          nativeDialogOpen: !!document.querySelector('dialog[open]'),
          statsOpen, keptOpen: keptEntryIds !== null, menuOpen,
          selectionOpen: selectionMode, searchOpen: searching,
        })
        if (!layer) return
        event.preventDefault()
        if (layer === 'stats') closeStats()
        else if (layer === 'kept') setKeptEntryIds(null)
        else if (layer === 'menu') menuRef.current?.closeTopmost()
        else if (layer === 'selection') closeSelection()
        else closeSearch()
      } else {
        event.preventDefault()
        if (action === 'open-search') openSearch()
        else captureInputRef.current?.focus()
      }
    }

    // 冒泡到 window 时，编辑器和标签候选已经有机会消费 Escape。
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [menuOpen, statsOpen, keptEntryIds, selectionMode, searching])

  function viewKept(ids: string[]) {
    setMenuOpen(false)
    backup.dismissResult()
    setKeptEntryIds(ids)
  }

  useEffect(() => {
    function readHash() {
      setPendingJumpId(parseEntryHash(window.location.hash))
    }
    readHash()
    window.addEventListener('hashchange', readHash)
    return () => window.removeEventListener('hashchange', readHash)
  }, [])

  // 定位和保留记录共用跳转，等待面板关闭和时间线挂载。
  useEffect(() => {
    if (pendingJumpId === null) return
    const decision = decideEntryJump(pendingJumpId, {
      ready: status === 'ready', entries, filtered,
      keptOpen: keptEntryIds !== null, timelineMounted: timelineRef.current !== null,
    })
    if (decision.kind === 'wait') return
    if (decision.kind === 'ignore') {
      setPendingJumpId(null)
      return
    }
    if (decision.kind === 'prepare') {
      if (decision.clearFilters) closeSearch()
      if (decision.closeKept) setKeptEntryIds(null)
      return
    }

    return scheduleEntryJump({ current: pendingJumpId }, (id) => {
      const timeline = timelineRef.current
      if (!timeline) return
      timeline.jump(id)
      consumeEntryHash(id)
      setPendingJumpId((current) => current === id ? null : current)
    })
  }, [pendingJumpId, status, entries, filtered, keptEntryIds])

  const pinFailures = usePinFailures(groups, selectionMode)
  // 只有实际显示的置顶失败或批量失败会替全局错误播报。
  const hasLocalFailure = pinFailures.visible || (selectionMode && batchFeedback?.error && !!batchFeedback.message)

  return (
    <div className="flex h-full flex-col bg-[#0b0b0c]">
      <TopBar
        menuButtonRef={menuButtonRef}
        todayCount={summary.today}
        weekCount={summary.thisWeek}
        total={summary.total}
        searching={searching}
        selectionMode={selectionMode}
        onToggleSearch={searching ? closeSearch : () => setSearching(true)}
        onToggleSelection={toggleSelection}
        onOpenMenu={() => setMenuOpen(true)}
      />

      {searching && (
        <SearchBar
          inputRef={searchInputRef}
          filters={filters}
          onChange={updateFilters}
          tags={summary.tags}
          entries={filtered}
          matchedNotes={matchedNotes}
          reviewOrder={reviewOrder}
          totalCount={summary.total}
          hasActiveFilter={hasFilter}
          onClearFilters={clearFilters}
          presets={filterPresets.presets}
          onApplyPreset={(filter) => setFilters(filter)}
          onSavePreset={(name, filter) => filterPresets.create(name, filter)}
          onDeletePreset={filterPresets.removeWithUndo}
          onRestorePreset={filterPresets.restore}
          presetManagerOpen={filterPresetManagerOpen}
          onManagePresets={() => setFilterPresetManagerOpen(true)}
        />
      )}

      {duplicateId && (
        <p role="status" className="mx-4 mb-2 text-[12px] text-[#7ee2a8]">
          已复制为新记录{hasFilter && !filtered.some((entry) => entry.id === duplicateId) && '，当前筛选下不可见'}
        </p>
      )}

      {entrySnippet === 'saved' && (
        <p role="status" className="mx-4 mb-2 text-[12px] text-[#7ee2a8]">已存为常用片段</p>
      )}

      {notificationReplyMessage && (
        <p role="status" className="mx-4 mb-2 text-[12px] text-[#7ee2a8]">
          {notificationReplyMessage}
        </p>
      )}

      {dayNotesUnsaved && (
        <p role="alert" className="mx-4 mb-2 text-[13px] text-[#e8b4b4]">
          每日备注写入失败，改动仅在本次会话有效。
        </p>
      )}

      {error && (
        <div
          role={hasLocalFailure ? undefined : 'alert'}
          className="mx-4 mb-2 rounded-xl border border-[#5a2a2a] bg-[#1d1414] px-3 py-2 text-[12px] text-[#e8b4b4]"
        >
          {error === EDIT_UNDO_CONFLICT ? error : `存储出错：${error}`}
        </div>
      )}

      <main className="min-h-0 flex-1 overflow-y-auto px-4 pt-1 pb-6">
        {status === 'loading' ? (
          <p className="py-16 text-center text-[13px] text-[#4a4a50]">加载中…</p>
        ) : hasFilter && groups.length === 0 ? (
          <div className="py-16 text-center">
            <p className="text-[14px] text-[#8b8b90]">
              {filters.pinnedOnly && !hasActiveFilters({ ...filters, pinnedOnly: false })
                ? '还没有置顶记录'
                : '没有匹配的记录'}
            </p>
            <button
              type="button"
              onClick={clearFilters}
              className="mt-2 text-[13px] text-[#7ee2a8]"
            >
              清除筛选
            </button>
          </div>
        ) : (
          <Timeline
            ref={timelineRef}
            groups={groups}
            dayNotes={dayNotes}
            onSaveDayNote={saveDayNote}
            reviewOrder={reviewOrder}
            onReviewOrderChange={(order) => setReviewOrder(saveReviewOrder(order))}
            preserveLineBreaks={preserveDayCopyLineBreaks}
            onPreserveLineBreaksChange={setPreserveDayCopyLineBreaks}
            rankedTags={rankedTags}
            onUpdate={update}
            onTogglePin={togglePin}
            pinFailures={pinFailures}
            onDuplicate={handleDuplicate}
            onSaveAsSnippet={(id, trigger) => setEntrySnippet({ id, trigger })}
            onDelete={handleDelete}
            highlightQuery={highlightQuery}
            onTagClick={(tag) => {
              setSearching(true)
              updateFilters({ tag })
            }}
            onTryRecord={() => captureInputRef.current?.focus()}
            selectionMode={selectionMode}
            selectedIds={selectedIdSet}
            onToggleSelect={toggleEntrySelection}
            restoredEdit={restoredEdit ?? undefined}
            onRestoredEdit={handleRestoredEdit}
          />
        )}
      </main>

      <div className="relative">
        <div className={`pointer-events-none inset-x-0 z-40 flex flex-col items-center gap-2 px-3 ${selectionMode
          ? 'absolute bottom-full mb-2'
          : 'fixed bottom-[calc(env(safe-area-inset-bottom,0px)+88px)]'}`}>
          {!menuOpen && !statsOpen && backup.feedback && (
            <BackupImportResult
              compact
              feedback={backup.feedback}
              onUndo={backup.undo}
              onViewKept={viewKept}
              onDismiss={backup.dismissResult}
            />
          )}
          <UndoBar pending={pendingClear} onUndo={() => void undoClear()} />
          <UndoBar pending={pendingRemoval} onUndo={() => void undoRemove()} />
          <UndoBar pending={pendingDateChange} onUndo={() => {
            setBatchFeedback(null)
            void undoDateChange()
          }} />
          <UndoBar pending={pendingEdit} onUndo={() => void undoEdit()} />
        </div>
      </div>

      {selectionMode ? (
        <BatchTagBar
          selectedIds={selectedIds}
          hiddenCount={hiddenCount}
          deleteSelection={deleteSelection}
          dateDraft={dateDraft}
          visibleCount={filtered.length}
          tags={editableTags}
          tagInput={batchTagInput}
          busy={batchBusy}
          feedback={batchFeedback?.message}
          feedbackError={batchFeedback?.error}
          onTagInputChange={setBatchTagInput}
          onTagSelect={setBatchTagInput}
          onSelectAll={() => setSelectedIds(filtered.map((entry) => entry.id))}
          onClear={() => setSelectedIds([])}
          onAdd={() => void handleBatchTag('add')}
          onRemove={() => void handleBatchTag('remove')}
          onPin={() => void handleBatchPin(true)}
          onUnpin={() => void handleBatchPin(false)}
          onCopySelected={() => void handleCopySelected('markdown')}
          onCopySelectedPlainText={() => void handleCopySelected('plain')}
          onDateInputChange={handleDateInputChange}
          onConfirmDate={() => void handleBatchDate()}
          onRequestDelete={() => {
            setDateDraft(null)
            setDeleteSelection(selectedIds)
          }}
          onDeleteSelected={() => void handleDeleteSelected()}
          onDone={closeSelection}
        />
      ) : (
        <CaptureBar
          rankedTags={rankedTags}
          snippets={snippets.snippets}
          onAdd={add}
          inputRef={captureInputRef}
        />
      )}

      {entrySnippet && entrySnippet !== 'saved' && (
        <EntryToSnippetSheet
          key={entrySnippet.id}
          entryId={entrySnippet.id}
          trigger={entrySnippet.trigger}
          readSavedEntry={readSavedEntry}
          onAdd={snippets.add}
          onSaved={() => setEntrySnippet('saved')}
          onClose={() => setEntrySnippet(null)}
        />
      )}

      <MenuSheet
        ref={menuRef}
        open={menuOpen}
        entries={entries}
        filtered={filtered}
        filters={filters}
        snippets={snippets.snippets}
        filterPresets={filterPresets.presets}
        dayNotes={dayNotes}
        dayNotesUnsaved={dayNotesUnsaved}
        onSaveDayNote={saveDayNote}
        onClearDayNote={clearDayNote}
        onUndoClearDayNote={undoClearDayNote}
        readDayNoteCopySource={readDayNoteCopySource}
        onCopyDayNote={copyDayNote}
        matchedNotes={matchedNotes}
        groups={groups}
        onJumpToDay={day => timelineRef.current?.jumpToDay(day)}
        onClose={() => setMenuOpen(false)}
        onClearAll={handleClearAll}
        onPreviewBackup={previewBackup}
        onImportBackup={backup.confirm}
        importFeedback={backup.feedback}
        onUndoImport={backup.undo}
        onViewKept={viewKept}
        onDismissImportResult={backup.dismissResult}
        onRenameTag={async (source, target) => {
          const result = await renameTag(source, target)
          setFilters((current) => searchFiltersAfterRename(current, result))
          if (!('error' in result) && result.affectedCount > 0) {
            filterPresets.syncOnTagRename(result.sourceTag, result.targetTag)
          }
          return result
        }}
        readSnippetCopyDraft={snippets.readCopyDraft}
        onAddSnippet={snippets.add}
        onUpdateSnippet={snippets.update}
        onUndoSnippetEdit={snippets.undoEdit}
        onDeleteSnippet={snippets.remove}
        onRestoreSnippet={snippets.restore}
        onMoveSnippet={snippets.move}
        onOpenStats={() => setStatsOpen(true)}
      />

      {keptEntryIds && (
        <KeptEntriesSheet
          keptEntryIds={keptEntryIds}
          entries={entries}
          pendingId={pendingRemoval?.entries.map(entry => entry.id)}
          onJump={setPendingJumpId}
          onClose={() => setKeptEntryIds(null)}
        />
      )}

      {stats && (
        <StatsSheet
          stats={stats}
          entries={entries}
          onSearch={(target) => {
            setFilters(mergeSearchFilters(EMPTY_FILTERS, target))
            setStatsOpen(false)
            openSearch()
          }}
          onClose={closeStats}
        />
      )}

      {filterPresetManagerOpen && (
        <FilterPresetManagerSheet
          presets={filterPresets.presets}
          filters={filters}
          onClose={() => setFilterPresetManagerOpen(false)}
          onRename={filterPresets.rename}
          onUndoRename={filterPresets.undoRename}
          onUpdate={filterPresets.update}
          onUndoUpdate={filterPresets.undoUpdate}
          onDelete={filterPresets.removeWithUndo}
          onRestore={filterPresets.restore}
          onMove={filterPresets.move}
        />
      )}
    </div>
  )
}

export { EDIT_UNDO_CONFLICT }
