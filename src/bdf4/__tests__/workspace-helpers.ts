/*
 * workspace-helpers.ts — what the workspace tests share: Wayside's texts, a
 * canonical text for a changed object, an order-insensitive digest of the
 * index, and the check that a Workspace equals a full load and validation.
 */

import { join } from 'node:path'
import { expect } from 'vitest'
import { formatContext, formatFile } from '../format'
import { memoryFs } from '../fs'
import { nodeFs } from '../fs-node'
import { loadProject } from '../load'
import type { Project } from '../model'
import { validateProject } from '../validate'
import type { Workspace } from '../workspace'

const WAYSIDE = join(__dirname, '../../../examples/wayside.bdf')

export function readAll(): Record<string, string> {
  const fs = nodeFs(WAYSIDE)
  return Object.fromEntries(fs.list().map(p => [p, fs.read(p)]))
}

/** A canonical text for a changed object, formatted against the schema files in `texts`. */
export function canonical(texts: Record<string, string>, path: string, value: unknown, shape: 'conversation' | 'layout' | 'schema' | 'entities' | 'rules' | 'strings'): string {
  const ctx = formatContext(Object.entries(texts).filter(([p]) => p.startsWith('schema/')).map(([, t]) => JSON.parse(t)))
  return formatFile(shape, value, ctx)
}

const sortRefs = (m: Map<string, { file: string; path: string }[]>) =>
  [...m.entries()].map(([k, v]) => [k, v.map(r => `${r.file}#${r.path}`).sort()] as const).sort(([a], [b]) => (a < b ? -1 : 1))

/** The index's content, order-insensitive inside entries. */
export function indexDigest(p: Project) {
  const ix = p.index
  return {
    conversations: [...ix.conversationByAddress.keys()].sort(),
    convUids: [...ix.conversationByUid.keys()].sort(),
    nodes: [...ix.nodeByUid.entries()].map(([u, h]) => `${u}@${h.conversation.address}#${h.path}`).sort(),
    lines: [...ix.lineByUid.entries()].map(([u, h]) => `${u}@${h.conversation.address}#${h.path}`).sort(),
    scenarios: [...ix.scenarioByUid.entries()].map(([u, h]) => `${u}@${h.conversation.address}#${h.path}`).sort(),
    duplicates: ix.duplicates.map(d => d.uid).sort(),
    callers: sortRefs(ix.callers),
    uidRefs: sortRefs(ix.uidRefs),
    uses: Object.fromEntries(Object.entries(ix.uses).map(([k, m]) => [k, sortRefs(m)])),
    ruleUses: [...ix.ruleUses.entries()].sort(([a], [b]) => (a < b ? -1 : 1)),
    dispatch: [...ix.dispatch.entries()].map(([t, l]) => [t, l.map(c => `${c.conversation.address}:${c.specificity}`)] as const).sort(([a], [b]) => (a < b ? -1 : 1)),
  }
}

export function expectSame(ws: Workspace, texts: Record<string, string>, label: string): void {
  const project = loadProject(memoryFs(texts))
  expect(ws.diagnostics, label).toEqual(validateProject(project))
  expect(indexDigest(ws.project), label).toEqual(indexDigest(project))
}
