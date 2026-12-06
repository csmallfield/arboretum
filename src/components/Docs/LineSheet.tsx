/*
 * components/Docs/LineSheet.tsx — every line of the project in one sheet
 * (Line variants and Choice options): uid, conversation, speaker, text,
 * direction, context, tags, words, and per locale the translation with its
 * status (missing / stale / ok, from source_rev).
 *
 * Rows are virtualized (only what is in view is rendered, a fixed row
 * height), sortable by any column and filtered by speaker, folder, tag,
 * status ("needs work" in a locale) and text. Text, direction, context,
 * tags and translations edit in place (commit on Enter or leaving the cell,
 * one undo step each, the same edits as the inspector); a stale
 * translation can be marked reviewed; ↗ goes to the node. The totals row
 * counts lines and words, per speaker (recording planning). CSV out (all
 * or the current filter; UTF-8, BOM optional) and translations back in
 * (matched by uid, previewed first).
 */

import { useMemo, useRef, useState } from 'react'
import { importTranslationsCsv, lineRows, linesCsv, markReviewed, setTranslation, targetLocales, translationsOf, type LineRow } from '@/bdf4'
import { filesOf, refactor } from '@/editor/doc/declEdits'
import type { FileChange } from '@/editor/doc/ProjectDoc'
import { useDoc } from '@/hooks/useProject'
import { edits } from '@/store/editActions'
import { confirmDialog } from '@/store/dialogStore'
import { toast } from '@/store/toastStore'
import { useViewStore } from '@/store/viewStore'
import styles from './LineSheet.module.css'

const ROW_H = 30
type Col = 'uid' | 'conversation' | 'speaker' | 'text' | 'direction' | 'context' | 'tags' | 'words'
const COLS: { key: Col; label: string; w: number; edit?: boolean }[] = [
  { key: 'uid', label: 'uid', w: 120 }, { key: 'conversation', label: 'conversation', w: 170 }, { key: 'speaker', label: 'speaker', w: 90 },
  { key: 'text', label: 'text', w: 360, edit: true }, { key: 'direction', label: 'direction', w: 150, edit: true }, { key: 'context', label: 'context', w: 150, edit: true },
  { key: 'tags', label: 'tags', w: 120, edit: true }, { key: 'words', label: 'words', w: 56 },
]

const cellValue = (r: LineRow, c: Col) => (c === 'tags' ? r.tags.join(' ') : c === 'words' ? String(r.words) : r[c])

/** The member path of a line's field relative to its node (variants[0].text). */
const memberOf = (r: LineRow, field: string) => `${r.path.replace(/^nodes\[\d+\]\./, '')}.${field}`

export function LineSheet() {
  const doc = useDoc()
  const rev = doc?.revision
  const rows = useMemo(() => (doc ? lineRows(doc.project) : []), [rev]) // eslint-disable-line react-hooks/exhaustive-deps
  const locales = doc ? targetLocales(doc.project) : []
  const tr = useMemo(() => (doc ? translationsOf(doc.project, rows, locales) : new Map()), [rows, locales.join()]) // eslint-disable-line react-hooks/exhaustive-deps
  const [speaker, setSpeaker] = useState('')
  const [folder, setFolder] = useState('')
  const [tag, setTag] = useState('')
  const [text, setText] = useState('')
  const [work, setWork] = useState('')          // a locale: show only lines that need work in it
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null)
  const [bom, setBom] = useState(true)
  const [scroll, setScroll] = useState(0)
  const [height, setHeight] = useState(600)
  const fileInput = useRef<HTMLInputElement>(null)
  const [importLocale, setImportLocale] = useState(locales[0] ?? '')

  const shown = useMemo(() => {
    const q = text.toLowerCase()
    let out = rows.filter(r => (!speaker || r.speaker === speaker) && (!folder || r.conversation.startsWith(`${folder}/`)) && (!tag || r.tags.includes(tag))
      && (!q || r.text.toLowerCase().includes(q) || r.direction.toLowerCase().includes(q) || r.context.toLowerCase().includes(q))
      && (!work || tr.get(r.uid)?.[work]?.status !== 'ok'))
    if (sort) {
      const val = (r: LineRow) => (sort.key.startsWith('loc:') ? `${tr.get(r.uid)?.[sort.key.slice(4)]?.status} ${tr.get(r.uid)?.[sort.key.slice(4)]?.text}` : sort.key === 'words' ? r.words : cellValue(r, sort.key as Col))
      out = [...out].sort((a, b) => { const x = val(a), y = val(b); return (x < y ? -1 : x > y ? 1 : 0) * sort.dir })
    }
    return out
  }, [rows, tr, speaker, folder, tag, text, work, sort])

  if (!doc) return null
  const speakers = [...new Set(rows.map(r => r.speaker))].sort()
  const folders = [...new Set(rows.flatMap(r => r.conversation.split('/').slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join('/'))))].sort()
  const tags = [...new Set(rows.flatMap(r => r.tags))].sort()
  const words = shown.reduce((n, r) => n + r.words, 0)
  const bySpeaker = new Map<string, number>()
  for (const r of shown) bySpeaker.set(r.speaker, (bySpeaker.get(r.speaker) ?? 0) + r.words)
  const first = Math.max(0, Math.floor(scroll / ROW_H) - 10)
  const last = Math.min(shown.length, Math.ceil((scroll + height) / ROW_H) + 10)
  const width = COLS.reduce((n, c) => n + c.w, 0) + locales.length * 330 + 40

  const editField = (r: LineRow, c: Col, v: string) => {
    if (c === 'tags') { const t = v.split(/\s+/).filter(Boolean); edits.setNodeMember(doc, r.conversation, r.node, memberOf(r, 'tags'), t.length ? t : undefined, 'Edit tags'); return }
    const value = c === 'text' ? v : v || undefined
    edits.setNodeMember(doc, r.conversation, r.node, memberOf(r, c), value, `Edit ${c}`)
  }
  const apply = (changes: Record<string, unknown | null> | null, label: string) => {
    if (!changes) return
    const list: FileChange[] = Object.entries(changes).map(([path, value]) => ({ path, value }))
    if (list.length) doc.apply(list, label)
  }
  const download = (scope: 'all' | 'shown') => {
    const csv = linesCsv(doc.project, scope === 'all' ? rows : shown, locales, { bom })
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `${doc.project.config?.name ?? 'lines'}${scope === 'shown' && speaker ? `-${speaker}` : ''}.csv`.replace(/\s+/g, '_')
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

  return (
    <div className={styles.sheet} data-testid="doc-lines">
      <div className={styles.head}>
        <span className={styles.title}>Line sheet</span>
        <select className={styles.select} value={speaker} onChange={e => setSpeaker(e.target.value)} aria-label="Speaker" data-testid="lines-speaker"><option value="">all speakers</option>{speakers.map(s => <option key={s}>{s}</option>)}</select>
        <select className={styles.select} value={folder} onChange={e => setFolder(e.target.value)} aria-label="Folder"><option value="">all folders</option>{folders.map(s => <option key={s}>{s}</option>)}</select>
        <select className={styles.select} value={tag} onChange={e => setTag(e.target.value)} aria-label="Tag"><option value="">any tag</option>{tags.map(s => <option key={s}>{s}</option>)}</select>
        {locales.length > 0 && <select className={styles.select} value={work} onChange={e => setWork(e.target.value)} aria-label="Needs work" data-testid="lines-work"><option value="">every status</option>{locales.map(l => <option key={l} value={l}>needs work in {l}</option>)}</select>}
        <input className={styles.input} placeholder="text contains…" value={text} onChange={e => setText(e.target.value)} aria-label="Text contains" onKeyDown={e => e.stopPropagation()} />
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
      <div className={styles.scroller} onScroll={e => setScroll(e.currentTarget.scrollTop)} ref={el => { if (el && el.clientHeight !== height) setHeight(el.clientHeight) }} data-testid="lines-scroller">
        <div style={{ width, height: (shown.length + 1) * ROW_H, position: 'relative' }}>
          <div className={styles.headerRow} style={{ width }}>
            {COLS.map(c => <button key={c.key} className={styles.th} style={{ width: c.w }} onClick={() => setSort(s => ({ key: c.key, dir: s?.key === c.key && s.dir === 1 ? -1 : 1 }))}>{c.label}{sort?.key === c.key ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}</button>)}
            {locales.map(l => <button key={l} className={styles.th} style={{ width: 330 }} onClick={() => setSort(s => ({ key: `loc:${l}`, dir: s?.key === `loc:${l}` && s.dir === 1 ? -1 : 1 }))}>{l} · status</button>)}
          </div>
          {shown.slice(first, last).map((r, i) => (
            <div key={r.uid} className={styles.row} style={{ top: (first + i + 1) * ROW_H, width }} data-line={r.uid}>
              {COLS.map(c => (
                <div key={c.key} className={styles.td} style={{ width: c.w }} data-col={c.key}>
                  {c.edit ? <Cell value={cellValue(r, c.key)} onCommit={v => editField(r, c.key, v)} label={`${c.key} of ${r.uid}`} />
                    : c.key === 'uid' ? <button className={styles.link} onClick={() => useViewStore.getState().open(r.conversation, r.node)} title="go to the node">{r.uid} ↗</button>
                      : <span className={styles.plain}>{cellValue(r, c.key)}</span>}
                </div>
              ))}
              {locales.map(l => {
                const cell = tr.get(r.uid)?.[l]
                return (
                  <div key={l} className={styles.td} style={{ width: 330 }} data-col={`loc-${l}`}>
                    <span className={styles.status} data-status={cell?.status} data-testid="line-status">{cell?.status}</span>
                    <Cell value={cell?.text ?? ''} placeholder="(untranslated)" onCommit={v => apply(setTranslation(doc.project, filesOf(doc), l, r.uid, v), `Translate ${r.uid} (${l})`)} label={`${l} of ${r.uid}`} />
                    {cell?.status === 'stale' && <button className={styles.mini} onClick={() => apply(markReviewed(doc.project, filesOf(doc), l, r.uid), `Mark ${r.uid} reviewed`)} title="the translation still fits the new source: mark it current">reviewed</button>}
                  </div>
                )
              })}
            </div>
          ))}
        </div>
      </div>
      <div className={styles.totals} data-testid="lines-totals">
        <strong>{shown.length}</strong> lines · <strong>{words}</strong> words
        <span className={styles.bySpeaker}>{[...bySpeaker].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([s, n]) => <span key={s}>{s} {n}</span>)}</span>
      </div>
    </div>
  )
}

/** An in-place cell: edits locally, commits on Enter or leaving (one undo step), Escape restores. */
function Cell({ value, onCommit, label, placeholder }: { value: string; onCommit: (v: string) => void; label: string; placeholder?: string }) {
  const [draft, setDraft] = useState(value)
  const [base, setBase] = useState(value)
  if (value !== base) { setBase(value); setDraft(value) }
  return (
    <input className={styles.cell} value={draft} placeholder={placeholder} aria-label={label} title={draft}
      onChange={e => setDraft(e.target.value)} onBlur={() => { if (draft !== value) onCommit(draft) }}
      onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setDraft(value); e.currentTarget.blur() } }} />
  )
}
