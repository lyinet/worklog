import { useEffect, useMemo, useRef, useState } from 'react'
import {
  DEFAULT_TAG_LIMIT, tagStatsForCustomRange, tagStatsToPlainText,
  type DayCount, type Stats, type TagStatsRange,
} from '../domain/stats'
import type { DayRange, Entry } from '../domain/types'
import { useCopyFeedback } from './clipboard'

type TagSearchTarget = ({ tag: string } | { untaggedOnly: true }) & { customRange?: DayRange }

interface StatsSheetProps {
  stats: Stats
  entries: readonly Entry[]
  onSearch: (target: TagSearchTarget | { dayKey: string }) => void
  onClose: () => void
}

function deltaLabel(deltaPct: number | null): string {
  if (deltaPct === null) return '—'
  return `${deltaPct > 0 ? '+' : ''}${deltaPct}%`
}

function deltaTone(delta: number | null): string {
  if (delta === null) return 'text-[#5d5d64]'
  if (delta > 0) return 'text-[#7ee2a8]'
  if (delta < 0) return 'text-[#e08b8b]'
  return 'text-[#8b8b90]'
}

function monthChangeLabel({ delta, deltaPct }: Stats['month']): string {
  if (deltaPct === null) return delta === 0 ? '两月均无记录' : `上月无记录，本月新增 ${delta} 条`
  if (delta === 0) return '与上月持平（0%）'
  return `比上月${delta > 0 ? '多' : '少'} ${Math.abs(delta)} 条（${deltaLabel(deltaPct)}）`
}

/** 最浅一档也要保证深色日期数字可读，0 条用纯底色。 */
const HEAT_ALPHAS = [0.56, 0.7, 0.85, 1] as const
const EMPTY_COLOR = '#1b1b1f'

function heatColor(count: number, max: number): string {
  if (count === 0) return EMPTY_COLOR
  const level = Math.ceil((count / max) * HEAT_ALPHAS.length)
  const alpha = HEAT_ALPHAS[level - 1] ?? 1
  return `rgba(126, 226, 168, ${alpha})`
}

function Heatmap({ days, onSelect }: { days: readonly DayCount[]; onSelect: (key: string) => void }) {
  const max = days.reduce((m, d) => Math.max(m, d.count), 0)
  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between">
        <h3 className="text-[13px] font-medium text-[#c9c9ce]">最近 30 天</h3>
        <span className="text-[11px] tabular-nums text-[#8b8b90]">
          共 {days.reduce((s, d) => s + d.count, 0)} 条
        </span>
      </div>
      <div className="-mx-0.5 grid grid-cols-6 min-[472px]:grid-cols-10">
        {days.map(({ key, count }, index) => {
          const day = Number(key.slice(-2))
          const label = index === 0 || day === 1 ? `${Number(key.slice(5, 7))}/${day}` : day
          return (
            <button
              key={key}
              type="button"
              disabled={count === 0}
              title={`${key} · ${count} 条`}
              aria-label={count > 0 ? `查看 ${key} 的 ${count} 条记录` : `${key} 无记录`}
              onClick={count > 0 ? () => onSelect(key) : undefined}
              className="h-11 rounded-lg p-0.5 text-[#0b0b0c] enabled:active:opacity-70 disabled:text-[#8b8b90]"
            >
              <span
                style={{ backgroundColor: heatColor(count, max) }}
                className="flex h-full items-center justify-center rounded-md text-[12px] font-medium tabular-nums"
              >
                {label}
              </span>
            </button>
          )
        })}
      </div>
      <div className="mt-2 flex items-center justify-end gap-1.5 text-[11px] text-[#8b8b90]">
        <span>少</span>
        {[0, 1, 2, 3, 4].map((i) => (
          <span
            key={i}
            className="h-2.5 w-2.5 rounded-[2px]"
            style={{ backgroundColor: heatColor(i, 4) }}
          />
        ))}
        <span>多</span>
      </div>
    </div>
  )
}

const TAG_RANGES = [
  ['all', '全部'],
  ['thisWeek', '本周'],
  ['thisMonth', '本月'],
  ['lastMonth', '上月'],
  ['custom', '自选日期'],
] as const

const CUSTOM_DATE_FIELDS = [
  ['start', '开始日期'],
  ['end', '结束日期'],
] as const

function TagBars({ stats, entries, onSelect }: {
  stats: Stats
  entries: readonly Entry[]
  onSelect: (target: TagSearchTarget) => void
}) {
  const [range, setRange] = useState<TagStatsRange | 'custom'>('all')
  const [dateDraft, setDateDraft] = useState<DayRange | null>(null)
  const [expanded, setExpanded] = useState(false)
  const dates = dateDraft ?? stats.initialCustomRange
  const result = range === 'custom' ? tagStatsForCustomRange(entries, dates) : stats.tagsByRange[range]
  const tags = result?.tags ?? []
  const untagged = result?.untagged ?? 0
  const customRange = result?.customRange
  const visible = expanded ? tags : tags.slice(0, DEFAULT_TAG_LIMIT)
  const max = Math.max(tags[0]?.count ?? 0, untagged)
  const hasRecords = tags.length > 0 || untagged > 0
  const { copy, feedback } = useCopyFeedback(2000)
  // 每次选择独立标识，即使切回原范围或文本相同，也不显示上一次的反馈。
  const copyKey = useMemo(() => Symbol(), [range, dateDraft, stats])
  const copied = feedback?.key === copyKey ? feedback.ok : null

  function copyDistribution() {
    if (!result || !hasRecords) return
    void copy(tagStatsToPlainText(result), copyKey)
  }

  function renderBar(tag: string | null, count: number) {
    const label = tag === null ? '无标签' : `#${tag}`
    return (
      <button
        key={label}
        type="button"
        aria-label={tag === null ? `查看 ${count} 条无标签记录` : `查看 ${label} 的 ${count} 条记录`}
        onClick={() => onSelect(tag === null ? { untaggedOnly: true, customRange } : { tag, customRange })}
        className="flex min-h-11 w-full items-center gap-2 rounded-lg text-left active:bg-[#1b1b1f]"
      >
        <span className="w-20 shrink-0 truncate text-[12px] text-[#8b8b90]">{label}</span>
        <span className="h-2.5 min-w-0 flex-1 overflow-hidden rounded-full bg-[#1b1b1f]">
          <span
            className="block h-full min-w-px rounded-full bg-[#7ee2a8]"
            style={{ width: `${Math.round((count / max) * 100)}%` }}
          />
        </span>
        <span className="min-w-6 shrink-0 text-right text-[12px] tabular-nums text-[#8b8b90]">
          {count}
        </span>
      </button>
    )
  }

  return (
    <section>
      <h3 className="text-[13px] font-medium text-[#c9c9ce]">标签分布</h3>
      <div role="group" aria-label="标签统计范围" className="my-2 flex flex-wrap gap-1.5">
        {TAG_RANGES.map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={range === value}
            onClick={() => {
              if (range === value) return
              setRange(value)
              setExpanded(false)
            }}
            className="min-h-11 min-w-11 grow whitespace-nowrap rounded-xl border border-[#232326] px-2 text-[13px] text-[#a1a1a8] aria-pressed:border-[#2f4a3c] aria-pressed:bg-[#14201a] aria-pressed:text-[#7ee2a8]"
          >
            {label}
          </button>
        ))}
      </div>
      {range === 'custom' && (
        <div className="mb-2 grid grid-cols-2 gap-2">
          {CUSTOM_DATE_FIELDS.map(([field, label]) => (
            <label key={field} className="min-w-0 text-[13px] text-[#8b8b90]">
              {label}
              <input
                type="date"
                value={dates[field]}
                aria-invalid={result === null}
                onChange={(event) => {
                  setDateDraft({ ...dates, [field]: event.target.value })
                  setExpanded(false)
                }}
                className="mt-1 block min-h-11 w-full min-w-0 rounded-xl border border-[#232326] bg-[#1b1b1f] px-2 py-2 text-[14px] text-[#e6e6e8] [color-scheme:dark]"
              />
            </label>
          ))}
        </div>
      )}
      {result === null ? (
        <p role="status" className="py-3 text-[13px] text-[#e8b4b4]">
          请选择有效日期，结束日期不能早于开始日期。
        </p>
      ) : !hasRecords && (
        <p className="py-3 text-[13px] text-[#8b8b90]">这段时间没有记录</p>
      )}
      {visible.map(({ tag, count }) => renderBar(tag, count))}
      {untagged > 0 && renderBar(null, untagged)}
      {tags.length > DEFAULT_TAG_LIMIT && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
          className="min-h-11 w-full rounded-lg text-[13px] text-[#7ee2a8] active:bg-[#1b1b1f]"
        >
          {expanded ? '收起' : `显示全部 ${tags.length} 个标签`}
        </button>
      )}
      <div className="mt-2 flex flex-wrap items-center justify-end gap-x-3">
        {hasRecords && (
          <span role="status" className={`text-[13px] ${copied === false ? 'text-[#e8b4b4]' : 'text-[#7ee2a8]'}`}>
            {copied === null ? null : copied ? '已复制' : '复制失败，请重试'}
          </span>
        )}
        <button
          type="button"
          disabled={!hasRecords}
          onClick={copyDistribution}
          className="min-h-11 rounded-xl bg-[#14201a] px-4 text-[14px] text-[#7ee2a8] enabled:active:opacity-70 disabled:opacity-40"
        >
          复制标签分布
        </button>
      </div>
    </section>
  )
}

export function StatsSheet({ stats, entries, onSearch, onClose }: StatsSheetProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const empty = stats.total === 0
  const { month } = stats

  useEffect(() => {
    const panel = dialog.current
    if (!panel) return
    if (!panel.open) panel.showModal()
    title.current?.focus()
    return () => {
      if (panel.open) panel.close()
    }
  }, [])

  return (
    <dialog
      ref={dialog}
      className="fixed inset-0 m-0 h-full max-h-none w-full max-w-none items-end bg-transparent text-[#e6e6e8] open:flex backdrop:bg-black/60 backdrop:backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="stats-title"
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
    >
      <button
        type="button"
        tabIndex={-1}
        aria-label="关闭"
        onClick={onClose}
        className="absolute inset-0"
      />
      <div className="safe-bottom relative max-h-[85vh] w-full overflow-y-auto overscroll-contain rounded-t-3xl border-t border-[#232326] bg-[#131315] p-4">
        <div className="mx-auto mb-3 h-1 w-9 rounded-full bg-[#2f2f34]" />
        <h2 ref={title} tabIndex={-1} id="stats-title" className="mb-3 px-1 text-[15px] font-semibold text-[#f2f2f4]">
          统计
        </h2>

        {empty ? (
          <div className="flex flex-col items-center py-14 text-center">
            <p className="text-[15px] text-[#8b8b90]">还没有记录</p>
            <p className="mt-1 text-[13px] text-[#4a4a50]">记下第一条，这里就能看到节奏了</p>
          </div>
        ) : (
          <>
            <div className="mb-2 grid grid-cols-3 gap-2">
              <div className="rounded-xl border border-[#232326] bg-[#1b1b1f] px-2 py-3 text-center">
                <div className="text-[22px] font-semibold tabular-nums text-[#7ee2a8]">
                  {stats.streak}
                </div>
                <div className="mt-0.5 text-[11px] text-[#5d5d64]">连续天数</div>
              </div>
              <div className="rounded-xl border border-[#232326] bg-[#1b1b1f] px-2 py-3 text-center">
                <div className="text-[22px] font-semibold tabular-nums text-[#e6e6e8]">
                  {stats.week.thisWeek}
                </div>
                <div className="mt-0.5 text-[11px] text-[#5d5d64]">本周条数</div>
              </div>
              <div className="rounded-xl border border-[#232326] bg-[#1b1b1f] px-2 py-3 text-center">
                <div className={`text-[22px] font-semibold tabular-nums ${deltaTone(stats.week.deltaPct)}`}>
                  {deltaLabel(stats.week.deltaPct)}
                </div>
                <div className="mt-0.5 text-[11px] text-[#5d5d64]">比上周</div>
              </div>
            </div>

            <div className="space-y-5">
              <section
                aria-labelledby="month-title"
                className="rounded-xl border border-[#232326] bg-[#1b1b1f] p-3 tabular-nums"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
                  <h3 id="month-title" className="text-[13px] font-medium text-[#c9c9ce]">月度对比</h3>
                  <p className={`text-[12px] ${deltaTone(month.delta)}`}>{monthChangeLabel(month)}</p>
                </div>
                <dl className="mt-2 grid grid-cols-2 divide-x divide-[#2f2f34] text-center text-[12px] text-[#a1a1a8]">
                  <div>
                    <dt>本月</dt>
                    <dd>
                      <strong className="text-[18px] font-semibold text-[#e6e6e8]">{month.thisMonth}</strong> 条
                      <span className="block">记录 {month.thisMonthDays} 天</span>
                    </dd>
                  </div>
                  <div>
                    <dt>上月</dt>
                    <dd>
                      <strong className="text-[18px] font-semibold text-[#e6e6e8]">{month.lastMonth}</strong> 条
                      <span className="block">记录 {month.lastMonthDays} 天</span>
                    </dd>
                  </div>
                </dl>
              </section>
              <Heatmap days={stats.days} onSelect={(dayKey) => onSearch({ dayKey })} />
              <TagBars stats={stats} entries={entries} onSelect={onSearch} />
            </div>
          </>
        )}

        <button
          type="button"
          onClick={onClose}
          className="mt-5 w-full rounded-xl bg-[#1b1b1f] py-3 text-[15px] text-[#8b8b90]"
        >
          关闭
        </button>
      </div>
    </dialog>
  )
}
