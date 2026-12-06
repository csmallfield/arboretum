/*
 * components/Node/InPlace.tsx — editing a node's text or condition right on
 * the canvas: a Line variant's text, an option's text, the node's `when`, a
 * case's condition. The same field components as the inspector (CodeField
 * through TextField / ExprField), in explicit mode: Enter commits, Escape
 * cancels, Tab commits and moves to the next row — and on a Choice's last
 * option creates a new one, so writing a menu of six options is typing six
 * lines with Tab between them.
 *
 * Rendered over the row it edits (absolutely positioned, growing downward)
 * so the fixed row heights that carry ports never change while typing. Zoomed
 * out, it is counter-scaled to a readable size (it stays anchored to the row).
 */

import { isOption, newOption, type Node } from '@/bdf4'
import { ExprField, TextField } from '@/components/Fields/Fields'
import { uidsFor } from '@/editor/doc/edits'
import { useDoc } from '@/hooks/useProject'
import { edits } from '@/store/editActions'
import { useViewStore, type InPlace } from '@/store/viewStore'
import { useViewerStore } from '@/store/viewerStore'
import styles from './Node.module.css'

export function InPlaceEditor({ node, address, index, editing, top }: { node: Node; address: string; index: number; editing: InPlace; top: number }) {
  const doc = useDoc()
  const zoom = useViewerStore(s => s.viewport.zoom)
  if (!doc) return null
  const base = `nodes[${index}]`
  const done = () => useViewStore.getState().editInPlace(null)
  const set = (member: string, v: unknown, label: string) => edits.setNodeMember(doc, address, node.uid, member, v, label)
  const style = zoom < 1 ? { top, transform: `scale(${1 / zoom})`, transformOrigin: 'top left', right: 'auto', width: 360 } : { top }
  if (editing.kind === 'variant' && node.type === 'line') {
    const i = editing.index
    const v = node.variants[i]
    if (!v) return null
    return (
      <div className={styles.inPlace} style={style} data-no-drag="" onPointerDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()} data-testid="in-place">
        <TextField address={address} path={`${base}.variants[${i}].text`} value={v.text} mode="explicit" autoFocus
          onCommit={t => { set(`variants[${i}].text`, t ?? '', 'Edit text'); done() }} onCancel={done}
          onTab={shift => { const next = i + (shift ? -1 : 1); if (next >= 0 && next < node.variants.length) useViewStore.getState().editInPlace({ uid: node.uid, kind: 'variant', index: next }); else done() }} />
      </div>
    )
  }
  if (editing.kind === 'option' && node.type === 'choice') {
    const i = node.options.findIndex(o => o.uid === editing.row)
    const o = node.options[i]
    if (!o || !isOption(o)) return null
    const onTab = (shift: boolean) => {
      const fresh = doc.project.index.nodeByUid.get(node.uid)?.node
      if (fresh?.type !== 'choice') return done()
      const opts = fresh.options
      const at = opts.findIndex(x => x.uid === editing.row)
      let j = at + (shift ? -1 : 1)
      while (j >= 0 && j < opts.length && !isOption(opts[j])) j += shift ? -1 : 1
      if (j >= 0 && j < opts.length) { useViewStore.getState().editInPlace({ uid: node.uid, kind: 'option', row: opts[j].uid }); return }
      if (shift) return done()
      // Tab on the last option: a new option, edited at once
      const created = newOption(uidsFor(doc))
      edits.setNodeMember(doc, address, node.uid, 'options', [...opts, created], 'Add option')
      useViewStore.getState().editInPlace({ uid: node.uid, kind: 'option', row: created.uid })
    }
    return (
      <div className={styles.inPlace} style={style} data-no-drag="" onPointerDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()} data-testid="in-place">
        <TextField key={o.uid} address={address} path={`${base}.options[${i}].text`} value={o.text} mode="explicit" autoFocus selectOnFocus
          placeholder={`option ${i + 1}`} onCommit={t => set(`options[${i}].text`, t ?? '', 'Edit option')} onCancel={done} onTab={onTab} />
        <span className={styles.inPlaceHint}>Enter keeps · Tab next option{i === node.options.length - 1 ? ' (adds one)' : ''} · Esc closes</span>
      </div>
    )
  }
  if (editing.kind === 'when' || editing.kind === 'case') {
    const ci = editing.kind === 'case' && node.type === 'select' ? node.cases.findIndex(c => c.uid === editing.row) : -1
    const member = editing.kind === 'case' ? `cases[${ci}].when` : 'when'
    const value = editing.kind === 'case' && node.type === 'select' ? node.cases[ci]?.when : node.when
    return (
      <div className={styles.inPlace} style={style} data-no-drag="" onPointerDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()} data-testid="in-place">
        <InPlaceExpr address={address} path={`${base}.${member}`} value={value} onCommit={v => { set(member, v, 'Edit condition'); done() }} onCancel={done} />
      </div>
    )
  }
  return null
}

/** An expression in place: Enter commits (an empty one removes the condition), Escape cancels. */
function InPlaceExpr({ address, path, value, onCommit, onCancel }: { address: string; path: string; value: string | undefined; onCommit: (v: string | undefined) => void; onCancel: () => void }) {
  return (
    <div>
      <ExprField address={address} path={path} value={value} optional autoFocus mode="explicit" onCancel={onCancel} onCommit={v => onCommit(v)} placeholder="always (empty removes the condition)" />
      <span className={styles.inPlaceHint}>Enter keeps · Esc closes</span>
    </div>
  )
}
