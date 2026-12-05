/*
 * bdf4/fs.ts — the minimal file-system interface the loader reads through.
 *
 * A project is a directory; the loader only needs to list its files and read
 * them. Keeping that to two methods lets the same loader run on disk (Node,
 * fs-node.ts), in the browser (File System Access, later), and on an
 * in-memory map (tests, the editor's unsaved state). This file must stay
 * browser-safe: no Node imports here.
 */

export interface BdfFs {
  /** every file in the project, as project-relative POSIX paths ("dialogue/inn/marta.conv.json") */
  list(): string[]
  /** the UTF-8 text of a listed file */
  read(path: string): string
}

/** A project held in memory: path → file text. */
export function memoryFs(files: Readonly<Record<string, string>>): BdfFs {
  return {
    list: () => Object.keys(files).sort(),
    read: path => {
      if (!Object.hasOwn(files, path)) throw new Error(`no such file: ${path}`)
      return files[path]
    },
  }
}
