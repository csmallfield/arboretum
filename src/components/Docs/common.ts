/*
 * components/Docs/common.ts — what every centre document shares (the
 * components are in parts.tsx and re-exported here): field-level
 * diagnostics, usages (find usages, each a link), the file a new
 * declaration goes into (always chosen explicitly), deleting with the
 * usages shown first, and running an edit with its report as a toast.
 * Everything reads `.file` values and the library's project; nothing keeps
 * workspace objects.
 */

import { useEffect, useMemo, useState } from 'react'
import { findUsages, parseTypeName, type Diagnostic, type Place, type Project, type UsageTarget } from '@/bdf4'
import type { EditResult } from '@/editor/doc/edits'
import type { ProjectDoc } from '@/editor/doc/ProjectDoc'
import { declFileName, filesOf, newFile, type DeclFileKind } from '@/editor/doc/declEdits'
import { useDiagnosticIndex, useDoc } from '@/hooks/useProject'
import { ask, confirmDialog } from '@/store/dialogStore'
import { useProjectStore } from '@/store/projectStore'
import { toast } from '@/store/toastStore'
import { useViewStore, type DocKind } from '@/store/viewStore'
import styles from './Docs.module.css'

export { styles }

/** The open doc (throws away nothing: components re-render on every revision). */
export const docNow = () => useProjectStore.getState().doc!

/** Run an edit: a refusal or a report becomes a toast (with Undo when something changed). */
export function run(r: EditResult, done?: string): boolean {
  if (!r.ok) { toast.warning(r.message ?? 'Refused', r.report); return false }
  if (r.report?.length || done) toast.action(done ?? 'Done', { label: 'Undo', run: () => useProjectStore.getState().undo() }, r.report?.length ? r.report : undefined)
  return true
}

export interface ListItem { key: string; label: string; meta?: string; group?: string; severity?: 'error' | 'warning' }

/** Every type a declaration may have: bool, int, float, string, the enums and ref:<EntityType>. */
export function typeOptions(project: Project, refs = true): string[] {
  return ['bool', 'int', 'float', 'string', ...[...project.schema.enums.keys()].sort(), ...(refs ? [...project.schema.types.keys()].sort().map(t => `ref:${t}`) : [])]
}

/** The diagnostics of a file under a member path (a declaration's problems, shown on it). */
export function useDiagnosticsUnder(file: string | undefined, path: string): Diagnostic[] {
  const diag = useDiagnosticIndex()
  return useMemo(() => (file ? (diag?.index.byFile.get(file) ?? []).filter(d => d.path !== undefined && (d.path === path || d.path.startsWith(`${path}.`) || d.path.startsWith(`${path}[`))) : []), [diag, file, path])
}

/** Severity of a declaration's worst problem (for the list's dot). */
export function severityUnder(diags: readonly Diagnostic[] | undefined, path: string): 'error' | 'warning' | undefined {
  let worst: 'error' | 'warning' | undefined
  for (const d of diags ?? []) {
    if (d.path === undefined || !(d.path === path || d.path.startsWith(`${path}.`) || d.path.startsWith(`${path}[`))) continue
    if (d.severity === 'error') return 'error'
    if (d.severity === 'warning') worst = 'warning'
  }
  return worst
}

const SECTION_DOC: Record<string, DocKind> = { variables: 'variables', enums: 'enums', functions: 'functions', commands: 'commands', check_models: 'checkModels', types: 'types', tags: 'tags' }

/** Go to a usage: a conversation's node (or scenario), a rule, a declaration in its document. */
export function goToPlace(p: Place): void {
  const view = useViewStore.getState()
  if (p.conversation) { view.open(p.conversation, p.uid?.startsWith('n_') ? p.uid : undefined); return }
  if (p.rule) { view.openDoc('rules', p.rule); return }
  const m = /^([a-z_]+)(?:\["([^"]+)"\]|\.([A-Za-z_][\w]*))?/.exec(p.path)
  const key = m?.[2] ?? m?.[3]
  if (p.file.startsWith('entities/')) view.openDoc('entities', key)
  else if (m && SECTION_DOC[m[1]]) view.openDoc(SECTION_DOC[m[1]], key)
}

/** Where a usage is, as the author reads it. */
export const placeLabel = (p: Place) => p.conversation ?? (p.rule ? `rule ${p.rule}` : p.file)

/**
 * The usages of a declaration, as of the current revision once found. Finding them walks every file that
 * may name it (60–100 ms at 2,000 conversations), so it never runs while rendering, nor in one piece: it
 * runs once per revision and target in idle-time slices of a few milliseconds (the files handed to the
 * library's findUsages a few conversations at a time — each with its layout and translations — then the
 * declaration files), shared by every component asking. Until done, the previous revision's list is
 * returned (`pending` says so).
 */
export function useUsagesState(target: UsageTarget | null): { list: Place[]; pending: boolean } {
  const doc = useDoc()
  const rev = doc?.revision ?? -1
  const key = target ? JSON.stringify(target) : ''
  const [, bump] = useState(0)
  const entry = doc && target ? usageCache(doc).get(key) : undefined
  const fresh = entry?.rev === rev
  useEffect(() => {
    if (!doc || !target || fresh) return
    const cache = usageCache(doc)
    const e = cache.get(key) ?? { rev: -1, list: [], waiting: new Set<() => void>() }
    cache.set(key, e)
    const done = () => bump(n => n + 1)
    e.waiting.add(done)
    if (e.waiting.size === 1) findInSlices(doc, target, list => {
      e.list = list
      e.rev = doc.revision
      const waiting = [...e.waiting]
      e.waiting.clear()
      for (const f of waiting) f()
    })
    return () => { e.waiting.delete(done) }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `rev` and `key` identify the target and the doc state
  }, [doc, rev, key, fresh])
  return { list: entry?.list ?? [], pending: !fresh }
}

/** The usages of a declaration (see useUsagesState; the previous revision's until found). */
export function useUsages(target: UsageTarget | null): Place[] {
  return useUsagesState(target).list
}

interface UsageEntry { rev: number; list: Place[]; waiting: Set<() => void> }
const usageCaches = new WeakMap<object, Map<string, UsageEntry>>()
function usageCache(doc: object): Map<string, UsageEntry> {
  let m = usageCaches.get(doc)
  if (!m) usageCaches.set(doc, (m = new Map()))
  return m
}
const runWhenIdle = (f: (d?: IdleDeadline) => void) => { if (typeof requestIdleCallback === 'function') requestIdleCallback(f, { timeout: 300 }); else setTimeout(f, 0) }

/** findUsages over the doc's files in idle slices (groups: each conversation with its layout and strings, then the rest), then `done` with the places in file order. */
function findInSlices(doc: ProjectDoc, target: UsageTarget, done: (list: Place[]) => void): void {
  const files = filesOf(doc)
  const rev = doc.revision
  const groups = new Map<string, string[]>()
  for (const p of Object.keys(files)) {
    const m = /^(?:dialogue\/(.+)\.(?:conv|layout)\.json|locales\/[^/]+\/(.+)\.strings\.json)$/.exec(p)
    const g = m ? (m[1] ?? m[2]) : ''
    const list = groups.get(g)
    if (list) list.push(p)
    else groups.set(g, [p])
  }
  const queue = [...groups.keys()]
  const out: Place[] = []
  const step = (deadline?: IdleDeadline) => {
    if (doc.revision !== rev) { findInSlices(doc, target, done); return }   // changed meanwhile: start over on the new files
    const t0 = performance.now()
    while (queue.length && performance.now() - t0 < Math.min(8, deadline && !deadline.didTimeout ? Math.max(2, deadline.timeRemaining()) : 8)) {
      const part: Record<string, unknown> = {}
      for (const p of groups.get(queue.shift()!)!) part[p] = files[p]
      out.push(...findUsages(doc.project, part, target))
    }
    if (queue.length) runWhenIdle(step)
    else done(out.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0)))
  }
  runWhenIdle(step)
}

/** Ask which file a new declaration goes into: an existing one, or a new file named here. Returns its path. */
export async function chooseFile(kind: DeclFileKind, title: string, extra: { key: string; label: string; value?: string; options?: string[]; validate?: (v: string) => string | null }[] = []): Promise<{ path: string; values: Record<string, string> } | null> {
  const doc = docNow()
  const existing = doc.paths().filter(p => p.startsWith(`${kind === 'schema' ? 'schema' : kind}/`) && p.endsWith(`.${kind}.json`))
  const NEW = '+ a new file…'
  const r = await ask({
    title, confirm: 'Add', testId: 'decl-dialog',
    fields: [
      ...extra,
      { key: 'file', label: 'in file', options: [...existing.map(p => ({ value: p, label: declFileName(kind, p) })), { value: NEW, label: NEW }], value: existing[0] ?? NEW },
      { key: 'newFile', label: 'new file name (when adding a new file)', placeholder: 'e.g. quests', validate: (v, all) => (all.file === NEW && !/^[A-Za-z0-9_][A-Za-z0-9_-]*(\/[A-Za-z0-9_][A-Za-z0-9_-]*)*$/.test(v) ? 'letters, digits, _ and -' : null) },
    ],
  })
  if (!r) return null
  if (r.file !== NEW) return { path: r.file, values: r }
  const f = newFile(doc, kind, r.newFile)
  if (!f.ok || !f.path) { toast.warning(f.message ?? 'Could not create the file'); return null }
  return { path: f.path, values: r }
}

/** Delete after showing the usages it would leave dangling. */
export async function deleteWithUsages(what: string, usages: readonly Place[], remove: () => EditResult): Promise<boolean> {
  const ok = await confirmDialog({
    title: `Delete ${what}?`, danger: true, confirm: 'Delete',
    message: usages.length ? `${what} is used in ${usages.length} place${usages.length === 1 ? '' : 's'}; they will be reported as problems until fixed.` : `${what} is not used anywhere.`,
    details: usages.map(u => `${placeLabel(u)}  ${u.path}`),
  })
  return ok && run(remove(), `Deleted ${what}`)
}

/** A name the author may type, as a check for the dialog. */
export const nameCheck = (re: RegExp, taken: (v: string) => boolean) => (v: string) => (!re.test(v) ? 'letters, digits and _ (not starting with a digit)' : taken(v) ? 'already declared' : null)
export const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/
export const DOTTED = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/

/** Is a type name valid in this project? (for messages) */
export const knownType = (project: Project, t: string) => parseTypeName(t, project.schema) !== null

export { DocShell, Row, Sect, TypeSelect, Diagnostics, Usages } from './parts'
