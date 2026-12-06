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

/** Why each dispatch candidate for a tag did or did not play for an entity (explainFind). */
export interface FindCandidate {
  /** address and uid of the candidate conversation */
  conversation: string
  uid: string
  /** the candidate's dispatch entity: an entity id, an entity type, or absent (any) */
  entity?: string
  specificity: 'entity' | 'type' | 'any'
  priority: number
  /**
   * chosen: find() returns it · entity: its entity is another one (or another type) · when: its
   * dispatch `when` is false (or failed) for this entity · shadowed: it matches, but a better
   * candidate before it was chosen
   */
  verdict: 'chosen' | 'entity' | 'when' | 'shadowed'
}

/**
 * Every candidate for a tag, best first, with the verdict find() reaches on it (a tool's view:
 * "why did Marta say this and not that?"). Evaluates the `when` of every candidate whose entity
 * matches — even after the winner — so a shadowed candidate reads as matching. Runtime errors from
 * those evaluations are recorded like any other.
 */
export function explainFind(rt: RuntimeCore, entity: string, tag: string): FindCandidate[] {
  const entry = rt.entities.entries.get(entity)?.decl
  if (!entry) { rt.error('state.unknown_entity', `no entity "${entity}"`); return [] }
  let chosen = false
  return (rt.program.index.dispatch[tag] ?? []).map(c => {
    const base = { conversation: rt.program.addressOf(c.conversation) ?? c.conversation, uid: c.conversation, ...(c.entity !== undefined ? { entity: c.entity } : {}), specificity: c.specificity, priority: c.priority }
    if (c.entity !== undefined && c.entity !== entity && c.entity !== entry.type) return { ...base, verdict: 'entity' as const }
    if (c.when !== undefined) {
      const ctx: Ctx = { frame: { node: c.conversation, partner: entity, roles: {}, params: {} } }
      if (!evalGate(c.when, env(rt, ctx), rt.reporter(c.conversation))) return { ...base, verdict: 'when' as const }
    }
    const verdict = chosen ? 'shadowed' as const : 'chosen' as const
    chosen = true
    return { ...base, verdict }
  })
}
