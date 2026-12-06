/*
 * editor/persistence/revert.ts — what File ▸ Revert may do for a project,
 * by where it lives: a folder reverts to its files on disk, the example
 * resets to the built-in copy, and a project kept only in browser storage
 * has nothing to go back to — offering "Reset example" there replaced the
 * author's project with Wayside.
 */

import type { ProjectSource } from './session'

export type RevertAction = { kind: 'disk' | 'example'; label: string } | null

export function revertAction(source: ProjectSource | null | undefined): RevertAction {
  if (source?.kind === 'folder') return { kind: 'disk', label: 'Revert to disk' }
  if (source?.kind === 'example') return { kind: 'example', label: 'Reset example' }
  return null
}
