/*
 * store/projectStore.ts — the open project for React: the ProjectDoc, where
 * it came from, and opening / saving / reverting it.
 *
 * Every change still goes through ProjectDoc.apply (one function, one undo
 * step, dirty marks, incremental refresh); this store re-exposes it, bumps
 * `revision` so components re-render, and autosaves the working copy to
 * IndexedDB (debounced) so a reload loses nothing.
 *
 * Files changed on disk behind the editor's back (git, another editor) are
 * noticed: Save compares each file's stamp with when it was read and asks
 * before overwriting; on window focus, files changed on disk that are clean
 * here are reloaded (one undo step), and dirty ones are reported.
 * flushWorkingCopy() saves the working copy at once (on pagehide and when
 * the tab is hidden), so a reload right after an edit loses nothing.
 *
 * Re-checks: the doc re-checks at most CHECK_NOW_MS of a declaration edit at
 * once (ProjectDoc.deferChecks); the rest runs here in idle time, in slices
 * of a few milliseconds, with `checking` set meanwhile (the status line says
 * "checking…", problem counts show as stale) and `checkRevision` bumped when
 * it is done. settleChecks() runs it all at once (Playtest, Save).
 *
 * Sources (persistence/session.ts):
 *   example   Wayside, embedded at build time — the first launch
 *   folder    a directory opened with the File System Access API; Save
 *             writes the dirty files back, canonically. Its handle is
 *             remembered so the folder can be reopened after a reload
 *   browser   a working copy only (browsers without the API)
 */

import { flushPendingEdits } from '@/lib/pendingEdits'
import { create } from 'zustand'
import type { Diagnostic } from '@/bdf4'
import { ProjectDoc, type FileChange } from '@/editor/doc/ProjectDoc'
import type { ProjectDirectory } from '@/editor/persistence/directory'
import { EXAMPLE_NAME, exampleFiles } from '@/editor/persistence/example'
import { canOpenFolders, ensurePermission, handleDirectory, pickDirectory } from '@/editor/persistence/fsAccess'
import { idbAvailable, idbDelete, idbGet, idbSet } from '@/editor/persistence/idb'
import { DiskStamps, mapKeyValue, readProject, saveProject, WorkingCopyStore, type KeyValue, type ProjectSource } from '@/editor/persistence/session'
import { revertAction } from '@/editor/persistence/revert'
import { templateFiles, type Template } from '@/editor/persistence/templates'
import { confirmDialog } from './dialogStore'
import { toast } from './toastStore'

const kv: KeyValue = idbAvailable() ? { get: idbGet, set: idbSet, del: idbDelete } : mapKeyValue()
const workingCopies = new WorkingCopyStore(kv)
const stamps = new DiskStamps()

interface ProjectState {
  doc: ProjectDoc | null
  /** bumped on every change of the doc (components select it to re-render) */
  revision: number
  /** bumped when deferred re-checks finish (diagnostics changed without an edit) */
  checkRevision: number
  /** re-checks of a declaration edit are still running in idle time: diagnostics may be stale */
  checking: boolean
  source: ProjectSource | null
  /** the folder behind a `folder` source (null until reopened after a reload) */
  directory: ProjectDirectory | null
  /** a remembered folder handle we could reopen */
  lastFolder: string | null
  status: 'booting' | 'ready'
  /** a plain statement of a storage limitation, shown in the toolbar */
  storageNote: string | null

  init: () => Promise<void>
  apply: (changes: FileChange[], label: string) => void
  undo: () => void
  redo: () => void
  openExample: () => Promise<void>
  openFolder: () => Promise<void>
  reopenFolder: () => Promise<void>
  /** open a directory handle directly (browser tests inject an OPFS handle through window.__arboretum) */
  openHandle: (handle: FileSystemDirectoryHandle, remember?: boolean) => Promise<void>
  save: (all?: boolean) => Promise<void>
  revert: () => Promise<void>
  /** a new project from a template, in browser storage until saved (into a folder, when a handle is given) */
  newProject: (template: Template, name: string, into?: FileSystemDirectoryHandle | 'pick') => Promise<void>
  /** write the whole project into a directory and make it the project's folder (Save of a project not in a folder yet) */
  saveInto: (handle: FileSystemDirectoryHandle) => Promise<void>
  /** check the folder for files changed on disk since they were read (window focus) */
  checkDisk: () => Promise<void>
}

/** Save the working copy now (pagehide, tab hidden): a reload right after an edit loses nothing. */
export function flushWorkingCopy(): void {
  flushPendingEdits()
  const { doc, source } = useProjectStore.getState()
  if (autosaveTimer) { clearTimeout(autosaveTimer); autosaveTimer = null }
  if (doc && source && persisting) void workingCopies.save(doc, source)
}

let autosaveTimer: ReturnType<typeof setTimeout> | null = null
/** whether the open doc has a working copy (not the dev-only synthetic project) */
let persisting = true
let unsubscribe: (() => void) | null = null

/** A declaration edit re-checks this many milliseconds at once; the rest waits for idle time. */
export const CHECK_NOW_MS = 12
/** One idle slice of queued re-checks, at most (ms). */
const CHECK_SLICE_MS = 10

let checkHandle: number | null = null
const idle = (f: (deadline?: IdleDeadline) => void): number =>
  typeof requestIdleCallback === 'function' ? requestIdleCallback(f, { timeout: 120 }) : (setTimeout(f, 0) as unknown as number)

/** Drain the open doc's queued re-checks in idle slices; `checking` while any remain. */
function scheduleChecks(): void {
  const { doc, checking } = useProjectStore.getState()
  if (!doc) return
  if (!doc.pendingChecks) {
    if (checking) useProjectStore.setState(s => ({ checking: false, checkRevision: s.checkRevision + 1 }))
    return
  }
  if (!checking) useProjectStore.setState({ checking: true })
  if (checkHandle !== null) return
  const step = (deadline?: IdleDeadline) => {
    checkHandle = null
    const current = useProjectStore.getState().doc
    if (current !== doc) return
    const budget = deadline && !deadline.didTimeout ? Math.max(3, Math.min(deadline.timeRemaining() - 1, CHECK_SLICE_MS)) : CHECK_SLICE_MS
    if (doc.runPendingChecks(budget)) checkHandle = idle(step)
    else useProjectStore.setState(s => ({ checking: false, checkRevision: s.checkRevision + 1 }))
  }
  checkHandle = idle(step)
}

/** Commit field drafts and run every queued re-check now: what Playtest and Save read must not be stale. */
export function settleChecks(): void {
  flushPendingEdits()
  const { doc, checking } = useProjectStore.getState()
  if (!doc) return
  doc.settleChecks()
  if (checking) useProjectStore.setState(s => ({ checking: false, checkRevision: s.checkRevision + 1 }))
}

export const useProjectStore = create<ProjectState>((set, get) => {
  /** Install a doc as the open project. */
  const install = (doc: ProjectDoc, source: ProjectSource, directory: ProjectDirectory | null, persist = true) => {
    unsubscribe?.()
    persisting = persist
    stamps.clear()
    if (directory) void stamps.record(directory, doc.paths())
    doc.deferChecks(CHECK_NOW_MS)
    const unsubscribeChecks = doc.subscribeChecks(scheduleChecks)
    const unsubscribeDoc = doc.subscribe(() => {
      set({ revision: doc.revision })
      scheduleChecks()
      if (!persist) return
      if (autosaveTimer) clearTimeout(autosaveTimer)
      autosaveTimer = setTimeout(() => { void workingCopies.save(doc, source) }, 600)
    })
    unsubscribe = () => { unsubscribeDoc(); unsubscribeChecks() }
    set({ doc, source, directory, revision: doc.revision, status: 'ready', checking: false })
    if (persist) void workingCopies.save(doc, source)
  }

  const exampleDoc = () => ProjectDoc.fromTexts(exampleFiles())

  const confirmDiscard = async (what: string) => {
    const d = get().doc
    if (!d?.dirty) return true
    return confirmDialog({ title: `${what}?`, message: `Unsaved changes in ${d.dirtyPaths().length} file(s) will be lost.`, details: d.dirtyPaths().slice(0, 20), confirm: 'Discard changes', danger: true })
  }

  return {
    doc: null,
    revision: 0,
    checkRevision: 0,
    checking: false,
    source: null,
    directory: null,
    lastFolder: null,
    status: 'booting',
    storageNote: canOpenFolders() ? null : 'This browser cannot open project folders (the File System Access API is Chromium-only). Changes are kept in browser storage only.',

    async init() {
      // dev builds only (and measurement builds made with VITE_ARBORETUM_SYNTHETIC=1): ?synthetic=<conversations> opens the
      // scale test's generated project, for measuring at scale in a browser; a normal production build drops this code
      if (import.meta.env.DEV || import.meta.env.VITE_ARBORETUM_SYNTHETIC) {
        const n = Number(new URLSearchParams(location.search).get('synthetic'))
        if (n > 0) {
          const { syntheticProject } = await import('@/editor/dev/synthetic')
          install(ProjectDoc.fromTexts(syntheticProject(exampleFiles(), n).texts), { kind: 'browser', name: `synthetic-${n}` }, null, false)
          return
        }
      }
      const handle = await workingCopies.lastHandle<FileSystemDirectoryHandle>().catch(() => undefined)
      if (handle) set({ lastFolder: handle.name })
      const restored = await workingCopies.load().catch(() => null)
      if (restored) {
        const src = restored.copy.source
        install(restored.doc, src, src.kind === 'folder' && handle?.name === src.name ? handleDirectory(handle) : null)
        if (restored.doc.dirty) toast.info(`Restored unsaved changes in ${restored.doc.dirtyPaths().length} file(s)`)
        return
      }
      install(exampleDoc(), { kind: 'example', name: EXAMPLE_NAME }, null)
    },

    apply(changes, label) {
      get().doc?.apply(changes, label)
    },
    undo() {
      flushPendingEdits()
      const step = get().doc?.undo()
      if (step) toast.info(`Undid: ${step.label}`)
    },
    redo() {
      flushPendingEdits()
      const step = get().doc?.redo()
      if (step) toast.info(`Redid: ${step.label}`)
    },

    async openExample() {
      if (!(await confirmDiscard('Open the example'))) return
      install(exampleDoc(), { kind: 'example', name: EXAMPLE_NAME }, null)
      toast.success('Opened the Wayside example')
    },

    async openFolder() {
      if (!canOpenFolders()) { toast.warning('This browser cannot open folders (File System Access API, Chromium only)'); return }
      if (!(await confirmDiscard('Open another project'))) return
      let handle: FileSystemDirectoryHandle
      try { handle = await pickDirectory() } catch { return }
      await get().openHandle(handle, true)
    },

    async reopenFolder() {
      const handle = await workingCopies.lastHandle<FileSystemDirectoryHandle>()
      if (!handle) return
      if (!(await confirmDiscard('Reopen the last folder'))) return
      if (!(await ensurePermission(handle))) { toast.warning('Permission to the folder was not granted'); return }
      await get().openHandle(handle, false)
    },

    async openHandle(handle, remember = true) {
      const dir = handleDirectory(handle)
      try {
        const texts = await readProject(dir)
        if (!texts['project.json']) toast.warning(`${handle.name} has no project.json — is it a BDF 0.4 project folder?`)
        install(ProjectDoc.fromTexts(texts), { kind: 'folder', name: handle.name }, dir)
        if (remember) { await workingCopies.rememberHandle(handle).catch(() => undefined); set({ lastFolder: handle.name }) }
        toast.success(`Opened ${handle.name} (${Object.keys(texts).length} files)`)
      } catch (e) {
        toast.error(`Could not open ${handle.name}: ${(e as Error).message}`)
      }
    },

    async save(all = false) {
      settleChecks()
      const { doc, source } = get()
      let { directory } = get()
      if (!doc || !source) return
      if (source.kind === 'folder' && !directory) {
        const handle = await workingCopies.lastHandle<FileSystemDirectoryHandle>()
        if (handle?.name === source.name && (await ensurePermission(handle))) directory = handleDirectory(handle)
        set({ directory })
      }
      if (!directory) {
        // the example or a browser copy: the working copy is already saved; offer a folder when the browser has one
        if (canOpenFolders() && await confirmDialog({ title: 'Save into a folder?', message: 'This project is not in a folder yet. Choose an empty folder to save it into.', confirm: 'Choose folder…', cancel: 'Keep in browser storage' })) {
          let handle: FileSystemDirectoryHandle
          try { handle = await pickDirectory() } catch { return }
          await get().saveInto(handle)
          return
        }
        await workingCopies.save(doc, source)
        toast.info('Saved in browser storage (no folder)')
        return
      }
      // files changed on disk since they were read: ask before overwriting them
      const conflicts = await stamps.changed(directory, all ? doc.paths() : doc.dirtyPaths())
      if (conflicts.length && !(await confirmDialog({ title: 'Files changed on disk', message: `${conflicts.length} file(s) changed on disk since they were read. Overwrite them with the editor's version?`, details: conflicts, confirm: 'Overwrite', danger: true }))) {
        toast.warning('Save cancelled: files changed on disk')
        return
      }
      try {
        if (all) {
          const paths = doc.paths()
          for (const p of paths) await directory.write(p, doc.textOf(p)!)
          for (const p of doc.dirtyPaths()) if (!doc.has(p)) await directory.remove(p)
          doc.markSaved(doc.dirtyPaths())
          await stamps.record(directory, paths)
          toast.success(`Saved all ${paths.length} files`)
        } else {
          const r = await saveProject(doc, directory)
          const n = r.written.length + r.removed.length
          await stamps.record(directory, [...r.written, ...r.removed])
          toast.success(n ? `Saved ${n} file${n === 1 ? '' : 's'}` : 'Nothing to save')
        }
        await workingCopies.save(doc, source)
      } catch (e) {
        toast.error(`Save failed: ${(e as Error).message}`)
      }
    },

    async saveInto(handle) {
      settleChecks()
      const doc = get().doc
      if (!doc) return
      const dir = handleDirectory(handle)
      for (const p of doc.paths()) await dir.write(p, doc.textOf(p)!)
      for (const p of doc.dirtyPaths()) if (!doc.has(p)) await dir.remove(p).catch(() => undefined)
      doc.markSaved(doc.dirtyPaths())
      await workingCopies.rememberHandle(handle).catch(() => undefined)
      install(doc, { kind: 'folder', name: handle.name }, dir)
      set({ lastFolder: handle.name })
      toast.success(`Saved ${doc.paths().length} files to ${handle.name}`)
    },

    async newProject(template, name, into) {
      if (!(await confirmDiscard('Start a new project'))) return
      let handle: FileSystemDirectoryHandle | undefined
      if (into === 'pick') { try { handle = await pickDirectory() } catch { return } } else handle = into
      const texts = templateFiles(template, name)
      // a new project is unsaved: every file is new (dirty) until it is written somewhere
      const values: Record<string, unknown> = {}
      for (const [p, t] of Object.entries(texts)) values[p] = JSON.parse(t)
      const doc = ProjectDoc.fromWorkingCopy({}, values)
      install(doc, { kind: 'browser', name }, null)
      if (handle) await get().saveInto(handle)
      else toast.success(`New project ${name} (in browser storage until you save it into a folder)`)
    },

    async checkDisk() {
      const { doc, directory, source } = get()
      if (!doc || !directory || source?.kind !== 'folder') return
      let changed: string[]
      try { changed = await stamps.changed(directory) } catch { return }
      if (!changed.length) return
      const dirty = changed.filter(p => doc.isDirty(p))
      const clean = changed.filter(p => !doc.isDirty(p))
      if (clean.length) {
        // clean here, changed there: take the disk's version (one undo step)
        const changes = []
        for (const p of clean) {
          const text = await directory.read(p).catch(() => null)
          let value: unknown = null
          if (text !== null) { try { value = JSON.parse(text) } catch { continue } }
          changes.push({ path: p, value })
        }
        doc.apply(changes, 'Reload from disk')
        doc.markSaved(changes.map(c => c.path))
        await stamps.record(directory, clean)
        toast.info(`Reloaded ${clean.length} file${clean.length === 1 ? '' : 's'} changed on disk`)
      }
      if (dirty.length) toast.warning(`${dirty.length} file${dirty.length === 1 ? '' : 's'} changed on disk and here: ${dirty.slice(0, 3).join(', ')}${dirty.length > 3 ? '…' : ''}. Save will ask before overwriting.`)
    },

    async revert() {
      const { source, directory } = get()
      if (!source || !revertAction(source)) return
      if (!(await confirmDiscard(source.kind === 'folder' ? 'Revert to the files on disk' : 'Reset the example'))) return
      if (source.kind === 'folder' && directory) {
        install(ProjectDoc.fromTexts(await readProject(directory)), source, directory)
        toast.success('Reverted to the files on disk')
      } else {
        install(exampleDoc(), { kind: 'example', name: EXAMPLE_NAME }, null)
        toast.success('Reset the example')
      }
    },
  }
})

/** Diagnostics of the open project (empty while booting). */
export const useDiagnostics = (): Diagnostic[] => {
  useProjectStore(s => s.revision)
  useProjectStore(s => s.checkRevision)
  return useProjectStore.getState().doc?.diagnostics ?? []
}
