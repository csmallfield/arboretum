/*
 * bdf4/complete.ts — autocomplete for expressions and line texts.
 *
 * Given a source, a cursor and the scope the source is checked in, it
 * returns what may be typed at the cursor and the range a choice replaces.
 * The editor only renders the list; what is valid comes from here, from the
 * same scope the type checker uses, so the list never offers a name the
 * checker would reject (or hides one it accepts).
 *
 * What is offered depends on what is being typed:
 *
 *   Enum.▮            the enum's members
 *   <entity head>.▮   the per-entity variables and fields of its type (an entity
 *                     id, a role, partner, pc or a ref-typed param)
 *   seen(▮ / count(▮  line and node uids, searchable by their text
 *   a.b.▮             declared variables continuing the dotted prefix
 *   anything else     variables (with type and owner), entity ids, roles,
 *                     params, partner (when declared), pc, result (where a
 *                     Call has just returned), enums (as Enum.), functions and
 *                     rules with their signatures, the builtins, and keywords
 *
 * Ranking: a prefix match before a substring match; project names before
 * builtins and keywords; then alphabetically. Inside a string literal
 * nothing is offered. In a text, completion works inside the expression
 * part of a {placeholder} (up to its first top-level comma).
 */

import type { Project } from './model'
import { entityHeadType, tyName, tyOf, type Scope } from './scope'

export type CompletionKind = 'variable' | 'entity' | 'field' | 'role' | 'param' | 'enum' | 'member' | 'function' | 'rule' | 'builtin' | 'keyword' | 'uid' | 'local'

export interface Completion {
  label: string
  /** what replaces the range */
  insert: string
  kind: CompletionKind
  /** type, owner, signature, or the line's text */
  detail?: string
  /** where the cursor goes after inserting, relative to the start of `insert` (default: its end) */
  caret?: number
}

export interface CompletionResult {
  /** the range of the source a completion replaces */
  from: number
  to: number
  items: Completion[]
}

/** The index the uid search reads (lines and nodes with their text). */
export type UidSource = Pick<Project, 'index'>

const WORD = /[A-Za-z0-9_.]/
const BUILTINS: Completion[] = [
  { label: 'seen', insert: 'seen()', caret: 5, kind: 'builtin', detail: 'seen(uid) → bool' },
  { label: 'count', insert: 'count()', caret: 6, kind: 'builtin', detail: 'count(uid) → int' },
  { label: 'random', insert: 'random()', caret: 7, kind: 'builtin', detail: 'random() → float · random(min, max) → int' },
]
const KEYWORDS = ['and', 'or', 'not', 'true', 'false']

/** Is position `at` inside a single-quoted string literal of an expression? */
function inString(src: string, at: number): boolean {
  let open = false
  for (let i = 0; i < at; i++) {
    if (src[i] === '\\' && open) { i++; continue }
    if (src[i] === "'") open = !open
  }
  return open
}

/** The call whose argument list the cursor is in (innermost), e.g. "seen". */
function enclosingCall(src: string, at: number): string | undefined {
  let depth = 0
  for (let i = at - 1; i >= 0; i--) {
    const c = src[i]
    if (c === ')') depth++
    else if (c === '(') {
      if (depth === 0) {
        const m = /([A-Za-z_][A-Za-z0-9_.]*)\s*$/.exec(src.slice(0, i))
        return m?.[1]
      }
      depth--
    }
  }
  return undefined
}

export function completeExpr(src: string, cursor: number, scope: Scope, uids?: UidSource, home?: string): CompletionResult {
  let from = cursor
  while (from > 0 && WORD.test(src[from - 1])) from--
  let to = cursor
  while (to < src.length && WORD.test(src[to])) to++
  const none: CompletionResult = { from, to, items: [] }
  if (inString(src, cursor)) return none
  const prefix = src.slice(from, cursor)
  const items: Completion[] = []

  // seen( / count( → uids, searchable by their text
  const call = enclosingCall(src, from)
  if ((call === 'seen' || call === 'count') && uids) return { from, to, items: uidItems(uids, prefix, home) }

  const dot = prefix.lastIndexOf('.')
  if (dot >= 0) {
    const head = prefix.slice(0, dot)
    const rest = prefix.slice(dot + 1)
    const en = scope.schema.enums.get(head)
    if (en) {
      for (const m of en.decl.members) items.push({ label: m, insert: `${head}.${m}`, kind: 'member', detail: head })
    } else if (!head.includes('.')) {
      const type = entityHeadType(head, scope)
      const decl = type ? scope.schema.types.get(type)?.decl : undefined
      if (decl) {
        for (const [v, d] of Object.entries(decl.variables ?? {})) items.push({ label: v, insert: `${head}.${v}`, kind: 'variable', detail: `${d.type} · ${d.owner ?? 'dialogue'}${d.owner === 'game' ? ` · ${d.access ?? 'read'}` : ''}` })
        for (const [f, t] of Object.entries(decl.fields ?? {})) items.push({ label: f, insert: `${head}.${f}`, kind: 'field', detail: `${t} · field` })
      }
    }
    // dotted variable names continuing the prefix
    for (const [name, v] of scope.schema.variables) {
      if (name.startsWith(`${head}.`)) items.push({ label: name, insert: name, kind: 'variable', detail: `${v.decl.type} · ${v.decl.owner ?? 'dialogue'}` })
    }
    // functions and rules with dotted names
    for (const [name, r] of scope.schema.rules) if (name.startsWith(`${head}.`)) items.push(callItem(name, 'rule', (r.decl.params ?? []).map(p => `${p.name}: ${p.type}`), r.decl.returns))
    return { from, to, items: rank(items, prefix, rest) }
  }

  for (const [name, v] of scope.schema.variables) items.push({ label: name, insert: name, kind: 'variable', detail: `${v.decl.type} · ${v.decl.owner ?? 'dialogue'}${v.decl.owner === 'game' ? ` · ${v.decl.access ?? 'read'}` : ''}` })
  for (const [id, e] of scope.entities.entries) items.push({ label: id, insert: id, kind: 'entity', detail: entityDetail(e.decl.type, e.decl.fields?.name) })
  for (const [role, type] of scope.roles) items.push({ label: role, insert: role, kind: 'role', detail: `role · ${type}` })
  for (const [p, t] of scope.params) items.push({ label: p, insert: p, kind: 'param', detail: `param · ${tyName(t)}` })
  for (const [l, t] of scope.locals ?? new Map()) items.push({ label: l, insert: l, kind: 'local', detail: tyName(t) })
  if (scope.partner !== null) items.push({ label: 'partner', insert: 'partner', kind: 'entity', detail: `the partner · ${scope.partner}` })
  if (scope.entities.player) items.push({ label: 'pc', insert: 'pc', kind: 'entity', detail: 'the player' })
  if (scope.result) items.push({ label: 'result', insert: 'result', kind: 'local', detail: 'what the Call returned · string' })
  for (const [name, e] of scope.schema.enums) items.push({ label: name, insert: `${name}.`, kind: 'enum', detail: `enum · ${e.decl.members.slice(0, 4).join(', ')}${e.decl.members.length > 4 ? ', …' : ''}` })
  for (const [name, f] of scope.schema.functions) items.push(callItem(name, 'function', (f.decl.args ?? []).map(a => `${a.name}: ${a.type}`), f.decl.returns))
  for (const [name, r] of scope.schema.rules) items.push(callItem(name, 'rule', (r.decl.params ?? []).map(p => `${p.name}: ${p.type}`), r.decl.returns))
  items.push(...BUILTINS)
  for (const k of KEYWORDS) items.push({ label: k, insert: k, kind: 'keyword' })
  return { from, to, items: rank(items, prefix, prefix) }
}

function entityDetail(type: string, name: unknown): string {
  return typeof name === 'string' ? `${type} · ${name}` : type
}

function callItem(name: string, kind: 'function' | 'rule', params: string[], returns: string): Completion {
  return { label: name, insert: params.length ? `${name}()` : `${name}()`, caret: name.length + (params.length ? 1 : 2), kind, detail: `${name}(${params.join(', ')}) → ${returns}` }
}

const KIND_RANK: Record<CompletionKind, number> = {
  member: 0, field: 0, local: 0, param: 0, role: 0, variable: 1, entity: 1, enum: 2, rule: 2, function: 2, uid: 2, builtin: 3, keyword: 4,
}

/** Prefix matches before substring matches, project names before builtins and keywords, then alphabetically. */
function rank(items: Completion[], full: string, last: string): Completion[] {
  const q = last.toLowerCase()
  const fq = full.toLowerCase()
  const scored: [Completion, number][] = []
  const seen = new Set<string>()
  for (const it of items) {
    if (seen.has(it.insert + it.kind)) continue
    seen.add(it.insert + it.kind)
    const label = it.label.toLowerCase(), ins = it.insert.toLowerCase()
    const match = !q || label.startsWith(q) || ins.startsWith(fq) ? 0 : label.includes(q) ? 1 : -1
    if (match < 0) continue
    scored.push([it, match * 10 + KIND_RANK[it.kind]])
  }
  return scored.sort(([a, x], [b, y]) => x - y || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0)).map(([c]) => c)
}

/** Lines and nodes as uid completions, searchable by uid or text; the home conversation's first. */
function uidItems(src: UidSource, query: string, home?: string): Completion[] {
  const q = query.toLowerCase()
  const out: [Completion, number][] = []
  for (const [uid, h] of src.index.lineByUid) {
    const text = h.line.text
    if (q && !uid.startsWith(q) && !text.toLowerCase().includes(q)) continue
    out.push([{ label: text || '(empty line)', insert: uid, kind: 'uid', detail: `${uid} · line · ${h.conversation.address}` }, h.conversation.address === home ? 0 : 1])
  }
  for (const [uid, h] of src.index.nodeByUid) {
    const summary = nodeSummary(h.node)
    if (q && !uid.startsWith(q) && !summary.toLowerCase().includes(q)) continue
    out.push([{ label: summary, insert: uid, kind: 'uid', detail: `${uid} · ${h.node.type} node · ${h.conversation.address}` }, h.conversation.address === home ? 2 : 3])
  }
  return out.sort(([a, x], [b, y]) => x - y || (a.label < b.label ? -1 : 1)).slice(0, 200).map(([c]) => c)
}

function nodeSummary(n: { type: string; variants?: { text: string }[]; options?: unknown[]; target?: string; result?: string }): string {
  if (n.type === 'line') return n.variants?.[0]?.text || 'Line'
  if (n.type === 'call' || n.type === 'jump') return `${n.type} ${n.target ?? ''}`
  if (n.type === 'end') return `end${n.result ? ` · ${n.result}` : ''}`
  return n.type
}

/**
 * The expression part of the {placeholder} the cursor is in, if any: its start and end in the text.
 * The expression runs from just after `{` to the first top-level `,` or `}` (or the end of the text).
 */
export function placeholderAt(text: string, cursor: number): { start: number; end: number } | null {
  // the innermost unescaped `{` before the cursor whose expression part the cursor has not left
  for (let open = cursor - 1; open >= 0; open--) {
    if (text[open] !== '{' || text[open - 1] === '\\') continue
    // a plural / select case body ("one {", "rain {" right after the form's comma or the previous case) is prose
    if (braceDepth(text, open) > 0 && /(?:,|\})\s*(?:=\d+|[A-Za-z_]\w*)\s*$/.test(text.slice(0, open))) return null
    let depth = 0, str = false
    let end = text.length
    for (let i = open + 1; i < text.length; i++) {
      const c = text[i]
      if (str) { if (c === '\\') i++; else if (c === "'") str = false; continue }
      if (c === "'") str = true
      else if (c === '(') depth++
      else if (c === ')') depth = Math.max(0, depth - 1)
      else if (depth === 0 && (c === ',' || c === '}' || c === '{')) { end = i; break }
    }
    if (cursor <= end) return { start: open + 1, end }
    return null
  }
  return null
}

/** How many unescaped `{` are open at `at`. */
function braceDepth(text: string, at: number): number {
  let d = 0
  for (let i = 0; i < at; i++) {
    if (text[i] === '\\') { i++; continue }
    if (text[i] === '{') d++
    else if (text[i] === '}') d = Math.max(0, d - 1)
  }
  return d
}

/** Completion inside a line text: only within a placeholder's expression. */
export function completeText(text: string, cursor: number, scope: Scope, uids?: UidSource, home?: string): CompletionResult {
  const ph = placeholderAt(text, cursor)
  if (!ph) return { from: cursor, to: cursor, items: [] }
  const r = completeExpr(text.slice(ph.start, ph.end), cursor - ph.start, scope, uids, home)
  return { from: r.from + ph.start, to: r.to + ph.start, items: r.items }
}

/** A short type description of a variable or argument type name, for hints. */
export function typeHint(type: string, scope: Scope): string {
  return tyName(tyOf(type, scope.schema))
}
