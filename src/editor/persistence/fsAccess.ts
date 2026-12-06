/*
 * editor/persistence/fsAccess.ts — a ProjectDirectory over a browser
 * FileSystemDirectoryHandle (the File System Access API, Chromium).
 *
 * The same code serves a folder the user picked with showDirectoryPicker()
 * and the Origin Private File System (navigator.storage.getDirectory()),
 * which is how browser tests drive the real read/write path without a
 * native picker. Folders whose name starts with a dot (.git, .bdfcache) and
 * node_modules are not listed. Writing creates intermediate folders;
 * removing a file leaves empty folders behind (harmless, and safer than
 * deleting directories).
 */

import type { ProjectDirectory } from './directory'

/** Whether this browser can open folders (showDirectoryPicker). */
export function canOpenFolders(): boolean {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window
}

/** Ask the user for a project folder (read-write). Rejects if they cancel. */
export async function pickDirectory(): Promise<FileSystemDirectoryHandle> {
  const w = window as unknown as { showDirectoryPicker(o: { mode: 'readwrite'; id?: string }): Promise<FileSystemDirectoryHandle> }
  return w.showDirectoryPicker({ mode: 'readwrite', id: 'arboretum-project' })
}

/** Ask (again) for read-write permission on a remembered handle; true when granted. */
export async function ensurePermission(handle: FileSystemDirectoryHandle): Promise<boolean> {
  const h = handle as unknown as {
    queryPermission?(o: { mode: 'readwrite' }): Promise<PermissionState>
    requestPermission?(o: { mode: 'readwrite' }): Promise<PermissionState>
  }
  if (!h.queryPermission) return true             // OPFS and older builds: no permission model
  if ((await h.queryPermission({ mode: 'readwrite' })) === 'granted') return true
  return (await h.requestPermission?.({ mode: 'readwrite' })) === 'granted'
}

type DirIter = FileSystemDirectoryHandle & { entries(): AsyncIterable<[string, FileSystemHandle]> }

export function handleDirectory(root: FileSystemDirectoryHandle): ProjectDirectory {
  const folder = async (parts: string[], create: boolean): Promise<FileSystemDirectoryHandle> => {
    let d = root
    for (const p of parts) d = await d.getDirectoryHandle(p, { create })
    return d
  }
  const split = (path: string) => {
    const parts = path.split('/')
    return { dirs: parts.slice(0, -1), file: parts[parts.length - 1] }
  }
  return {
    name: root.name,
    async list() {
      const out: string[] = []
      const walk = async (d: FileSystemDirectoryHandle, prefix: string) => {
        for await (const [name, h] of (d as DirIter).entries()) {
          if (h.kind === 'directory') {
            if (name.startsWith('.') || name === 'node_modules') continue
            await walk(h as FileSystemDirectoryHandle, `${prefix}${name}/`)
          } else out.push(`${prefix}${name}`)
        }
      }
      await walk(root, '')
      return out.sort()
    },
    async read(path) {
      const { dirs, file } = split(path)
      const f = await (await folder(dirs, false)).getFileHandle(file)
      return (await f.getFile()).text()
    },
    async write(path, text) {
      const { dirs, file } = split(path)
      const f = await (await folder(dirs, true)).getFileHandle(file, { create: true })
      const w = await (f as FileSystemFileHandle & { createWritable(): Promise<FileSystemWritableFileStream> }).createWritable()
      await w.write(text)
      await w.close()
    },
    async stat(path) {
      const { dirs, file } = split(path)
      try {
        const f = await (await (await folder(dirs, false)).getFileHandle(file)).getFile()
        return { mtime: f.lastModified, size: f.size }
      } catch { return null }
    },
    async remove(path) {
      const { dirs, file } = split(path)
      try { await (await folder(dirs, false)).removeEntry(file) } catch (e) {
        if ((e as DOMException).name !== 'NotFoundError') throw e
      }
    },
  }
}
