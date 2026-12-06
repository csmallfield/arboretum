/*
 * helpers.ts — shared fixtures for the editor's node tests: Wayside's files
 * as read from disk, and a full recompute to compare incremental state with.
 */

import { join } from 'node:path'
import { loadProject, memoryFs, validateProject, type Diagnostic } from '@/bdf4'
import { nodeFs } from '@/bdf4/fs-node'
import type { ProjectDoc } from '../doc/ProjectDoc'

export const WAYSIDE_DIR = join(__dirname, '../../../examples/wayside.bdf')

export function waysideTexts(): Record<string, string> {
  const fs = nodeFs(WAYSIDE_DIR)
  return Object.fromEntries(fs.list().map(p => [p, fs.read(p)]))
}

/** What loading the doc's current files from scratch and validating them gives. */
export function fullRecompute(doc: ProjectDoc): Diagnostic[] {
  const texts: Record<string, string> = {}
  for (const p of doc.paths()) texts[p] = doc.isDirty(p) ? doc.textOf(p)! : doc.textOf(p)!
  return validateProject(loadProject(memoryFs(texts)))
}
