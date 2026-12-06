/*
 * bdf4/deps.ts — which declarations a check read, recorded as it reads them.
 *
 * The workspace (workspace.ts) must know, when a declaration changes, which
 * conversations' checks and index entries can change with it. Rather than
 * keep a second, hand-written list of "what reads what" beside the
 * validator (which would drift), the merged declaration maps record every
 * lookup while a tracker is active:
 *
 *   get(name) / has(name)    the key `<section>:<name>` — found or not, so a
 *                            declaration that appears later is caught too
 *   iterating, size          the key `<section>:*` (whatever the check read
 *                            out of the whole section)
 *   noteDep(key)             a key named by hand (variables by head: a
 *                            check that looks for every variable named
 *                            `<head>.…` records `variables^<head>`)
 *
 * The workspace runs each conversation's index part and checks inside
 * trackDeps() and keeps the set; a declaration edit computes the keys it
 * changed (changedKeys) and re-checks exactly the conversations whose set
 * holds one of them. Outside trackDeps() a lookup costs one null test.
 */

import type { Declared } from './ty'

let current: Set<string> | null = null

/** Run `f`, recording into `into` every declaration key looked up meanwhile (nested trackers record into the innermost). */
export function trackDeps<T>(into: Set<string>, f: () => T): T {
  const prev = current
  current = into
  try { return f() } finally { current = prev }
}

/** Record a dependency key by hand (when one is being recorded). */
export function noteDep(key: string): void {
  if (current) current.add(key)
}

/** A section's wildcard key: hit by any change in that section. */
export const anyKey = (section: string): string => `${section}:*`

/** The key of variables whose name starts with `<head>` (head alone, or head followed by a dot). */
export const headKey = (head: string): string => `variables^${head}`

/** A Map that records lookups into the active tracker under `<section>:<key>`. */
export class TrackedMap<V> extends Map<string, V> {
  readonly section: string
  constructor(section: string, entries?: Iterable<readonly [string, V]>) {
    super(entries)
    this.section = section
  }
  override get(key: string): V | undefined {
    if (current) current.add(`${this.section}:${key}`)
    return super.get(key)
  }
  override has(key: string): boolean {
    if (current) current.add(`${this.section}:${key}`)
    return super.has(key)
  }
  override get size(): number {
    if (current) current.add(anyKey(this.section))
    return super.size
  }
  override entries(): MapIterator<[string, V]> {
    if (current) current.add(anyKey(this.section))
    return super.entries()
  }
  override keys(): MapIterator<string> {
    if (current) current.add(anyKey(this.section))
    return super.keys()
  }
  override values(): MapIterator<V> {
    if (current) current.add(anyKey(this.section))
    return super.values()
  }
  override forEach(cb: (value: V, key: string, map: Map<string, V>) => void, thisArg?: unknown): void {
    if (current) current.add(anyKey(this.section))
    super.forEach(cb, thisArg)
  }
  override [Symbol.iterator](): MapIterator<[string, V]> {
    return this.entries()
  }
}

/** A map's entries without recording anything (the workspace's own diffing). */
export function untrackedEntries<V>(m: ReadonlyMap<string, V>): IterableIterator<[string, V]> {
  return Map.prototype.entries.call(m) as IterableIterator<[string, V]>
}

/** Variables whose name is `head` or starts with `head.`, recorded as one head key rather than the whole section. */
export function variablesWithHead<V>(variables: ReadonlyMap<string, V>, head: string): [string, V][] {
  noteDep(headKey(head))
  const out: [string, V][] = []
  for (const [name, v] of untrackedEntries(variables)) if (name === head || name.startsWith(`${head}.`)) out.push([name, v])
  return out
}

/**
 * The keys a change between two versions of one section touched: every name whose entry differs
 * (declared, removed, or changed in any member, file or path), its variable head key, and the
 * section's wildcard when anything changed. `names` limits the comparison (the names declared in
 * the edited file before and after); entries are compared by their JSON.
 */
export function changedKeys(section: string, before: ReadonlyMap<string, Declared<unknown>>, after: ReadonlyMap<string, Declared<unknown>>, names: Iterable<string>, out: Set<string>): void {
  let any = false
  for (const name of names) {
    const a = Map.prototype.get.call(before, name) as Declared<unknown> | undefined
    const b = Map.prototype.get.call(after, name) as Declared<unknown> | undefined
    if (a === b || (a && b && a.file === b.file && a.path === b.path && JSON.stringify(a.decl) === JSON.stringify(b.decl))) continue
    any = true
    out.add(`${section}:${name}`)
    if (section === 'variables') {
      const segs = name.split('.')
      for (let i = 1; i <= segs.length; i++) out.add(headKey(segs.slice(0, i).join('.')))
    }
  }
  if (any) out.add(anyKey(section))
}
