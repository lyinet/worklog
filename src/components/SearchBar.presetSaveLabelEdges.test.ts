import { createElement, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import {
  type DeletedFilterPreset,
  type FilterPreset,
  type FilterPresetMutationResult,
  normalizeFilterPreset,
} from '../domain/filterPresets'
import { EMPTY_FILTERS } from '../domain/search'
import { describeSearchConditions } from '../domain/summary'
import { SearchBar } from './SearchBar'
import { click, controls, session } from './SearchBar.preset.testUtils'

function presetLabel(preset: FilterPreset): string {
  return `${preset.name}（${describeSearchConditions(preset.filter) ?? '无筛选条件'}）`
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#x27;')
}

describe('搜索栏保存命名和恢复反馈的边界', () => {
  it('恢复写入失败时使用删除快照，即使当前搜索条件已经改变', () => {
    const target = normalizeFilterPreset({
      id: 'grove', name: '林间（春）<&>', filter: { query: `${'晨'.repeat(80)}（雨）<&`, tag: null },
    })
    const label = presetLabel(target)
    const app = session([target], { ...EMPTY_FILTERS, query: '当前' })
    const html = app.open(
      click('删除常用筛选：' + label),
      view => {
        view.change('搜索记录或标签', '后来')
        app.setItem.mockImplementationOnce(() => { throw new Error('写入失败') })
        view.click('撤销')
      },
      view => {
        expect(view.messages).toEqual([`已删除筛选：${label}`, `恢复失败：${label}`])
        expect(view.buttons.get('撤销')?.props['aria-label']).toBe(`撤销删除常用筛选：${label}`)
        expect(view.value('搜索记录或标签')).toBe('后来')
      },
    )
    expect(html).toContain(escapeHtml(`恢复失败：${label}`))
    expect(html).toMatch(/<p role="status" class="[^"]*min-w-0[^"]*\[overflow-wrap:anywhere\][^"]*">恢复失败：/)
  })

  it('恢复冲突提示也追加删除时的名称和条件，并保留重试入口', () => {
    const target = normalizeFilterPreset({ id: 'grove', name: '林间', filter: { query: '晨光', tag: null } })
    const conflict = normalizeFilterPreset({ id: 'other', name: target.name, filter: { query: '晚风', tag: null } })
    const label = presetLabel(target)
    const app = session([target])
    app.open(
      click('删除常用筛选：' + label),
      view => view.sync([conflict]),
      click('撤销'),
      view => {
        expect(view.messages).toEqual([
          `已删除筛选：${label}`,
          `已有相同筛选，无法恢复：${label}`,
        ])
        expect(view.buttons.get('撤销')?.props['aria-label']).toBe(`撤销删除常用筛选：${label}`)
        view.sync([])
      },
      click('撤销'),
      view => {
        expect(view.names).toEqual([target.name])
        expect(view.messages).toEqual([])
      },
    )
    expect(app.onRestore).toHaveBeenCalledTimes(2)
  })

  it('直接传入无条件筛选时恢复错误使用无筛选条件', () => {
    const preset: FilterPreset = { id: 'plain', name: '原野', filter: EMPTY_FILTERS }
    const conflict: FilterPreset = {
      id: 'other', name: preset.name, filter: { ...EMPTY_FILTERS, query: '晚风' },
    }
    const deleted: DeletedFilterPreset = { preset, index: 0 }
    const onDeletePreset = vi.fn<(id: string) => FilterPresetMutationResult>()
    const onRestorePreset = vi.fn<(item: DeletedFilterPreset) => FilterPresetMutationResult>()

    function Probe() {
      const [presets, setPresets] = useState<FilterPreset[]>([preset])
      const [step, setStep] = useState(0)
      onDeletePreset.mockImplementation(() => {
        setPresets([conflict])
        return { ok: true, presets: [conflict], deleted }
      })
      onRestorePreset.mockImplementation(() => ({
        ok: false, presets: [conflict], error: 'restore-duplicate',
      }))
      const search = SearchBar({
        inputRef: null,
        filters: EMPTY_FILTERS,
        onChange: () => {},
        tags: [],
        entries: [],
        reviewOrder: 'newest',
        totalCount: 0,
        hasActiveFilter: false,
        onClearFilters: () => {},
        presets,
        onDeletePreset,
        onRestorePreset,
      })
      const view = controls(search, EMPTY_FILTERS)
      if (step === 0) {
        view.click('删除常用筛选：原野（无筛选条件）')
        setStep(1)
      } else if (step === 1) {
        view.click('撤销')
        setStep(2)
      }
      return search
    }

    const html = renderToStaticMarkup(createElement(Probe))
    expect(html).toContain('已有相同筛选，无法恢复：原野（无筛选条件）')
    expect(onRestorePreset).toHaveBeenCalledWith(deleted)
  })
})
