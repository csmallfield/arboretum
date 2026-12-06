/*
 * bdf4/build.ts — compile a loaded project into a JSON pack (spec §10.3).
 *
 *   buildPack(project) → { ok: true, pack } | { ok: false, diagnostics }
 *
 * A project with any error-severity diagnostic is refused (its errors are
 * returned): the runtime may assume a pack is well-typed and well-routed,
 * and only has to survive packs that are stale or hand-edited.
 *
 * What is kept: the schema minus docs (variable and function mocks stay, so
 * Playtest runs from the very pack a game ships), the cast minus notes, and
 * every conversation as a chunk whose nodes are the source nodes minus
 * notes, text and translator context. Text goes to the source-locale string
 * table. Layout files, scenarios and tests are not built. The index adds
 * address → uid, the dispatch index (the order indexes.ts sorts candidates
 * in) and node/line uid → conversation uid.
 *
 * Members are copied in the canonical order of shapes.ts — the same single
 * description the formatter uses — so the pack is deterministic.
 */

import { hasErrors, type Diagnostic } from './diagnostics'
import { isJsonObject, type JsonValue } from './json'
import { partnerType, type Project } from './model'
import { PACK_FORMAT, PACK_VERSION, type Pack, type PackChunk, type PackDispatch, type PackIndex, type PackSchema } from './pack'
import { SHAPES, nodeMembers, optionShape, type Field, type ShapeName } from './shapes'
import { linesOf } from './sites'
import { isEmptyCollection } from './structure'
import { validateProject } from './validate'
import type { Uid } from './types'

/** Members a build never carries. */
const NOT_BUILT: ReadonlySet<string> = new Set(['note', 'doc', 'text', 'context'])

export type BuildResult = { ok: true; pack: Pack } | { ok: false; diagnostics: Diagnostic[] }

export function buildPack(project: Project): BuildResult {
  const diagnostics = validateProject(project)
  if (hasErrors(diagnostics)) return { ok: false, diagnostics: diagnostics.filter(d => d.severity === 'error') }

  const decls = <T>(m: ReadonlyMap<string, { decl: T }>, shape: ShapeName): Record<string, T> =>
    Object.fromEntries([...m].map(([name, d]) => [name, compact(d.decl as JsonValue, { k: 'shape', shape }) as T]))
  const schema: PackSchema = {
    enums: decls(project.schema.enums, 'enum'),
    variables: decls(project.schema.variables, 'variable'),
    functions: decls(project.schema.functions, 'function'),
    commands: decls(project.schema.commands, 'command'),
    check_models: decls(project.schema.checkModels, 'check_model'),
    types: decls(project.schema.types, 'cast_type'),
  }

  const chunks: Record<Uid, PackChunk> = {}
  const strings: Record<Uid, Record<Uid, string>> = {}
  const conversations: Record<string, Uid> = {}
  for (const conv of project.conversations) {
    const f = conv.file
    conversations[conv.address] = f.uid
    const partner = partnerType(project, f)
    const hasParams = f.params && Object.keys(f.params).length > 0
    chunks[f.uid] = {
      uid: f.uid,
      address: conv.address,
      kind: f.kind ?? 'scene',
      ...(partner !== null ? { partner } : {}),
      ...(f.roles && Object.keys(f.roles).length ? { roles: { ...f.roles } } : {}),
      ...(hasParams ? { params: compact(f.params as unknown as JsonValue, { k: 'map', of: { k: 'shape', shape: 'param' }, keys: 'ident' }) as PackChunk['params'] } : {}),
      entries: { ...f.entries },
      nodes: f.nodes.map(n => compact(n as unknown as JsonValue, { k: 'node' }) as unknown as PackChunk['nodes'][number]),
    }
    const table: Record<Uid, string> = {}
    for (const { line } of linesOf(f)) table[line.uid] = line.text
    strings[f.uid] = table
  }

  const dispatch: Record<string, PackDispatch[]> = {}
  for (const tag of [...project.index.dispatch.keys()].sort()) {
    dispatch[tag] = project.index.dispatch.get(tag)!.map(c => {
      const d: PackDispatch = {
        conversation: c.conversation.file.uid,
        ...(c.actor !== undefined ? { actor: c.actor } : {}),
        specificity: c.specificity,
        priority: c.priority,
        ...(c.when !== undefined ? { when: c.when } : {}),
        ...(partnerType(project, c.conversation.file) !== null ? { partner: partnerType(project, c.conversation.file)! } : {}),
      }
      return d
    })
  }

  const uids: Record<Uid, Uid> = {}
  const homes: [Uid, Uid][] = [
    ...[...project.index.nodeByUid].map(([u, h]) => [u, h.conversation.file.uid] as [Uid, Uid]),
    ...[...project.index.lineByUid].map(([u, h]) => [u, h.conversation.file.uid] as [Uid, Uid]),
  ]
  for (const [u, c] of homes.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) uids[u] = c

  const cast = Object.fromEntries([...project.cast.entries].map(([id, d]) =>
    [id, compact(d.decl as unknown as JsonValue, { k: 'shape', shape: 'cast_entry' })])) as unknown as PackIndex['cast']

  const locale = project.config?.source_locale ?? 'en'
  const index: PackIndex = {
    format: PACK_FORMAT, version: PACK_VERSION,
    name: project.config?.name ?? '',
    source_locale: locale,
    locales: [locale],
    schema, cast, conversations, dispatch, uids,
  }
  return { ok: true, pack: { index, chunks, strings: { [locale]: strings } } }
}

/** Copy a value through its field description, in canonical order, without NOT_BUILT members or empty optional collections. */
function compact(v: JsonValue, f: Field | null): JsonValue {
  if (Array.isArray(v)) return v.map(el => compact(el, f?.k === 'array' ? f.of : null))
  if (!isJsonObject(v)) return v
  const members = f?.k === 'shape' ? SHAPES[f.shape] : f?.k === 'option' ? SHAPES[optionShape(v)] : f?.k === 'node' ? nodeMembers(v.type) ?? [] : null
  const out: { [k: string]: JsonValue } = {}
  if (!members) {
    for (const [k, el] of Object.entries(v)) if (el !== undefined) out[k] = compact(el, f?.k === 'map' ? f.of : null)
    return out
  }
  for (const m of members) {
    const el = v[m.name]
    if (el === undefined || NOT_BUILT.has(m.name) || (!m.required && isEmptyCollection(el))) continue
    out[m.name] = compact(el, m.field)
  }
  return out
}
