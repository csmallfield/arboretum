/*
 * bdf4/fs-node.ts — BdfFs over a directory on disk, for Node (CLI, tests).
 *
 * Kept apart from fs.ts so that importing the library in a browser never
 * pulls in node:fs. Dot-folders (.git, .bdfcache) and node_modules are
 * skipped; symlinks are not followed.
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { BdfFs } from './fs'

export function nodeFs(root: string): BdfFs {
  return {
    list: () => {
      const out: string[] = []
      const walk = (rel: string) => {
        for (const e of readdirSync(join(root, rel), { withFileTypes: true })) {
          if (e.name.startsWith('.') || e.name === 'node_modules') continue
          const p = rel ? `${rel}/${e.name}` : e.name
          if (e.isDirectory()) walk(p)
          else if (e.isFile()) out.push(p)
        }
      }
      walk('')
      return out.sort()
    },
    read: path => readFileSync(join(root, ...path.split('/')), 'utf8'),
  }
}
