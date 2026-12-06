/*
 * bdf4/save.ts — save state (spec §10.4): the blob and tolerant restore.
 *
 * The blob holds only dialogue-owned state; game-owned variables are the
 * game's to save.
 *
 *   format, version   "bdf-save", 3
 *   content           SHA-256 of the pack's index.json the save was made with
 *   entities          persistent registered entities (id, type, fields, overrides), by id
 *   variables         dialogue-owned values that were set ("flag.met": true, "marta.rep": "friend")
 *   seen              memory key → count
 *   checks            memory key of a check node → { outcome, input, difficulty }
 *   picks             memory key of a Line or Select → { cursor, order? }
 *                     (a memory key is the uid, or uid@<entity id> for a uid of a
 *                     per_partner conversation, §10.4)
 *   random            the generator state
 *   deferred          commands queued with at: "end", with evaluated args (wait: awaited at the End)
 *   stack             the call stack, bottom first: each frame as runtime.ts keeps it
 *                     (conversation, node, phase, partner, roles, params as JSON, result,
 *                     and the resting phase's data: variant, options, check, command, action)
 *   parked            a suspended dialogue: its stack, deferred queue and run-scope values
 *   closing           a dialogue past its End waiting on a blocking deferred command
 *
 * Nothing keyed to an ephemeral registered entity is written (its per-entity
 * variables, its memory keys); values naming one are, and survive restore
 * only if the entity is registered by then.
 *
 * Maps are written with sorted keys, so equal states give equal blobs.
 *
 * Restore never throws and tolerates stale content (a newer pack):
 *   - registered entities first: the save's persistent ones replace the
 *     runtime's persistent registrations; ephemeral registrations stay;
 *   - a different `content` hash is reported (contentChanged), not refused;
 *   - unknown uids, memory keys whose entity id is unknown or that no longer
 *     fit their conversation's memory mode, undeclared or
 *     no-longer-dialogue-owned variables and values that no longer fit their
 *     type are dropped and reported;
 *   - deferred commands that are no longer declared are dropped;
 *   - the lowest stack frame that points at missing content (conversation,
 *     node, variant, option, role, command, check model) is dropped with
 *     everything above it; the frame below resumes as if its callee had
 *     ended without a result; if no frame remains the dialogue ends as at
 *     an End (deferred commands are delivered).
 *   - the parked dialogue's frames are unwound the same way (none left: it is
 *     abandoned); a waited-for deferred command is waited for again.
 * A blob that is not a bdf-save version 3 restores nothing.
 */

import type { CommandArg, CommandCall, Step } from './host'
import type { PackNode } from './pack'
import type { PickState } from './pick'
import { drain } from './closing'
import type { CheckRecord, Frame, Phase, RuntimeCore } from './core'
import { abandonParked } from './interrupts'
import { pump } from './machine'
import { present } from './steps'
import type { RuntimeError } from './runtime-errors'
import { RUNTIME_ID } from './entities'
import { argType } from './ty'
import type { JsonScalar, Uid } from './types'
import { fromJson, toJson, type Value } from './value'

export interface SavedFrame extends Omit<Frame, 'params'> {
  params: Record<string, JsonScalar>
}

/** A persistent registered entity, as a save holds it. */
export interface SavedEntity {
  id: string
  type: string
  fields: Record<string, JsonScalar>
  variables?: Record<string, JsonScalar>
}

export interface SaveBlob {
  format: 'bdf-save'
  version: 3
  content: string
  /** persistent registered entities, sorted by id (ephemeral ones are the host's) */
  entities: SavedEntity[]
  variables: Record<string, JsonScalar>
  /** memory key (uid, or uid@<entity id>) → count */
  seen: Record<string, number>
  checks: Record<string, CheckRecord>
  picks: Record<string, PickState>
  random: number
  /** wait: awaited when the dialogue reaches its End (a blocking deferred command); args in declaration order */
  deferred: { cmd: string; args: CommandArg[]; wait?: true; node: Uid }[]
  stack: SavedFrame[]
  /** a dialogue interrupt() suspended: its stack, deferred queue and run-scope values */
  parked?: { stack: SavedFrame[]; deferred: SaveBlob['deferred']; variables: Record<string, JsonScalar> }
  /** present when the dialogue reached its End and is delivering its deferred queue: the End's result, and the blocking deferred command it waits for */
  closing?: { result?: string; waiting?: { cmd: string; args: CommandArg[]; node: Uid } }
}

export interface RestoreReport {
  ok: boolean
  /** the save was made with a different pack index */
  contentChanged: boolean
  /** problems found while restoring (also in runtime.errors) */
  errors: RuntimeError[]
  /** the step the runtime now rests on */
  step: Step
}

const sorted = <T>(m: Iterable<[string, T]>): Record<string, T> =>
  Object.fromEntries([...m].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T

export function saveRuntime(rt: RuntimeCore): SaveBlob {
  // nothing keyed to an ephemeral entity is saved: its per-entity variables, its per-partner memory
  const ephemeral = (id: string | undefined) => id !== undefined && rt.entities.isEphemeral(id)
  const keyed = (key: string) => ephemeral(key.includes('@') ? key.slice(key.indexOf('@') + 1) : undefined)
  const entityOf = (key: string) => { const r = rt.vars.ref(key); return r?.k === 'entity' ? r.entity : undefined }
  return {
    format: 'bdf-save',
    version: 3,
    content: rt.program.contentHash,
    entities: rt.entities.persistent().map(([id, d]) => ({ id, type: d.type, fields: { ...d.fields }, ...(d.variables ? { variables: { ...d.variables } } : {}) })),
    variables: sorted([...rt.vars.values].filter(([k]) => !ephemeral(entityOf(k))).map(([k, v]) => [k, toJson(v)])),
    seen: sorted([...rt.seen].filter(([k]) => !keyed(k))),
    checks: sorted([...rt.checks].filter(([k]) => !keyed(k)).map(([k, v]) => [k, { ...v }])),
    picks: sorted([...rt.picks].filter(([k]) => !keyed(k)).map(([k, v]) => [k, clone(v)])),
    random: rt.rng.state,
    deferred: rt.deferred.map(savedDeferred),
    stack: rt.stack.map(savedFrame),
    ...(rt.parked ? { parked: {
      stack: rt.parked.stack.map(savedFrame),
      deferred: rt.parked.deferred.map(savedDeferred),
      variables: sorted([...rt.parked.run].filter(([k]) => !ephemeral(entityOf(k))).map(([k, v]) => [k, toJson(v)])),
    } } : {}),
    ...(rt.closing ? { closing: {
      ...(rt.closing.result !== undefined ? { result: rt.closing.result } : {}),
      ...(rt.closing.waiting ? { waiting: { cmd: rt.closing.waiting.cmd, args: copyArgs(rt.closing.waiting.args), node: rt.closing.waiting.node } } : {}),
    } } : {}),
  }
}

type SavedDeferred = SaveBlob['deferred'][number]
const copyArgs = (args: readonly CommandArg[]): CommandArg[] => args.map(a => ({ name: a.name, value: a.value }))
const savedDeferred = (d: CommandCall): SavedDeferred => ({ cmd: d.cmd, args: copyArgs(d.args), ...(d.wait ? { wait: true as const } : {}), node: d.node })
const savedFrame = (f: Frame): SavedFrame => ({ ...clone({ ...f, params: {} }), params: sorted(Object.entries(f.params).map(([k, v]) => [k, toJson(v)])) })

const PHASES: readonly Phase[] = ['enter', 'actions', 'command', 'line', 'options', 'check', 'call', 'include']
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

export function restoreRuntime(rt: RuntimeCore, blob: unknown): RestoreReport {
  const before = rt.errors.length
  const report = (ok: boolean, contentChanged: boolean, step: Step): RestoreReport =>
    ({ ok, contentChanged, errors: rt.errors.slice(before), step })
  if (!isObj(blob) || blob.format !== 'bdf-save' || blob.version !== 3) {
    rt.error('save.bad_format', 'not a bdf-save version 3 blob')
    return report(false, false, rt.step)
  }
  const { program } = rt
  /** keep a memory key, or report why it is dropped */
  const known = (key: string, what: string): boolean => {
    const k = program.checkMemoryKey(key, rt.entities)
    if (k === 'unknown_uid') rt.error('save.unknown_uid', `${what}: no uid ${key}`)
    else if (k === 'bad_key') rt.error('save.bad_key', `${what}: ${key} names no entity, or does not fit its conversation's memory`)
    return k === 'ok'
  }

  rt.vars.values.clear(); rt.seen.clear(); rt.checks.clear(); rt.picks.clear()
  rt.deferred = []; rt.stack = []; rt.closing = undefined
  const contentChanged = blob.content !== program.contentHash

  // registered entities first, so everything else can name them: the save's persistent ones replace
  // the persistent registrations; ephemeral ones the host has registered stay (they are the host's)
  for (const [id, r] of [...rt.entities.registered]) if (!r.ephemeral) rt.entities.remove(id)
  const added: SavedEntity[] = []
  for (const e of Array.isArray(blob.entities) ? blob.entities : []) {
    const ok = isObj(e) && typeof e.id === 'string' && RUNTIME_ID.test(e.id) && !rt.entities.entries.has(e.id)
      && typeof e.type === 'string' && program.schema.types.has(e.type) && isObj(e.fields) && (e.variables === undefined || isObj(e.variables))
    if (!ok) { rt.error('save.bad_entity', `a saved entity (${isObj(e) ? String(e.id) : '?'}) is malformed, of an unknown type, or its id is taken`); continue }
    const saved = e as unknown as SavedEntity
    rt.entities.add(saved.id, { type: saved.type, fields: { ...saved.fields }, ...(saved.variables ? { variables: { ...saved.variables } } : {}) }, false)
    added.push(saved)
  }
  // then their fields and overrides, which may name each other
  for (const e of added) {
    const type = program.schema.types.get(e.type)!.decl
    const fieldsFit = Object.keys(e.fields).every(f => type.fields?.[f] !== undefined)
      && Object.entries(type.fields ?? {}).every(([f, t]) => fromJson(program.type(t), e.fields[f], program.schema, rt.entities))
    const varsFit = Object.entries(e.variables ?? {}).every(([v, j]) => {
      const d = type.variables?.[v]
      return d !== undefined && d.owner !== 'game' && fromJson(program.type(d.type), j, program.schema, rt.entities)
    })
    if (!fieldsFit || !varsFit) { rt.error('save.bad_entity', `the saved entity ${e.id} no longer fits ${e.type}`); rt.entities.remove(e.id) }
  }

  for (const [key, j] of Object.entries(isObj(blob.variables) ? blob.variables : {})) {
    const r = rt.vars.ref(key)
    if (!r || r.decl.owner === 'game') { rt.error('save.unknown_variable', `"${key}" is not a dialogue-owned variable`); continue }
    const v = fromJson(program.type(r.decl.type), j, program.schema, rt.entities)
    if (!v) { rt.error('save.bad_value', `${JSON.stringify(j)} does not fit "${key}" (${r.decl.type})`); continue }
    rt.vars.values.set(r.key, v)
  }
  for (const [key, n] of Object.entries(isObj(blob.seen) ? blob.seen : {})) {
    if (!known(key, 'seen')) continue
    if (typeof n === 'number' && Number.isInteger(n) && n > 0) rt.seen.set(key, n)
  }
  for (const [key, c] of Object.entries(isObj(blob.checks) ? blob.checks : {})) {
    if (!known(key, 'checks')) continue
    if (isObj(c) && typeof c.outcome === 'string' && typeof c.input === 'number' && typeof c.difficulty === 'number') {
      rt.checks.set(key, { outcome: c.outcome, input: c.input, difficulty: c.difficulty })
    }
  }
  for (const [key, p] of Object.entries(isObj(blob.picks) ? blob.picks : {})) {
    if (!known(key, 'picks')) continue
    if (isObj(p) && typeof p.cursor === 'number') rt.picks.set(key, { cursor: p.cursor, ...(Array.isArray(p.order) ? { order: p.order.filter(x => typeof x === 'number') } : {}) })
  }
  if (typeof blob.random === 'number') rt.rng.state = blob.random >>> 0
  rt.deferred = deferredFrom(rt, blob.deferred)

  // the parked dialogue: its frames as for the stack (unwound at the lowest stale frame); if none is
  // left it is closed as abandoned (its deferred commands delivered, the host told)
  rt.parked = undefined
  if (isObj(blob.parked)) {
    const p = blob.parked
    const deferred = deferredFrom(rt, p.deferred)
    const stack = framesFrom(rt, p.stack)
    const run = new Map<string, Value>()
    for (const [key, j] of Object.entries(isObj(p.variables) ? p.variables : {})) {
      const r = rt.vars.ref(key)
      const v = r && r.decl.owner !== 'game' && r.decl.scope === 'run' ? fromJson(program.type(r.decl.type), j, program.schema, rt.entities) : null
      if (v) run.set(key, v)
      else rt.error('save.bad_value', `parked run-scope value "${key}" dropped`)
    }
    rt.parked = { stack, deferred, run }
    if (stack.length === 0) abandonParked(rt)
  }

  // a dialogue that had reached its End, waiting for a blocking deferred command: it waits again (not re-delivered)
  if (isObj(blob.closing)) {
    const c = blob.closing
    rt.closing = typeof c.result === 'string' ? { result: c.result } : {}
    const w = c.waiting
    const args = isObj(w) && typeof w.cmd === 'string' && program.schema.commands.has(w.cmd) ? commandArgs(rt, w.cmd, w.args) : null
    if (isObj(w) && args) {
      rt.closing.waiting = { cmd: w.cmd as string, args, wait: true, deferred: true, node: typeof w.node === 'string' ? w.node : '' }
      return report(true, contentChanged, rt.step = { kind: 'command', command: rt.closing.waiting })
    }
    if (w !== undefined) rt.error('save.unknown_command', 'the deferred command the dialogue was waiting for is no longer declared, or its arguments no longer fit')
    return report(true, contentChanged, drain(rt))
  }

  const saved = Array.isArray(blob.stack) ? blob.stack : []
  rt.stack = framesFrom(rt, saved)
  if (saved.length === 0) return report(true, contentChanged, rt.step = rt.parked ? { kind: 'suspended' } : { kind: 'end' })
  const top = rt.stack[rt.stack.length - 1]
  const step = top && rt.stack.length === saved.length && ['line', 'options', 'command', 'check'].includes(top.phase) ? present(rt, top) : pump(rt)
  return report(true, contentChanged, step)
}

/** Saved deferred commands still declared and whose arguments still fit (others dropped, reported). */
function deferredFrom(rt: RuntimeCore, raw: unknown): CommandCall[] {
  const out: CommandCall[] = []
  for (const d of Array.isArray(raw) ? raw : []) {
    if (!isObj(d) || typeof d.cmd !== 'string' || !rt.program.schema.commands.has(d.cmd)) { rt.error('save.unknown_command', `deferred: command ${isObj(d) ? String(d.cmd) : '?'} is not declared`); continue }
    const args = commandArgs(rt, d.cmd, d.args)
    if (!args) { rt.error('save.bad_value', `deferred: the arguments of ${d.cmd} no longer fit it`); continue }
    out.push({ cmd: d.cmd, args, wait: d.wait === true, deferred: true, node: typeof d.node === 'string' ? d.node : '' })
  }
  return out
}

/** Saved frames, bottom first, up to (not including) the lowest one that points at missing content (reported). */
function framesFrom(rt: RuntimeCore, raw: unknown): Frame[] {
  const out: Frame[] = []
  for (const r of Array.isArray(raw) ? raw : []) {
    const f = frameFrom(rt, r)
    if (!f) { rt.error('save.stale_frame', `a saved frame (${isObj(r) ? `${String(r.conversation)} ${String(r.node)}` : '?'}) points at content that no longer exists`); break }
    out.push(f)
  }
  return out
}

/** A saved frame as a live one, or null when it points at missing content. */
function frameFrom(rt: RuntimeCore, raw: unknown): Frame | null {
  const { program } = rt
  if (!isObj(raw) || typeof raw.conversation !== 'string' || typeof raw.node !== 'string' || !PHASES.includes(raw.phase as Phase)) return null
  const conv = program.conversation(raw.conversation)
  const node = conv?.nodes.get(raw.node)
  if (!conv || !node) return null
  const phase = raw.phase as Phase
  const f: Frame = { conversation: conv.chunk.uid, node: node.uid, phase, roles: {}, params: {} }

  if (raw.partner !== undefined) {
    if (typeof raw.partner !== 'string' || !rt.entities.entries.has(raw.partner)) return null
    f.partner = raw.partner
  }
  for (const [role, id] of Object.entries(isObj(raw.roles) ? raw.roles : {})) {
    if (!conv.roleNames.has(role) || typeof id !== 'string' || !rt.entities.entries.has(id)) return null
    f.roles[role] = id
  }
  for (const [name, j] of Object.entries(isObj(raw.params) ? raw.params : {})) {
    const decl = conv.chunk.params?.[name]
    const v = decl && fromJson(program.type(decl.type), j, program.schema, rt.entities)
    if (v) f.params[name] = v
    else rt.error('save.bad_value', `param "${name}" of ${conv.chunk.address} dropped`)
  }
  if (isObj(raw.result) && typeof raw.result.node === 'string' && typeof raw.result.value === 'string') f.result = { node: raw.result.node, value: raw.result.value }

  const option = typeof raw.option === 'string' ? raw.option : undefined
  const optionNode = option === undefined ? undefined : optionOf(node, option)
  if (option !== undefined && !optionNode) return null
  if (option !== undefined) f.option = option
  const actions = (optionNode ? optionNode.do : node.do) ?? []
  if (raw.action !== undefined) {
    if (typeof raw.action !== 'number' || raw.action < 0 || raw.action > actions.length) return null
    f.action = raw.action
  }
  switch (phase) {
    case 'line': {
      if (node.type !== 'line' || !node.variants.some(v => v.uid === raw.variant)) return null
      f.variant = raw.variant as string
      break
    }
    case 'options': {
      if (node.type !== 'choice' || !Array.isArray(raw.options)) return null
      const out: Frame['options'] = []
      for (const o of raw.options) {
        if (!isObj(o) || typeof o.uid !== 'string' || typeof o.conversation !== 'string') return null
        const c = program.conversation(o.conversation)
        const home = c && (c.chunk.uid === conv.chunk.uid ? node : c.nodes.get(c.chunk.entries.start))
        if (!home || !optionOf(home, o.uid)) return null
        out.push({ uid: o.uid, locked: o.locked === true, conversation: o.conversation })
      }
      f.options = out
      break
    }
    case 'command': {
      const c = raw.command
      if (!isObj(c) || typeof c.cmd !== 'string' || !program.schema.commands.has(c.cmd) || f.action === undefined || f.action >= actions.length) return null
      const args = commandArgs(rt, c.cmd, c.args)
      if (!args) return null
      f.command = { cmd: c.cmd, args, wait: true, deferred: false, node: node.uid }
      break
    }
    case 'check': {
      const c = raw.check
      if (node.type !== 'check' || !isObj(c) || typeof c.model !== 'string' || !program.schema.checkModels.has(c.model)) return null
      if (typeof c.outcome !== 'string' || typeof c.input !== 'number' || typeof c.difficulty !== 'number') return null
      f.check = {
        model: c.model, input: c.input, difficulty: c.difficulty, outcome: c.outcome, remembered: c.remembered === true,
        ...(typeof c.roll === 'number' ? { roll: c.roll, dice: Array.isArray(c.dice) ? c.dice.filter((x): x is number => typeof x === 'number') : [] } : {}),
      }
      break
    }
    case 'call': if (node.type !== 'call') return null; break
    case 'include': if (node.type !== 'choice') return null; break
  }
  if (raw.resume === true) f.resume = true
  if (f.variant === undefined && typeof raw.variant === 'string' && node.type === 'line' && node.variants.some(v => v.uid === raw.variant)) f.variant = raw.variant
  return f
}

/**
 * Saved command arguments (a list of { name, value }) checked against the command's declared types
 * (refs must name an entity now), in the command's declaration order; null when they no longer fit.
 */
function commandArgs(rt: RuntimeCore, cmd: string, raw: unknown): CommandArg[] | null {
  const decl = rt.program.schema.commands.get(cmd)?.decl
  if (!decl || !Array.isArray(raw)) return null
  const given = new Map<string, JsonScalar>()
  for (const a of raw) {
    if (!isObj(a) || typeof a.name !== 'string' || given.has(a.name)) return null
    const t = argType(decl.args, a.name)
    if (t === undefined || !fromJson(rt.program.type(t), a.value, rt.program.schema, rt.entities)) return null
    given.set(a.name, a.value as JsonScalar)
  }
  return (decl.args ?? []).filter(d => given.has(d.name)).map(d => ({ name: d.name, value: given.get(d.name)! }))
}

function optionOf(node: PackNode, uid: string) {
  return node.type === 'choice' ? node.options.find(o => 'uid' in o && o.uid === uid) as { do?: PackNode['do'] } | undefined : undefined
}
