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
 *   docs only           a schema, entities or rules file whose change is only
 *                       docs / notes: the declarations are swapped in place and
 *                       only the project-wide declaration checks run again
 *   declarations        any other schema, entities or rules edit (or such a
 *                       file added or deleted): merge the declarations again,
 *                       work out which declaration keys changed (deps.ts) and
 *                       re-index and re-check only the conversations whose
 *                       index part or checks READ one of them (recorded while
 *                       they ran), plus the rules and the project-wide
 *                       declaration checks. A change of a command's argument
 *                       order or a model's outcome order (the canonical form)
 *                       re-checks the canonical form of the files naming it.
 *   anything else       project.json, a file outside its folder, a new or
 *                       deleted conversation, a uid collision: merge and
 *                       index again and re-check everything — but still
 *                       without re-reading or re-parsing any other file
 *
 * Deferring: with `deferMs` set, a declaration edit re-checks conversations
 * until that much time is spent and queues the rest (`pending`); the editor
 * drains the queue in idle time with runPending(budget). Until it is empty,
 * `currentDiagnostics` (and the index entries of the queued conversations)
 * may be stale; `diagnostics` settles the queue first, so it is always exact.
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

import { changedKeys, trackDeps } from './deps'
import { diag, type Diagnostic } from './diagnostics'
import { classifyPath, conversationAddress, conversationPathForLayout, shapeOfKind, stringsTarget, type FileKind } from './files'
import { formatFile, type FormatContext } from './format'
import { refreshConversationRefs, reindexConversation, reindexRules, type IndexDeps } from './indexes'
import { assembleProject, canonicalDiagnostic, mergeDeclarations, misplacedDiagnostic, readFile, schemaFormatContext, type ParsedFile } from './load'
import type { LoadedConversation, Project } from './model'
import { linesOf } from './sites'
import type { Declared } from './ty'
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
  /** conversations queued for re-checking in idle time (deferMs); counted in `revalidated` too */
  pending?: number
}

interface ConvChecks { content: Diagnostic[]; layout: Diagnostic[]; locale: Diagnostic[] }
/** The declaration keys (deps.ts) a conversation's checks read: content and flow, layout, locales. */
interface CheckDeps { content: Set<string>; layout: Set<string>; locale: Set<string> }

/** Declaration sections of a schema file and the merged map each fills (load.ts). */
const SECTIONS = [['enums', 'enums'], ['variables', 'variables'], ['functions', 'functions'], ['commands', 'commands'], ['check_models', 'checkModels'], ['types', 'types'], ['tags', 'tags']] as const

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
  private readonly checkDeps = new Map<string, CheckDeps>()
  private indexDeps: IndexDeps = { conversations: new Map(), rules: new Map() }
  /** conversations whose index part and checks are queued (deferMs), in order */
  private readonly queue = new Set<string>()
  private cache: Diagnostic[] | null = null
  /** counts declaration edits that changed something; indexedAt: the epoch each conversation's index part was made in */
  private declEpoch = 0
  private readonly indexedAt = new Map<string, number>()
  /** project.diagnostics must be made again from the files (see installLoadDiagnostics) */
  private loadStale = false
  /** full refreshes so far (setMany stops going file by file after one) */
  private rebuilds = 0
  project!: Project
  /**
   * When set, a declaration edit re-checks conversations for at most about this many milliseconds and
   * queues the rest for runPending(); null (the default) re-checks everything at once.
   */
  deferMs: number | null = null

  constructor(files: Readonly<Record<string, FileInput>>) {
    for (const path of Object.keys(files).sort()) this.read(path, files[path])
    this.rebuild()
  }

  /** Every diagnostic, in validateProject's order (re-checks whatever is still queued first). */
  get diagnostics(): Diagnostic[] {
    this.settle()
    return this.currentDiagnostics
  }

  /** The diagnostics as they stand, without running queued re-checks: stale for queued conversations while `pending` > 0. */
  get currentDiagnostics(): Diagnostic[] {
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

  /** How many conversations are queued for re-checking. */
  get pending(): number {
    return this.queue.size
  }

  /** Re-check queued conversations for about `budgetMs` (at least one); returns how many are still queued. */
  runPending(budgetMs: number): number {
    const t0 = now()
    for (const address of this.queue) {
      this.queue.delete(address)
      this.recheck(address)
      if (now() - t0 >= budgetMs) break
    }
    return this.queue.size
  }

  /** Run every queued re-check now. */
  settle(): void {
    if (this.queue.size) this.runPending(Infinity)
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
    const r = this.setOne(path, input)
    return this.drained(r, t0)
  }

  /** Run the queued re-checks as `deferMs` allows (all of them without it) and finish a report. */
  private drained(r: RefreshReport, t0: number): RefreshReport {
    if (this.deferMs === null) this.settle()
    else if (this.queue.size) this.runPending(this.deferMs)
    this.cache = null
    const out = { ...r, ms: now() - t0 }
    if (this.queue.size) out.pending = this.queue.size
    return out
  }

  /** set() without running the re-checks it queued. */
  private setOne(path: string, input: FileInput | null): RefreshReport {
    const t0 = now()
    const cls = classifyPath(path)
    if (!cls) return { scope: 'none', revalidated: [], ms: now() - t0 }
    const done = (scope: RefreshReport['scope'], revalidated: string[]): RefreshReport => {
      this.cache = null
      return { scope, revalidated, ms: now() - t0 }
    }
    if (!cls.misplaced && (cls.kind === 'schema' || cls.kind === 'entities' || cls.kind === 'rules') && input !== null && typeof input !== 'string' && this.docsOnly(path, cls.kind, input.value)) {
      return done('none', this.docEdit(path, input))
    }
    if (!cls.misplaced && (cls.kind === 'schema' || cls.kind === 'entities' || cls.kind === 'rules')) {
      const r = this.declEdit(path, input)
      return done('project', r ?? this.full(null, null))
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

  /**
   * Several files at once (a refactoring, undo of one): file by file when they are few, else every file
   * re-read and ONE full refresh — cheaper than hundreds of incremental ones (a rename touching 300 files).
   */
  setMany(changes: readonly { path: string; input: FileInput | null }[]): RefreshReport {
    const t0 = now()
    // file by file while that is cheaper than one full refresh (a rename touching most of the project is not)
    const fileByFile = changes.length <= 12 || (changes.length <= Math.max(12, this.project.conversations.length / 4) && changes.every(c => this.editsInPlace(c.path, c.input)))
    if (fileByFile) {
      // file by file, re-checks queued and run once at the end; a full refresh on the way reads the rest and stops
      const reports: RefreshReport[] = []
      // declarations first: the conversations re-read after them are then indexed against the new ones, once
      const isDecl = (p: string) => /^(schema|entities|rules)\//.test(p)
      const ordered = [...changes.filter(c => isDecl(c.path)), ...changes.filter(c => !isDecl(c.path))]
      for (const [i, c] of ordered.entries()) {
        const before = this.rebuilds
        const r = this.setOne(c.path, c.input)
        reports.push(r)
        if (this.rebuilds !== before && changes.length > 12) {
          for (const rest of ordered.slice(i + 1)) this.read(rest.path, rest.input)
          this.rebuild()
          return this.drained({ scope: 'project', revalidated: this.project.conversations.map(x => x.address), ms: 0 }, t0)
        }
      }
      const scopes: RefreshReport['scope'][] = ['none', 'layout', 'conversation', 'project']
      const scope = reports.reduce<RefreshReport['scope']>((s, r) => (scopes.indexOf(r.scope) > scopes.indexOf(s) ? r.scope : s), 'none')
      return this.drained({ scope, revalidated: [...new Set(reports.flatMap(r => r.revalidated))].sort(), ms: 0 }, t0)
    }
    for (const c of changes) this.read(c.path, c.input)
    this.rebuild()
    return this.drained({ scope: 'project', revalidated: this.project.conversations.map(c => c.address), ms: 0 }, t0)
  }

  /** Whether a change replaces an existing conversation, layout or declarations file in its folder (what a refactoring does). */
  private editsInPlace(path: string, input: FileInput | null): boolean {
    const cls = classifyPath(path)
    if (!cls || cls.misplaced || input === null || !this.parsed.has(path)) return false
    if (cls.kind === 'schema' || cls.kind === 'entities' || cls.kind === 'rules' || cls.kind === 'layout') return true
    if (cls.kind === 'strings') { const t = stringsTarget(path); return !!t && this.project.index.conversationByAddress.has(t.address) }
    return cls.kind === 'conversation' && this.project.index.conversationByAddress.get(conversationAddress(path))?.path === path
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
    this.rebuilds++
    const parsed = [...this.parsed.keys()].sort().map(p => this.parsed.get(p)!)
    this.ctx = schemaFormatContext(parsed)
    this.canonical.clear()
    for (const p of parsed) {
      const d = canonicalDiagnostic(p, this.ctx)
      if (d) this.canonical.set(p.file.path, d)
    }
    const before = this.readDiagnostics()
    const diagnostics = [...before]
    this.indexDeps = { conversations: new Map(), rules: new Map() }
    this.project = assembleProject(parsed, diagnostics, this.indexDeps)
    this.installLoadDiagnostics()
    this.assembled = diagnostics.slice(before.length)
    this.validateGlobal()
    this.orphanStrings = validateOrphanStrings(this.project)
    this.queue.clear()
    this.indexedAt.clear()
    this.declEpoch++
    if (this.deferMs === null) {
      this.checks.clear()
      this.checkDeps.clear()
      for (const conv of this.project.conversations) this.setChecks(conv)
    } else {
      // deferred: every conversation queued (its index part is fresh); until re-checked it shows its previous checks
      const live = new Set(this.project.conversations.map(c => c.address))
      for (const a of [...this.checks.keys()]) if (!live.has(a)) { this.checks.delete(a); this.checkDeps.delete(a) }
      for (const conv of this.project.conversations) {
        if (!this.checks.has(conv.address)) {
          this.checks.set(conv.address, { content: [], layout: [], locale: [] })
          this.checkDeps.set(conv.address, { content: new Set(), layout: new Set(), locale: new Set() })
        }
        this.indexedAt.set(conv.address, this.declEpoch)
        this.queue.add(conv.address)
      }
    }
    this.cache = null
  }

  private validateGlobal(): void {
    const p = this.project
    this.global = [...validateSchema(p), ...validateRules(p)]
    for (const d of p.index.duplicates) {
      this.global.push(diag('uid.duplicate', `uid ${d.uid} is already used in ${d.first.file} at ${d.first.path}`, { file: d.again.file, path: d.again.path, uid: d.uid }))
    }
  }

  /** Run every check of a conversation, recording the declarations each part reads. */
  private setChecks(conv: LoadedConversation): void {
    const deps: CheckDeps = { content: new Set(), layout: new Set(), locale: new Set() }
    this.checks.set(conv.address, {
      content: trackDeps(deps.content, () => [...validateConversation(this.project, conv), ...validateFlow(conv)]),
      layout: trackDeps(deps.layout, () => validateLayout(this.project, conv)),
      locale: trackDeps(deps.locale, () => validateLocales(this.project, conv)),
    })
    this.checkDeps.set(conv.address, deps)
    this.queue.delete(conv.address)
  }

  private setLayoutChecks(conv: LoadedConversation): void {
    const deps = this.checkDeps.get(conv.address)!
    deps.layout = new Set()
    this.checks.get(conv.address)!.layout = trackDeps(deps.layout, () => validateLayout(this.project, conv))
  }

  private setLocaleChecks(conv: LoadedConversation): void {
    const deps = this.checkDeps.get(conv.address)!
    deps.locale = new Set()
    this.checks.get(conv.address)!.locale = trackDeps(deps.locale, () => validateLocales(this.project, conv))
  }

  /** A queued conversation: its index part again (declarations may resolve differently now) and every check. */
  private recheck(address: string): void {
    const conv = this.project.index.conversationByAddress.get(address)
    if (!conv) return
    // its index part is redone unless it was made since the last declaration change (a batch re-read it)
    if (this.indexedAt.get(address) !== this.declEpoch) refreshConversationRefs(this.project, conv, this.indexDeps)
    this.indexedAt.set(address, this.declEpoch)
    this.setChecks(conv)
    this.cache = null
  }

  /** Whether any declaration key a conversation's index part or checks read is in `keys`. */
  private reads(address: string, keys: ReadonlySet<string>): boolean {
    const sets = [this.indexDeps.conversations.get(address), ...Object.values(this.checkDeps.get(address) ?? {})]
    for (const k of keys) for (const set of sets) if (set?.has(k)) return true
    return false
  }

  // ───────────────────────── incremental refresh ─────────────────────────

  /** The load diagnostics changed: made again when next read (a batch of edits sorts the paths once, not per file). */
  private replaceLoadDiagnostics(): void {
    this.loadStale = true
  }

  /** Make project.diagnostics a getter over the workspace's load diagnostics, made again only when stale. */
  private installLoadDiagnostics(): void {
    let value = this.project.diagnostics
    this.loadStale = false
    Object.defineProperty(this.project, 'diagnostics', {
      configurable: true, enumerable: true,
      get: () => {
        if (this.loadStale) { value = this.loadDiagnostics(); this.loadStale = false }
        return value
      },
    })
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
    if (!reindexConversation(this.project, conv, before, this.indexDeps)) return this.full(null, null)
    this.indexedAt.set(conv.address, this.declEpoch)
    this.setLayoutChecks(conv)
    return [conv.address]
  }

  /** Whether a declarations file changed only in its docs and notes (nothing any check, index or build reads). */
  private docsOnly(path: string, kind: FileKind, next: unknown): boolean {
    const p = this.parsed.get(path)
    if (!p || p.value === undefined || p.diagnostics.length || p.file.raw === undefined) return false
    return withoutDocs(kind, p.file.raw) === withoutDocs(kind, next)
  }

  /**
   * A docs-only edit of a schema, entities or rules file (typing a doc string): re-read the file and
   * put its declarations in place in the merged project — no conversation is re-checked, the index is
   * untouched; only the project-wide declaration checks run again (cheap).
   */
  private docEdit(path: string, input: { value: unknown }): string[] {
    this.read(path, input)
    const p = this.parsed.get(path)!
    ;(this.project.files as Map<string, ParsedFile['file']>).set(path, p.file)
    const merged = (section: string): Map<string, { decl: unknown; file: string; path: string }> | undefined => {
      const key = section === 'check_models' ? 'checkModels' : section
      return (this.project.schema as unknown as Record<string, Map<string, { decl: unknown; file: string; path: string }>>)[key]
    }
    const v = p.value as Record<string, unknown>
    if (p.file.kind === 'entities') {
      for (const [id, decl] of Object.entries((v.entities ?? {}) as Record<string, unknown>)) {
        const d = this.project.entities.entries.get(id)
        if (d && d.file === path) (this.project.entities.entries as Map<string, typeof d>).set(id, { ...d, decl: decl as typeof d.decl })
      }
    } else {
      for (const [section, map] of Object.entries(v)) {
        if (!map || typeof map !== 'object' || Array.isArray(map)) continue
        const m = merged(section)
        if (!m) continue
        for (const [name, decl] of Object.entries(map as Record<string, unknown>)) {
          const d = m.get(name)
          if (d && d.file === path) m.set(name, { ...d, decl })
        }
      }
    }
    this.replaceLoadDiagnostics()
    this.validateGlobal()
    return []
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
    this.setLocaleChecks(conv)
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
    if (!reindexConversation(this.project, conv, before, this.indexDeps)) return null
    this.indexedAt.set(conv.address, this.declEpoch)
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
    for (const address of affected) this.queue.add(address)
    return [...affected].sort()
  }

  /**
   * A schema, entities or rules file changed (or came or went) beyond its docs: merge the declarations
   * again, find the keys that changed, and re-index and re-check only what read them. null when only a
   * full refresh will do (nothing here needs one today; kept for safety).
   */
  private declEdit(path: string, input: FileInput | null): string[] | null {
    const old = this.parsed.get(path)
    const oldSchema = this.project.schema, oldEntities = this.project.entities
    const oldPlayer = oldEntities.player
    const oldCtx = this.ctx
    this.read(path, input)
    const p = this.parsed.get(path)
    const files = this.project.files as Map<string, ParsedFile['file']>
    if (p) files.set(path, p.file)
    else files.delete(path)
    const parsed = [...this.parsed.keys()].sort().map(k => this.parsed.get(k)!)

    // the canonical form follows command argument and model outcome order: re-check the files naming a changed one
    if (old?.file.kind === 'schema' || p?.file.kind === 'schema') {
      this.ctx = schemaFormatContext(parsed)
      const names = (v: unknown, section: string) => Object.keys(((v as Record<string, unknown> | undefined)?.[section] ?? {}) as object)
      const raws = [old?.file.raw, p?.file.raw]
      const moved = [
        ...raws.flatMap(r => names(r, 'commands')).filter(n => JSON.stringify(oldCtx.commandArgs(n)) !== JSON.stringify(this.ctx.commandArgs(n))),
        ...raws.flatMap(r => names(r, 'check_models')).filter(n => JSON.stringify(oldCtx.modelOutcomes(n)) !== JSON.stringify(this.ctx.modelOutcomes(n))),
      ]
      if (moved.length) {
        for (const q of parsed) {
          if (q.file.fromValue || q.file.raw === undefined || !moved.some(n => q.file.text.includes(`"${n}"`))) continue
          const d = canonicalDiagnostic(q, this.ctx)
          if (d) this.canonical.set(q.file.path, d)
          else this.canonical.delete(q.file.path)
        }
      }
    }
    const d = p && canonicalDiagnostic(p, this.ctx)
    if (d) this.canonical.set(path, d)

    // merge again; the load diagnostics keep their order (missing project, duplicates, orphan layouts)
    const merging: Diagnostic[] = []
    const { schema, entities } = mergeDeclarations(parsed, merging)
    this.assembled = [...this.assembled.filter(x => x.code === 'file.missing_project'), ...merging, ...this.assembled.filter(x => x.code === 'file.orphan_layout')]
    const project = this.project as { schema: Project['schema']; entities: Project['entities'] }
    project.schema = schema
    project.entities = entities
    this.replaceLoadDiagnostics()

    // which declaration keys changed: the names this file declares, before and after
    const keys = new Set<string>()
    const declared = (v: unknown, section: string): string[] => Object.keys(((v as Record<string, unknown> | undefined)?.[section] ?? {}) as object)
    const values = [old?.value, p?.value]
    const kind = (p ?? old)!.file.kind
    if (kind === 'entities') {
      changedKeys('entities', oldEntities.entries, entities.entries, values.flatMap(v => declared(v, 'entities')), keys)
      if (oldPlayer !== entities.player) keys.add('entities:#player')
    } else if (kind === 'rules') {
      changedKeys('rules', oldSchema.rules, schema.rules, values.flatMap(v => declared(v, 'rules')), keys)
    } else {
      for (const [section, key] of SECTIONS) {
        changedKeys(key, oldSchema[key] as ReadonlyMap<string, Declared<unknown>>, schema[key] as ReadonlyMap<string, Declared<unknown>>, values.flatMap(v => declared(v, section)), keys)
      }
    }

    // rules and the project-wide checks always; then whoever read a changed key
    reindexRules(this.project, this.indexDeps)
    this.validateGlobal()
    if (!keys.size) return []
    this.declEpoch++
    const affected = this.project.conversations.map(c => c.address).filter(a => this.reads(a, keys))
    for (const a of affected) this.queue.add(a)
    return affected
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

/**
 * A declarations file without its docs and notes, as one comparable string: what a docs-only edit leaves
 * unchanged. Only the members that are documentation by their position are dropped (a declaration's
 * `doc`, an argument's or param's `doc`, an entity's `note`), never a user-named key or a value.
 */
function withoutDocs(kind: FileKind, value: unknown): string {
  const strip = (o: unknown, member: string): unknown => {
    if (!o || typeof o !== 'object' || Array.isArray(o)) return o
    const { [member]: _drop, ...rest } = o as Record<string, unknown>
    return rest
  }
  const mapValues = (m: unknown, f: (v: unknown) => unknown) => (m && typeof m === 'object' && !Array.isArray(m) ? Object.fromEntries(Object.entries(m).map(([k, v]) => [k, f(v)])) : m)
  const args = (d: unknown, member: string) => {
    const o = strip(d, 'doc') as Record<string, unknown>
    return o && Array.isArray(o[member]) ? { ...o, [member]: (o[member] as unknown[]).map(a => strip(a, 'doc')) } : o
  }
  const v = value as Record<string, unknown>
  if (!v || typeof v !== 'object') return JSON.stringify(v)
  if (kind === 'entities') return JSON.stringify({ ...v, entities: mapValues(v.entities, e => strip(e, 'note')) })
  if (kind === 'rules') return JSON.stringify({ ...v, rules: mapValues(v.rules, r => args(r, 'params')) })
  return JSON.stringify({
    ...v,
    enums: mapValues(v.enums, d => strip(d, 'doc')),
    variables: mapValues(v.variables, d => strip(d, 'doc')),
    functions: mapValues(v.functions, d => args(d, 'args')),
    commands: mapValues(v.commands, d => args(d, 'args')),
    check_models: mapValues(v.check_models, d => strip(d, 'doc')),
    types: mapValues(v.types, d => { const t = strip(d, 'doc') as Record<string, unknown>; return t && { ...t, variables: mapValues(t.variables, x => strip(x, 'doc')) } }),
  })
}
