/*
 * bdf4/clone.ts — copy a conversation (and its layout) under fresh uids.
 *
 * Duplicating a conversation, pasting nodes into another file, or generating
 * a synthetic project for a benchmark all need the same thing: every uid the
 * conversation owns (its own, its nodes', its lines', its scenarios') replaced
 * by a new one, and every place that names one of them rewritten — routing
 * members, entries, on_resume entries stay names, local #jumps, seen()/count()
 * inside expressions and texts, layout positions, collapsed lists and
 * scenario starts and seen keys. A uid of ANOTHER conversation (a seen() of
 * its line) is left alone.
 *
 * Uids are distinctive tokens (c_/n_/l_/s_ + 10 base32 characters, uid.ts),
 * so inside expression and text sources they are replaced as whole tokens.
 */

import type { UidKind } from './uid'
import type { Action, ConversationFile, LayoutFile, Node, OptionRow } from './types'

export interface Renewed {
  file: ConversationFile
  layout?: LayoutFile
  /** old uid → new uid, for everything the conversation owned */
  uids: Map<string, string>
}

const TOKEN = /\b[cnls]_[0-9a-hjkmnp-tv-z]{10}\b/g

export function renewUids(file: ConversationFile, layout: LayoutFile | undefined, gen: (kind: UidKind) => string): Renewed {
  const uids = new Map<string, string>()
  const own = (u: string) => { if (!uids.has(u)) uids.set(u, gen(u[0] as UidKind)) }
  own(file.uid)
  for (const n of file.nodes) {
    own(n.uid)
    if (n.type === 'line') for (const v of n.variants) own(v.uid)
    if (n.type === 'choice') for (const o of n.options) if ('uid' in o) own(o.uid)
  }
  for (const s of layout?.scenarios ?? []) own(s.uid)

  const id = (u: string): string => uids.get(u) ?? u
  const src = (s: string): string => s.replace(TOKEN, t => uids.get(t) ?? t)
  const opt = <T extends string | undefined>(s: T): T => (s === undefined ? s : src(s)) as T
  const ref = <T extends string | undefined>(u: T): T => (u === undefined ? u : id(u)) as T
  const action = (a: Action): Action => ({
    ...a,
    ...(a.to !== undefined ? { to: src(a.to) } : {}),
    ...(a.args ? { args: Object.fromEntries(Object.entries(a.args).map(([k, v]) => [k, src(v)])) } : {}),
  })
  const actions = (list: Action[] | undefined) => (list ? { do: list.map(action) } : {})
  const row = (o: OptionRow): OptionRow => ('uid' in o
    ? { ...o, uid: id(o.uid), when: opt(o.when), text: src(o.text), ...actions(o.do), next: ref(o.next) }
    : { ...o, when: opt(o.when) })

  const node = (n: Node): Node => {
    const base = { uid: id(n.uid), when: opt(n.when), ...actions(n.do) }
    switch (n.type) {
      case 'line': return { ...n, ...base, variants: n.variants.map(v => ({ ...v, uid: id(v.uid), when: opt(v.when), text: src(v.text) })), next: ref(n.next) }
      case 'choice': return { ...n, ...base, options: n.options.map(row), otherwise: ref(n.otherwise) }
      case 'do': return { ...n, ...base, do: n.do.map(action), next: ref(n.next) }
      case 'select': return { ...n, ...base, cases: n.cases.map(c => ({ ...c, when: opt(c.when), next: ref(c.next) })) }
      case 'check': return {
        ...n, ...base, input: src(n.input), difficulty: src(n.difficulty),
        ...(n.outcomes ? { outcomes: Object.fromEntries(Object.entries(n.outcomes).map(([k, v]) => [k, id(v)])) } : {}),
      }
      case 'call': return { ...n, ...base, ...(n.args ? { args: mapValues(n.args, src) } : {}), partner: opt(n.partner), next: ref(n.next) }
      case 'jump': return {
        ...n, ...base, target: n.target.startsWith('#') ? `#${id(n.target.slice(1))}` : n.target,
        ...(n.args ? { args: mapValues(n.args, src) } : {}), partner: opt(n.partner),
      }
      case 'end': return { ...n, ...base }
    }
  }

  const out: ConversationFile = {
    ...file,
    uid: id(file.uid),
    ...(file.dispatch ? { dispatch: { ...file.dispatch, when: opt(file.dispatch.when) } } : {}),
    entries: mapValues(file.entries, id),
    nodes: file.nodes.map(node),
  }
  const renewedLayout: LayoutFile | undefined = layout && {
    ...layout,
    ...(layout.positions ? { positions: Object.fromEntries(Object.entries(layout.positions).map(([k, p]) => [id(k), { ...p }])) } : {}),
    ...(layout.collapsed ? { collapsed: layout.collapsed.map(id) } : {}),
    ...(layout.scenarios ? {
      scenarios: layout.scenarios.map(s => ({
        ...s, uid: id(s.uid), start: ref(s.start),
        ...(s.seen ? { seen: s.seen.map(k => { const at = k.indexOf('@'); return at < 0 ? id(k) : id(k.slice(0, at)) + k.slice(at) }) } : {}),
      })),
    } : {}),
  }
  return { file: stripUndefined(out), ...(renewedLayout ? { layout: stripUndefined(renewedLayout) } : {}), uids }
}

function mapValues<V, W>(m: Record<string, V>, f: (v: V) => W): Record<string, W> {
  return Object.fromEntries(Object.entries(m).map(([k, v]) => [k, f(v)]))
}

/** Drop members set to undefined by the spreads above, so the result is plain JSON. */
function stripUndefined<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T
}
