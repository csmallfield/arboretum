/*
 * sheetModel.test.ts — the line sheet's filter, sort, facets, totals and
 * virtual window (editor/lines/sheetModel.ts) agree with the plain
 * definitions they replace, on Wayside's lines and on the 2,000-conversation
 * project, where filtering and sorting must also be fast.
 */

import { describe, expect, it } from 'vitest'
import { lineRows, loadProject, memoryFs, targetLocales, translationsOf, type LineRow } from '@/bdf4'
import { cellValue, facets, filterRows, prepareRows, sortedRows, totals, visibleWindow, windowSize, type SheetFilter, type SheetSort } from '../lines/sheetModel'
import { waysideTexts } from './helpers'
import { syntheticProject } from './synthetic'

const NONE: SheetFilter = { speaker: '', folder: '', tag: '', text: '', work: '' }

function setup(texts: Record<string, string>) {
  const project = loadProject(memoryFs(texts))
  const rows = lineRows(project)
  const tr = translationsOf(project, rows, targetLocales(project))
  return { rows, tr, prep: prepareRows(rows) }
}

/** The definitions the sheet used to compute in render. */
function plain(rows: LineRow[], tr: ReturnType<typeof setup>['tr'], f: SheetFilter, sort: SheetSort | null): LineRow[] {
  const q = f.text.toLowerCase()
  let out = rows.filter(r => (!f.speaker || r.speaker === f.speaker) && (!f.folder || r.conversation.startsWith(`${f.folder}/`)) && (!f.tag || r.tags.includes(f.tag))
    && (!q || r.text.toLowerCase().includes(q) || r.direction.toLowerCase().includes(q) || r.context.toLowerCase().includes(q))
    && (!f.work || tr.get(r.uid)?.[f.work]?.status !== 'ok'))
  if (sort) {
    const val = (r: LineRow) => (sort.key.startsWith('loc:') ? `${tr.get(r.uid)?.[sort.key.slice(4)]?.status ?? ''} ${tr.get(r.uid)?.[sort.key.slice(4)]?.text ?? ''}` : sort.key === 'words' ? r.words : cellValue(r, sort.key as never))
    const idx = new Map(rows.map((r, i) => [r, i]))
    out = [...out].sort((a, b) => { const x = val(a), y = val(b); return (x < y ? -1 : x > y ? 1 : 0) * sort.dir || idx.get(a)! - idx.get(b)! })
  }
  return out
}

describe('line sheet model', () => {
  it('filters and sorts like the plain definitions, every column both ways', () => {
    const { rows, tr, prep } = setup(waysideTexts())
    const filters: SheetFilter[] = [NONE, { ...NONE, speaker: 'marta' }, { ...NONE, folder: 'inn' }, { ...NONE, text: 'Rain' }, { ...NONE, work: 'de' }, { ...NONE, tag: rows.flatMap(r => r.tags)[0] ?? '' }, { ...NONE, speaker: 'marta', work: 'de', text: 'a' }]
    const sorts: (SheetSort | null)[] = [null, ...(['uid', 'conversation', 'speaker', 'text', 'direction', 'context', 'tags', 'words', 'loc:de'] as const).flatMap(key => [{ key, dir: 1 as const }, { key, dir: -1 as const }])]
    for (const f of filters) for (const s of sorts) {
      expect(filterRows(sortedRows(prep, s, tr), f, tr).map(r => r.uid), `${JSON.stringify(f)} ${JSON.stringify(s)}`).toEqual(plain(rows, tr, f, s).map(r => r.uid))
    }
  })

  it('facets and totals', () => {
    const { rows } = setup(waysideTexts())
    const f = facets(rows)
    expect(f.speakers).toEqual([...new Set(rows.map(r => r.speaker))].sort())
    expect(f.folders).toEqual([...new Set(rows.flatMap(r => r.conversation.split('/').slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join('/'))))].sort())
    const t = totals(rows)
    expect(t.words).toBe(rows.reduce((n, r) => n + r.words, 0))
    expect(t.bySpeaker.reduce((n, [, w]) => n + w, 0)).toBe(t.words)
  })

  it('the virtual window: fixed size on block boundaries, always covering the viewport', () => {
    const size = windowSize(900, 30)
    for (const top of [0, 1, 29, 30, 899, 900, 12345, 1199000, 1230000]) {
      const { first, last } = visibleWindow(top, 30, 41000, size)
      expect(first % 4).toBe(0)
      expect(last - first).toBe(Math.min(size, 41000))
      expect(first * 30).toBeLessThanOrEqual(Math.min(top, 41000 * 30 - 900))
      expect(last * 30).toBeGreaterThanOrEqual(Math.min(top + 900, 41000 * 30))
    }
    expect(visibleWindow(5000, 30, 10, size)).toEqual({ first: 0, last: 10 })
  })

  it('40,000 lines: a filter under 30 ms, a sort under 100 ms', () => {
    const { rows, tr, prep } = setup(syntheticProject(2000).texts)
    expect(rows.length).toBeGreaterThan(40000)
    const time = (f: () => unknown) => { const t = performance.now(); f(); return performance.now() - t }
    const sorts = (['text', 'speaker', 'conversation', 'words', 'loc:de'] as const).map(key => time(() => sortedRows(prep, { key, dir: -1 }, tr)))
    const sorted = sortedRows(prep, { key: 'text', dir: 1 }, tr)
    const filters = ['r', 'ra', 'rai', 'rain'].map(text => time(() => filterRows(sorted, { ...NONE, text }, tr)))
    console.log(`line sheet model, ${rows.length} lines: sorts ${sorts.map(t => t.toFixed(1)).join(' / ')} ms; filters ${filters.map(t => t.toFixed(1)).join(' / ')} ms`)
    expect(Math.max(...sorts)).toBeLessThan(100)
    expect(Math.max(...filters)).toBeLessThan(30)
  })
})
