/*
 * lib/ports.ts — role-dependent port layout (design §6).
 *
 * Port offsets are computed here (not measured from the DOM) so the Node
 * renderer and the EdgeLayer path math share one source of truth, and so edge
 * geometry stays correct mid-drag (we know nodePos + delta, not a live rect).
 *
 * Output ports are derived from what's ACTIVE in the node, not just its role:
 *   has a `check`        : success / failure (the only inline fork)
 *   condition role       : true / false (the explicit Branch)
 *   hub                  : ordered outputs, one per spoke (sole ordered menu)
 *   ends_conversation    : no outputs (Node draws an end cap)
 *   otherwise            : a single continuation out, wires fan from it
 * A node's `condition` field never adds a port — it gates availability, shown
 * as a gate badge on the node, not as a fork.
 */

import type { EntryRec, LinkRec, PortSpec } from '@/types/model'

export const NODE_W = 240
export const PORT_TOP = 44      // y of first output port (below header band)
export const PORT_GAP = 24      // vertical spacing between stacked outputs
export const INPUT_Y = 18       // y of the single input port (header middle)

const PRIORITY_ORDER: Record<string, number> = { High: 0, Normal: 1, Low: 2 }

/** Output links that emit from this entry, in render order. */
export function orderedOutgoing(entry: EntryRec, links: LinkRec[]): LinkRec[] {
  const mine = links.filter(l => l.origin_module === entry.module && l.origin_entry_id === entry.id)
  // hub is the sole ordered menu: priority then id. everything else: id.
  if (entry.role === 'hub') {
    return [...mine].sort((a, b) =>
      (PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority]) || (a.id - b.id))
  }
  // switch: preserve array order — it IS the case precedence (first match wins).
  if (entry.role === 'switch') return mine
  return [...mine].sort((a, b) => a.id - b.id)
}

export interface PortLayout {
  ports: PortSpec[]
  /** offset of each port relative to the node's top-left, by port id */
  offsets: Record<string, { x: number; y: number }>
  /** for each link id, which output port it leaves from */
  linkPort: Record<number, string>
}

export function portLayout(entry: EntryRec, links: LinkRec[]): PortLayout {
  const ports: PortSpec[] = [{ id: 'in', side: 'in' }]
  const offsets: Record<string, { x: number; y: number }> = { in: { x: 0, y: INPUT_Y } }
  const linkPort: Record<number, string> = {}
  const mine = orderedOutgoing(entry, links)

  let row = 0
  const pushOut = (p: PortSpec) => {
    ports.push(p)
    offsets[p.id] = { x: NODE_W, y: PORT_TOP + row * PORT_GAP }
    row += 1
  }

  // 1) OUTCOME — a check forks into success / failure and nothing else.
  if (entry.check) {
    pushOut({ id: 'success', side: 'out', label: 'success', kind: 'success', linkId: entry.check.on_success })
    pushOut({ id: 'failure', side: 'out', label: 'failure', kind: 'failure', linkId: entry.check.on_failure })
    if (entry.check.on_success !== undefined) linkPort[entry.check.on_success] = 'success'
    if (entry.check.on_failure !== undefined) linkPort[entry.check.on_failure] = 'failure'
    // any wire not yet bound to an outcome defaults to success (mirrors the
    // auto-assign that happens when a check is added to a node with an exit).
    for (const l of mine) if (linkPort[l.id] === undefined) linkPort[l.id] = 'success'
    return { ports, offsets, linkPort }
  }

  // 2) EXPLICIT FORK — the Branch role turns a condition into true / false.
  if (entry.role === 'condition') {
    pushOut({ id: 'true', side: 'out', label: 'true', kind: 'true' })
    pushOut({ id: 'false', side: 'out', label: 'false', kind: 'false' })
    for (const l of mine) linkPort[l.id] = l.branch === 'false' ? 'false' : 'true'
    return { ports, offsets, linkPort }
  }

  // 3) MENU — the hub is the sole ordered multi-exit node (one port per spoke).
  if (entry.role === 'hub') {
    for (const l of mine) {
      const pid = `L${l.id}`
      pushOut({ id: pid, side: 'out', kind: 'ordered', linkId: l.id, label: l.priority })
      linkPort[l.id] = pid
    }
    pushOut({ id: 'out', side: 'out', kind: 'ordered' }) // spare, to start new spokes
    return { ports, offsets, linkPort }
  }

  // 3b) SWITCH — silent N-way router: an ordered list of case ports (each a
  // condition, first match wins) plus a single always-present default exit.
  if (entry.role === 'switch') {
    const def = mine.find(l => l.branch === 'default')
    for (const l of mine) {
      if (l.branch === 'default') continue
      const pid = `L${l.id}`
      pushOut({ id: pid, side: 'out', kind: 'case', linkId: l.id, label: l.condition ?? 'case' })
      linkPort[l.id] = pid
    }
    pushOut({ id: 'out', side: 'out', kind: 'case' })                 // spare — start a new case
    pushOut({ id: 'default', side: 'out', kind: 'default', label: 'default', linkId: def?.id })
    if (def) linkPort[def.id] = 'default'
    return { ports, offsets, linkPort }
  }

  // 4) TERMINAL — a node that ends the conversation has no outputs; the Node
  // renderer draws an end cap where the out port would be.
  if (entry.ends_conversation) {
    return { ports, offsets, linkPort }
  }

  // 5) CONTINUATION — one out, wires fan from it freely (line / choice / set /
  // event / jump). A plain Ask leads one place; ordering is a property of the
  // options' priority, resolved at runtime, not of ports here.
  pushOut({ id: 'out', side: 'out', kind: 'plain' })
  for (const l of mine) linkPort[l.id] = 'out'
  return { ports, offsets, linkPort }
}

/** Height the node should reserve for its ports (so the card body clears them). */
export function portsHeight(layout: PortLayout): number {
  const outs = layout.ports.filter(p => p.side === 'out').length
  return PORT_TOP + Math.max(1, outs) * PORT_GAP
}
