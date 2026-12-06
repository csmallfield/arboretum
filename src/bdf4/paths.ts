/*
 * bdf4/paths.ts — read and replace a member of a file value by its JSON path.
 *
 * Diagnostics, index references and sites all name a place inside a file by
 * the same path syntax (diagnostics.ts `at`): `nodes[3].variants[0].when`,
 * `scenarios[1].variables["flag.met"]`. Editing goes the other way: given a
 * path and a new value, build the new file. Values are never mutated — every
 * object on the way to the member is copied, everything else is shared — so
 * the result can go straight to ProjectDoc.apply and undo can put the old
 * object back.
 *
 * Setting `undefined` removes the member (an object key) or the element (an
 * array index). Setting into a missing object creates it; a path through a
 * scalar is an error (thrown: it is a programming mistake, not content).
 */

export type PathKey = string | number

/** Split a path written by `at()` into its keys. */
export function parsePath(path: string): PathKey[] {
  const out: PathKey[] = []
  let i = 0
  while (i < path.length) {
    const c = path[i]
    if (c === '.') { i++; continue }
    if (c === '[') {
      if (path[i + 1] === '"') {
        // a JSON string key: find its closing quote (escapes included)
        let j = i + 2
        while (j < path.length && path[j] !== '"') j += path[j] === '\\' ? 2 : 1
        out.push(JSON.parse(path.slice(i + 1, j + 1)) as string)
        i = j + 2
      } else {
        const j = path.indexOf(']', i)
        out.push(Number(path.slice(i + 1, j)))
        i = j + 1
      }
      continue
    }
    let j = i
    while (j < path.length && path[j] !== '.' && path[j] !== '[') j++
    out.push(path.slice(i, j))
    i = j
  }
  return out
}

/** The member at `path`, or undefined. */
export function getAt(value: unknown, path: string | readonly PathKey[]): unknown {
  let v = value
  for (const k of typeof path === 'string' ? parsePath(path) : path) {
    if (v === null || typeof v !== 'object') return undefined
    v = (v as Record<PathKey, unknown>)[k]
  }
  return v
}

/** A copy of `value` with the member at `path` replaced (undefined removes it). */
export function setAt<T>(value: T, path: string | readonly PathKey[], member: unknown): T {
  const keys = typeof path === 'string' ? parsePath(path) : path
  return put(value, keys, 0, member) as T
}

function put(v: unknown, keys: readonly PathKey[], i: number, member: unknown): unknown {
  if (i === keys.length) return member
  const k = keys[i]
  if (Array.isArray(v)) {
    if (typeof k !== 'number') throw new Error(`setAt: array index expected, found "${k}"`)
    const next = put(v[k], keys, i + 1, member)
    const out = [...v]
    if (next === undefined && i === keys.length - 1) out.splice(k, 1)
    else out[k] = next
    return out
  }
  if (v !== undefined && (v === null || typeof v !== 'object')) throw new Error(`setAt: cannot step into a ${typeof v} at "${k}"`)
  const obj = (v ?? {}) as Record<string, unknown>
  const next = put(obj[k], keys, i + 1, member)
  const { [k]: _old, ...rest } = obj
  return next === undefined ? rest : { ...obj, [k]: next }
}

/** Rename a key of the map at `path`, keeping its value (no-op when absent; refuses to overwrite). */
export function renameKey<T>(value: T, path: string, from: string, to: string): T {
  const map = getAt(value, path) as Record<string, unknown> | undefined
  if (!map || !Object.hasOwn(map, from) || from === to) return value
  if (Object.hasOwn(map, to)) throw new Error(`renameKey: "${to}" already exists`)
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(map)) out[k === from ? to : k] = v
  return setAt(value, path, out)
}
