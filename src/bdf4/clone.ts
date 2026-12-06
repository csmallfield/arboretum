/*
 * bdf4/clone.ts — copy a conversation (and its layout), or a set of its
 * nodes, under fresh uids.
 *
 * Duplicating a conversation, pasting nodes into another file, or generating
 * a synthetic project for a benchmark all need the same thing: every uid the
 * copy owns (the conversation's, its nodes', its lines', its rows' — Select
 * cases and include rows — and, with a layout, its scenarios', backdrops' and
 * notes') replaced by a new one, and every place that names one of them
 * rewritten — routing members, entries (on_resume entries stay names), local
 * #jumps, seen()/count() inside expressions and texts, layout positions,
 * collapsed lists and scenario starts and seen keys. A uid of ANOTHER
 * conversation (a seen() of its line) is left alone.
 *
 * Uids inside expressions and texts are rewritten on the parsed source by
 * their exact spans (rewrite.ts), never by searching the text, so a uid
 * written inside a string literal stays as it is.
 *
 * renewNodes() copies a set of nodes (copy/paste, duplicate): references
 * between copied nodes follow the copies; a routing reference to a node
 * outside the set is dropped (the port is left open), while Call, Jump and
 * include targets — addresses, not uids — stay.
 */

import type { UidKind } from './uid'
import type { Action, ConversationFile, LayoutFile, Node, OptionRow } from './types'
import { rewriteExpr, rewriteText, renameUids } from './rewrite'

export interface Renewed {
  file: ConversationFile
  layout?: LayoutFile
  /** old uid → new uid, for everything the conversation owned */
  uids: Map<string, string>
}

type Gen = (kind: UidKind) => string

/** Every uid a node owns: its own, its lines' (variants, options) and its rows' (cases, include rows). */
export function ownedUids(n: Node): string[] {
  const out = [n.uid]
  if (n.type === 'line') for (const v of n.variants) out.push(v.uid)
  if (n.type === 'choice') for (const o of n.options) out.push(o.uid)
  if (n.type === 'select') for (const c of n.cases) out.push(c.uid)
  return out
}

/**
 * Rewrite one node's identities and references. `id` maps an owned uid to its new uid; `ref` maps a
 * routing target (undefined: drop it); expressions and texts have their seen()/count() uids mapped by `uids`.
 */
function mapNode(n: Node, id: (u: string) => string, ref: (u: string | undefined) => string | undefined, uids: ReadonlyMap<string, string>): Node {
  const src = (s: string): string => rewriteExpr(s, renameUids(uids))
  const opt = <T extends string | undefined>(s: T): T => (s === undefined ? s : src(s)) as T
  const text = (s: string): string => rewriteText(s, renameUids(uids))
  const action = (a: Action): Action => ({
    ...a,
    ...(a.to !== undefined ? { to: src(a.to) } : {}),
    ...(a.args ? { args: mapValues(a.args, src) } : {}),
  })
  const actions = (list: Action[] | undefined) => (list ? { do: list.map(action) } : {})
  const row = (o: OptionRow): OptionRow => ('include' in o
    ? { ...o, uid: id(o.uid), when: opt(o.when) }
    : { ...o, uid: id(o.uid), when: opt(o.when), text: text(o.text), ...actions(o.do), next: ref(o.next) })
  const base = { uid: id(n.uid), when: opt(n.when), ...actions(n.do) }
  switch (n.type) {
    case 'line': return { ...n, ...base, variants: n.variants.map(v => ({ ...v, uid: id(v.uid), when: opt(v.when), text: text(v.text) })), next: ref(n.next) }
    case 'choice': return { ...n, ...base, options: n.options.map(row), otherwise: ref(n.otherwise) }
    case 'do': return { ...n, ...base, do: n.do.map(action), next: ref(n.next) }
    case 'select': return { ...n, ...base, cases: n.cases.map(c => ({ ...c, uid: id(c.uid), when: opt(c.when), next: ref(c.next) })) }
    case 'check': {
      const outcomes = n.outcomes ? Object.fromEntries(Object.entries(n.outcomes).map(([k, v]) => [k, ref(v)]).filter(([, v]) => v !== undefined)) : undefined
      return { ...n, ...base, input: src(n.input), difficulty: src(n.difficulty), outcomes: outcomes && Object.keys(outcomes).length ? outcomes as Record<string, string> : undefined }
    }
    case 'call': return { ...n, ...base, ...(n.args ? { args: mapValues(n.args, src) } : {}), partner: opt(n.partner), next: ref(n.next) }
    case 'jump': {
      if (!n.target.startsWith('#')) return { ...n, ...base, ...(n.args ? { args: mapValues(n.args, src) } : {}), partner: opt(n.partner) }
      const to = ref(n.target.slice(1))
      // a #jump whose node was not copied keeps pointing at the original (it is a target, like an address)
      return { ...n, ...base, target: `#${to ?? n.target.slice(1)}` }
    }
    case 'end': return { ...n, ...base }
  }
}

export function renewUids(file: ConversationFile, layout: LayoutFile | undefined, gen: Gen): Renewed {
  const uids = new Map<string, string>()
  const own = (u: string) => { if (!uids.has(u)) uids.set(u, gen(u[0] as UidKind)) }
  own(file.uid)
  for (const n of file.nodes) for (const u of ownedUids(n)) own(u)
  for (const s of layout?.scenarios ?? []) own(s.uid)
  for (const b of layout?.backdrops ?? []) own(b.uid)
  for (const nt of layout?.notes ?? []) own(nt.uid)

  const id = (u: string): string => uids.get(u) ?? u
  const ref = <T extends string | undefined>(u: T): T => (u === undefined ? u : id(u)) as T

  const out: ConversationFile = {
    ...file,
    uid: id(file.uid),
    ...(file.dispatch ? { dispatch: { ...file.dispatch, ...(file.dispatch.when !== undefined ? { when: rewriteExpr(file.dispatch.when, renameUids(uids)) } : {}) } } : {}),
    entries: mapValues(file.entries, id),
    nodes: file.nodes.map(n => mapNode(n, id, ref, uids)),
  }
  const renewedLayout: LayoutFile | undefined = layout && {
    ...layout,
    ...(layout.positions ? { positions: Object.fromEntries(Object.entries(layout.positions).map(([k, p]) => [id(k), { ...p }])) } : {}),
    ...(layout.collapsed ? { collapsed: layout.collapsed.map(id) } : {}),
    ...(layout.backdrops ? { backdrops: layout.backdrops.map(b => ({ ...b, uid: id(b.uid) })) } : {}),
    ...(layout.notes ? { notes: layout.notes.map(nt => ({ ...nt, uid: id(nt.uid) })) } : {}),
    ...(layout.scenarios ? {
      scenarios: layout.scenarios.map(s => ({
        ...s, uid: id(s.uid), start: ref(s.start),
        ...(s.seen ? { seen: s.seen.map(k => { const at = k.indexOf('@'); return at < 0 ? id(k) : id(k.slice(0, at)) + k.slice(at) }) } : {}),
      })),
    } : {}),
  }
  return { file: stripUndefined(out), ...(renewedLayout ? { layout: stripUndefined(renewedLayout) } : {}), uids }
}

export interface RenewedNodes {
  nodes: Node[]
  /** old uid → new uid for every uid the copied nodes owned */
  uids: Map<string, string>
}

/**
 * Copies of `nodes` under fresh uids. Routing between them follows the copies; routing to any node
 * outside the set is dropped (an open port). seen()/count() of a copied line or node follows the copy.
 */
export function renewNodes(nodes: readonly Node[], gen: Gen): RenewedNodes {
  const uids = new Map<string, string>()
  for (const n of nodes) for (const u of ownedUids(n)) if (!uids.has(u)) uids.set(u, gen(u[0] as UidKind))
  const id = (u: string): string => uids.get(u) ?? u
  const ref = (u: string | undefined): string | undefined => (u !== undefined && uids.has(u) ? uids.get(u) : undefined)
  return { nodes: nodes.map(n => stripUndefined(mapNode(n, id, ref, uids))), uids }
}

function mapValues<V, W>(m: Record<string, V>, f: (v: V) => W): Record<string, W> {
  return Object.fromEntries(Object.entries(m).map(([k, v]) => [k, f(v)]))
}

/** Drop members set to undefined by the spreads above, so the result is plain JSON. */
function stripUndefined<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T
}
