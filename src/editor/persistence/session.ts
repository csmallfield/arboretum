/*
 * editor/persistence/session.ts — opening, saving and the working copy.
 *
 *   readProject(dir)          every BDF file of a directory (others ignored)
 *   saveProject(doc, dir)     write the dirty files canonically (the library's
 *                             writer, via ProjectDoc.textOf), remove deleted
 *                             ones, then mark them saved
 *   WorkingCopyStore          the unsaved state, autosaved so a reload loses
 *                             nothing: where the project came from, the saved
 *                             texts, and the current values of dirty files
 *   DiskStamps                when each file was read or written (mtime, size),
 *                             so a save can tell which files changed on disk
 *                             since and ask before overwriting them
 *
 * Storage is injected (KeyValue): IndexedDB in the browser (idb.ts), a Map in
 * tests. A project opened from a folder remembers its directory handle under
 * its own key, so the editor can offer to reopen it.
 */

import { classifyPath } from '@/bdf4'
import { ProjectDoc } from '../doc/ProjectDoc'
import type { FileStamp, ProjectDirectory } from './directory'

/** Where the open project came from. */
export type ProjectSource =
  | { kind: 'example'; name: string }
  | { kind: 'folder'; name: string }
  /** a working copy in browser storage with no folder behind it (no File System Access API) */
  | { kind: 'browser'; name: string }

export interface KeyValue {
  get<T>(key: string): Promise<T | undefined>
  set(key: string, value: unknown): Promise<unknown>
  del(key: string): Promise<unknown>
}

export interface WorkingCopy {
  source: ProjectSource
  base: Record<string, string>
  values: Record<string, unknown | null>
  savedAt: number
}

const WORKING_COPY = 'workingCopy'
const LAST_HANDLE = 'lastHandle'

/** Every BDF file in a directory: project-relative path → text. */
export async function readProject(dir: ProjectDirectory): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const path of await dir.list()) if (classifyPath(path)) out[path] = await dir.read(path)
  return out
}

export interface SaveResult { written: string[]; removed: string[] }

/** Write every dirty file (canonical text) and remove deleted ones; then they are clean. */
export async function saveProject(doc: ProjectDoc, dir: ProjectDirectory): Promise<SaveResult> {
  const written: string[] = [], removed: string[] = []
  for (const path of doc.dirtyPaths()) {
    const text = doc.textOf(path)
    if (text === undefined) { await dir.remove(path); removed.push(path) }
    else { await dir.write(path, text); written.push(path) }
  }
  doc.markSaved([...written, ...removed])
  return { written, removed }
}

/** What the editor last saw of each file on disk; compares against the disk now. */
export class DiskStamps {
  private readonly stamps = new Map<string, FileStamp>()

  /** Record the current stamps of these paths (after reading or writing them). */
  async record(dir: ProjectDirectory, paths: readonly string[]): Promise<void> {
    for (const p of paths) {
      // a file we cannot stat (removed, or no permission yet) is not compared later
      const s = await dir.stat(p).catch(() => null)
      if (s) this.stamps.set(p, s)
      else this.stamps.delete(p)
    }
  }

  /** The recorded paths among `paths` whose file changed on disk (modified, created or deleted) since. */
  async changed(dir: ProjectDirectory, paths: readonly string[] = [...this.stamps.keys()]): Promise<string[]> {
    const out: string[] = []
    for (const p of paths) {
      if (!this.stamps.has(p)) continue
      const was = this.stamps.get(p)!
      const now = await dir.stat(p).catch(() => null)
      if (now === null || was.mtime !== now.mtime || was.size !== now.size) out.push(p)
    }
    return out
  }

  clear(): void { this.stamps.clear() }
}

export class WorkingCopyStore {
  private readonly kv: KeyValue
  constructor(kv: KeyValue) { this.kv = kv }

  async save(doc: ProjectDoc, source: ProjectSource): Promise<void> {
    const { base, values } = doc.workingCopy()
    const wc: WorkingCopy = { source, base, values, savedAt: Date.now() }
    await this.kv.set(WORKING_COPY, wc)
  }

  async load(): Promise<{ doc: ProjectDoc; copy: WorkingCopy } | null> {
    const copy = await this.kv.get<WorkingCopy>(WORKING_COPY)
    if (!copy?.base) return null
    return { doc: ProjectDoc.fromWorkingCopy(copy.base, copy.values ?? {}), copy }
  }

  clear(): Promise<unknown> { return this.kv.del(WORKING_COPY) }

  rememberHandle(handle: unknown): Promise<unknown> { return this.kv.set(LAST_HANDLE, handle) }
  lastHandle<T>(): Promise<T | undefined> { return this.kv.get<T>(LAST_HANDLE) }
  forgetHandle(): Promise<unknown> { return this.kv.del(LAST_HANDLE) }
}

/** A KeyValue over a Map (tests; and the fallback when IndexedDB is unavailable). */
export function mapKeyValue(m = new Map<string, unknown>()): KeyValue & { map: Map<string, unknown> } {
  return {
    map: m,
    get: async <T,>(k: string) => (m.has(k) ? structuredClone(m.get(k)) as T : undefined),
    set: async (k, v) => { m.set(k, structuredClone(v)) },
    del: async k => { m.delete(k) },
  }
}
