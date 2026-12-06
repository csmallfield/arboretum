/*
 * bdf4/validate-conversation.ts — semantic checks inside one conversation:
 * its roles, params, entries and dispatch block; every expression, text,
 * set target, command and speaker (via sites.ts); calls, jumps and includes;
 * Check nodes against their models; and the shape of each action.
 *
 * Routing and flow are validate-flow.ts; layout files validate-layout.ts.
 */

import { variablesWithHead } from './deps'
import { at, diag, place, type Diagnostic, type Where } from './diagnostics'
import { conversationScopes, dispatchActorType, partnerType, type LoadedConversation, type Project } from './model'
import { RESERVED_NAMES } from './names'
import { walkExpr, type Expr } from './expr'
import { entityHeadType, assignable, isNumeric, parseTypeName, resolveName, tyName, tyOf, type Resolution, type Scope, type Ty } from './scope'
import { argType } from './ty'
import { isLocalJump } from './routing'
import { actionsOf, conversationRefsOf, nodePath, sitesOf, tagListsOf, type Site } from './sites'
import { checkText } from './text'
import { checkExpr } from './typecheck'
import type { Action, ConversationFile, SetOp } from './types'
import { checkValue, compareBindings } from './values'
import { describeResolution } from './validate-schema'

/** Which set operators each target type accepts. */
function operatorsFor(t: Ty): readonly SetOp[] {
  if (t.k === 'unknown') return ['=', '+=', '-=', '*=', '/=']
  if (isNumeric(t)) return ['=', '+=', '-=', '*=', '/=']
  if (t.k === 'string') return ['=', '+=']
  return ['=']
}

/** An action with exactly one of set / cmd; other actions are reported as action.kind and skipped. */
function wellFormed(a: Action): boolean {
  return (a.set !== undefined) !== (a.cmd !== undefined)
}

export function validateConversation(project: Project, conv: LoadedConversation): Diagnostic[] {
  const out: Diagnostic[] = []
  const file = conv.path
  const c = conv.file
  const { schema, entities, index } = project
  const scopes = conversationScopes(project, c)
  const where = (path: string, uid?: string): Where => ({ file, path, uid })
  const emit = (code: Diagnostic['code'], message: string, path: string, uid?: string) => out.push(diag(code, message, where(path, uid)))

  // ── roles and params: types, reserved names, clashes ──
  const heads = (name: string, kind: string, path: string) => {
    if (RESERVED_NAMES.has(name)) emit('name.reserved', `"${name}" is reserved and cannot name a ${kind}`, path)
    else if (entities.entries.has(name)) emit('name.ambiguous', `${kind} "${name}" has the same name as an entity id`, path)
    else if (schema.enums.has(name)) emit('name.ambiguous', `${kind} "${name}" has the same name as an enum`, path)
  }
  for (const [role, typeName] of Object.entries(c.roles ?? {})) {
    const path = at('roles', role)
    heads(role, 'role', path)
    const t = parseTypeName(typeName, schema)
    if (!t) emit('ref.unknown_type', `"${typeName}" is not a type`, path)
    else if (t.k !== 'ref') emit('type.mismatch', `a role must have a ref:<entity type> type, found ${typeName}`, path)
  }
  for (const [name, p] of Object.entries(c.params ?? {})) {
    const path = at('params', name)
    heads(name, 'param', path)
    if (c.roles?.[name] !== undefined) emit('name.ambiguous', `"${name}" is both a role and a param`, path)
    const t = parseTypeName(p.type, schema)
    if (!t) emit('ref.unknown_type', `"${p.type}" is not a type`, at(path, 'type'))
    if (t && p.default !== undefined) {
      const problem = checkValue(t, p.default, schema, entities)
      if (problem) out.push(place(problem, where(at(path, 'default'))))
    }
  }
  // the declared partner type
  if (c.partner !== undefined) {
    const t = parseTypeName(c.partner, schema)
    if (!t) emit('ref.unknown_type', `"${c.partner}" is not a type`, 'partner', c.uid)
    else if (t.k !== 'ref') emit('type.mismatch', `partner must have a ref:<entity type> type, found ${c.partner}`, 'partner', c.uid)
  }
  const ownPartner = partnerType(project, c)
  if (c.memory === 'per_partner' && c.partner === undefined) emit('memory.needs_partner', 'a per_partner conversation must declare its partner type', 'memory', c.uid)

  // variables a role or param would shadow
  const localHeads = new Set([...Object.keys(c.roles ?? {}), ...Object.keys(c.params ?? {})])
  for (const [name, v] of [...localHeads].flatMap(h => variablesWithHead(schema.variables, h))) {
    const head = name.split('.')[0]
    const other = resolveName(name, scopes.base, { skipVariables: true })
    const path = c.roles?.[head] !== undefined ? at('roles', head) : at('params', head)
    if (other.k !== 'error') emit('name.ambiguous', `variable "${name}" (${v.file}) also reads as ${describeResolution(other.k)} in this conversation`, path)
  }

  // ── entries ──
  if (c.entries.start === undefined) emit('entry.missing_start', 'the conversation has no "start" entry', 'entries', c.uid)
  const ownNodes = new Set(c.nodes.map(n => n.uid))
  for (const [name, target] of Object.entries(c.entries)) {
    if (!ownNodes.has(target) && !conv.droppedUids.has(target)) {
      emit('ref.unknown_node', `entry "${name}" points to ${target}, which is not a node of this conversation`, at('entries', name))
    }
  }

  // ── interruptions ──
  if (c.on_resume !== undefined) {
    if (c.entries[c.on_resume] === undefined) emit('ref.unknown_entry', `on_resume names "${c.on_resume}", which is not an entry of this conversation`, 'on_resume', c.uid)
    if (c.interrupt !== 'suspend') emit('interrupt.resume_ignored', `on_resume is only played when a suspended dialogue resumes, and this conversation's interrupt is ${c.interrupt ?? 'abandon'}`, 'on_resume', c.uid)
  }

  // ── dispatch ──
  if (c.dispatch && (c.kind === 'topic' || c.kind === 'logic')) emit('dispatch.kind', `a ${c.kind} is ${c.kind === 'topic' ? 'called or included' : 'called or run()'}, never dispatched or started at top level`, 'dispatch', c.uid)

  // ── logic graphs: no content ──
  if (c.kind === 'logic') {
    for (const [ni, node] of c.nodes.entries()) {
      if (node.type === 'line' || node.type === 'choice') emit('logic.content', `a logic graph has no content: a ${node.type === 'line' ? 'Line' : 'Choice'} cannot be part of one`, nodePath(ni), node.uid)
    }
  }
  if (c.dispatch?.entity !== undefined) {
    const t = dispatchActorType(project, c.dispatch.entity)
    if (t === undefined) emit('ref.unknown_entity', `dispatch entity "${c.dispatch.entity}" is neither an entity id nor an entity type`, 'dispatch.entity', c.uid)
    else if (ownPartner !== null && t !== ownPartner) emit('partner.mismatch', `dispatch entity "${c.dispatch.entity}" is a ${t}, but the conversation's partner is ${ownPartner}`, 'dispatch.entity', c.uid)
  }

  // ── tags (§6.7): bare dispatch tags in dispatch.tags, <namespace>:<tag> everywhere else ──
  for (const list of tagListsOf(c)) {
    list.tags.forEach((tag, i) => {
      const problem = tagProblem(schema, tag, list.dispatch)
      if (problem) emit('tag.unknown', problem, at(list.path, i), list.uid)
    })
  }

  // ── actions: exactly one kind, members that fit it ──
  for (const { action, path, node } of actionsOf(c)) {
    if (!wellFormed(action)) {
      emit('action.kind', action.set !== undefined ? 'an action cannot both set and run a command' : 'an action needs "set" or "cmd"', path, node.uid)
      continue
    }
    const misplaced = action.set !== undefined
      ? (['args', 'wait', 'at'] as const).filter(m => action[m] !== undefined)
      : (['op', 'to'] as const).filter(m => action[m] !== undefined)
    for (const m of misplaced) {
      const why = action.set !== undefined ? (m === 'at' ? 'assignments are never deferred; only commands take "at"' : `"${m}" belongs to commands`) : `"${m}" belongs to set actions`
      emit('struct.misplaced_member', why, at(path, m), node.uid)
    }
    if (action.set !== undefined && action.to === undefined) emit('struct.missing_member', 'a set action needs "to"', path, node.uid)
  }

  // ── every expression, text, target, command and speaker ──
  for (const site of sitesOf(c)) {
    if ('action' in site && site.action && !wellFormed(site.action)) continue
    const scope = site.node ? scopes.node(site.node) : scopes.dispatch
    checkSite(project, conv, site, scope, out)
  }

  // ── calls, jumps, includes ──
  for (const ref of conversationRefsOf(c)) {
    const target = index.conversationByAddress.get(ref.target)
    const uid = ref.node.uid
    if (!target) { emit('ref.unknown_conversation', `no conversation "${ref.target}"`, ref.path, uid); continue }
    const t = target.file
    if (c.kind === 'logic' && ref.kind !== 'include' && t.kind !== 'logic') emit('logic.target', `a logic graph can only ${ref.kind} other logic graphs; "${ref.target}" is a ${t.kind ?? 'scene'}`, ref.path, uid)
    // partner: handed over explicitly (Call, Jump), else passed on implicitly
    const handed = ref.node.type === 'call' || ref.node.type === 'jump' ? ref.node.partner : undefined
    const refPath = ref.kind === 'include' ? ref.path : nodePath(c.nodes.indexOf(ref.node))
    if (handed !== undefined) {
      if (t.partner === undefined) emit('binding.unknown', `"${ref.target}" declares no partner to hand over`, at(refPath, 'partner'), uid)
    } else if (t.partner !== undefined) {
      const theirs = partnerType(project, t)
      if (c.partner === undefined) emit('partner.missing', `"${ref.target}" needs a partner (${t.partner}), and this conversation declares none to pass on`, ref.path, uid)
      else if (theirs !== null && ownPartner !== null && theirs !== ownPartner) emit('partner.mismatch', `"${ref.target}" needs a ${theirs} partner; this conversation's partner is a ${ownPartner}`, ref.path, uid)
    }
    if (ref.kind === 'include') {
      if (t.kind !== 'topic') emit('include.not_topic', `"${ref.target}" is a ${t.kind ?? 'scene'}; only a topic can be included`, ref.path, uid)
      const start = t.nodes.find(n => n.uid === t.entries.start)
      if (start?.type !== 'choice') {
        emit('include.not_choice', `"${ref.target}" cannot be included: its start entry is not a Choice`, ref.path, uid)
      } else if (start.options.some(o => 'include' in o)) {
        emit('include.nested', `the start Choice of "${ref.target}" itself includes other options; includes do not nest`, ref.path, uid)
      }
      const unbindable = [...Object.keys(t.roles ?? {}), ...Object.entries(t.params ?? {}).filter(([, p]) => p.default === undefined).map(([n]) => n)]
      if (unbindable.length > 0) emit('include.unbindable', `"${ref.target}" has roles or params without defaults (${unbindable.join(', ')}), which an include cannot bind`, ref.path, uid)
      continue
    }
    const node = ref.node
    if (node.type !== 'call' && node.type !== 'jump') continue
    const np = nodePath(c.nodes.indexOf(node))
    if (node.entry !== undefined && t.entries[node.entry] === undefined) emit('ref.unknown_entry', `"${ref.target}" has no entry "${node.entry}"`, at(np, 'entry'), uid)
    const declared = [...Object.keys(t.params ?? {}), ...Object.keys(t.roles ?? {})]
    const required = [...Object.entries(t.params ?? {}).filter(([, p]) => p.default === undefined).map(([n]) => n), ...Object.keys(t.roles ?? {})]
    const b = compareBindings(Object.keys(node.args ?? {}), declared, required)
    for (const n of b.missing) emit('binding.missing', `"${ref.target}" needs "${n}"${t.roles?.[n] !== undefined ? ' (a role)' : ''}`, np, uid)
    for (const n of b.unknown) emit('binding.unknown', `"${ref.target}" has no param or role "${n}"`, at(at(np, 'args'), n), uid)
  }
  for (const [ni, node] of c.nodes.entries()) {
    if (node.type !== 'jump' || !isLocalJump(node.target)) continue
    for (const m of ['entry', 'args', 'partner'] as const) {
      if (node[m] !== undefined) emit('struct.misplaced_member', `a #uid jump stays in this file and takes no "${m}"`, at(nodePath(ni), m), node.uid)
    }
  }

  // ── check nodes ──
  for (const [ni, node] of c.nodes.entries()) {
    if (node.type !== 'check') continue
    const np = nodePath(ni)
    const model = schema.checkModels.get(node.model)?.decl
    if (!model) { emit('ref.unknown_check_model', `no check model "${node.model}"`, at(np, 'model'), node.uid); continue }
    const given = Object.keys(node.outcomes ?? {})
    const b = compareBindings(given, model.outcomes, model.outcomes)
    if (b.missing.length || b.unknown.length) {
      const parts = [b.missing.length ? `missing ${b.missing.join(', ')}` : '', b.unknown.length ? `not in the model: ${b.unknown.join(', ')}` : ''].filter(Boolean)
      emit('check.outcomes_mismatch', `outcomes must be exactly ${model.outcomes.join(', ')} (${parts.join('; ')})`, at(np, 'outcomes'), node.uid)
    }
  }

  return out
}

function checkSite(project: Project, conv: LoadedConversation, site: Site, scope: Scope, out: Diagnostic[]): void {
  const file = conv.path
  const uid = site.node?.uid
  const w = (span?: Where['span']): Where => ({ file, path: site.path, uid, span })
  const emit = (code: Diagnostic['code'], message: string) => out.push(diag(code, message, w()))
  const expr = (src: string) => {
    const r = checkExpr(src, scope)
    for (const d of r.diagnostics) out.push(place(d, w()))
    return r
  }

  switch (site.k) {
    case 'speaker': {
      // a speaker is always an entity: resolve it as one (rule b), not as a general name
      const entityType = site.name.includes('.') ? undefined : entityHeadType(site.name, scope)
      if (entityType === null) { emit('ref.unknown_speaker', '"partner" is unknown here: the conversation declares no "partner": "ref:<CastType>"'); return }
      if (entityType === undefined) { emit('ref.unknown_speaker', `speaker "${site.name}" is not an entity id, a role, partner or pc`); return }
      if (project.schema.types.get(entityType)?.decl.speaks !== true) emit('ref.not_a_speaker', `"${site.name}" is a ${entityType}, which cannot speak (its entity type needs "speaks": true)`)
      return
    }
    case 'text': {
      const r = checkText(site.src, scope)
      for (const d of r.diagnostics) out.push(place(d, w()))
      return
    }
    case 'set_target': {
      const r = resolveName(site.name, scope)
      if (r.k === 'error') { out.push(place(r.diag, w())); return }
      if (!isWritable(r)) { emit('type.not_writable', `"${site.name}" is ${describeTarget(r)} and cannot be set`); return }
      const op = site.action.op ?? '='
      if (!operatorsFor(r.type).includes(op)) emit('type.bad_operator', `'${op}' does not apply to ${tyName(r.type)}`)
      return
    }
    case 'command': {
      const cmd = project.schema.commands.get(site.name)?.decl
      if (!cmd) { emit('ref.unknown_command', `no command "${site.name}"`); return }
      const declared = (cmd.args ?? []).map(a => a.name)
      const b = compareBindings(Object.keys(site.action.args ?? {}), declared, declared)
      for (const n of b.missing) emit('binding.missing', `command ${site.name} needs argument "${n}"`)
      for (const n of b.unknown) out.push(diag('binding.unknown', `command ${site.name} has no argument "${n}"`, { file, uid, path: at(at(site.actionPath, 'args'), n) }))
      if (site.action.wait !== undefined && cmd.blocking !== true) {
        out.push(diag('action.wait_ignored', `${site.name} is not blocking, so "wait" has no effect`, { file, uid, path: at(site.actionPath, 'wait') }))
      }
      if (conv.file.kind === 'logic' && cmd.blocking === true && site.action.wait !== false && site.action.at !== 'end') {
        out.push(diag('logic.blocking', `${site.name} blocks, and a logic graph has no one to wait for (add "wait": false)`, { file, uid, path: site.actionPath }))
      }
      if (conv.file.kind === 'bark' && cmd.blocking === true && site.action.wait !== false && site.action.at !== 'end') {
        out.push(diag('flow.blocking_in_bark', `${site.name} blocks, and a bark cannot wait: the bark would end here (add "wait": false)`, { file, uid, path: site.actionPath }))
      }
      return
    }
    case 'expr': {
      if (site.src.trim() === '' && /\.cases\[\d+\]\.when$/.test(site.path)) {
        out.push(diag('flow.empty_when', 'this case has no condition yet: it is never taken until one is written', { file, uid, path: site.path }))
        return
      }
      const r = expr(site.src)
      const t = r.type
      if (t.k === 'unknown') return
      switch (site.role) {
        case 'gate':
          if (t.k !== 'bool') emit('type.not_bool', `a when must be bool, found ${tyName(t)}`)
          if (site.option?.once && r.expr && seesItself(r.expr, site.option.uid)) {
            out.push(diag('option.redundant_once', `once already hides this option after it is picked; "seen(${site.option.uid})" is redundant`, { file, path: site.path, uid: site.option.uid }))
          }
          return
        case 'check_input': case 'check_difficulty':
          if (!isNumeric(t)) emit('type.mismatch', `${site.role === 'check_input' ? 'input' : 'difficulty'} must be a number, found ${tyName(t)}`)
          return
        case 'set_value': {
          const target = resolveName(site.action!.set!, scope)
          if (target.k === 'error' || !isWritable(target)) return
          const want = target.type
          const op = site.action!.op ?? '='
          if (!operatorsFor(want).includes(op)) return
          if (!assignable(want, t)) emit('type.mismatch', `"${site.action!.set}" is ${tyName(want)}, but "to" is ${tyName(t)}`)
          return
        }
        case 'command_arg': {
          const decl = argType(project.schema.commands.get(site.action!.cmd!)?.decl.args, site.arg!)
          if (decl === undefined) return
          const want = tyOf(decl, project.schema)
          if (!assignable(want, t)) emit('type.mismatch', `argument "${site.arg}" must be ${tyName(want)}, found ${tyName(t)}`)
          return
        }
        case 'call_partner': {
          const node = site.node
          if (!node || (node.type !== 'call' && node.type !== 'jump')) return
          const target = project.index.conversationByAddress.get(node.target)?.file
          const want = target && partnerType(project, target)
          if (want && !assignable({ k: 'ref', entityType: want }, t)) emit('type.mismatch', `partner must be a ${want}, found ${tyName(t)}`)
          return
        }
        case 'call_arg': {
          const node = site.node
          if (!node || (node.type !== 'call' && node.type !== 'jump')) return
          const target = project.index.conversationByAddress.get(node.target)?.file
          if (!target) return
          const want = bindingType(project, target, site.arg!)
          if (want && !assignable(want, t)) emit('type.mismatch', `"${site.arg}" must be ${tyName(want)}, found ${tyName(t)}`)
          return
        }
      }
    }
  }
}

/** Why a tag is not declared (§6.7), or undefined. Dispatch reads bare tags of the `dispatch` namespace; every other tag is written <namespace>:<tag>. */
function tagProblem(schema: Project['schema'], tag: string, dispatch: boolean): string | undefined {
  const colon = tag.indexOf(':')
  if (dispatch) {
    if (colon >= 0) return `dispatch tags are written bare ("${tag.slice(colon + 1)}"), from the dispatch namespace`
    return schema.tags.get('dispatch')?.decl.includes(tag) ? undefined : `"${tag}" is not declared in the dispatch tag namespace`
  }
  if (colon < 0) return `"${tag}" needs its namespace: write <namespace>:${tag}`
  const ns = tag.slice(0, colon)
  const list = schema.tags.get(ns)?.decl
  if (!list) return `"${ns}" is not a declared tag namespace`
  return list.includes(tag.slice(colon + 1)) ? undefined : `"${tag.slice(colon + 1)}" is not declared in the ${ns} tag namespace`
}

function bindingType(project: Project, target: ConversationFile, name: string): Ty | undefined {
  const p = target.params?.[name]
  if (p) return tyOf(p.type, project.schema)
  const role = target.roles?.[name]
  if (role !== undefined) return tyOf(role, project.schema)
  return undefined
}

function isWritable(r: Resolution): r is Extract<Resolution, { k: 'variable' | 'entity_variable' }> {
  return (r.k === 'variable' || r.k === 'entity_variable') && r.writable
}

function describeTarget(r: Resolution): string {
  if (r.k === 'variable' || r.k === 'entity_variable') return 'a game variable with read access'
  return describeResolution(r.k)
}

/** Does the expression call seen() on the given uid? */
function seesItself(e: Expr, uid: string): boolean {
  let found = false
  walkExpr(e, n => { if (n.k === 'call' && n.callee === 'seen' && n.args[0]?.k === 'name' && n.args[0].name === uid) found = true })
  return found
}
