/*
 * store/projectStore.ts — the open project for React: the ProjectDoc, where
 * it came from, and opening / saving / reverting it.
 *
 * Every change still goes through ProjectDoc.apply (one function, one undo
 * step, dirty marks, incremental refresh); this store re-exposes it, bumps
 * `revision` so components re-render, and autosaves the working copy to
 * IndexedDB (debounced) so a reload loses nothing.
 *
 * Sources (persistence/session.ts):
 *   example   Wayside, embedded at build time — the first launch
 *   folder    a directory opened with the File System Access API; Save
 *             writes the dirty files back, canonically. Its handle is
 *             remembered so the folder can be reopened after a reload
 *   browser   a working copy only (browsers without the API)
 */

import { create } from 'zustand'
import type { Diagnostic } from '@/bdf4'
import { ProjectDoc, type FileChange } from '@/editor/doc/ProjectDoc'
import type { ProjectDirectory } from '@/editor/persistence/directory'
import { EXAMPLE_NAME, exampleFiles } from '@/editor/persistence/example'
import { canOpenFolders, ensurePermission, handleDirectory, pickDirectory } from '@/editor/persistence/fsAccess'
import { idbAvailable, idbDelete, idbGet, idbSet } from '@/editor/persistence/idb'
import { mapKeyValue, readProject, saveProject, WorkingCopyStore, type KeyValue, type ProjectSource } from '@/editor/persistence/session'
import { toast } from './toastStore'

const kv: KeyValue = idbAvailable() ? { get: idbGet, set: idbSet, del: idbDelete } : mapKeyValue()
const workingCopies = new WorkingCopyStore(kv)

interface ProjectState {
  doc: ProjectDoc | null
  /** bumped on every change of the doc (components select it to re-render) */
  revision: number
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
  openExample: () => void
  openFolder: () => Promise<void>
  reopenFolder: () => Promise<void>
  /** open a directory handle directly (browser tests inject an OPFS handle through window.__arboretum) */
  openHandle: (handle: FileSystemDirectoryHandle, remember?: boolean) => Promise<void>
  save: (all?: boolean) => Promise<void>
  revert: () => Promise<void>
}

let autosaveTimer: ReturnType<typeof setTimeout> | null = null
let unsubscribe: (() => void) | null = null

export const useProjectStore = create<ProjectState>((set, get) => {
  /** Install a doc as the open project. */
  const install = (doc: ProjectDoc, source: ProjectSource, directory: ProjectDirectory | null) => {
    unsubscribe?.()
    unsubscribe = doc.subscribe(() => {
      set({ revision: doc.revision })
      if (autosaveTimer) clearTimeout(autosaveTimer)
      autosaveTimer = setTimeout(() => { void workingCopies.save(doc, source) }, 600)
    })
    set({ doc, source, directory, revision: doc.revision, status: 'ready' })
    void workingCopies.save(doc, source)
  }

  const exampleDoc = () => ProjectDoc.fromTexts(exampleFiles())

  const confirmDiscard = (what: string) => {
    const d = get().doc
    return !d?.dirty || confirm(`${what}? Unsaved changes in ${d.dirtyPaths().length} file(s) will be lost.`)
  }

  return {
    doc: null,
    revision: 0,
    source: null,
    directory: null,
    lastFolder: null,
    status: 'booting',
    storageNote: canOpenFolders() ? null : 'This browser cannot open project folders (the File System Access API is Chromium-only). Changes are kept in browser storage only.',

    async init() {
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
      const step = get().doc?.undo()
      if (step) toast.info(`Undid: ${step.label}`)
    },
    redo() {
      const step = get().doc?.redo()
      if (step) toast.info(`Redid: ${step.label}`)
    },

    openExample() {
      if (!confirmDiscard('Open the example')) return
      install(exampleDoc(), { kind: 'example', name: EXAMPLE_NAME }, null)
      toast.success('Opened the Wayside example')
    },

    async openFolder() {
      if (!canOpenFolders()) { toast.warning('This browser cannot open folders (File System Access API, Chromium only)'); return }
      if (!confirmDiscard('Open another project')) return
      let handle: FileSystemDirectoryHandle
      try { handle = await pickDirectory() } catch { return }
      await get().openHandle(handle, true)
    },

    async reopenFolder() {
      const handle = await workingCopies.lastHandle<FileSystemDirectoryHandle>()
      if (!handle) return
      if (!confirmDiscard('Reopen the last folder')) return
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
        if (canOpenFolders() && confirm('This project is not in a folder yet. Choose an empty folder to save it into?')) {
          let handle: FileSystemDirectoryHandle
          try { handle = await pickDirectory() } catch { return }
          const dir = handleDirectory(handle)
          for (const p of doc.paths()) await dir.write(p, doc.textOf(p)!)
          doc.markSaved(doc.dirtyPaths())
          await workingCopies.rememberHandle(handle).catch(() => undefined)
          install(doc, { kind: 'folder', name: handle.name }, dir)
          set({ lastFolder: handle.name })
          toast.success(`Saved ${doc.paths().length} files to ${handle.name}`)
          return
        }
        await workingCopies.save(doc, source)
        toast.info('Saved in browser storage (no folder)')
        return
      }
      try {
        if (all) {
          const paths = doc.paths()
          for (const p of paths) await directory.write(p, doc.textOf(p)!)
          for (const p of doc.dirtyPaths()) if (!doc.has(p)) await directory.remove(p)
          doc.markSaved(doc.dirtyPaths())
          toast.success(`Saved all ${paths.length} files`)
        } else {
          const r = await saveProject(doc, directory)
          const n = r.written.length + r.removed.length
          toast.success(n ? `Saved ${n} file${n === 1 ? '' : 's'}` : 'Nothing to save')
        }
        await workingCopies.save(doc, source)
      } catch (e) {
        toast.error(`Save failed: ${(e as Error).message}`)
      }
    },

    async revert() {
      const { source, directory } = get()
      if (!source) return
      if (!confirmDiscard(source.kind === 'folder' ? 'Revert to the files on disk' : 'Reset the example')) return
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
  return useProjectStore.getState().doc?.diagnostics ?? []
}
