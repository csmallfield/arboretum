/*
 * bdf4/workspace.ts — a project edited one file at a time, with incremental refresh.
 *
 * loadProject() + validateProject() read and check a whole project. An editor
 * changes one file at a time (a node dragged: one layout file; a line
 * retyped: one conversation) and must not re-check ten thousand
 * conversations for it. A Workspace holds every file read once (load.ts
 * readFile) and, on set(path, …), redoes only what that file can affect:
 *
 *   layout file         re-read it, reattach it to its conversation, update
 *                       the index's scenario entries, re-run that
 *                       conversation's layout checks only
 *   conversation file   re-read it, swap its contribution to the index
 *                       (indexes.ts reindexConversation) and re-check it —
 *                       plus whoever depends on what changed:
 *                         · its callers, when its surface changed (uid, kind,
 *                           partner, memory, entries, roles, params, the
 *                           shape of its start Choice — what other
 *                           conversations' checks read of it)
 *                         · every conversation, layout and rule naming one of
 *                           its node or line uids in seen()/count() or a
 *                           scenario, when that uid appeared or disappeared
 *                           (all of its uids, when its memory or partner changed)
 *   strings file        (a conversation's translations) re-read it, re-run
 *                       that conversation's locale checks only
 *   anything else       schema, entities, rules, project.json, a new or
 *                       deleted conversation, a uid collision: merge and
 *                       index again and re-check everything — but still
 *                       without re-reading or re-parsing any other file
 *
 * `diagnostics` is always exactly what validateProject(loadProject(fs)) would
 * return for the same files (a test compares them after every kind of edit),
 * and `project` is the same Project (its index lists may be in another order
 * inside one entry; see indexes.ts).
 *
 * Files may be given as text (as read from disk: a non-canonical file is
 * reported) or as parsed values (an editor's in-memory objects: their text is
 * the canonical writer's, made only when asked for).
 */

import { diag, type Diagnostic } from './diagnostics'
import { classifyPath, conversationAddress, conversationPathForLayout, shapeOfKind, stringsTarget, type FileKind } from './files'
import { formatFile, type FormatContext } from './format'
import { reindexConversation } from './indexes'
import { assembleProject, canonicalDiagnostic, misplacedDiagnostic, readFile, schemaFormatContext, type ParsedFile } from './load'
import type { LoadedConversation, Project } from './model'
import { linesOf } from './sites'
import type { ConversationFile, LayoutFile, StringsFile } from './types'
import { validateLocales, validateOrphanStrings } from './locales'
import { validateConversation } from './validate-conversation'
import { validateFlow } from './validate-flow'
import { validateLayout } from './validate-layout'
import { validateRules } from './validate-rules'
import { validateSchema } from './validate-schema'

/** A file as text (from disk) or as an already parsed JSON value (an editor's object). */
export type FileInput = string | { value: unknown }

export interface RefreshReport {
  /** what an edit made the workspace redo */
  scope: 'none' | 'layout' | 'conversation' | 'project'
  /** addresses of the conversations whose checks ran again */
  revalidated: string[]
  /** wall time of the refresh, in milliseconds */
  ms: number
}

interface ConvChecks { content: Diagnostic[]; layout: Diagnostic[]; locale: Diagnostic[] }

const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now())

export class Workspace {
  /** loadable files (classified, in their folder), by path */
  private readonly parsed = new Map<string, ParsedFile>()
  /** BDF files outside their folder: reported, not loaded */
  private readonly misplaced = new Map<string, FileKind>()
  /** format.not_canonical, for files given as text */
  private readonly canonical = new Map<string, Diagnostic>()
  private ctx: FormatContext = {} as FormatContext
  /** the load diagnostics merging, attaching and indexing found (missing project, duplicates, orphan layouts) */
  private assembled: Diagnostic[] = []
  private global: Diagnostic[] = []
  private orphanStrings: Diagnostic[] = []
  private readonly checks = new Map<string, ConvChecks>()
  private cache: Diagnostic[] | null = null
  project!: Project

  constructor(files: Readonly<Record<string, FileInput>>) {
    for (const path of Object.keys(files).sort()) this.read(path, files[path])
    this.rebuild()
  }

  /** Every diagnostic, in validateProject's order. */
  get diagnostics(): Diagnostic[] {
    if (!this.cache) {
      const out: Diagnostic[] = [...this.project.diagnostics, ...this.global]
      for (const conv of this.project.conversations) {
        const c = this.checks.get(conv.address)
        if (c) out.push(...c.content, ...c.layout, ...c.locale)
      }
      out.push(...this.orphanStrings)
      this.cache = out
        .map((d, i) => [d, i] as const)
        .sort(([a, i], [b, j]) => (a.file < b.file ? -1 : a.file > b.file ? 1 : i - j))
        .map(([d]) => d)
    }
    return this.cache
  }

  /** The paths of every file the workspace holds (loadable or misplaced), sorted. */
  paths(): string[] {
    return [...this.parsed.keys(), ...this.misplaced.keys()].sort()
  }

  /** The canonical text of a file (what an editor saves): the writer's output for its parsed JSON. */
  textOf(path: string): string | undefined {
    const p = this.parsed.get(path)
    if (!p || p.file.raw === undefined) return p?.file.text
    return formatFile(shapeOfKind(p.file.kind), p.file.raw, this.ctx)
  }

  /** Add, replace (text or parsed value) or delete (null) one file, and refresh what depends on it. */
  set(path: string, input: FileInput | null): RefreshReport {
    const t0 = now()
    const cls = classifyPath(path)
    if (!cls) return { scope: 'none', revalidated: [], ms: now() - t0 }
    const done = (scope: RefreshReport['scope'], revalidated: string[]): RefreshReport => {
      this.cache = null
      return { scope, revalidated, ms: now() - t0 }
    }
    if (!cls.misplaced && cls.kind === 'strings') {
      const t = stringsTarget(path)
      const conv = t && this.project.index.conversationByAddress.get(t.address)
      if (!t || !conv) return done('project', this.full(path, input))
      return done('layout', this.stringsEdit(conv, path, input))
    }
    if (cls.misplaced || (cls.kind !== 'conversation' && cls.kind !== 'layout')) return done('project', this.full(path, input))

    if (cls.kind === 'layout') {
      const conv = this.project.index.conversationByAddress.get(conversationAddress(conversationPathForLayout(path)))
      if (!conv || conv.path !== conversationPathForLayout(path)) return done('project', this.full(path, input))
      return done('layout', this.layoutEdit(conv, path, input))
    }
    const conv = this.project.index.conversationByAddress.get(conversationAddress(path))
    if (!conv || input === null) return done('project', this.full(path, input))
    const r = this.conversationEdit(conv, path, input)
    return r ? done('conversation', r) : done('project', this.full(null, null))
  }

  // ───────────────────────── reading ─────────────────────────

  private read(path: string, input: FileInput | null): void {
    this.parsed.delete(path)
    this.misplaced.delete(path)
    this.canonical.delete(path)
    if (input === null) return
    const cls = classifyPath(path)
    if (!cls) return
    if (cls.misplaced) { this.misplaced.set(path, cls.kind); return }
    this.parsed.set(path, readFile(path, cls.kind, typeof input === 'string' ? input : { value: input.value, ctx: () => this.ctx }))
  }

  /** The project's load diagnostics, as loadProject orders them (per file, then canonical form, then assembling). */
  private loadDiagnostics(): Diagnostic[] {
    return [...this.readDiagnostics(), ...this.assembled]
  }

  /** What reading each file reported, then canonical form. */
  private readDiagnostics(): Diagnostic[] {
    const out: Diagnostic[] = []
    for (const path of this.paths()) {
      const kind = this.misplaced.get(path)
      if (kind) out.push(misplacedDiagnostic(path, kind))
      else out.push(...this.parsed.get(path)!.diagnostics)
    }
    for (const path of [...this.parsed.keys()].sort()) {
      const d = this.canonical.get(path)
      if (d) out.push(d)
    }
    return out
  }

  // ───────────────────────── full refresh (no re-reading) ─────────────────────────

  private full(path: string | null, input: FileInput | null): string[] {
    if (path !== null) this.read(path, input)
    this.rebuild()
    return this.project.conversations.map(c => c.address)
  }

  private rebuild(): void {
    const parsed = [...this.parsed.keys()].sort().map(p => this.parsed.get(p)!)
    this.ctx = schemaFormatContext(parsed)
    this.canonical.clear()
    for (const p of parsed) {
      const d = canonicalDiagnostic(p, this.ctx)
      if (d) this.canonical.set(p.file.path, d)
    }
    const before = this.readDiagnostics()
    const diagnostics = [...before]
    this.project = assembleProject(parsed, diagnostics)
    this.assembled = diagnostics.slice(before.length)
    this.validateGlobal()
    this.orphanStrings = validateOrphanStrings(this.project)
    this.checks.clear()
    for (const conv of this.project.conversations) this.checks.set(conv.address, this.checkConversation(conv))
    this.cache = null
  }

  private validateGlobal(): void {
    const p = this.project
    this.global = [...validateSchema(p), ...validateRules(p)]
    for (const d of p.index.duplicates) {
      this.global.push(diag('uid.duplicate', `uid ${d.uid} is already used in ${d.first.file} at ${d.first.path}`, { file: d.again.file, path: d.again.path, uid: d.uid }))
    }
  }

  private checkConversation(conv: LoadedConversation): ConvChecks {
    return { content: [...validateConversation(this.project, conv), ...validateFlow(conv)], layout: validateLayout(this.project, conv), locale: validateLocales(this.project, conv) }
  }

  // ───────────────────────── incremental refresh ─────────────────────────

  private replaceLoadDiagnostics(): void {
    const diagnostics = this.loadDiagnostics()
    ;(this.project as { diagnostics: Diagnostic[] }).diagnostics = diagnostics
  }

  private layoutEdit(conv: LoadedConversation, path: string, input: FileInput | null): string[] {
    const before = { address: conv.address, path: conv.path, file: conv.file, layout: conv.layout, layoutPath: conv.layoutPath }
    this.read(path, input)
    const p = this.parsed.get(path)
    const d = p && canonicalDiagnostic(p, this.ctx)
    if (d) this.canonical.set(path, d)
    const files = this.project.files as Map<string, ParsedFile['file']>
    if (p) files.set(path, p.file)
    else files.delete(path)
    conv.layout = p?.value as LayoutFile | undefined
    conv.layoutPath = p?.value !== undefined ? path : undefined
    this.replaceLoadDiagnostics()
    if (!reindexConversation(this.project, conv, before)) return this.full(null, null)
    const c = this.checks.get(conv.address)!
    c.layout = validateLayout(this.project, conv)
    return [conv.address]
  }

  /** A strings file of an existing conversation changed: re-read it and re-run that conversation's locale checks only. */
  private stringsEdit(conv: LoadedConversation, path: string, input: FileInput | null): string[] {
    this.read(path, input)
    const p = this.parsed.get(path)
    const d = p && canonicalDiagnostic(p, this.ctx)
    if (d) this.canonical.set(path, d)
    const files = this.project.files as Map<string, ParsedFile['file']>
    if (p) files.set(path, p.file)
    else files.delete(path)
    const t = stringsTarget(path)!
    const list = (this.project.translations.get(t.address) ?? []).filter(x => x.path !== path)
    if (p?.value !== undefined) list.push({ ...t, path, file: p.value as StringsFile })
    list.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    if (list.length) this.project.translations.set(t.address, list)
    else this.project.translations.delete(t.address)
    this.replaceLoadDiagnostics()
    this.checks.get(conv.address)!.locale = validateLocales(this.project, conv)
    return [conv.address]
  }

  /** null when only a full refresh will do (the file no longer reads, or a uid now collides). */
  private conversationEdit(conv: LoadedConversation, path: string, input: FileInput): string[] | null {
    const before = { address: conv.address, path: conv.path, file: conv.file, layout: conv.layout, layoutPath: conv.layoutPath }
    this.read(path, input)
    const p = this.parsed.get(path)!
    if (p.value === undefined) return null
    const d = canonicalDiagnostic(p, this.ctx)
    if (d) this.canonical.set(path, d)
    ;(this.project.files as Map<string, ParsedFile['file']>).set(path, p.file)
    const file = p.value as ConversationFile
    conv.file = file
    conv.droppedUids = p.dropped
    conv.structurallyClean = p.clean
    this.replaceLoadDiagnostics()

    const callersBefore = this.project.index.callers.get(conv.address) ?? []
    if (!reindexConversation(this.project, conv, before)) return null
    const index = this.project.index
    const affected = new Set<string>([conv.address])
    if (surface(before.file) !== surface(file)) {
      for (const r of [...callersBefore, ...(index.callers.get(conv.address) ?? [])]) if (r.conversation) affected.add(r.conversation)
    }
    const oldUids = ownUids(before.file), newUids = ownUids(file)
    const changed = new Set<string>()
    const all = before.file.memory !== file.memory || before.file.partner !== file.partner
    for (const u of oldUids) if (all || !newUids.has(u)) changed.add(u)
    for (const u of newUids) if (all || !oldUids.has(u)) changed.add(u)
    let rules = false
    for (const u of changed) {
      for (const r of index.uidRefs.get(u) ?? []) {
        if (r.conversation) affected.add(r.conversation)
        if (r.rule) rules = true
      }
    }
    if (rules) this.validateGlobal()
    for (const address of affected) {
      const c = index.conversationByAddress.get(address)
      if (c) this.checks.set(address, this.checkConversation(c))
    }
    return [...affected].sort()
  }
}

/** What other conversations' checks read of a conversation (indexes.ts, validate-conversation.ts), as one comparable string. */
function surface(f: ConversationFile): string {
  const start = f.nodes.find(n => n.uid === f.entries.start)
  return JSON.stringify([
    f.uid, f.kind ?? 'scene', f.partner ?? null, f.memory ?? 'global',
    Object.keys(f.entries).sort(), sortedEntries(f.roles), sortedEntries(f.params),
    start?.type === 'choice' ? ['choice', start.options.some(o => 'include' in o)] : start?.type ?? null,
  ])
}

const sortedEntries = (m: Record<string, unknown> | undefined) => Object.entries(m ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))

/** The node and line uids a conversation owns. */
function ownUids(f: ConversationFile): Set<string> {
  const out = new Set(f.nodes.map(n => n.uid))
  for (const { line } of linesOf(f)) out.add(line.uid)
  return out
}
