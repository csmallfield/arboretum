/*
 * components/Inspector/BoardInspector.tsx — a backdrop or a note of the
 * layout file as an editor: a backdrop's title, swatch colour (a name from
 * the library's SWATCHES, never a CSS colour) and size; a note's text.
 */

import { SWATCHES, type Backdrop, type LayoutNote } from '@/bdf4'
import { NumberInput, TextInput } from '@/components/Fields/Fields'
import { useDoc } from '@/hooks/useProject'
import { edits } from '@/store/editActions'
import { useViewStore } from '@/store/viewStore'
import { Head, Section, Uid } from './members'
import styles from './Inspector.module.css'

export function BoardInspector({ address, item }: { address: string; item: Backdrop | LayoutNote }) {
  const doc = useDoc()!
  const set = (patch: Record<string, unknown>, label: string, coalesce?: string) => edits.setBoardItem(doc, address, item.uid, patch, label, coalesce)
  const remove = () => { edits.removeBoardItems(doc, address, [item.uid]); useViewStore.getState().clearSelection() }
  if ('text' in item) {
    return (
      <div data-testid="board-inspector">
        <Head swatch="sand" kicker="Note" title={item.text.slice(0, 60) || 'Note'} sub={address} />
        <Section title="Note">
          <div className={styles.editRow}><span className={styles.label}>uid</span><Uid uid={item.uid} /></div>
          <textarea className={styles.noteArea} value={item.text} onChange={e => set({ text: e.target.value }, 'Edit note', `${item.uid}:text`)} onKeyDown={e => e.stopPropagation()} rows={5} aria-label="note text" data-testid="note-text" />
          <button className={styles.linkSmall} onClick={remove}>delete note</button>
        </Section>
      </div>
    )
  }
  return (
    <div data-testid="board-inspector">
      <Head swatch={item.color ?? 'slate'} kicker="Backdrop" title={item.title ?? 'Backdrop'} sub={address} />
      <Section title="Backdrop">
        <div className={styles.editRow}><span className={styles.label}>uid</span><Uid uid={item.uid} /></div>
        <div className={styles.editRow}><span className={styles.label}>title</span><TextInput value={item.title} onCommit={v => set({ title: v }, 'Edit backdrop title', `${item.uid}:title`)} testId="backdrop-title" /></div>
        <div className={styles.editRow}>
          <span className={styles.label}>colour</span>
          <div className={styles.swatchRow} role="radiogroup" aria-label="backdrop colour">
            {SWATCHES.map(s => <button key={s} className={styles.swatch} style={{ background: `var(--swatch-${s})` }} aria-pressed={item.color === s} aria-label={s} title={s} onClick={() => set({ color: s }, 'Backdrop colour')} data-testid={`swatch-${s}`} />)}
          </div>
        </div>
        <div className={styles.editRow}><span className={styles.label}>size</span>
          <div className={styles.inline}><NumberInput value={item.w} onCommit={v => v && set({ w: Math.max(160, v) }, 'Resize backdrop')} label="width" /> × <NumberInput value={item.h} onCommit={v => v && set({ h: Math.max(80, v) }, 'Resize backdrop')} label="height" /></div>
        </div>
        <button className={styles.linkSmall} onClick={remove}>delete backdrop</button>
      </Section>
    </div>
  )
}
