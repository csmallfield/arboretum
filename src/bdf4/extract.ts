/*
 * bdf4/extract.ts — extract nodes of a conversation into a new conversation
 * that the old one calls ("Extract to topic/scene…").
 *
 * The selected nodes move (keeping their uids, so save state, seen() and
 * translations follow them) into a new conversation whose `start` is the
 * one node the rest of the conversation enters the selection by; in their
 * place a Call to the new conversation continues where the selection left.
 * The routes that left the selection now end at a new End in the new
 * conversation. Positions move with the nodes.
 *
 * Refused, with the reasons, unless the result means the same thing:
 *   - exactly one node is entered from outside (routes and entries);
 *   - every route out of the selection goes to the same node;
 *   - no End inside (it would return to the caller instead of ending),
 *     no Jump out of it (local or to another conversation: a jump inside a
 *     call returns to the caller when its target ends) and no local Jump
 *     into it from outside;
 *   - every expression, text and speaker still means something in the new
 *     conversation — it gets the old one's partner type and memory mode,
 *     but no roles and no params (they are not inferred): a name that only
 *     the old conversation has blocks the extraction and is listed.
 */

import { FORMAT, stringsPath, stringsTarget, VERSION } from './files'
import { conversationScopes, type Project } from './model'
import { portsOf, setPort } from './ports'
import { convPath, isAddress, layoutPath, type Files, type RefactorResult } from './refactor'
import { resolveName } from './scope'
import { linesOf, sitesOf } from './sites'
import { checkText } from './text'
import { checkExpr } from './typecheck'
import type { ConversationFile, ConversationKind, LayoutFile, Node, Position, StringsFile } from './types'
import type { UidKind } from './uid'

export function extractConversation(project: Project, files: Files, address: string, uids: readonly string[], to: string, opts: { kind?: ConversationKind; title?: string }, gen: (k: UidKind) => string): RefactorResult {
  const conv = project.index.conversationByAddress.get(address)
  if (!conv) return { ok: false, error: `no conversation "${address}"` }
  if (!isAddress(to)) return { ok: false, error: `"${to}" is not a conversation address` }
  if (Object.hasOwn(files, convPath(to)) || project.index.conversationByAddress.has(to)) return { ok: false, error: `"${to}" already exists` }
  const file = (files[conv.path] ?? conv.file) as ConversationFile
  const set = new Set(uids)
  const inside = file.nodes.filter(n => set.has(n.uid))
  if (!inside.length || inside.length !== set.size) return { ok: false, error: 'select nodes of this conversation to extract' }
  const outcomes = (n: Node) => (n.type === 'check' ? project.schema.checkModels.get(n.model)?.decl.outcomes : undefined)
  const problems: string[] = []

  // ways in: routes from outside, entries
  const entered = new Set<string>()
  for (const n of file.nodes) {
    if (set.has(n.uid)) continue
    for (const p of portsOf(n, outcomes(n))) {
      if (p.target === undefined || !set.has(p.target)) continue
      if (p.kind === 'jump') problems.push(`a #jump from ${n.uid} lands inside the selection`)
      entered.add(p.target)
    }
  }
  for (const [name, u] of Object.entries(file.entries)) if (set.has(u)) { entered.add(u); if (name !== 'start' && file.on_resume === name) problems.push(`the on_resume entry "${name}" points inside the selection`) }
  if (entered.size === 0) problems.push('nothing outside the selection leads into it')
  if (entered.size > 1) problems.push(`the selection is entered at ${entered.size} nodes (${[...entered].join(', ')}); it needs exactly one way in`)

  // ways out
  const exits = new Set<string>()
  for (const n of inside) {
    if (n.type === 'end') problems.push(`End ${n.uid} would return to the caller instead of ending the conversation`)
    if (n.type === 'jump') problems.push(`Jump ${n.uid} would return to the caller when its target ends`)
    for (const p of portsOf(n, outcomes(n))) if (p.target !== undefined && !set.has(p.target)) exits.add(p.target)
  }
  if (exits.size > 1) problems.push(`the selection leaves to ${exits.size} nodes (${[...exits].join(', ')}); it needs at most one way out`)
  if (problems.length) return { ok: false, error: 'this selection cannot be extracted as it is', report: problems }

  const start = [...entered][0]
  const exit = [...exits][0]
  const end: Node | undefined = exit !== undefined ? { uid: gen('n'), type: 'end' } : undefined
  const moved = inside.map(n => {
    let m = n
    if (end) for (const p of portsOf(n, outcomes(n))) if (p.target === exit) m = setPort(m, p.id, end.uid)
    return m
  })
  const next: ConversationFile = {
    format: FORMAT, version: VERSION, uid: gen('c'),
    ...(opts.title ? { title: opts.title } : {}),
    ...((opts.kind ?? 'topic') !== 'scene' ? { kind: opts.kind ?? 'topic' } : {}),
    ...(file.partner ? { partner: file.partner } : {}),
    ...(file.memory ? { memory: file.memory } : {}),
    entries: { start }, nodes: end ? [...moved, end] : moved,
  }

  // every name must still mean something in the new conversation
  const scopes = conversationScopes(project, next)
  for (const s of sitesOf(next)) {
    const scope = s.node ? scopes.node(s.node) : scopes.dispatch
    const where = `${s.node?.uid ?? ''} ${s.path.replace(/^nodes\[\d+\]\.?/, '')}`.trim()
    const bad = (msg: string) => problems.push(`${where}: ${msg}`)
    if (s.k === 'expr') for (const d of checkExpr(s.src, scope).diagnostics) { if (d.code === 'name.unknown') bad(d.message) }
    if (s.k === 'text') for (const d of checkText(s.src, scope).diagnostics) { if (d.code === 'name.unknown') bad(d.message) }
    if (s.k === 'speaker' && resolveName(s.name, scope).k === 'error') bad(`the speaker "${s.name}" is not available there`)
    if (s.k === 'set_target') { const r = resolveName(s.name, scope); if (r.k === 'error') bad(r.diag.message) }
  }
  if (problems.length) return { ok: false, error: 'names the new conversation would not have (params and roles are not carried over)', report: problems }

  // the old conversation: a Call in their place, routes into the selection go to it
  const call: Node = { uid: gen('n'), type: 'call', target: to, ...(exit !== undefined ? { next: exit } : {}) }
  const firstIndex = file.nodes.findIndex(n => set.has(n.uid))
  const kept: Node[] = []
  file.nodes.forEach((n, i) => {
    if (i === firstIndex) kept.push(call)
    if (set.has(n.uid)) return
    let m = n
    for (const p of portsOf(n, outcomes(n))) if (p.target === start) m = setPort(m, p.id, call.uid)
    kept.push(m)
  })
  const entries = Object.fromEntries(Object.entries(file.entries).map(([k, u]) => [k, u === start ? call.uid : u]))
  const report = [`moved ${inside.length} node${inside.length === 1 ? '' : 's'} into ${to}; ${address} calls it at ${call.uid}`]
  if (exit === undefined) report.push('nothing left the selection: the Call has no next yet')

  // layouts
  const lp = conv.layoutPath ?? layoutPath(address)
  const layout = (files[lp] as LayoutFile | undefined) ?? { format: FORMAT, version: VERSION }
  const pos = layout.positions ?? {}
  const minX = Math.min(...inside.map(n => pos[n.uid]?.x ?? 0)), minY = Math.min(...inside.map(n => pos[n.uid]?.y ?? 0))
  const newPositions: Record<string, Position> = {}
  for (const n of inside) newPositions[n.uid] = { x: (pos[n.uid]?.x ?? 0) - minX, y: (pos[n.uid]?.y ?? 0) - minY }
  if (end) newPositions[end.uid] = { x: Math.max(...Object.values(newPositions).map(p => p.x)) + 380, y: 0 }
  const oldPositions: Record<string, Position> = {}
  for (const [u, p] of Object.entries(pos)) if (!set.has(u)) oldPositions[u] = p
  oldPositions[call.uid] = pos[start] ?? { x: minX, y: minY }
  const scenarios = layout.scenarios?.map(s => {
    if (s.start === undefined || !set.has(s.start)) return s
    report.push(`scenario "${s.title ?? s.uid}" started inside the selection; it now starts at the start entry`)
    const { start: _s, ...rest } = s
    return rest
  })
  const collapsed = layout.collapsed?.filter(u => !set.has(u))
  const oldLayout: LayoutFile = { ...layout, positions: oldPositions, ...(scenarios ? { scenarios } : {}) }
  if (collapsed) { if (collapsed.length) oldLayout.collapsed = collapsed; else delete oldLayout.collapsed }
  const movedCollapsed = layout.collapsed?.filter(u => set.has(u))

  // translations of the moved lines move to the new conversation's strings files
  const movedLines = new Set<string>()
  for (const { line } of linesOf(next)) movedLines.add(line.uid)
  const stringsChanges: Record<string, unknown> = {}
  for (const path of Object.keys(files)) {
    const t = stringsTarget(path)
    if (!t || t.address !== address) continue
    const sf = files[path] as StringsFile
    const stay = Object.fromEntries(Object.entries(sf.strings ?? {}).filter(([u]) => !movedLines.has(u)))
    const go = Object.fromEntries(Object.entries(sf.strings ?? {}).filter(([u]) => movedLines.has(u)))
    if (!Object.keys(go).length) continue
    stringsChanges[path] = { ...sf, strings: stay }
    stringsChanges[stringsPath(t.locale, to)] = { format: FORMAT, version: VERSION, strings: go } satisfies StringsFile
    report.push(`moved ${Object.keys(go).length} ${t.locale} translation${Object.keys(go).length === 1 ? '' : 's'}`)
  }

  return {
    ok: true,
    changes: {
      ...stringsChanges,
      [conv.path]: { ...file, entries, nodes: kept },
      [lp]: oldLayout,
      [convPath(to)]: next,
      [layoutPath(to)]: { format: FORMAT, version: VERSION, positions: newPositions, ...(movedCollapsed?.length ? { collapsed: movedCollapsed } : {}) } satisfies LayoutFile,
    },
    report,
  }
}

