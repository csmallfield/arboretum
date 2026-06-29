/*
 * lib/idAllocator.ts — per-module monotonic integer IDs (design §9).
 *
 * Identity is (module, integer-id). The editor keeps a per-module counter,
 * seeded above the current max of everything in that module (assets, entries,
 * conversations) and above the content file's base_id. Links get IDs from the
 * same per-module space for v1 simplicity; the design notes this is fine for
 * single-author projects, with collision_policy governing later merges.
 *
 * Counters persist in the manifest's x-editor.idCounters.
 */

import type { ComposedModel } from '@/types/model'

export function seedCounters(model: ComposedModel): Record<string, number> {
  const counters: Record<string, number> = {}
  const bump = (mod: string, id: number) => {
    counters[mod] = Math.max(counters[mod] ?? 0, id)
  }
  for (const a of Object.values(model.assets)) bump(a.module, a.id)
  for (const c of Object.values(model.conversations)) bump(c.module, c.id)
  for (const e of Object.values(model.entries)) bump(e.module, e.id)
  // links are NOT seeded here — they live in a global id space (see createLink),
  // not the per-module entry space, so they must not inflate module counters.
  // respect persisted counters if higher
  const persisted = model.manifest['x-editor']?.idCounters ?? {}
  for (const [mod, v] of Object.entries(persisted)) bump(mod, v)
  return counters
}

export function nextId(counters: Record<string, number>, module: string): number {
  const next = (counters[module] ?? 0) + 1
  counters[module] = next
  return next
}
