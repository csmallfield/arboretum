/*
 * lib/ports.ts — role-dependent port layout (design §6).
 *
 * Port offsets are computed here (not measured from the DOM) so the Node
 * renderer and the EdgeLayer path math share one source of truth, and so edge
 * geometry stays correct mid-drag (we know nodePos + delta, not a live rect).
 *
 * Layout per design §6:
 *   line / set / event / jump : 1 input,  1 plain output
 *   choice / hub              : 1 input,  ordered outputs (one per link)
 *   condition                 : 1 input,  true / false outputs
 *   entries with a `check`     : typed on_success / on_failure outputs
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
  // choice/hub: priority then id; everything else: id
  if (entry.role === 'choice' || entry.role === 'hub') {
    return [...mine].sort((a, b) =>
      (PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority]) || (a.id - b.id))
  }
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

  if (entry.check) {
    pushOut({ id: 'success', side: 'out', label: 'success', kind: 'success', linkId: entry.check.on_success })
    pushOut({ id: 'failure', side: 'out', label: 'failure', kind: 'failure', linkId: entry.check.on_failure })
    if (entry.check.on_success !== undefined) linkPort[entry.check.on_success] = 'success'
    if (entry.check.on_failure !== undefined) linkPort[entry.check.on_failure] = 'failure'
    // any remaining links (not the check targets) get a plain out
    const used = new Set([entry.check.on_success, entry.check.on_failure])
    const rest = mine.filter(l => !used.has(l.id))
    if (rest.length) {
      pushOut({ id: 'out', side: 'out', kind: 'plain' })
      for (const l of rest) linkPort[l.id] = 'out'
    }
    return { ports, offsets, linkPort }
  }

  if (entry.role === 'choice' || entry.role === 'hub') {
    for (const l of mine) {
      const pid = `L${l.id}`
      pushOut({ id: pid, side: 'out', kind: 'ordered', linkId: l.id, label: l.priority })
      linkPort[l.id] = pid
    }
    // a spare port to start new ordered outputs from
    pushOut({ id: 'out', side: 'out', kind: 'ordered' })
    return { ports, offsets, linkPort }
  }

  if (entry.role === 'condition') {
    pushOut({ id: 'true', side: 'out', label: 'true', kind: 'true' })
    pushOut({ id: 'false', side: 'out', label: 'false', kind: 'false' })
    // routing of which link is true/false is governed by link_policy /
    // false_condition_action, not an explicit per-link flag in BDF 0.2/0.3 —
    // so links render from 'true' by default (inferred; design §8 flags this
    // as most-likely-to-change). New links drawn from 'false' still store as
    // normal links; the false-routing semantics live in the inspector.
    for (const l of mine) linkPort[l.id] = 'true'
    return { ports, offsets, linkPort }
  }

  // plain: line / set / event / jump
  pushOut({ id: 'out', side: 'out', kind: 'plain' })
  for (const l of mine) linkPort[l.id] = 'out'
  return { ports, offsets, linkPort }
}

/** Height the node should reserve for its ports (so the card body clears them). */
export function portsHeight(layout: PortLayout): number {
  const outs = layout.ports.filter(p => p.side === 'out').length
  return PORT_TOP + Math.max(1, outs) * PORT_GAP
}
