/*
 * components/SearchPanel/SearchPanel.tsx — project search (Ctrl/Cmd+Shift+F)
 * and usages, docked under the centre like Problems.
 *
 *   Search    line and option text, directions, contexts, notes,
 *             expressions, uids, names and addresses (the library's text
 *             index, synced incrementally); filters by kind, folder,
 *             speaker and tag; regex and case toggles; results grouped by
 *             file with the matching fragment; a click goes there.
 *             Replace works on line / option text only: every change is
 *             previewed in a dialog, then applied as one undo step.
 *   Usages    what "Find usages" found (a declaration, a conversation, an
 *             entry, a line uid), each a link.
 */

import { useMemo, useState } from 'react'
import { replaceText, type SearchEntry, type SearchKind } from '@/bdf4'
import { goToPlace, placeLabel } from '@/components/Docs/common'
import { filesOf, refactor } from '@/editor/doc/declEdits'
import { textIndexFor } from '@/editor/search/textIndex'
import { useDoc } from '@/hooks/useProject'
import { confirmDialog } from '@/store/dialogStore'
import { toast } from '@/store/toastStore'
import { useViewStore } from '@/store/viewStore'
import styles from './SearchPanel.module.css'

const KINDS: SearchKind[] = ['text', 'expression', 'name', 'uid', 'note']

function go(e: SearchEntry) {
  if (e.conversation) { useViewStore.getState().open(e.conversation, e.uid); return }
  goToPlace({ file: e.file, path: e.path })
}

export function SearchPanel() {
  const open = useViewStore(s => s.searchOpen)
  const usages = useViewStore(s => s.usages)
  const doc = useDoc()
  const [mode, setMode] = useState<'search' | 'usages'>('search')
  const [text, setText] = useState('')
  const [regex, setRegex] = useState(false)
  const [caseSensitive, setCase] = useState(false)
  const [kinds, setKinds] = useState<Set<SearchKind>>(() => new Set(KINDS))
  const [folder, setFolder] = useState('')
  const [speaker, setSpeaker] = useState('')
  const [tag, setTag] = useState('')
  const [replacement, setReplacement] = useState('')
  const [shownUsages, setShownUsages] = useState(usages)
  if (usages !== shownUsages) { setShownUsages(usages); if (usages) setMode('usages') }
  const query = useMemo(() => ({ text, regex, caseSensitive, kinds, folder: folder || undefined, speaker: speaker || undefined, tag: tag || undefined, limit: 400 }), [text, regex, caseSensitive, kinds, folder, speaker, tag])
  const rev = doc?.revision
  const result = useMemo(() => {
    if (!doc || !text) return null
    const t0 = performance.now()
    const r = textIndexFor(doc).search(query)
    return { r, ms: performance.now() - t0 }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the doc mutates in place; `rev` is what changes
  }, [rev, query])
  if (!open || !doc) return null
  const folders = [...new Set(doc.project.conversations.flatMap(c => c.address.split('/').slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join('/'))))].sort()
  const speakers = [...new Set(doc.project.conversations.flatMap(c => c.file.nodes.flatMap(n => (n.type === 'line' ? [n.speaker] : []))))].sort()
  const close = () => useViewStore.getState().setPanel('searchOpen', false)
  const doReplace = async () => {
    const r = replaceText(doc.project, filesOf(doc), query, replacement)
    if (!r.ok) { toast.warning(r.error); return }
    if (!r.preview?.length) { toast.info('Nothing to replace in line text', ); return }
    const ok = await confirmDialog({ title: `Replace in ${r.preview.length} line${r.preview.length === 1 ? '' : 's'}?`, message: 'Line and option text only; expressions are never changed. One undo step.', details: [...r.preview.map(p => `${p.conversation} ${p.line}: “${p.before}” → “${p.after}”`), ...r.report.slice(1)], confirm: 'Replace all', testId: 'replace-preview' })
    if (ok) { refactor(doc, r, `Replace “${text}”`); toast.action(r.report[0], { label: 'Undo', run: () => doc.undo() }) }
  }
  const groups = new Map<string, { e: SearchEntry; start: number; end: number }[]>()
  if (result?.r.ok) for (const h of result.r.hits) groups.set(h.entry.file, [...(groups.get(h.entry.file) ?? []), { e: h.entry, start: h.start, end: h.end }])
  return (
    <section className={styles.panel} aria-label="Search" data-no-wheel="" data-testid="search-panel" onKeyDown={e => e.stopPropagation()}>
      <header className={styles.head}>
        <span className={styles.title}>Search</span>
        <button className={styles.tab} aria-pressed={mode === 'search'} onClick={() => setMode('search')}>Project</button>
        <button className={styles.tab} aria-pressed={mode === 'usages'} disabled={!usages} onClick={() => setMode('usages')} data-testid="usages-tab">Usages{usages ? ` (${usages.places.length})` : ''}</button>
        {mode === 'search' && <>
          <input className={styles.input} autoFocus placeholder="Search text, expressions, names, uids…" value={text} onChange={e => setText(e.target.value)} aria-label="Search the project" data-testid="search-input" />
          <button className={styles.toggle} aria-pressed={regex} onClick={() => setRegex(v => !v)} title="Regular expression">.*</button>
          <button className={styles.toggle} aria-pressed={caseSensitive} onClick={() => setCase(v => !v)} title="Match case">Aa</button>
          {KINDS.map(k => <button key={k} className={styles.toggle} aria-pressed={kinds.has(k)} data-testid={`kind-${k}`} onClick={() => setKinds(s => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n })}>{k}</button>)}
          <select className={styles.select} value={folder} onChange={e => setFolder(e.target.value)} aria-label="Folder"><option value="">all folders</option>{folders.map(f => <option key={f}>{f}</option>)}</select>
          <select className={styles.select} value={speaker} onChange={e => setSpeaker(e.target.value)} aria-label="Speaker"><option value="">any speaker</option>{speakers.map(f => <option key={f}>{f}</option>)}</select>
          <input className={`${styles.input} ${styles.small}`} placeholder="tag" value={tag} onChange={e => setTag(e.target.value)} aria-label="Tag" />
          <input className={`${styles.input} ${styles.small}`} placeholder="replace with…" value={replacement} onChange={e => setReplacement(e.target.value)} aria-label="Replace with" data-testid="replace-input" />
          <button className={styles.btn} disabled={!text} onClick={() => void doReplace()} data-testid="replace-go" title="Replace in line and option text (previewed first)">Replace…</button>
          {result && (result.r.ok ? <span className={styles.stats} data-testid="search-stats">{result.r.total} result{result.r.total === 1 ? '' : 's'} · {result.ms.toFixed(1)} ms</span> : <span className={styles.error}>{result.r.error}</span>)}
        </>}
        {mode === 'usages' && usages && <span className={styles.stats}>{usages.title}</span>}
        <button className={styles.close} onClick={close} aria-label="Close search">×</button>
      </header>
      <div className={styles.list}>
        {mode === 'search' && (!text ? <div className={styles.empty}>Type to search the whole project.</div> : [...groups].map(([file, hits]) => (
          <div key={file}>
            <div className={styles.group}>{file}<span>{hits.length}</span></div>
            {hits.map((h, i) => (
              <button key={i} className={styles.hit} onClick={() => go(h.e)} data-testid="search-hit">
                <span className={styles.kind}>{h.e.kind === 'text' ? h.e.field : `${h.e.kind}`}</span>
                <span className={styles.frag}><Fragment text={h.e.text} start={h.start} end={h.end} /></span>
                <span className={styles.path}>{h.e.speaker ? `${h.e.speaker} · ` : ''}{h.e.path}</span>
              </button>
            ))}
          </div>
        )))}
        {mode === 'usages' && usages && (usages.places.length === 0 ? <div className={styles.empty}>No usages.</div> : usages.places.map((p, i) => (
          <button key={i} className={styles.hit} onClick={() => goToPlace(p)} data-testid="usage-hit">
            <span className={styles.kind}>{placeLabel(p)}</span>
            <span className={styles.frag}>{p.src ?? ''}</span>
            <span className={styles.path}>{p.path}</span>
          </button>
        )))}
      </div>
    </section>
  )
}

/** The match in its context: a little before, the match marked, a little after. */
function Fragment({ text, start, end }: { text: string; start: number; end: number }) {
  const from = Math.max(0, start - 40)
  return <>{from > 0 ? '…' : ''}{text.slice(from, start)}<mark className={styles.mark}>{text.slice(start, end)}</mark>{text.slice(end, end + 80)}</>
}
