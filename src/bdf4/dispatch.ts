/*
 * bdf4/dispatch.ts — find(entity, tag): which conversation plays (spec §8).
 *
 * The pack's dispatch index holds, per tag, the candidates already sorted
 * best first (priority, then specificity — entity id, entity type, any —
 * then address). find() walks that list and returns the first candidate
 * whose entity matches (the id itself, the entity's type, or any) and whose
 * dispatch `when` passes, evaluated with the queried entity as partner and
 * no roles or params. It touches no conversation chunk. Registered entities
 * match by type like authored ones.
 */

import type { Ctx, FindResult, RuntimeCore } from './core'
import { env } from './env'
import { evalGate } from './eval'

/** The best dispatch candidate for an entity and tag, or null. */
export function find(rt: RuntimeCore, entity: string, tag: string): FindResult | null {
  const entry = rt.entities.entries.get(entity)?.decl
  if (!entry) { rt.error('state.unknown_entity', `no entity "${entity}"`); return null }
  for (const c of rt.program.index.dispatch[tag] ?? []) {
    if (c.entity !== undefined && c.entity !== entity && c.entity !== entry.type) continue
    if (c.when !== undefined) {
      const ctx: Ctx = { frame: { node: c.conversation, partner: entity, roles: {}, params: {} } }
      if (!evalGate(c.when, env(rt, ctx), rt.reporter(c.conversation))) continue
    }
    return { conversation: rt.program.addressOf(c.conversation) ?? c.conversation, uid: c.conversation }
  }
  return null
}
