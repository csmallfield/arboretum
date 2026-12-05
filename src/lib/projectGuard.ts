/*
 * lib/projectGuard.ts — structural check on untrusted project input (an
 * imported bundle, a restored autosave) BEFORE it reaches compose(). compose()
 * assumes the shapes in types/bdf.ts; a hand-edited or truncated file would
 * otherwise throw deep inside it with an unhelpful message.
 *
 * Returns null when the shape is loadable, else a human-readable reason.
 */
import type { ProjectFiles } from '@/types/bdf'

const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v)

export function checkProjectShape(input: unknown): string | null {
  if (!isObj(input)) return 'Project is not a JSON object.'
  const { manifest, template, libraries, contents } = input
  if (!isObj(manifest)) return 'Project has no manifest.'
  if (!Array.isArray(manifest.content)) return 'Manifest has no "content" list.'
  if (!isObj(template) || !isObj(template.doc)) return 'Project has no template document.'
  if (typeof template.doc.module !== 'string') return 'Template is missing its "module" id.'
  if (libraries !== undefined && !Array.isArray(libraries)) return '"libraries" must be a list.'
  for (const [i, lib] of ((libraries as unknown[]) ?? []).entries()) {
    if (!isObj(lib) || !isObj(lib.doc)) return `Library #${i + 1} has no document.`
    if (typeof lib.doc.module !== 'string') return `Library #${i + 1} is missing its "module" id.`
    for (const f of ['assets', 'variables', 'computed_variables', 'resolution_models']) {
      if (lib.doc[f] !== undefined && !Array.isArray(lib.doc[f])) return `Library "${lib.doc.module}": "${f}" must be a list.`
    }
  }
  if (!Array.isArray(contents)) return 'Project has no "contents" list.'
  for (const [i, c] of contents.entries()) {
    if (!isObj(c) || !isObj(c.doc)) return `Content module #${i + 1} has no document.`
    const mod = c.doc.module
    if (typeof mod !== 'string') return `Content module #${i + 1} is missing its "module" id.`
    const convs = c.doc.conversations
    if (convs !== undefined && !Array.isArray(convs)) return `Module "${mod}": "conversations" must be a list.`
    for (const conv of (convs as unknown[]) ?? []) {
      if (!isObj(conv) || typeof conv.id !== 'number') return `Module "${mod}" has a conversation without a numeric id.`
      if (conv.entries !== undefined && !Array.isArray(conv.entries)) return `Module "${mod}" conversation ${conv.id}: "entries" must be a list.`
      for (const e of (conv.entries as unknown[]) ?? []) {
        if (!isObj(e) || typeof e.id !== 'number') return `Module "${mod}" conversation ${conv.id} has an entry without a numeric id.`
        if (typeof e.role !== 'string') return `Entry ${mod}:${e.id} has no role.`
        if (e.outgoing_links !== undefined && !Array.isArray(e.outgoing_links)) return `Entry ${mod}:${e.id}: "outgoing_links" must be a list.`
      }
    }
  }
  return null
}

/** Narrowing form for callers that want a typed value. */
export function asProjectFiles(input: unknown): ProjectFiles | string {
  const err = checkProjectShape(input)
  return err ?? (input as ProjectFiles)
}
