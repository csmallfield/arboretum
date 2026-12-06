/*
 * editor/persistence/directory.ts — the file-system interface the editor
 * opens and saves projects through, and its in-memory implementation.
 *
 * A project is a directory of small JSON files (§4). Opening reads every BDF
 * file in it; saving writes only the files that changed and removes deleted
 * ones. The interface is asynchronous because the browser's File System
 * Access API is; the in-memory version backs tests (and documents the
 * contract), fsAccess.ts wraps a real FileSystemDirectoryHandle — a folder
 * the user picked, or the Origin Private File System in browser tests.
 *
 * stat() gives a file's modification time and size, so the editor can tell
 * when a file changed on disk after it was read (another editor, git) and
 * ask before overwriting it.
 */

/** When a file was last modified and how big it is (what "changed on disk" compares). */
export interface FileStamp { mtime: number; size: number }

export interface ProjectDirectory {
  /** a display name (the folder's name) */
  readonly name: string
  /** every file under the directory, as project-relative POSIX paths (dot-folders skipped) */
  list(): Promise<string[]>
  read(path: string): Promise<string>
  /** create or overwrite, creating folders as needed */
  write(path: string, text: string): Promise<void>
  remove(path: string): Promise<void>
  /** the file's stamp, or null if it does not exist */
  stat(path: string): Promise<FileStamp | null>
}

/** A directory held in memory: path → text. `files` is live, so a test can inspect what was written. */
export function memoryDirectory(name: string, files: Record<string, string> = {}): ProjectDirectory & { files: Record<string, string>; touch(path: string, text: string): void } {
  let clock = 1
  const times = new Map<string, number>()
  return {
    name,
    files,
    /** change a file "on disk" behind the editor's back */
    touch: (path, text) => { files[path] = text; times.set(path, ++clock) },
    stat: async path => (Object.hasOwn(files, path) ? { mtime: times.get(path) ?? 0, size: files[path].length } : null),
    list: async () => Object.keys(files).sort(),
    read: async path => {
      if (!Object.hasOwn(files, path)) throw new Error(`no such file: ${path}`)
      return files[path]
    },
    write: async (path, text) => { files[path] = text; times.set(path, ++clock) },
    remove: async path => { delete files[path]; times.delete(path) },
  }
}
