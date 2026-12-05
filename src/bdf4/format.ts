/*
 * bdf4/format.ts — the canonical writer.
 *
 * Canonical JSON (§4) is what makes twenty writers on git workable: the
 * editor and `bdf fmt` produce identical bytes for identical content, so a
 * diff shows only what someone changed. The rules, all deterministic:
 *
 *   - keys of known object kinds in the order declared in shapes.ts
 *     (identity, gate, content, actions, routing, notes last);
 *   - keys of user-keyed maps (variables, args, entries, …) in author order;
 *   - members a kind does not know are kept, after the known ones, in their
 *     original order — formatting never loses data;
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

import { isJsonObject, type JsonValue } from './json'
import { SHAPES, nodeMembers, optionShape, type Field, type Member, type ShapeName } from './shapes'
import { isEmptyCollection } from './structure'

const INDENT = '  '

/** Serialize a value of the given root shape (a whole file) canonically. */
export function formatFile(shape: ShapeName, value: unknown): string {
  return render(value as JsonValue, { k: 'shape', shape }, '') + '\n'
}

function render(v: JsonValue, f: Field | null, ind: string): string {
  if (Array.isArray(v)) {
    const of = f?.k === 'array' ? f.of : null
    return renderArray(v.map(el => (inner: string) => render(el, of, inner)), ind)
  }
  if (isJsonObject(v)) {
    if (f?.k === 'shape') return renderObject(v, SHAPES[f.shape], ind)
    if (f?.k === 'option') return renderObject(v, SHAPES[optionShape(v)], ind)
    if (f?.k === 'node') return renderObject(v, nodeMembers(v.type) ?? [], ind)
    const of = f?.k === 'map' ? f.of : null
    const present = Object.entries(v).filter(([, el]) => el !== undefined)
    return renderEntries(present.map(([k, el]) => [k, (inner: string) => render(el, of, inner)]), ind)
  }
  return JSON.stringify(v)
}

function renderObject(v: { [k: string]: JsonValue }, members: readonly Member[], ind: string): string {
  const entries: [string, (inner: string) => string][] = []
  const known = new Set<string>()
  for (const m of members) {
    known.add(m.name)
    if (!Object.hasOwn(v, m.name)) continue
    const val = v[m.name]
    if (val === undefined || (!m.required && isEmptyCollection(val))) continue
    entries.push([m.name, inner => render(val, m.field, inner)])
  }
  for (const [k, val] of Object.entries(v)) {
    if (!known.has(k) && val !== undefined) entries.push([k, inner => render(val, null, inner)])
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
