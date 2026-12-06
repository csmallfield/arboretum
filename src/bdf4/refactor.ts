/*
 * bdf4/refactor.ts — refactorings over the project files, as pure functions.
 *
 * Each operation takes the loaded Project (for its index and scopes) and the
 * files as parsed values (path → value: what an editor holds and saves), and
 * returns the files it changes (path → new value, null to delete) plus a
 * report of what it did that the author should know about. Applied together
 * (ProjectDoc.apply: one undo step) they leave a project that validates
 * exactly as before, apart from what the operation itself is about (a
 * deleted node's callers lose their wire: that is reported).
 *
 *   renameConversation   address change (rename or move): the file, its layout,
 *                        locale and test siblings move; every Call, Jump and
 *                        include naming it is rewritten
 *   renameEntry          the entry, callers' `entry`, its own `on_resume`
 *   renameRole           the declaration, every expression and text head,
 *   renameParam          speakers, set targets, its scenarios' roles, callers'
 *                        bindings (Call and Jump `args` keys)
 *   deleteNodes          drops the nodes, clears inbound routing, entries and
 *                        layout entries, reports every reference cleared or left
 *   copyNodes /          a fragment of nodes with relative positions; pasted
 *   pasteNodes           under fresh uids (clone.ts renewNodes)
 *   newConversation      a file with a start entry and a first node, plus a layout
 *   duplicateConversation  a copy under fresh uids at a new address
 *   deleteConversation   refuses while anything calls, jumps to or includes it
 *                        (the report lists those), unless forced
 *
 * Names inside expressions and texts are rewritten by span on the parsed
 * source (rewrite.ts), never by searching text.
 */

import { ownedUids, renewNodes, renewUids } from './clone'
import { at } from './diagnostics'
import { classifyPath, conversationAddress, FORMAT, stringsTarget, VERSION } from './files'
import type { LoadedConversation, Project } from './model'
import { conversationScopes } from './model'
import { getAt, renameKey, setAt } from './paths'
import { rewriteExpr, rewriteText, type NameRewriter } from './rewrite'
import { routesOf } from './routing'
import { resolveName, type Scope } from './scope'
import { nodePath, sitesOf } from './sites'
import type { ConversationFile, ConversationKind, LayoutFile, Node, Position, StringsFile } from './types'
import type { UidKind } from './uid'
import { isIdent } from './names'

export type Files = Readonly<Record<string, unknown>>

export interface Refactor {
  /** path → new value; null deletes the file */
  changes: Record<string, unknown | null>
  /** what the author should know: references rewritten, cleared or left dangling */
  report: string[]
}

export type RefactorResult = ({ ok: true } & Refactor) | { ok: false; error: string; report?: string[] }

export const convPath = (address: string) => `dialogue/${address}.conv.json`
export const layoutPath = (address: string) => `dialogue/${address}.layout.json`

const ADDRESS_RE = /^[A-Za-z0-9_][A-Za-z0-9_-]*(?:\/[A-Za-z0-9_][A-Za-z0-9_-]*)*$/

/** A conversation address: path segments of letters, digits, _ and - joined by '/'. */
export function isAddress(s: string): boolean {
  return ADDRESS_RE.test(s)
}

/** A working set of file values: reads see earlier writes, writes are collected as changes. */
class Edit {
  readonly changes: Record<string, unknown | null> = {}
  readonly report: string[] = []
  private readonly files: Files
  constructor(files: Files) { this.files = files }
  get<T>(path: string): T | undefined {
    return (Object.hasOwn(this.changes, path) ? this.changes[path] ?? undefined : this.files[path]) as T | undefined
  }
  set(path: string, value: unknown | null): void { this.changes[path] = value }
  /** Set a member of a file (undefined removes it). */
  member(path: string, memberPath: string, value: unknown): void {
    const v = this.get(path)
    if (v === undefined) return
    this.set(path, setAt(v, memberPath, value))
  }
  done(): RefactorResult { return { ok: true, changes: this.changes, report: this.report } }
}

const fail = (error: string, report?: string[]): RefactorResult => ({ ok: false, error, ...(report ? { report } : {}) })

function loaded(project: Project, address: string): LoadedConversation | undefined {
  return project.index.conversationByAddress.get(address)
}

// ───────────────────────── conversations ─────────────────────────

/** Rename or move a conversation: its address changes, every reference to it follows. */
export function renameConversation(project: Project, files: Files, from: string, to: string): RefactorResult {
  const conv = loaded(project, from)
  if (!conv) return fail(`no conversation "${from}"`)
  if (from === to) return fail('the address is unchanged')
  if (!isAddress(to)) return fail(`"${to}" is not a conversation address (letters, digits, _ and -, folders joined by /)`)
  if (Object.hasOwn(files, convPath(to)) || loaded(project, to)) return fail(`"${to}" already exists`)
  const e = new Edit(files)
  // move the file and its siblings (layout, translations, tests) under the new address
  for (const path of Object.keys(files)) {
    const moved = movedPath(path, from, to)
    if (moved) { e.set(moved, files[path]); e.set(path, null) }
  }
  // every Call, Jump and include naming it (its own self-references live in the moved file)
  const refs = project.index.callers.get(from) ?? []
  for (const r of refs) {
    const file = r.conversation === from ? convPath(to) : r.file
    e.member(file, r.path, to)
  }
  if (refs.length) e.report.push(`rewrote ${refs.length} reference${refs.length === 1 ? '' : 's'} to ${from}: ${[...new Set(refs.map(r => r.conversation))].join(', ')}`)
  return e.done()
}

/** The path a file of conversation `from` moves to when it becomes `to` (undefined: not its file). */
function movedPath(path: string, from: string, to: string): string | undefined {
  if (path === convPath(from)) return convPath(to)
  if (path === layoutPath(from)) return layoutPath(to)
  const loc = /^locales\/([^/]+)\/(.+)\.strings\.json$/.exec(path)
  if (loc && loc[2] === from) return `locales/${loc[1]}/${to}.strings.json`
  if (path === `tests/${from}.test.json`) return `tests/${to}.test.json`
  return undefined
}

/** A new conversation file with a `start` entry and one first node, and its layout placing that node. */
export function newConversation(project: Project, files: Files, address: string, opts: { kind?: ConversationKind; title?: string; first?: Node; at?: Position }, gen: (k: UidKind) => string): RefactorResult {
  if (!isAddress(address)) return fail(`"${address}" is not a conversation address`)
  if (Object.hasOwn(files, convPath(address)) || loaded(project, address)) return fail(`"${address}" already exists`)
  const kind = opts.kind ?? 'scene'
  const first: Node = opts.first ?? (kind === 'logic' ? { uid: gen('n'), type: 'end' } : kind === 'topic'
    ? { uid: gen('n'), type: 'choice', options: [{ uid: gen('l'), text: '' }] }
    : { uid: gen('n'), type: 'line', speaker: 'pc', variants: [{ uid: gen('l'), text: '' }] })
  const file: ConversationFile = {
    format: FORMAT, version: VERSION, uid: gen('c'),
    ...(opts.title ? { title: opts.title } : {}),
    ...(kind !== 'scene' ? { kind } : {}),
    entries: { start: first.uid }, nodes: [first],
  }
  const layout: LayoutFile = { format: FORMAT, version: VERSION, positions: { [first.uid]: opts.at ?? { x: 0, y: 0 } } }
  const e = new Edit(files)
  e.set(convPath(address), file)
  e.set(layoutPath(address), layout)
  return e.done()
}

/** A copy of a conversation (and its layout) under fresh uids at a new address. */
export function duplicateConversation(project: Project, files: Files, from: string, to: string, gen: (k: UidKind) => string): RefactorResult {
  const conv = loaded(project, from)
  if (!conv) return fail(`no conversation "${from}"`)
  if (!isAddress(to)) return fail(`"${to}" is not a conversation address`)
  if (Object.hasOwn(files, convPath(to)) || loaded(project, to)) return fail(`"${to}" already exists`)
  const source = (files[conv.path] ?? conv.file) as ConversationFile
  const layout = files[layoutPath(from)] as LayoutFile | undefined
  const r = renewUids(source, layout, gen)
  const e = new Edit(files)
  const { dispatch: _dispatch, ...copy } = r.file
  e.set(convPath(to), { ...copy, ...(copy.title ? { title: `${copy.title} (copy)` } : {}) })
  if (r.layout) e.set(layoutPath(to), r.layout)
  if (source.dispatch) e.report.push('the copy has no dispatch block (two candidates for the same NPC would compete)')
  return e.done()
}

/** Delete a conversation and its layout. Refused while anything references it, unless `force`. */
export function deleteConversation(project: Project, files: Files, address: string, force = false): RefactorResult {
  const conv = loaded(project, address)
  if (!conv) return fail(`no conversation "${address}"`)
  const refs = (project.index.callers.get(address) ?? []).filter(r => r.conversation !== address)
  const report = refs.map(r => `${r.kind} from ${r.conversation} (${r.path})`)
  if (refs.length && !force) return fail(`${refs.length} reference${refs.length === 1 ? '' : 's'} to ${address}`, report)
  const e = new Edit(files)
  for (const path of Object.keys(files)) if (movedPath(path, address, address)) e.set(path, null)
  e.report.push(...report.map(r => `left dangling: ${r}`))
  return e.done()
}

/** Paths of every conversation (and folders) — what a "new folder" or move dialog offers. */
export function conversationFolders(files: Files): string[] {
  const out = new Set<string>()
  for (const p of Object.keys(files)) {
    if (classifyPath(p)?.kind !== 'conversation') continue
    const segs = conversationAddress(p).split('/')
    for (let i = 1; i < segs.length; i++) out.add(segs.slice(0, i).join('/'))
  }
  return [...out].sort()
}

// ───────────────────────── entries, roles, params ─────────────────────────

/** Rename an entry: the conversation's entry, its on_resume, callers' `entry`. `start` cannot be renamed. */
export function renameEntry(project: Project, files: Files, address: string, from: string, to: string): RefactorResult {
  const conv = loaded(project, address)
  if (!conv) return fail(`no conversation "${address}"`)
  if (from === 'start') return fail('"start" is where every conversation begins; it cannot be renamed')
  if (!isIdent(to)) return fail(`"${to}" is not a valid entry name`)
  const file = files[conv.path] as ConversationFile
  if (!Object.hasOwn(file.entries, from)) return fail(`no entry "${from}"`)
  if (Object.hasOwn(file.entries, to)) return fail(`entry "${to}" already exists`)
  const e = new Edit(files)
  e.set(conv.path, renameKey(file, 'entries', from, to))
  if (file.on_resume === from) e.member(conv.path, 'on_resume', to)
  let n = 0
  for (const r of project.index.callers.get(address) ?? []) {
    if (r.kind === 'include') continue
    const callerPath = r.conversation === address ? conv.path : r.file
    const nodeAt = r.path.slice(0, r.path.lastIndexOf('.'))
    const node = getAt(e.get(callerPath), nodeAt) as { entry?: string } | undefined
    if (node?.entry === from) { e.member(callerPath, `${nodeAt}.entry`, to); n++ }
  }
  if (n) e.report.push(`rewrote ${n} call${n === 1 ? '' : 's'} naming entry "${from}"`)
  return e.done()
}

/** Rename a role of a conversation everywhere it is read or bound. */
export function renameRole(project: Project, files: Files, address: string, from: string, to: string): RefactorResult {
  return renameLocal(project, files, address, from, to, 'role')
}

/** Rename a param of a conversation everywhere it is read or bound. */
export function renameParam(project: Project, files: Files, address: string, from: string, to: string): RefactorResult {
  return renameLocal(project, files, address, from, to, 'param')
}

function renameLocal(project: Project, files: Files, address: string, from: string, to: string, kind: 'role' | 'param'): RefactorResult {
  const conv = loaded(project, address)
  if (!conv) return fail(`no conversation "${address}"`)
  const file = files[conv.path] as ConversationFile
  const decls = kind === 'role' ? file.roles : file.params
  if (!decls || !Object.hasOwn(decls, from)) return fail(`no ${kind} "${from}"`)
  if (!isIdent(to)) return fail(`"${to}" is not a valid ${kind} name`)
  if (file.roles?.[to] !== undefined || file.params?.[to] !== undefined) return fail(`"${to}" is already a role or param of ${address}`)
  if (project.entities.entries.has(to) || project.schema.enums.has(to) || ['pc', 'partner', 'result'].includes(to)) return fail(`"${to}" already means something else in expressions`)

  // every name whose head is the role / param, resolved in the conversation's own scope
  const scopes = conversationScopes(project, conv.file)
  const rename = (scope: Scope): NameRewriter => site => {
    const dot = site.name.indexOf('.')
    const head = dot < 0 ? site.name : site.name.slice(0, dot)
    if (head !== from || site.argOf === 'seen' || site.argOf === 'count') return undefined
    const r = resolveName(site.name, scope)
    if (r.k === 'variable' || r.k === 'enum_member') return undefined
    return to + (dot < 0 ? '' : site.name.slice(dot))
  }
  let next: ConversationFile = file
  let count = 0
  const write = (path: string, value: string, old: string) => { if (value !== old) { next = setAt(next, path, value); count++ } }
  for (const site of sitesOf(file)) {
    const scope = site.node ? scopes.node(site.node) : scopes.dispatch
    switch (site.k) {
      case 'expr': write(site.path, rewriteExpr(site.src, rename(scope)), site.src); break
      case 'text': write(site.path, rewriteText(site.src, rename(scope)), site.src); break
      case 'speaker': if (site.name === from) write(site.path, to, site.name); break
      case 'set_target': {
        const r = rename(scope)({ name: site.name, span: { start: 0, end: site.name.length } })
        if (r !== undefined) write(site.path, r, site.name)
        break
      }
      default: break
    }
  }
  next = renameKey(next, kind === 'role' ? 'roles' : 'params', from, to)
  const e = new Edit(files)
  e.set(conv.path, next)
  if (count) e.report.push(`rewrote ${count} place${count === 1 ? '' : 's'} in ${address}`)
  // its scenarios bind roles by name
  const lp = conv.layoutPath
  const layout = lp ? files[lp] as LayoutFile | undefined : undefined
  if (kind === 'role' && lp && layout?.scenarios?.some(s => s.roles?.[from] !== undefined)) {
    e.set(lp, { ...layout, scenarios: layout.scenarios.map(s => (s.roles?.[from] !== undefined ? renameKey(s, 'roles', from, to) : s)) })
  }
  // callers bind it by name in their Call / Jump args
  let bound = 0
  for (const r of project.index.callers.get(address) ?? []) {
    if (r.kind === 'include') continue
    const callerPath = r.conversation === address ? conv.path : r.file
    const nodeAt = r.path.slice(0, r.path.lastIndexOf('.'))
    const node = getAt(e.get(callerPath), nodeAt) as { args?: Record<string, string> } | undefined
    if (node?.args && Object.hasOwn(node.args, from)) { e.set(callerPath, renameKey(e.get(callerPath), `${nodeAt}.args`, from, to)); bound++ }
  }
  if (bound) e.report.push(`renamed the binding in ${bound} call${bound === 1 ? '' : 's'}`)
  return e.done()
}

// ───────────────────────── nodes ─────────────────────────

/**
 * Delete nodes of one conversation. Inbound routing from the nodes that stay is cleared (those
 * ports open up); entries pointing at a deleted node are removed (`start` is kept, dangling, and
 * reported); layout positions, collapsed marks and scenario starts follow. seen()/count() of a
 * deleted node's or line's uid elsewhere, and #jumps to it, are left and reported.
 */
export function deleteNodes(project: Project, files: Files, address: string, uids: readonly string[]): RefactorResult {
  const conv = loaded(project, address)
  if (!conv) return fail(`no conversation "${address}"`)
  const file = files[conv.path] as ConversationFile
  const gone = new Set(uids)
  const owned = new Set<string>()
  for (const n of file.nodes) if (gone.has(n.uid)) for (const u of ownedUids(n)) owned.add(u)
  const e = new Edit(files)
  let next: ConversationFile = { ...file, nodes: file.nodes.filter(n => !gone.has(n.uid)) }
  // inbound routing from the nodes that stay
  next.nodes.forEach((n, i) => {
    for (const r of routesOf(n, nodePath(i))) {
      if (r.target === undefined || !gone.has(r.target)) continue
      if (r.kind === 'jump') { e.report.push(`left: the #jump ${n.uid} still names ${r.target}`); continue }
      next = setAt(next, r.path, undefined)
      e.report.push(`cleared ${describeRoute(r.path)} of ${describeNode(n)}`)
    }
  })
  for (const [name, target] of Object.entries(next.entries)) {
    if (!gone.has(target)) continue
    if (name === 'start') { e.report.push('left: the start entry points at a deleted node; point it at another node'); continue }
    next = setAt(next, at('entries', name), undefined)
    e.report.push(`removed entry "${name}"`)
    if (next.on_resume === name) { next = setAt(next, 'on_resume', undefined); e.report.push('removed on_resume') }
  }
  e.set(conv.path, next)
  // the layout: positions, collapsed, scenario starts
  const lp = conv.layoutPath
  const layout = lp ? files[lp] as LayoutFile | undefined : undefined
  if (lp && layout) {
    const positions = layout.positions ? Object.fromEntries(Object.entries(layout.positions).filter(([u]) => !gone.has(u))) : undefined
    const collapsed = layout.collapsed?.filter(u => !gone.has(u))
    const scenarios = layout.scenarios?.map(s => {
      if (s.start === undefined || !gone.has(s.start)) return s
      e.report.push(`scenario "${s.title ?? s.uid}" now starts at the start entry`)
      const { start: _drop, ...rest } = s
      return rest
    })
    const nl: LayoutFile = { ...layout, ...(positions ? { positions } : {}), ...(scenarios ? { scenarios } : {}) }
    if (collapsed) { if (collapsed.length) nl.collapsed = collapsed; else delete nl.collapsed }
    e.set(lp, nl)
  }
  // translations of the deleted lines go with them
  let dropped = 0
  for (const path of Object.keys(files)) {
    const t = stringsTarget(path)
    if (!t || t.address !== address) continue
    const sf = files[path] as StringsFile
    const kept = Object.fromEntries(Object.entries(sf.strings ?? {}).filter(([u]) => !owned.has(u)))
    const n = Object.keys(sf.strings ?? {}).length - Object.keys(kept).length
    if (n) { e.set(path, { ...sf, strings: kept }); dropped += n }
  }
  if (dropped) e.report.push(`removed ${dropped} translation${dropped === 1 ? '' : 's'} of the deleted lines`)
  // references elsewhere that cannot be cleared automatically
  for (const u of owned) {
    for (const r of project.index.uidRefs.get(u) ?? []) {
      if (r.conversation === address && r.path.startsWith('nodes[') && gone.has(file.nodes[Number(/^nodes\[(\d+)\]/.exec(r.path)?.[1])]?.uid)) continue
      e.report.push(`left: ${r.conversation ?? r.rule ?? r.file} ${r.path} still names ${u}`)
    }
  }
  return e.done()
}

/** A node as a reader recognises it: its type and the start of its text (or its uid). */
function describeNode(n: Node): string {
  const text = n.type === 'line' ? n.variants[0]?.text : n.type === 'choice' ? n.options.find(o => !('include' in o) && o.text) && (n.options.find(o => !('include' in o)) as { text: string }).text : undefined
  return text ? `${n.type} “${text.length > 32 ? `${text.slice(0, 30)}…` : text}”` : `${n.type} ${n.uid}`
}

function describeRoute(path: string): string {
  const m = /(options|cases)\[(\d+)\]\.next$/.exec(path)
  if (m) return `${m[1] === 'options' ? 'option' : 'case'} ${Number(m[2]) + 1}`
  const o = /outcomes\.(\w+)$/.exec(path)
  if (o) return `outcome ${o[1]}`
  return path.slice(path.lastIndexOf('.') + 1)
}

/** A copied set of nodes: the nodes as they are and their positions relative to the set's top-left. */
export interface Fragment {
  format: 'bdf-fragment'
  /** the conversation they were copied from */
  from: string
  nodes: Node[]
  positions: Record<string, Position>
}

/** Copy nodes of a conversation into a fragment (positions from its layout, relative to their top-left). */
export function copyNodes(project: Project, files: Files, address: string, uids: readonly string[], shown: Readonly<Record<string, Position>> = {}): Fragment | null {
  const conv = loaded(project, address)
  if (!conv) return null
  const file = (files[conv.path] ?? conv.file) as ConversationFile
  const set = new Set(uids)
  const nodes = file.nodes.filter(n => set.has(n.uid))
  if (!nodes.length) return null
  const stored = conv.layout?.positions ?? {}
  const pos = Object.fromEntries(nodes.map(n => [n.uid, shown[n.uid] ?? stored[n.uid] ?? { x: 0, y: 0 }]))
  const minX = Math.min(...Object.values(pos).map(p => p.x)), minY = Math.min(...Object.values(pos).map(p => p.y))
  return { format: 'bdf-fragment', from: address, nodes: structuredClone(nodes), positions: Object.fromEntries(Object.entries(pos).map(([u, p]) => [u, { x: p.x - minX, y: p.y - minY }])) }
}

/**
 * Paste a fragment into a conversation at `at` (the set's new top-left) under fresh uids. Routing
 * between pasted nodes follows the copies; routing to nodes outside the fragment is dropped (open
 * ports); Call, Jump and include targets stay. Returns the new uids too (old → new).
 */
export function pasteNodes(project: Project, files: Files, address: string, fragment: Fragment, at: Position, gen: (k: UidKind) => string): RefactorResult & { uids?: Map<string, string> } {
  const conv = loaded(project, address)
  if (!conv) return fail(`no conversation "${address}"`)
  const file = files[conv.path] as ConversationFile
  const r = renewNodes(fragment.nodes, gen)
  const e = new Edit(files)
  e.set(conv.path, { ...file, nodes: [...file.nodes, ...r.nodes] })
  const lp = layoutPath(address)
  const layout = (files[lp] as LayoutFile | undefined) ?? { format: FORMAT, version: VERSION }
  const positions = { ...layout.positions }
  for (const [old, p] of Object.entries(fragment.positions)) {
    const u = r.uids.get(old)
    if (u) positions[u] = { x: Math.round(at.x + p.x), y: Math.round(at.y + p.y) }
  }
  e.set(lp, { ...layout, positions })
  const dropped = fragment.nodes.reduce((n, node) => n + routesOf(node, '').filter(x => x.kind !== 'jump' && x.target !== undefined && !r.uids.has(x.target)).length, 0)
  if (dropped) e.report.push(`${dropped} wire${dropped === 1 ? '' : 's'} to nodes outside the copy left open`)
  return { ...e.done(), uids: r.uids } as RefactorResult & { uids: Map<string, string> }
}
