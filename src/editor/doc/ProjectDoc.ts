/*
 * editor/doc/ProjectDoc.ts — the open project: its files as parsed objects,
 * the one way to change them, undo/redo, and dirty tracking.
 *
 * The source of truth is the set of project files as parsed JSON — exactly
 * the shapes src/bdf4/types.ts describes — not an editor-specific model.
 * Everything else (the loaded Project, its index, diagnostics, the pack
 * Playtest builds) is derived from them by the library's Workspace, which
 * refreshes only what a change can affect (bdf4/workspace.ts).
 *
 *   apply(changes, label)   THE way to change the project: a list of
 *                           { path, value } (null deletes the file). It
 *                           records one undo step, marks the files dirty and
 *                           refreshes derived data. Values are never mutated
 *                           in place: an edit builds new objects (ops.ts), so
 *                           undo can put the very previous objects back.
 *                           `{ coalesce: key }` folds rapid edits of one field
 *                           (typing) into the previous step when it carries
 *                           the same key and is recent: one undo step per
 *                           burst of typing, not per keystroke.
 *   undo() / redo()         replay a step's before / after values
 *   isDirty(path)           the file differs from what was last loaded or
 *                           saved — by identity, so undoing back to the saved
 *                           object makes it clean again
 *   markSaved(paths)        after a save wrote them
 *   trial(changes)          the diagnostics a change would produce, applied
 *                           to the workspace and taken back (nothing else moves)
 *   deferChecks(ms)         a declaration edit whose re-check is larger than
 *                           that re-checks the rest later: `pendingChecks`
 *                           counts what is queued, runPendingChecks(budget)
 *                           drains it in slices (the store does, in idle
 *                           time), settleChecks() at once. Until then
 *                           `diagnostics` may be stale for the queued
 *                           conversations (the status line says "checking…");
 *                           Playtest and Save settle first.
 *
 * Files that do not parse as JSON stay as text (they cannot be edited here;
 * the Problems panel says why) and are passed to the workspace as text.
 * Listeners are told after every change; `revision` counts changes so
 * derived views (Playtest's stale flag) can tell whether they are current.
 */

import { Workspace, type Diagnostic, type FileInput, type Project, type RefreshReport } from '@/bdf4'

export interface FileChange {
  path: string
  /** the new parsed value; null deletes the file */
  value: unknown | null
}

interface StepChange { path: string; before: unknown | null; after: unknown | null }

export interface HistoryStep {
  label: string
  changes: StepChange[]
  /** the coalescing key of the field the step edited, and when it was last extended */
  coalesce?: string
  at?: number
}

export interface ApplyOptions {
  /** fold into the previous step when it has this key and is younger than COALESCE_MS */
  coalesce?: string
}

/** How long after the last keystroke a step can still absorb the next one. */
export const COALESCE_MS = 1200

export interface ApplyResult {
  reports: RefreshReport[]
  /** total refresh time, ms */
  ms: number
}

/** A missing entry in the value maps means "no such file" (or one that does not parse). */
const NONE = null

export class ProjectDoc {
  readonly workspace: Workspace
  /** current parsed value per path (files that parse) */
  private readonly current = new Map<string, unknown>()
  /** what was last loaded or saved, per path (identity is what dirty compares) */
  private readonly base = new Map<string, unknown>()
  /** files that do not parse: their text, kept as read */
  private readonly unreadable = new Map<string, string>()
  /** the text last read from or written to disk, per path (what a working copy restores from) */
  private readonly baseText = new Map<string, string>()
  private readonly undoStack: HistoryStep[] = []
  private readonly redoStack: HistoryStep[] = []
  private readonly listeners = new Set<() => void>()
  private readonly checkListeners = new Set<() => void>()
  /** counts changes (apply, undo, redo, markSaved) */
  revision = 0
  /** the refresh report of the last change (for the status line and the performance test) */
  lastRefresh: ApplyResult | null = null

  /** Open a project from its files' texts, as read from disk. */
  static fromTexts(texts: Readonly<Record<string, string>>): ProjectDoc {
    return new ProjectDoc(texts, null)
  }

  /**
   * Restore a project from a working copy: `base` is the saved state (texts as read from disk),
   * `values` the current parsed objects (null: deleted since).
   */
  static fromWorkingCopy(base: Readonly<Record<string, string>>, values: Readonly<Record<string, unknown | null>>): ProjectDoc {
    return new ProjectDoc(base, values)
  }

  private constructor(texts: Readonly<Record<string, string>>, values: Readonly<Record<string, unknown | null>> | null) {
    const inputs: Record<string, FileInput> = {}
    for (const [path, text] of Object.entries(texts)) {
      let v: unknown
      try { v = JSON.parse(text) } catch { v = undefined }
      if (v === undefined) this.unreadable.set(path, text)
      else this.base.set(path, v)
      this.baseText.set(path, text)
      inputs[path] = text
    }
    for (const [path, v] of this.base) this.current.set(path, v)
    if (values) {
      for (const [path, v] of Object.entries(values)) {
        if (v === null) { this.current.delete(path); this.unreadable.delete(path); delete inputs[path] }
        else { this.current.set(path, v); this.unreadable.delete(path); inputs[path] = { value: v } }
      }
    }
    this.workspace = new Workspace(inputs)
  }

  get project(): Project {
    return this.workspace.project
  }

  /** The diagnostics as they stand: exact unless checks are pending (deferChecks), then stale for the queued conversations. */
  get diagnostics(): Diagnostic[] {
    return this.workspace.currentDiagnostics
  }

  /** Re-check large declaration edits beyond `ms` later (null: always at once, the default). */
  deferChecks(ms: number | null): void {
    this.workspace.deferMs = ms
  }

  /** Conversations still to re-check after a deferred declaration edit. */
  get pendingChecks(): number {
    return this.workspace.pending
  }

  /** Re-check queued conversations for about `budgetMs`; returns how many remain. */
  runPendingChecks(budgetMs: number): number {
    return this.workspace.runPending(budgetMs)
  }

  /** Run every queued re-check now (before Playtest, Save, anything that must not see stale diagnostics). */
  settleChecks(): void {
    this.workspace.settle()
  }

  /** The current parsed value of a file, or undefined (no such file, or it does not parse). */
  value<T = unknown>(path: string): T | undefined {
    return this.current.get(path) as T | undefined
  }

  has(path: string): boolean {
    return this.current.has(path) || this.unreadable.has(path)
  }

  /** Every path the project holds now (parsed or not), sorted. */
  paths(): string[] {
    return [...new Set([...this.current.keys(), ...this.unreadable.keys()])].sort()
  }

  /** The text a save writes: canonical for parsed files, as read for unreadable ones. */
  textOf(path: string): string | undefined {
    if (this.unreadable.has(path)) return this.unreadable.get(path)
    return this.current.has(path) ? this.workspace.textOf(path) : undefined
  }

  // ───────────────────────── changing ─────────────────────────

  /** The one way to change the project (see the header). Changes equal to the current value are ignored. */
  apply(changes: readonly FileChange[], label: string, opts: ApplyOptions = {}): ApplyResult | null {
    const step: StepChange[] = []
    for (const c of changes) {
      const before = this.current.has(c.path) ? this.current.get(c.path) : NONE
      if (before === c.value) continue
      step.push({ path: c.path, before, after: c.value })
    }
    if (step.length === 0) return null
    const r = this.write(step.map(s => ({ path: s.path, value: s.after })))
    const last = this.undoStack[this.undoStack.length - 1]
    const t = Date.now()
    if (opts.coalesce !== undefined && last?.coalesce === opts.coalesce && this.redoStack.length === 0 && t - (last.at ?? 0) < COALESCE_MS) {
      for (const s of step) {
        const prev = last.changes.find(x => x.path === s.path)
        if (prev) prev.after = s.after
        else last.changes.push(s)
      }
      last.at = t
    } else {
      this.undoStack.push({ label, changes: step, ...(opts.coalesce !== undefined ? { coalesce: opts.coalesce, at: t } : {}) })
    }
    this.redoStack.length = 0
    return r
  }

  /** Run several applies as ONE undo step (a gesture that edits in parts: delete nodes, scenarios and notes at once). */
  batch<T>(label: string, fn: () => T): T {
    const start = this.undoStack.length
    const result = fn()
    const steps = this.undoStack.splice(start)
    if (steps.length) {
      const changes: StepChange[] = []
      for (const s of steps) {
        for (const c of s.changes) {
          const prev = changes.find(x => x.path === c.path)
          if (prev) prev.after = c.after
          else changes.push({ ...c })
        }
      }
      this.undoStack.push({ label, changes })
    }
    return result
  }

  /** Close the current coalescing burst: the next edit starts a new undo step (a field lost focus). */
  breakCoalescing(): void {
    const last = this.undoStack[this.undoStack.length - 1]
    if (last) delete last.coalesce
  }

  get canUndo(): boolean { return this.undoStack.length > 0 }
  get canRedo(): boolean { return this.redoStack.length > 0 }
  get undoLabel(): string | undefined { return this.undoStack[this.undoStack.length - 1]?.label }
  get redoLabel(): string | undefined { return this.redoStack[this.redoStack.length - 1]?.label }

  undo(): HistoryStep | null {
    const step = this.undoStack.pop()
    if (!step) return null
    this.write(step.changes.map(c => ({ path: c.path, value: c.before })))
    this.redoStack.push(step)
    return step
  }

  redo(): HistoryStep | null {
    const step = this.redoStack.pop()
    if (!step) return null
    this.write(step.changes.map(c => ({ path: c.path, value: c.after })))
    this.undoStack.push(step)
    return step
  }

  private write(changes: readonly FileChange[]): ApplyResult {
    for (const c of changes) {
      this.unreadable.delete(c.path)
      if (c.value === null) this.current.delete(c.path)
      else this.current.set(c.path, c.value)
    }
    const r = this.workspace.setMany(changes.map(c => ({ path: c.path, input: c.value === null ? null : { value: c.value } })))
    const reports: RefreshReport[] = [r]
    const ms = r.ms
    this.lastRefresh = { reports, ms }
    this.changed()
    return this.lastRefresh
  }

  /**
   * The diagnostics the project would have after `changes`, changing nothing: the workspace is set to
   * the changes, read, and set back (no undo step, no listeners). What a type change would break,
   * shown before it is applied.
   */
  trial(changes: readonly FileChange[]): Diagnostic[] {
    const before = changes.map(c => ({ path: c.path, input: this.unreadable.has(c.path) ? this.unreadable.get(c.path)! : this.current.has(c.path) ? { value: this.current.get(c.path) } : null }))
    // forward at once (the trial reads exact diagnostics); back deferred like any edit: the conversations
    // it re-checked are queued again and drained in idle time
    const defer = this.workspace.deferMs
    this.workspace.deferMs = null
    let out: Diagnostic[]
    try {
      for (const c of changes) this.workspace.set(c.path, c.value === null ? null : { value: c.value })
      out = [...this.workspace.diagnostics]
    } finally {
      this.workspace.deferMs = defer
    }
    for (const b of before.reverse()) this.workspace.set(b.path, b.input)
    if (this.workspace.pending) for (const fn of this.checkListeners) fn()
    return out
  }

  /** Be told when checks were queued without a change (a trial taken back): the store drains them. */
  subscribeChecks(fn: () => void): () => void {
    this.checkListeners.add(fn)
    return () => this.checkListeners.delete(fn)
  }

  // ───────────────────────── dirty state ─────────────────────────

  isDirty(path: string): boolean {
    if (this.unreadable.has(path)) return false
    return (this.current.has(path) ? this.current.get(path) : NONE) !== (this.base.has(path) ? this.base.get(path) : NONE)
  }

  /** Every path whose current state differs from the saved one: changed, new, or deleted (sorted). */
  dirtyPaths(): string[] {
    return [...new Set([...this.current.keys(), ...this.base.keys()])].filter(p => this.isDirty(p)).sort()
  }

  get dirty(): boolean {
    for (const p of new Set([...this.current.keys(), ...this.base.keys()])) if (this.isDirty(p)) return true
    return false
  }

  /** After a save wrote these paths (or removed them): their current state is the saved one. */
  markSaved(paths: readonly string[]): void {
    for (const p of paths) {
      if (this.current.has(p)) { this.base.set(p, this.current.get(p)); this.baseText.set(p, this.textOf(p)!) }
      else { this.base.delete(p); this.baseText.delete(p) }
    }
    this.changed()
  }

  /** The working copy: the saved texts (as read) and the current values of dirty files (null: deleted). */
  workingCopy(): { base: Record<string, string>; values: Record<string, unknown | null> } {
    const base = Object.fromEntries(this.baseText)
    const values: Record<string, unknown | null> = {}
    for (const p of this.dirtyPaths()) values[p] = this.current.has(p) ? this.current.get(p) : null
    return { base, values }
  }

  // ───────────────────────── listening ─────────────────────────

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  private changed(): void {
    this.revision++
    for (const fn of this.listeners) fn()
  }
}
