/*
 * components/PlayPanel/Transcript.tsx — what happened in the run, in order:
 * lines with their speakers, the player's picks, commands as inline stubs
 * (blocking ones show whether they are done; deferred ones arrive at the
 * close), checks with their numbers and the outcome taken (imposed ones
 * marked), call / include / jump / return boundaries (subtle), runtime
 * errors (red, never hidden), dispatch decisions and the end.
 *
 * Clicking an item selects its node on the canvas, opening its
 * conversation if needed.
 */

import { memo, useEffect, useRef } from 'react'
import type { At, Item } from '@/editor/play/PlayController'
import { useViewStore } from '@/store/viewStore'
import styles from './PlayPanel.module.css'

const goTo = (at?: At) => { if (at) useViewStore.getState().open(at.conversation, at.node) }
const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(4).replace(/0+$/, '').replace(/\.$/, ''))

const VERDICT: Record<string, string> = { chosen: 'plays', entity: 'is for another entity', when: 'its when is false now', shadowed: 'matches, but a better candidate won' }

export const Transcript = memo(function Transcript({ items, version }: { items: Item[]; version: number }) {
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }) }, [version])
  return (
    <div className={styles.transcript} data-no-wheel="" aria-live="polite">
      {items.length === 0 && <p className={styles.empty}>Choose a start point and press Play. Nothing needs saving first: Playtest runs the project as it is now.</p>}
      {items.map(i => <Row key={i.id} item={i} />)}
      <div ref={end} />
    </div>
  )
})

function Row({ item: i }: { item: Item }) {
  switch (i.k) {
    case 'start': return <div className={styles.startRow}>▶ {i.label}</div>
    case 'dispatch':
      return (
        <div className={styles.dispatch}>
          <div className={styles.dispatchHead}>Talk to {i.entity} · {i.tag}</div>
          {i.candidates.length === 0 && <div className={styles.muted}>no conversation is dispatched for this tag</div>}
          {i.candidates.map(c => (
            <button key={c.uid} className={styles.candidate} data-verdict={c.verdict} onClick={() => useViewStore.getState().open(c.conversation)}>
              <span className={styles.verdictMark}>{c.verdict === 'chosen' ? '✓' : '·'}</span>
              <span className={styles.candidateName}>{c.conversation}</span>
              <span className={styles.candidateWhy}>{c.entity ?? 'any'} · priority {c.priority} — {VERDICT[c.verdict]}</span>
            </button>
          ))}
        </div>
      )
    case 'line':
      return (
        <button className={styles.line} onClick={() => goTo(i.at)} title={`${i.at.conversation} · ${i.at.node} · ${i.uid}`}>
          <span className={styles.speaker}>{i.speakerName ?? '(no speaker)'}</span>
          <span className={styles.text}>{i.text}</span>
          {i.direction && <span className={styles.direction}>({i.direction})</span>}
        </button>
      )
    case 'pick': return <button className={styles.pick} onClick={() => goTo(i.at)} title={i.uid}>{i.text}</button>
    case 'command':
      return (
        <button className={styles.command} onClick={() => goTo(i.at)} title={i.at ? `${i.at.conversation} · ${i.at.node}` : undefined}>
          <span className={styles.cmdName}>⚙ {i.cmd}</span> <span className={styles.cmdArgs}>{i.args}</span>
          {i.deferred && <span className={styles.badge}>at end</span>}
          {i.wait && <span className={styles.badge} data-done={i.done || undefined}>{i.done ? 'done' : 'waiting…'}</span>}
        </button>
      )
    case 'check':
      return (
        <button className={styles.check} onClick={() => goTo(i.at)}>
          <span>⚄ {i.model} · input {fmt(i.input)} vs {fmt(i.difficulty)}{i.roll !== undefined ? ` · rolled ${i.roll} (${(i.dice ?? []).join('+')})` : ''}{i.remembered ? ' · remembered' : ''}{i.auto ? ' · resolved without a step' : ''}</span>
          <span className={styles.outcome}>→ {i.outcome ?? i.proposed}{i.outcome !== undefined && i.outcome !== i.proposed ? ` (imposed; proposed ${i.proposed})` : ''}{i.outcome === undefined ? ' (proposed)' : ''}</span>
        </button>
      )
    case 'call': return <div className={styles.trace}>+ call {i.conversation}{i.entry && i.entry !== 'start' ? ` ▷ ${i.entry}` : ''}</div>
    case 'include': return <div className={styles.trace}>+ include {i.conversation}</div>
    case 'jump': return <div className={styles.trace}>~ jump {i.conversation}{i.entry && i.entry !== 'start' ? ` ▷ ${i.entry}` : ''}</div>
    case 'return': return <div className={styles.trace}>− return{i.result ? ` “${i.result}”` : ''}</div>
    case 'error': return <button className={styles.error} onClick={() => goTo(i.at)}><span className={styles.errCode}>{i.code}</span> {i.message}</button>
    case 'end': return <div className={i.abandoned ? styles.endBad : styles.end}>{i.abandoned ? '— abandoned —' : `— end${i.result ? ` · ${i.result}` : ''} —`}</div>
    case 'suspended': return <div className={styles.endBad}>⏸ suspended (interrupted; resume to continue)</div>
    case 'note': return <div className={styles.note}>{i.text}{i.detail ? ` — ${i.detail}` : ''}</div>
  }
}
