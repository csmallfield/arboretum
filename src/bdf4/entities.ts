/*
 * bdf4/entities.ts — the entities a runtime knows (spec §6.6, §10.10):
 * the pack's authored ones plus those the host registers while the game runs.
 *
 *   authored    entities/*.entities.json, in the pack index; ids never contain ':'
 *   registered  register(id, type, fields, variables?, { ephemeral? }); ids must
 *               contain ':' (gen:vendor_4821), so the two namespaces never meet
 *
 * A registered entity is indistinguishable from an authored one wherever an
 * entity is used (partner, role, ref argument, text, memory keys): the
 * registry is the EntityView every runtime lookup goes through. It is
 * per runtime — a Program (the pack) stays shared and stateless.
 *
 * Persistent registered entities are save state (id, type, fields, variable
 * overrides); ephemeral ones are the host's, like game-owned variables: they
 * are never saved, and neither is anything keyed to them (save.ts).
 */

import type { Declared, EntityView } from './ty'
import type { EntityDecl } from './types'

/** A runtime entity id: identifier segments joined by ':' (at least one ':'), so never an authored id, a variable key ('.') or a memory key ('@'). */
export const RUNTIME_ID = /^[A-Za-z_][A-Za-z0-9_]*(?::[A-Za-z0-9_]+)+$/

export interface Registered { ephemeral: boolean }

export class EntityRegistry implements EntityView {
  readonly entries: Map<string, Declared<EntityDecl>>
  readonly player: string | null
  /** registered ids, in registration order */
  readonly registered = new Map<string, Registered>()

  constructor(authored: EntityView) {
    this.entries = new Map(authored.entries)
    this.player = authored.player
  }

  add(id: string, decl: EntityDecl, ephemeral: boolean): void {
    this.entries.set(id, { decl, file: 'runtime', path: id })
    this.registered.set(id, { ephemeral })
  }

  remove(id: string): void {
    this.entries.delete(id)
    this.registered.delete(id)
  }

  isEphemeral(id: string): boolean {
    return this.registered.get(id)?.ephemeral === true
  }

  /** Persistent registered entities, sorted by id (what a save holds). */
  persistent(): [string, EntityDecl][] {
    return [...this.registered].filter(([, r]) => !r.ephemeral).map(([id]) => [id, this.entries.get(id)!.decl] as [string, EntityDecl])
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  }
}
