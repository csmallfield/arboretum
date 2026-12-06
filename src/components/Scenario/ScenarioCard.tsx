/*
 * components/Scenario/ScenarioCard.tsx — a layout-file scenario on the
 * canvas (§12.1): a starting state for a play-through, wired (dashed) to the
 * node it starts at. ▶ plays the conversation from it in Playtest; clicking
 * selects it (the inspector shows its state); it drags like a node.
 */

import { memo } from 'react'
import type { Diagnostic } from '@/bdf4'
import type { GraphScenario } from '@/editor/graph/graph'
import { SCENARIO_W } from '@/editor/graph/graph'
import { worst } from '@/editor/graph/diagnosticIndex'
import { useItemDrag } from '@/hooks/useItemDrag'
import { usePlayStore } from '@/store/playStore'
import { useViewStore } from '@/store/viewStore'
import styles from './Scenario.module.css'

export const ScenarioCard = memo(function ScenarioCard({ s, address, selected, diagnostics }: { s: GraphScenario; address: string; selected: boolean; diagnostics?: Diagnostic[] }) {
  const onDown = useItemDrag(s.scenario.uid, address)
  const sc = s.scenario
  const facts = [
    sc.partner && `with ${sc.partner}`,
    sc.variables && `${Object.keys(sc.variables).length} var${Object.keys(sc.variables).length === 1 ? '' : 's'}`,
    sc.functions && `${Object.keys(sc.functions).length} mock${Object.keys(sc.functions).length === 1 ? '' : 's'}`,
    sc.seen?.length && `${sc.seen.length} seen`,
    sc.seed !== undefined && `seed ${sc.seed}`,
  ].filter(Boolean).join(' · ')
  const severity = worst(diagnostics)
  return (
    <div
      data-item-id={sc.uid}
      className={styles.card}
      data-selected={selected || undefined}
      style={{ transform: `translate(${s.x}px, ${s.y}px)`, width: SCENARIO_W }}
      onPointerDown={onDown}
      onClick={e => { e.stopPropagation(); if (!e.shiftKey) useViewStore.getState().select([sc.uid], { kind: 'scenario', address, uid: sc.uid }) }}
    >
      <button
        className={styles.play} data-no-drag="" title="Play from this scenario"
        onClick={e => { e.stopPropagation(); useViewStore.getState().setPanel('playOpen', true); usePlayStore.getState().play({ kind: 'scenario', conversation: address, scenario: sc.uid }) }}
      >▶</button>
      <div className={styles.text}>
        <div className={styles.kicker}>Scenario{severity && <span className={styles.diag} data-severity={severity} title={diagnostics!.map(d => d.message).join('\n')}>{diagnostics!.length}</span>}</div>
        <div className={styles.title}>{sc.title ?? sc.uid}</div>
        {facts && <div className={styles.facts}>{facts}</div>}
      </div>
    </div>
  )
})
