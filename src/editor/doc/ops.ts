/*
 * editor/doc/ops.ts — small typed edits, as pure functions from file values
 * to new file values (never mutating), ready for ProjectDoc.apply().
 *
 * Phase 1 edits only editor data — positions, backdrops, collapsed nodes,
 * scenarios — which live in a conversation's sibling layout file (§4); a
 * drag never touches the content file. A conversation without a layout file
 * gets one on its first layout edit.
 *
 * Positions are rounded to whole units so layout diffs stay readable.
 */

import type { Backdrop, LayoutFile, Position, Scenario } from '@/bdf4'
import { FORMAT, VERSION } from '@/bdf4'

/** dialogue/inn/marta.conv.json → dialogue/inn/marta.layout.json */
export function layoutPathOf(convPath: string): string {
  return convPath.slice(0, -'.conv.json'.length) + '.layout.json'
}

export function emptyLayout(): LayoutFile {
  return { format: FORMAT, version: VERSION }
}

const round = (p: Position): Position => ({ x: Math.round(p.x), y: Math.round(p.y) })

/** Set the positions of some nodes or scenarios (uid → position); others are kept. */
export function setPositions(layout: LayoutFile | undefined, moves: Readonly<Record<string, Position>>): LayoutFile {
  const l = layout ?? emptyLayout()
  const positions = { ...l.positions }
  for (const [uid, p] of Object.entries(moves)) positions[uid] = round(p)
  return { ...l, positions }
}

/** Replace every position with `positions` (auto-layout of a whole conversation; scenario positions are kept). */
export function replaceNodePositions(layout: LayoutFile | undefined, positions: Readonly<Record<string, Position>>, keep: (uid: string) => boolean): LayoutFile {
  const l = layout ?? emptyLayout()
  const kept = Object.fromEntries(Object.entries(l.positions ?? {}).filter(([uid]) => keep(uid)))
  return setPositions({ ...l, positions: kept }, positions)
}

/** Move or resize the backdrop with this uid. */
export function setBackdrop(layout: LayoutFile, uid: string, rect: Pick<Backdrop, 'x' | 'y' | 'w' | 'h'>): LayoutFile {
  const backdrops = (layout.backdrops ?? []).map(b => (b.uid === uid ? { ...b, x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.w), h: Math.round(rect.h) } : b))
  return { ...layout, backdrops }
}

/** Move the layout note with this uid. */
export function setNotePosition(layout: LayoutFile, uid: string, p: Position): LayoutFile {
  const notes = (layout.notes ?? []).map(n => (n.uid === uid ? { ...n, ...round(p) } : n))
  return { ...layout, notes }
}

/** Collapse or expand a node. */
export function setCollapsed(layout: LayoutFile | undefined, uid: string, collapsed: boolean): LayoutFile {
  const l = layout ?? emptyLayout()
  const set = new Set(l.collapsed ?? [])
  if (collapsed) set.add(uid)
  else set.delete(uid)
  const list = [...set].sort()
  const { collapsed: _drop, ...rest } = l
  return list.length ? { ...rest, collapsed: list } : rest
}

/** Append a scenario, optionally with its canvas position. */
export function addScenario(layout: LayoutFile | undefined, scenario: Scenario, at?: Position): LayoutFile {
  const l = layout ?? emptyLayout()
  const withScenario: LayoutFile = { ...l, scenarios: [...(l.scenarios ?? []), scenario] }
  return at ? setPositions(withScenario, { [scenario.uid]: at }) : withScenario
}
