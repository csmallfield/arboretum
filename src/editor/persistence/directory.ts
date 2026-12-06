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
 */

export interface ProjectDirectory {
  /** a display name (the folder's name) */
  readonly name: string
  /** every file under the directory, as project-relative POSIX paths (dot-folders skipped) */
  list(): Promise<string[]>
  read(path: string): Promise<string>
  /** create or overwrite, creating folders as needed */
  write(path: string, text: string): Promise<void>
  remove(path: string): Promise<void>
}

/** A directory held in memory: path → text. `files` is live, so a test can inspect what was written. */
export function memoryDirectory(name: string, files: Record<string, string> = {}): ProjectDirectory & { files: Record<string, string> } {
  return {
    name,
    files,
    list: async () => Object.keys(files).sort(),
    read: async path => {
      if (!Object.hasOwn(files, path)) throw new Error(`no such file: ${path}`)
      return files[path]
    },
    write: async (path, text) => { files[path] = text },
    remove: async path => { delete files[path] },
  }
}
