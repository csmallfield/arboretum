/*
 * bdf4/search.ts — the project's text index: every searchable string
 * (line and option text, directions and contexts, notes, expressions,
 * uids, names and addresses of conversations and declarations), with
 * where it is and what it is, and queries over it.
 *
 * Kept next to the other indexes and maintained the same way: a
 * conversation's entries are computed from that conversation alone, and
 * sync(project) recomputes only the conversations whose file value changed
 * (files are immutable values, so identity says what changed) and the
 * declaration entries when a schema, entities or rules file changed. A test
 * requires a synced index to equal a freshly built one after edits.
 *
 *   index.search({ text, regex?, caseSensitive?, kinds?, folder?, speaker?, tag?, limit? })
 *   replaceText(project, files, query, replacement)   line / option text only, as a refactoring
 */

import { at } from './diagnostics'
import type { Project, SourceFile } from './model'
import type { RefactorResult } from './refactor'
import { isOption } from './shapes'
import { linesOf, nodePath, sitesOf } from './sites'
import { parseText } from './text'
import type { ConversationFile } from './types'
import { setAt } from './paths'

/** What a searchable string is. */
export type SearchKind = 'text' | 'expression' | 'name' | 'uid' | 'note'

export interface SearchEntry {
  kind: SearchKind
  /** which member: text, direction, context, note, when, set, cmd arg, address, title, variable, entity… */
  field: string
  text: string
  file: string
  path: string
  conversation?: string
  /** the node it belongs to (in a conversation) */
  uid?: string
  /** the line uid (Line variants, Choice options) */
  line?: string
  speaker?: string
  tags?: readonly string[]
}

export interface SearchQuery {
  text: string
  regex?: boolean
  caseSensitive?: boolean
  kinds?: ReadonlySet<SearchKind>
  /** a dialogue folder (prefix of conversation addresses) */
  folder?: string
  speaker?: string
  tag?: string
  limit?: number
}

export interface SearchHit { entry: SearchEntry; start: number; end: number }

export type SearchResult = { ok: true; hits: SearchHit[]; total: number } | { ok: false; error: string }

/** Every searchable string of one conversation. */
export function conversationEntries(address: string, path: string, file: ConversationFile): SearchEntry[] {
  const out: SearchEntry[] = []
  const base = { file: path, conversation: address }
  out.push({ ...base, kind: 'name', field: 'address', text: address, path: 'uid' })
  if (file.title) out.push({ ...base, kind: 'name', field: 'title', text: file.title, path: 'title' })
  out.push({ ...base, kind: 'uid', field: 'uid', text: file.uid, path: 'uid' })
  file.nodes.forEach((n, i) => {
    const np = nodePath(i)
    out.push({ ...base, kind: 'uid', field: 'node', text: n.uid, path: at(np, 'uid'), uid: n.uid, tags: n.tags })
    if (n.note) out.push({ ...base, kind: 'note', field: 'note', text: n.note, path: at(np, 'note'), uid: n.uid, tags: n.tags })
    if (n.type === 'call' || n.type === 'jump') out.push({ ...base, kind: 'name', field: n.type, text: n.target, path: at(np, 'target'), uid: n.uid })
    if (n.type === 'choice') n.options.forEach((o, oi) => { if (!isOption(o)) out.push({ ...base, kind: 'name', field: 'include', text: o.include, path: at(at(at(np, 'options'), oi), 'include'), uid: n.uid }) })
  })
  for (const { line, node, path: lp } of linesOf(file)) {
    const speaker = node.type === 'line' ? node.speaker : 'pc'
    const tags = [...(node.tags ?? []), ...(line.tags ?? [])]
    const e = { ...base, uid: node.uid, line: line.uid, speaker, tags }
    out.push({ ...e, kind: 'text', field: 'text', text: line.text, path: at(lp, 'text') })
    if (line.direction) out.push({ ...e, kind: 'text', field: 'direction', text: line.direction, path: at(lp, 'direction') })
    if (line.context) out.push({ ...e, kind: 'text', field: 'context', text: line.context, path: at(lp, 'context') })
    if (line.note) out.push({ ...e, kind: 'note', field: 'note', text: line.note, path: at(lp, 'note') })
    out.push({ ...e, kind: 'uid', field: 'line', text: line.uid, path: at(lp, 'uid') })
  }
  for (const s of sitesOf(file)) {
    if (s.k !== 'expr' && s.k !== 'set_target' && s.k !== 'command') continue
    const text = s.k === 'expr' ? s.src : s.name
    out.push({ ...base, kind: 'expression', field: s.k === 'expr' ? s.role : s.k, text, path: s.path, uid: s.node?.uid, tags: s.node?.tags })
  }
  return out
}

/** Names of declarations and entities (from the merged schema). */
function declarationEntries(project: Project): SearchEntry[] {
  const out: SearchEntry[] = []
  const s = project.schema
  const add = (field: string, map: ReadonlyMap<string, { file: string; path: string }>) => { for (const [name, d] of map) out.push({ kind: 'name', field, text: name, file: d.file, path: d.path }) }
  add('variable', s.variables); add('enum', s.enums); add('function', s.functions); add('command', s.commands)
  add('check model', s.checkModels); add('entity type', s.types); add('rule', s.rules)
  for (const [id, d] of project.entities.entries) {
    out.push({ kind: 'name', field: 'entity', text: id, file: d.file, path: d.path })
    if (typeof d.decl.fields?.name === 'string') out.push({ kind: 'name', field: 'entity name', text: d.decl.fields.name, file: d.file, path: d.path })
  }
  for (const [, d] of s.rules) out.push({ kind: 'expression', field: 'rule', text: d.decl.expr, file: d.file, path: `${d.path}.expr` })
  return out
}

/** The text index of a project, kept current by sync(). */
export class TextIndex {
  private readonly convs = new Map<string, { file: ConversationFile; entries: SearchEntry[] }>()
  private decls: SearchEntry[] = []
  private declKey: unknown[] = []
  /** how many conversations the last sync recomputed */
  lastSync = 0

  constructor(project?: Project) { if (project) this.sync(project) }

  /** Bring the index up to date: only conversations whose file changed, and declarations when their files changed. */
  sync(project: Project): void {
    let n = 0
    const seen = new Set<string>()
    for (const c of project.conversations) {
      seen.add(c.address)
      const have = this.convs.get(c.address)
      if (have?.file === c.file) continue
      this.convs.set(c.address, { file: c.file, entries: conversationEntries(c.address, c.path, c.file) })
      n++
    }
    for (const a of [...this.convs.keys()]) if (!seen.has(a)) this.convs.delete(a)
    const key = [...project.files.values()].filter((f: SourceFile) => f.kind === 'schema' || f.kind === 'entities' || f.kind === 'rules').map(f => f.raw)
    if (key.length !== this.declKey.length || key.some((k, i) => k !== this.declKey[i])) { this.decls = declarationEntries(project); this.declKey = key }
    this.lastSync = n
  }

  /** Every entry, conversations in address order, then declarations. */
  *entries(): Generator<SearchEntry> {
    for (const a of [...this.convs.keys()].sort()) yield* this.convs.get(a)!.entries
    yield* this.decls
  }

  get size(): number { let n = this.decls.length; for (const c of this.convs.values()) n += c.entries.length; return n }

  search(q: SearchQuery): SearchResult {
    const m = matcher(q)
    if (!m.ok) return m
    const limit = q.limit ?? 500
    const hits: SearchHit[] = []
    let total = 0
    for (const e of this.entries()) {
      if (q.kinds && !q.kinds.has(e.kind)) continue
      if (q.folder && !(e.conversation === q.folder || e.conversation?.startsWith(`${q.folder}/`))) continue
      if (q.speaker && e.speaker !== q.speaker) continue
      if (q.tag && !e.tags?.includes(q.tag)) continue
      const r = m.find(e.text)
      if (!r) continue
      total++
      if (hits.length < limit) hits.push({ entry: e, ...r })
    }
    return { ok: true, hits, total }
  }
}

/** A find function for a query: case-insensitive substring by default, or a regular expression. */
function matcher(q: SearchQuery): { ok: true; find: (s: string) => { start: number; end: number } | null; all: (s: string) => { start: number; end: number }[] } | { ok: false; error: string } {
  if (!q.text) return { ok: false, error: 'type something to search for' }
  if (q.regex) {
    let re: RegExp
    try { re = new RegExp(q.text, q.caseSensitive ? 'g' : 'gi') } catch (e) { return { ok: false, error: (e as Error).message } }
    const all = (s: string) => {
      const out: { start: number; end: number }[] = []
      re.lastIndex = 0
      for (let m = re.exec(s); m; m = re.exec(s)) { out.push({ start: m.index, end: m.index + m[0].length }); if (m[0].length === 0) re.lastIndex++ }
      return out
    }
    return { ok: true, find: s => { re.lastIndex = 0; const m = re.exec(s); return m ? { start: m.index, end: m.index + m[0].length } : null }, all }
  }
  const needle = q.caseSensitive ? q.text : q.text.toLowerCase()
  const all = (s: string) => {
    const hay = q.caseSensitive ? s : s.toLowerCase()
    const out: { start: number; end: number }[] = []
    for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + Math.max(1, needle.length))) out.push({ start: i, end: i + needle.length })
    return out
  }
  return { ok: true, find: s => { const i = (q.caseSensitive ? s : s.toLowerCase()).indexOf(needle); return i < 0 ? null : { start: i, end: i + needle.length } }, all }
}

export interface ReplacePreview { file: string; path: string; conversation: string; line: string; before: string; after: string }

/**
 * Replace in line and option text only (never expressions): every match of the query in the text of a
 * line the filters accept. A text whose result would not parse (a match across a placeholder) is left
 * and reported. Returns the changes (one refactoring: one undo step) and a preview of each.
 */
export function replaceText(project: Project, files: Readonly<Record<string, unknown>>, q: SearchQuery, replacement: string): RefactorResult & { preview?: ReplacePreview[] } {
  const m = matcher(q)
  if (!m.ok) return { ok: false, error: m.error }
  const changes: Record<string, unknown> = {}
  const preview: ReplacePreview[] = []
  const report: string[] = []
  for (const c of project.conversations) {
    if (q.folder && !(c.address === q.folder || c.address.startsWith(`${q.folder}/`))) continue
    let file = (files[c.path] ?? c.file) as ConversationFile
    for (const { line, node, path } of linesOf(file)) {
      const speaker = node.type === 'line' ? node.speaker : 'pc'
      if (q.speaker && speaker !== q.speaker) continue
      if (q.tag && ![...(node.tags ?? []), ...(line.tags ?? [])].includes(q.tag)) continue
      const spans = m.all(line.text)
      if (!spans.length) continue
      let after = line.text
      for (const s of [...spans].reverse()) after = after.slice(0, s.start) + replacement + after.slice(s.end)
      if (after === line.text) continue
      if (parseText(after).diagnostics.length) { report.push(`${c.address} ${line.uid}: left as it was (the result would not parse)`); continue }
      file = setAt(file, at(path, 'text'), after)
      preview.push({ file: c.path, path: at(path, 'text'), conversation: c.address, line: line.uid, before: line.text, after })
    }
    if (file !== (files[c.path] ?? c.file)) changes[c.path] = file
  }
  report.unshift(`replaced in ${preview.length} line${preview.length === 1 ? '' : 's'} in ${Object.keys(changes).length} file${Object.keys(changes).length === 1 ? '' : 's'}`)
  return { ok: true, changes, report, preview }
}

