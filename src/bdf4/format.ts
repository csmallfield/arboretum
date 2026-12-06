/*
 * bdf4/format.ts — the canonical writer.
 *
 * Canonical JSON (§4) is what makes twenty writers on git workable: the
 * editor and `bdf fmt` produce identical bytes for identical content, so a
 * diff shows only what someone changed. The rules, all deterministic:
 *
 *   - keys of known object kinds in the order declared in shapes.ts
 *     (identity, gate, content, actions, routing, notes last);
 *   - keys of user-keyed maps (variables, entries, a call's args, …) in
 *     ascending code-point order — a map is semantically unordered, so the
 *     author's order is not kept — except where the keys name the members of
 *     an ordered declaration: a command action's args follow the command's
 *     declared args, a Check's outcomes and a model's auto follow the model's
 *     outcomes (keys the declaration does not name come after, ascending).
 *     Those two declarations live in schema files, so formatting a
 *     conversation takes a FormatContext (formatContext(schema files));
 *     without one, or for an undeclared command or model, keys are ascending;
 *   - members a kind does not know are kept, after the known ones, in
 *     ascending order — formatting never loses data;
 *   - absent optional members and empty optional collections are omitted;
 *     a required collection that is empty is written [] or {};
 *   - two-space indent, every object member and every array element on its
 *     own line — nothing is ever folded onto one line;
 *   - strings and numbers as JSON.stringify writes them (non-ASCII kept as
 *     is, only control characters, quotes and backslashes escaped);
 *   - LF line endings, a trailing newline, no byte-order mark.
 *
 * The formatter never changes a value: an explicit default ("op": "=") stays.
 * format(parse(x)) is idempotent, and a canonical file reproduces byte for
 * byte. load.ts uses formatFile to decide format.not_canonical, so there is
 * exactly one definition of canonical.
 */

import { classifyPath, shapeOfKind } from './files'
import { isJsonObject, type JsonValue } from './json'
import { SHAPES, nodeMembers, optionShape, type Field, type MapOrder, type Member, type ShapeName } from './shapes'
import { isEmptyCollection } from './structure'

const INDENT = '  '

/** The ordered declarations canonical key order depends on (they live in schema files). */
export interface FormatContext {
  /** a command's declared argument names, in order; undefined when it is not declared */
  commandArgs(cmd: string): readonly string[] | undefined
  /** a check model's outcomes, in order; undefined when it is not declared */
  modelOutcomes(model: string): readonly string[] | undefined
}

const NO_CONTEXT: FormatContext = { commandArgs: () => undefined, modelOutcomes: () => undefined }

/** The format context of a project, from its schema files as parsed (tolerant of anything malformed). */
export function formatContext(schemaFiles: Iterable<unknown>): FormatContext {
  const commands = new Map<string, string[]>()
  const models = new Map<string, string[]>()
  const names = (v: unknown, pick: (el: unknown) => unknown): string[] =>
    Array.isArray(v) ? v.map(pick).filter((x): x is string => typeof x === 'string') : []
  for (const f of schemaFiles) {
    if (!isJsonObject(f as JsonValue)) continue
    const s = f as { [k: string]: JsonValue }
    for (const [name, d] of Object.entries(isJsonObject(s.commands) ? s.commands : {})) {
      if (!commands.has(name) && isJsonObject(d)) commands.set(name, names(d.args, a => (isJsonObject(a as JsonValue) ? (a as { name?: unknown }).name : undefined)))
    }
    for (const [name, d] of Object.entries(isJsonObject(s.check_models) ? s.check_models : {})) {
      if (!models.has(name) && isJsonObject(d)) models.set(name, names(d.outcomes, o => o))
    }
  }
  return { commandArgs: c => commands.get(c), modelOutcomes: m => models.get(m) }
}

/** Serialize a value of the given root shape (a whole file) canonically; conversations need the project's context. */
export function formatFile(shape: ShapeName, value: unknown, ctx: FormatContext = NO_CONTEXT): string {
  return render(value as JsonValue, { k: 'shape', shape }, '', ctx, undefined) + '\n'
}

const byCodePoint = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/** A map's keys in canonical order: the declared ones in declaration order, then the rest ascending. */
function mapKeys(keys: string[], declared: readonly string[] | undefined): string[] {
  const rest = keys.filter(k => !declared?.includes(k)).sort(byCodePoint)
  return [...(declared ?? []).filter(k => keys.includes(k)), ...rest]
}

/** `order`: the declaration a map's keys follow, when the field says so (resolved by the parent object). */
function render(v: JsonValue, f: Field | null, ind: string, ctx: FormatContext, order: readonly string[] | undefined): string {
  if (Array.isArray(v)) {
    const of = f?.k === 'array' ? f.of : null
    return renderArray(v.map(el => (inner: string) => render(el, of, inner, ctx, undefined)), ind)
  }
  if (isJsonObject(v)) {
    if (f?.k === 'shape') return renderObject(v, SHAPES[f.shape], ind, ctx)
    if (f?.k === 'option') return renderObject(v, SHAPES[optionShape(v)], ind, ctx)
    if (f?.k === 'node') return renderObject(v, nodeMembers(v.type) ?? [], ind, ctx)
    const of = f?.k === 'map' ? f.of : null
    const keys = mapKeys(Object.keys(v).filter(k => v[k] !== undefined), order)
    return renderEntries(keys.map(k => [k, (inner: string) => render(v[k], of, inner, ctx, undefined)]), ind)
  }
  return JSON.stringify(v)
}

/** The ordered declaration a map member of `parent` follows (shapes.ts MapOrder). */
function declaredOrder(order: MapOrder | undefined, parent: { [k: string]: JsonValue }, ctx: FormatContext): readonly string[] | undefined {
  switch (order) {
    case 'command_args': return typeof parent.cmd === 'string' ? ctx.commandArgs(parent.cmd) : undefined
    case 'model_outcomes': return typeof parent.model === 'string' ? ctx.modelOutcomes(parent.model) : undefined
    case 'own_outcomes': return Array.isArray(parent.outcomes) ? parent.outcomes.filter((o): o is string => typeof o === 'string') : undefined
    default: return undefined
  }
}

function renderObject(v: { [k: string]: JsonValue }, members: readonly Member[], ind: string, ctx: FormatContext): string {
  const entries: [string, (inner: string) => string][] = []
  const known = new Set<string>()
  for (const m of members) {
    known.add(m.name)
    if (!Object.hasOwn(v, m.name)) continue
    const val = v[m.name]
    if (val === undefined || (!m.required && isEmptyCollection(val))) continue
    const order = m.field.k === 'map' ? declaredOrder(m.field.order, v, ctx) : undefined
    entries.push([m.name, inner => render(val, m.field, inner, ctx, order)])
  }
  for (const k of Object.keys(v).sort(byCodePoint)) {
    const val = v[k]
    if (!known.has(k) && val !== undefined) entries.push([k, inner => render(val, null, inner, ctx, undefined)])
  }
  return renderEntries(entries, ind)
}

function renderEntries(entries: [string, (inner: string) => string][], ind: string): string {
  if (entries.length === 0) return '{}'
  const inner = ind + INDENT
  return '{\n' + entries.map(([k, r]) => `${inner}${JSON.stringify(k)}: ${r(inner)}`).join(',\n') + '\n' + ind + '}'
}

function renderArray(items: ((inner: string) => string)[], ind: string): string {
  if (items.length === 0) return '[]'
  const inner = ind + INDENT
  return '[\n' + items.map(r => inner + r(inner)).join(',\n') + '\n' + ind + ']'
}

/** Several files of one project canonically (path → value in, path → text out); schema files give the context. */
export function formatFiles(files: Readonly<Record<string, unknown>>): Record<string, string> {
  const kinds = Object.keys(files).map(path => [path, classifyPath(path)?.kind] as const)
  const ctx = formatContext(kinds.filter(([, k]) => k === 'schema').map(([path]) => files[path]))
  const out: Record<string, string> = {}
  for (const [path, kind] of kinds) {
    if (!kind) throw new Error(`formatFiles: ${path} is not a BDF file path`)
    out[path] = formatFile(shapeOfKind(kind), files[path], ctx)
  }
  return out
}
