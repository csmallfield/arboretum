/*
 * editor/lines/sheetModel.ts — the line sheet's rows filtered and sorted,
 * fast enough for 40,000 lines.
 *
 * What the sheet shows is computed off the render path in three memoizable
 * steps, each redone only when its own inputs change:
 *
 *   prepareRows(rows)            once per revision: each row's search text
 *                                (text, direction, context) lowercased once
 *   sortedRows(prep, sort, tr)   once per sort column and direction: an
 *                                order computed from precomputed keys (a
 *                                reversal for the other direction); typing a
 *                                filter never sorts again
 *   filterRows(sorted, filter)   per filter change: one pass, order kept
 *
 * plus the facets for the filter menus and the totals of what is shown.
 */

import type { LineRow, LocaleCell } from '@/bdf4'

export type SheetCol = 'uid' | 'conversation' | 'speaker' | 'text' | 'direction' | 'context' | 'tags' | 'words'

export interface SheetSort { key: SheetCol | `loc:${string}`; dir: 1 | -1 }

export interface SheetFilter {
  speaker: string
  /** a folder: the conversation's address starts with `<folder>/` */
  folder: string
  tag: string
  /** text, direction or context contains it (case-insensitive) */
  text: string
  /** a locale: only lines that need work in it (not ok) */
  work: string
}

export type Translations = ReadonlyMap<string, Record<string, LocaleCell>>

export interface PreparedRow { row: LineRow; haystack: string }

/** What a cell shows for a column (tags joined, words as text). */
export const cellValue = (r: LineRow, c: SheetCol): string => (c === 'tags' ? r.tags.join(' ') : c === 'words' ? String(r.words) : r[c])

export function prepareRows(rows: readonly LineRow[]): PreparedRow[] {
  return rows.map(row => ({ row, haystack: `${row.text}\u0000${row.direction}\u0000${row.context}`.toLowerCase() }))
}

/** The rows in a column's order (stable: ties keep the project's order); null sort: as given. */
export function sortedRows(prep: readonly PreparedRow[], sort: SheetSort | null, tr: Translations): readonly PreparedRow[] {
  if (!sort) return prep
  const key = sort.key
  let keys: (string | number)[]
  if (key === 'words') keys = prep.map(p => p.row.words)
  else if (key.startsWith('loc:')) {
    const l = key.slice(4)
    keys = prep.map(p => { const c = tr.get(p.row.uid)?.[l]; return `${c?.status ?? ''} ${c?.text ?? ''}` })
  } else keys = prep.map(p => cellValue(p.row, key as SheetCol))
  const order = prep.map((_, i) => i)
  order.sort((a, b) => { const x = keys[a], y = keys[b]; return x < y ? -1 : x > y ? 1 : a - b })
  if (sort.dir === -1) {
    // descending, ties still in the project's order: reverse runs of equal keys back
    order.reverse()
    for (let i = 0; i < order.length;) {
      let j = i + 1
      while (j < order.length && keys[order[j]] === keys[order[i]]) j++
      if (j - i > 1) { const run = order.slice(i, j).reverse(); for (let k = i; k < j; k++) order[k] = run[k - i] }
      i = j
    }
  }
  return order.map(i => prep[i])
}

export function filterRows(sorted: readonly PreparedRow[], f: SheetFilter, tr: Translations): LineRow[] {
  const q = f.text.toLowerCase()
  const folder = f.folder ? `${f.folder}/` : ''
  if (!f.speaker && !folder && !f.tag && !q && !f.work) return sorted.map(p => p.row)
  const out: LineRow[] = []
  for (const p of sorted) {
    const r = p.row
    if (f.speaker && r.speaker !== f.speaker) continue
    if (folder && !r.conversation.startsWith(folder)) continue
    if (f.tag && !r.tags.includes(f.tag)) continue
    if (q && !p.haystack.includes(q)) continue
    if (f.work && tr.get(r.uid)?.[f.work]?.status === 'ok') continue
    out.push(r)
  }
  return out
}

/** The filter menus' choices: speakers, folders (every prefix of an address) and tags, sorted. */
export function facets(rows: readonly LineRow[]): { speakers: string[]; folders: string[]; tags: string[] } {
  const speakers = new Set<string>(), folders = new Set<string>(), tags = new Set<string>(), convs = new Set<string>()
  for (const r of rows) {
    speakers.add(r.speaker)
    for (const t of r.tags) tags.add(t)
    if (convs.has(r.conversation)) continue
    convs.add(r.conversation)
    const parts = r.conversation.split('/')
    for (let i = 1; i < parts.length; i++) folders.add(parts.slice(0, i).join('/'))
  }
  const sorted = (s: Set<string>) => [...s].sort()
  return { speakers: sorted(speakers), folders: sorted(folders), tags: sorted(tags) }
}

/** Lines and words shown, and words per speaker (most first). */
export function totals(shown: readonly LineRow[]): { lines: number; words: number; bySpeaker: [string, number][] } {
  let words = 0
  const by = new Map<string, number>()
  for (const r of shown) { words += r.words; by.set(r.speaker, (by.get(r.speaker) ?? 0) + r.words) }
  return { lines: shown.length, words, bySpeaker: [...by].sort((a, b) => b[1] - a[1]) }
}

/**
 * The rows to render for a scroll position: a window of exactly `size` rows (fewer only at the end)
 * starting on a block boundary at or above `overscan` pixels before the viewport. A fixed size lets the
 * renderer key rows by slot (index % size): the row leaving at one end hands its elements to the row
 * entering at the other. windowSize() gives a size that always covers the viewport and the overscan.
 */
export function visibleWindow(scrollTop: number, rowH: number, count: number, size: number, block = 4, overscan = 900): { first: number; last: number } {
  const maxFirst = Math.max(0, count - size)
  const first = Math.min(Math.max(0, Math.floor(Math.max(0, scrollTop - overscan) / rowH / block) * block), Math.ceil(maxFirst / block) * block)
  return { first, last: Math.min(count, first + size) }
}

/** The window size for a viewport height: the viewport, the overscan on both sides and a block of slack, in whole blocks. */
export function windowSize(viewport: number, rowH: number, block = 4, overscan = 900): number {
  return (Math.ceil((viewport + 2 * overscan) / rowH / block) + 1) * block
}
