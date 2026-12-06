/*
 * bdf4/validate-layout.ts — checks on a conversation's layout file: stale
 * uids in positions and collapsed, and scenarios (§12.1).
 *
 * A scenario is a starting state, so its values are literals checked like
 * defaults (values.ts): roles bind entity ids, variables (global or per-entity,
 * including game-owned read-only ones — that is what mocking is) take
 * values of their type, function mocks are keyed by a call written as source
 * whose arguments are checked like any expression.
 *
 * A scenario may register entities as the game would at run time
 * (`entities`: runtime ids with ':', checked like authored entities); they
 * may then be its partner, fill its roles, carry per-entity variables and
 * appear in its seen keys — the scenario's checks see them as entities.
 * Backdrop colours are swatch names (swatches.ts).
 */

import { at, diag, place, type Diagnostic } from './diagnostics'
import { RUNTIME_ID } from './entities'
import { conversationScopes, splitMemoryKey, uidOwner, type LoadedConversation, type Project } from './model'
import { tyName, tyOf, resolveName, type EntityView, type Scope } from './scope'
import { isSwatch, SWATCHES } from './swatches'
import { checkExpr } from './typecheck'
import type { EntityDecl, Scenario } from './types'
import { checkEntityBody } from './validate-schema'
import { checkValue } from './values'

/** The project's entities plus those a scenario registers (its checks see both). */
export function scenarioEntities(base: EntityView, s: Pick<Scenario, 'entities'>, file = '', path = ''): EntityView {
  if (!s.entities?.length) return base
  const entries = new Map(base.entries)
  s.entities.forEach((e, i) => {
    if (!entries.has(e.id)) entries.set(e.id, { decl: { type: e.type, fields: e.fields, variables: e.variables } as EntityDecl, file, path: at(at(path, 'entities'), i) })
  })
  return { entries, player: base.player }
}

export function validateLayout(project: Project, conv: LoadedConversation): Diagnostic[] {
  const layout = conv.layout
  const file = conv.layoutPath
  if (!layout || !file) return []
  const out: Diagnostic[] = []
  const { schema } = project
  const nodes = new Set(conv.file.nodes.map(n => n.uid))
  const scenarios = new Set((layout.scenarios ?? []).map(s => s.uid))
  const known = (u: string) => nodes.has(u) || scenarios.has(u) || conv.droppedUids.has(u)

  for (const u of Object.keys(layout.positions ?? {})) {
    if (!known(u)) out.push(diag('layout.unknown_uid', `no node or scenario ${u} in ${conv.address}`, { file, path: at('positions', u) }))
  }
  ;(layout.collapsed ?? []).forEach((u, i) => {
    if (!known(u)) out.push(diag('layout.unknown_uid', `no node ${u} in ${conv.address}`, { file, path: at('collapsed', i) }))
  })

  for (const [bi, b] of (layout.backdrops ?? []).entries()) {
    if (b.color !== undefined && !isSwatch(b.color)) out.push(diag('layout.bad_color', `"${b.color}" is not a swatch name (${SWATCHES.slice(0, 6).join(', ')}, …)`, { file, path: at(at('backdrops', bi), 'color'), uid: b.uid }))
  }

  const convScope = conversationScopes(project, conv.file).base
  for (const [si, s] of (layout.scenarios ?? []).entries()) {
    const sp = at('scenarios', si)
    const where = (path: string) => ({ file, path, uid: s.uid })
    // entities the scenario registers: runtime ids, declared types, complete fields, valid overrides
    const entities = scenarioEntities(project.entities, s, file, sp)
    const scope: Scope = { ...convScope, entities }
    const ids = new Set<string>()
    ;(s.entities ?? []).forEach((e, i) => {
      const ep = at(at(sp, 'entities'), i)
      if (!RUNTIME_ID.test(e.id)) out.push(diag('entity.bad_id', `"${e.id}" is not a runtime id (identifiers joined by ':', like gen:vendor_1)`, where(at(ep, 'id'))))
      else if (project.entities.entries.has(e.id) || ids.has(e.id)) out.push(diag('decl.duplicate', `entity "${e.id}" is already an entity`, where(at(ep, 'id'))))
      ids.add(e.id)
      const local: Diagnostic[] = []
      checkEntityBody(e, file, ep, project.schema, entities, local)
      for (const d of local) out.push({ ...d, uid: s.uid })
    })
    if (conv.file.partner !== undefined && s.partner === undefined) {
      out.push(diag('scenario.no_partner', `${conv.address} is played with a ${conv.file.partner.replace(/^ref:/, '')} partner, and this scenario names none`, where(sp)))
    }
    if (s.start !== undefined && !known(s.start)) out.push(diag('ref.unknown_node', `scenario start ${s.start} is not a node of ${conv.address}`, where(at(sp, 'start'))))
    if (s.partner !== undefined) {
      const p = at(sp, 'partner')
      if (conv.file.partner === undefined) out.push(diag('binding.unknown', `${conv.address} declares no partner`, where(p)))
      else {
        const problem = checkValue(tyOf(conv.file.partner, schema), s.partner, schema, entities)
        if (problem) out.push(place(problem, where(p)))
      }
    }
    for (const [role, id] of Object.entries(s.roles ?? {})) {
      const p = at(at(sp, 'roles'), role)
      const typeName = conv.file.roles?.[role]
      if (typeName === undefined) { out.push(diag('binding.unknown', `${conv.address} has no role "${role}"`, where(p))); continue }
      const problem = checkValue(tyOf(typeName, schema), id, schema, entities)
      if (problem) out.push(place(problem, where(p)))
    }
    for (const [name, value] of Object.entries(s.variables ?? {})) {
      const p = at(at(sp, 'variables'), name)
      const r = resolveName(name, scope)
      if (r.k === 'error') { out.push(place(r.diag, where(p))); continue }
      if (r.k !== 'variable' && r.k !== 'entity_variable') { out.push(diag('type.not_writable', `a scenario sets variables; "${name}" is not one`, where(p))); continue }
      const problem = checkValue(r.type, value, schema, entities)
      if (problem) out.push(place(problem, where(p)))
    }
    for (const [call, value] of Object.entries(s.functions ?? {})) {
      const p = at(at(sp, 'functions'), call)
      const r = checkExpr(call, scope)
      for (const d of r.diagnostics) out.push(place(d, where(p)))
      if (r.diagnostics.length > 0 || !r.expr) continue
      if (r.expr.k !== 'call' || !schema.functions.has(r.expr.callee)) {
        out.push(diag('type.mismatch', `a scenario function key must be a call of a declared function, like has_item(ledger)`, where(p)))
        continue
      }
      const problem = checkValue(r.type, value, schema, entities)
      if (problem) out.push(place({ ...problem, message: `${problem.message} (${r.expr.callee}() returns ${tyName(r.type)})` }, where(p)))
    }
    ;(s.seen ?? []).forEach((key, i) => {
      const p = where(at(at(sp, 'seen'), i))
      const { uid, entity } = splitMemoryKey(key)
      const owner = uidOwner(project, uid)
      if (!owner) { out.push(diag('ref.unknown_uid', `no line or node has uid ${uid}`, p)); return }
      if (entity !== undefined && !entities.entries.has(entity)) { out.push(diag('ref.unknown_entity', `no entity "${entity}"`, p)); return }
      if (owner.memory === 'per_partner' && entity === undefined) out.push(diag('memory.bad_key', `${uid} is remembered per partner: write ${uid}@<entity id>`, p))
      if (owner.memory === 'global' && entity !== undefined) out.push(diag('memory.bad_key', `${uid} is remembered once for everyone: write it without @${entity}`, p))
    })
  }
  return out
}
