/*
 * components/Docs/LineSheet.tsx — every line of the project in one sheet
 * (Line variants and Choice options): uid, conversation, speaker, text,
 * direction, context, tags, words, and per locale the translation with its
 * status (missing / stale / ok, from source_rev).
 *
 * Rows are virtualized (a fixed row height; the visible window in whole
 * blocks with overscan, rows memoized, so scrolling renders only the rows
 * coming into view), sortable by any column and filtered by speaker,
 * folder, tag, status ("needs work" in a locale) and text — sorted once per
 * column, filtered in one pass, both off the render path
 * (editor/lines/sheetModel.ts). Text, direction, context,
 * tags and translations edit in place (commit on Enter or leaving the cell,
 * one undo step each, the same edits as the inspector); a stale
 * translation can be marked reviewed; ↗ goes to the node. The totals row
 * counts lines and words, per speaker (recording planning). CSV out (all
 * or the current filter; UTF-8, BOM optional) and translations back in
 * (matched by uid, previewed first).
 */

import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { importTranslationsCsv, lineRows, linesCsv, markReviewed, setTranslation, targetLocales, translationsOf, type LineRow, type LocaleCell } from '@/bdf4'
import { filesOf, refactor } from '@/editor/doc/declEdits'
import type { FileChange, ProjectDoc } from '@/editor/doc/ProjectDoc'
import { cellValue, facets, filterRows, prepareRows, sortedRows, totals, visibleWindow, windowSize, type SheetCol, type SheetFilter, type SheetSort } from '@/editor/lines/sheetModel'
import { useDoc } from '@/hooks/useProject'
import { edits } from '@/store/editActions'
import { confirmDialog } from '@/store/dialogStore'
import { toast } from '@/store/toastStore'
import { useViewStore } from '@/store/viewStore'
import styles from './LineSheet.module.css'

const ROW_H = 30
/** rows render in blocks of this many, with this much overscan (px) above and below the viewport */
const BLOCK = 4
const OVERSCAN = 900
const LOCALE_W = 330
const COLS: { key: SheetCol; label: string; w: number; edit?: boolean }[] = [
  { key: 'uid', label: 'uid', w: 120 }, { key: 'conversation', label: 'conversation', w: 170 }, { key: 'speaker', label: 'speaker', w: 90 },
  { key: 'text', label: 'text', w: 360, edit: true }, { key: 'direction', label: 'direction', w: 150, edit: true }, { key: 'context', label: 'context', w: 150, edit: true },
  { key: 'tags', label: 'tags', w: 120, edit: true }, { key: 'words', label: 'words', w: 56 },
]
const NO_FILTER: SheetFilter = { speaker: '', folder: '', tag: '', text: '', work: '' }

/** The member path of a line's field relative to its node (variants[0].text). */
const memberOf = (r: LineRow, field: string) => `${r.path.replace(/^nodes\[\d+\]\./, '')}.${field}`

export function LineSheet() {
  const doc = useDoc()
  const rev = doc?.revision
  const rows = useMemo(() => (doc ? lineRows(doc.project) : []), [rev]) // eslint-disable-line react-hooks/exhaustive-deps
  const localeKey = doc ? targetLocales(doc.project).join() : ''
  const locales = useMemo(() => (localeKey ? localeKey.split(',') : []), [localeKey])
  const tr = useMemo(() => (doc ? translationsOf(doc.project, rows, locales) : new Map<string, Record<string, LocaleCell>>()), [rows, locales]) // eslint-disable-line react-hooks/exhaustive-deps
  const [filter, setFilter] = useState<SheetFilter>(NO_FILTER)
  const [sort, setSort] = useState<SheetSort | null>(null)
  const [bom, setBom] = useState(true)
  const fileInput = useRef<HTMLInputElement>(null)
  const [importLocale, setImportLocale] = useState(locales[0] ?? '')
  // filtering and sorting off the render path: each step memoized on its own inputs (editor/lines/sheetModel.ts);
  // the text filter is deferred, so typing in it stays responsive whatever the filter costs
  const text = useDeferredValue(filter.text)
  const prepared = useMemo(() => prepareRows(rows), [rows])
  const sorted = useMemo(() => sortedRows(prepared, sort, tr), [prepared, sort, tr])
  const shown = useMemo(() => filterRows(sorted, { ...filter, text }, tr), [sorted, filter.speaker, filter.folder, filter.tag, filter.work, text, tr]) // eslint-disable-line react-hooks/exhaustive-deps
  const menus = useMemo(() => facets(rows), [rows])
  const sum = useMemo(() => totals(shown), [shown])
  const set = (k: keyof SheetFilter) => (v: string) => setFilter(f => ({ ...f, [k]: v }))
  const docRef = useRef<ProjectDoc | null>(doc)
  docRef.current = doc

  const editField = useCallback((r: LineRow, c: SheetCol, v: string) => {
    const d = docRef.current
    if (!d) return
    if (c === 'tags') { const t = v.split(/\s+/).filter(Boolean); edits.setNodeMember(d, r.conversation, r.node, memberOf(r, 'tags'), t.length ? t : undefined, 'Edit tags'); return }
    edits.setNodeMember(d, r.conversation, r.node, memberOf(r, c), c === 'text' ? v : v || undefined, `Edit ${c}`)
  }, [])
  const apply = useCallback((make: (d: ProjectDoc) => Record<string, unknown | null> | null, label: string) => {
    const d = docRef.current
    const changes = d && make(d)
    if (!d || !changes) return
    const list: FileChange[] = Object.entries(changes).map(([path, value]) => ({ path, value }))
    if (list.length) d.apply(list, label)
  }, [])
  const translate = useCallback((l: string, r: LineRow, v: string) => apply(d => setTranslation(d.project, filesOf(d), l, r.uid, v), `Translate ${r.uid} (${l})`), [apply])
  const review = useCallback((l: string, r: LineRow) => apply(d => markReviewed(d.project, filesOf(d), l, r.uid), `Mark ${r.uid} reviewed`), [apply])

  if (!doc) return null
  const width = COLS.reduce((n, c) => n + c.w, 0) + locales.length * LOCALE_W + 40
  const download = (scope: 'all' | 'shown') => {
    const csv = linesCsv(doc.project, scope === 'all' ? rows : shown, locales, { bom })
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `${doc.project.config?.name ?? 'lines'}${scope === 'shown' && filter.speaker ? `-${filter.speaker}` : ''}.csv`.replace(/\s+/g, '_')
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
    toast.info(`Exported ${scope === 'all' ? rows.length : shown.length} lines as CSV`)
  }
  const importCsv = async (file: File) => {
    const csv = await file.text()
    const r = importTranslationsCsv(doc.project, filesOf(doc), csv, importLocale)
    if (!r.ok) { toast.warning(r.error); return }
    if (!r.preview?.length) { toast.info('Nothing to import', ); return }
    const ok = await confirmDialog({ title: `Import ${r.preview.length} ${importLocale} translation${r.preview.length === 1 ? '' : 's'}?`, message: r.report.slice(1).join(' · ') || 'Each imported translation is marked as made from the current source.', details: r.preview.map(p => `${p.uid} [${p.status}]  “${p.before}” → “${p.after}”`), confirm: 'Import', testId: 'import-preview' })
    if (ok) { refactor(doc, r, `Import ${importLocale} translations`); toast.action(r.report[0], { label: 'Undo', run: () => doc.undo() }) }
  }
  const sortBy = (key: SheetSort['key']) => setSort(s => ({ key, dir: s?.key === key && s.dir === 1 ? -1 : 1 }))

  return (
    <div className={styles.sheet} data-testid="doc-lines">
      <div className={styles.head}>
        <span className={styles.title}>Line sheet</span>
        <select className={styles.select} value={filter.speaker} onChange={e => set('speaker')(e.target.value)} aria-label="Speaker" data-testid="lines-speaker"><option value="">all speakers</option>{menus.speakers.map(s => <option key={s}>{s}</option>)}</select>
        <select className={styles.select} value={filter.folder} onChange={e => set('folder')(e.target.value)} aria-label="Folder"><option value="">all folders</option>{menus.folders.map(s => <option key={s}>{s}</option>)}</select>
        <select className={styles.select} value={filter.tag} onChange={e => set('tag')(e.target.value)} aria-label="Tag"><option value="">any tag</option>{menus.tags.map(s => <option key={s}>{s}</option>)}</select>
        {locales.length > 0 && <select className={styles.select} value={filter.work} onChange={e => set('work')(e.target.value)} aria-label="Needs work" data-testid="lines-work"><option value="">every status</option>{locales.map(l => <option key={l} value={l}>needs work in {l}</option>)}</select>}
        <input className={styles.input} placeholder="text contains…" value={filter.text} onChange={e => set('text')(e.target.value)} aria-label="Text contains" onKeyDown={e => e.stopPropagation()} />
        <span className={styles.spacer} />
        <label className={styles.check}><input type="checkbox" checked={bom} onChange={e => setBom(e.target.checked)} /> BOM</label>
        <button className={styles.btn} onClick={() => download('shown')} data-testid="export-shown">Export shown</button>
        <button className={styles.btn} onClick={() => download('all')} data-testid="export-all">Export all</button>
        {locales.length > 0 && <>
          <select className={styles.select} value={importLocale} onChange={e => setImportLocale(e.target.value)} aria-label="Import locale">{locales.map(l => <option key={l}>{l}</option>)}</select>
          <button className={styles.btn} onClick={() => fileInput.current?.click()} data-testid="import-csv">Import translations…</button>
          <input ref={fileInput} type="file" accept=".csv,text/csv" hidden data-testid="import-file" onChange={e => { const f = e.target.files?.[0]; if (f) void importCsv(f); e.target.value = '' }} />
        </>}
      </div>
      <SheetBody shown={shown} tr={tr} locales={locales} width={width} sort={sort} onSort={sortBy} onEdit={editField} onTranslate={translate} onReview={review} />
      <div className={styles.totals} data-testid="lines-totals">
        <strong>{sum.lines}</strong> lines · <strong>{sum.words}</strong> words
        <span className={styles.bySpeaker}>{sum.bySpeaker.slice(0, 12).map(([s, n]) => <span key={s}>{s} {n}</span>)}</span>
      </div>
    </div>
  )
}

interface RowActions {
  onEdit: (r: LineRow, c: SheetCol, v: string) => void
  onTranslate: (locale: string, r: LineRow, v: string) => void
  onReview: (locale: string, r: LineRow) => void
}

/**
 * The scrolling part: a sticky header and the rows of the visible window, in whole blocks
 * (visibleWindow) — a scroll re-renders only when it crosses a block, and rows are memoized,
 * so only the rows coming into view are rendered.
 */
function SheetBody({ shown, tr, locales, width, sort, onSort, ...actions }: RowActions & {
  shown: LineRow[]; tr: ReadonlyMap<string, Record<string, LocaleCell>>; locales: string[]; width: number
  sort: SheetSort | null; onSort: (key: SheetSort['key']) => void
}) {
  const [view, setView] = useState({ top: 0, height: 900 })
  const pool = windowSize(view.height, ROW_H, BLOCK, OVERSCAN)
  const win = visibleWindow(view.top, ROW_H, shown.length, pool, BLOCK, OVERSCAN)
  const winRef = useRef(win)
  winRef.current = win
  const scroller = useRef<HTMLDivElement>(null)
  // layout is read only on scroll and on resize, never while rendering (a forced layout per render cost most of a frame)
  const onScroll = (el: HTMLDivElement) => {
    const next = visibleWindow(el.scrollTop, ROW_H, shown.length, pool, BLOCK, OVERSCAN)
    if (next.first !== winRef.current.first || next.last !== winRef.current.last) setView(v => ({ ...v, top: el.scrollTop }))
  }
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const ro = new ResizeObserver(() => setView({ top: el.scrollTop, height: el.clientHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const mark = (key: string) => (sort?.key === key ? (sort.dir === 1 ? ' ▲' : ' ▼') : '')
  return (
    <div className={styles.scroller} onScroll={e => onScroll(e.currentTarget)} ref={scroller} data-testid="lines-scroller">
      <div style={{ width, height: (shown.length + 1) * ROW_H, position: 'relative' }}>
        <div className={styles.headerRow} style={{ width }}>
          {COLS.map(c => <button key={c.key} className={styles.th} style={{ width: c.w }} onClick={() => onSort(c.key)} aria-sort={sort?.key === c.key ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined}>{c.label}{mark(c.key)}</button>)}
          {locales.map(l => <button key={l} className={styles.th} style={{ width: LOCALE_W }} onClick={() => onSort(`loc:${l}`)}>{l} · status{mark(`loc:${l}`)}</button>)}
        </div>
        {shown.slice(win.first, win.last).map((r, i) => (
          // keyed by slot, not by line: a row scrolling out lends its elements to the row scrolling in (React patches
          // texts in place instead of creating and removing elements — what dropped frames while scrolling)
          <SheetRow key={(win.first + i) % pool} r={r} top={(win.first + i + 1) * ROW_H} width={width} cells={tr.get(r.uid)} locales={locales} {...actions} />
        ))}
      </div>
    </div>
  )
}

const SheetRow = memo(function SheetRow({ r, top, width, cells, locales, onEdit, onTranslate, onReview }: RowActions & {
  r: LineRow; top: number; width: number; cells: Record<string, LocaleCell> | undefined; locales: string[]
}) {
  return (
    <div className={styles.row} style={{ top, width }} data-line={r.uid}>
      {COLS.map(c => (
        <div key={c.key} className={styles.td} style={{ width: c.w }} data-col={c.key}>
          {c.edit ? <Cell value={cellValue(r, c.key)} onCommit={v => onEdit(r, c.key, v)} label={`${c.key} of ${r.uid}`} />
            : c.key === 'uid' ? <button className={styles.link} onClick={() => useViewStore.getState().open(r.conversation, r.node)} title="go to the node">{r.uid} ↗</button>
              : <span className={styles.plain} title={cellValue(r, c.key)}>{cellValue(r, c.key)}</span>}
        </div>
      ))}
      {locales.map(l => {
        const cell = cells?.[l]
        return (
          <div key={l} className={styles.td} style={{ width: LOCALE_W }} data-col={`loc-${l}`}>
            <span className={styles.status} data-status={cell?.status} data-testid="line-status">{cell?.status}</span>
            <Cell value={cell?.text ?? ''} placeholder="(untranslated)" onCommit={v => onTranslate(l, r, v)} label={`${l} of ${r.uid}`} />
            {cell?.status === 'stale' && <button className={styles.mini} onClick={() => onReview(l, r)} title="the translation still fits the new source: mark it current">reviewed</button>}
          </div>
        )
      })}
    </div>
  )
})

/**
 * An in-place cell: shows its text, and becomes an input when focused (click or Tab) — a sheet of
 * thousands of rows does not build an input per cell while scrolling. Commits on Enter or leaving (one
 * undo step), Escape restores.
 */
function Cell({ value, onCommit, label, placeholder }: { value: string; onCommit: (v: string) => void; label: string; placeholder?: string }) {
  // which cell is being edited, by label: a row slot reused for another line (scrolling) is not editing
  const [editing, setEditing] = useState<string | null>(null)
  const [draft, setDraft] = useState(value)
  if (editing !== label) {
    return (
      <span className={styles.cell} role="textbox" tabIndex={0} aria-label={label} title={value || undefined} data-empty={value ? undefined : ''}
        onFocus={() => { setDraft(value); setEditing(label) }}>{value || placeholder}</span>
    )
  }
  return (
    <input className={styles.cell} value={draft} placeholder={placeholder} aria-label={label} title={draft}
      ref={el => { if (el && document.activeElement !== el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length) } }}
      onChange={e => setDraft(e.target.value)} onBlur={() => { setEditing(null); if (draft !== value) onCommit(draft) }}
      onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setDraft(value); setEditing(null) } }} />
  )
}
