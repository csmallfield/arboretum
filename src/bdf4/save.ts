/*
 * bdf4/save.ts — save state (spec §10.4): the blob and tolerant restore.
 *
 * The blob holds only dialogue-owned state, and only what a RESTING dialogue
 * is — never the reference runtime's internal execution phases, so any port
 * reads and writes the same blob. A runtime can only be saved while it rests
 * (save() from inside a host callback is refused, runtime.ts).
 *
 *   format, version   "bdf-save", 4
 *   content           SHA-256 of the pack's index.json the save was made with
 *   entities          persistent registered entities (id, type, fields, overrides), by id
 *   variables         dialogue-owned values that were set ("flag.met": true, "marta.rep": "friend")
 *   seen              memory key → count
 *   checks            memory key of a check node → { outcome, input, difficulty }, input and
 *                     difficulty as the value printer prints them (strings, §5.6, check.ts)
 *   picks             memory key of a Line or Select → { cursor, order? }
 *                     (a memory key is the uid, or uid@<entity id> for a uid of a
 *                     per_partner conversation, §10.4)
 *   random            the generator state
 *   deferred          commands queued with at: "end": { cmd, args: [{ name, value }], wait?, node }
 *   stack             the call stack, bottom first (frames, below)
 *   parked            a suspended dialogue: its stack, deferred queue and run-scope values
 *   closing           a dialogue past its End waiting on a blocking deferred command:
 *                     { result?, waiting: { cmd, args, node } }
 *
 * A frame is where one conversation is and with whom:
 *
 *   conversation, node   the conversation uid and the node it is at
 *   partner?, roles, params, result?   its bindings; result only while `node` is the node
 *                                      the Call it follows continues to (the result's string)
 *   resume?              true on the on_resume call of a resumed dialogue (§10.11)
 *   rest?                what it rests on: present on the top frame of a stack, and on the
 *                        frame an on_resume call sits on (the parked step it returns to).
 *                        Every other frame waits for its callee, and its node says how: a
 *                        Call node waits for a call, a Choice for an include.
 *
 * The resting descriptors are a closed set:
 *
 *   { kind: "line", variant }                          a line step: the variant picked
 *   { kind: "options", options: [{ uid, conversation, locked }] }   the menu as offered
 *   { kind: "check", input, difficulty, roll?, dice?, outcome, remembered }   the proposal
 *   { kind: "command", in: "node" | "option", option?, index, variant?, cmd, args }
 *                        a blocking command being waited for: in the node's `do` list or in an
 *                        option's `do` list (`option`: its line uid; for an included option the
 *                        frame is the included conversation's, at its start Choice), at
 *                        `index`; `variant`, on a Line, is the variant its text will show once
 *                        the remaining actions have run; cmd and args as delivered
 *
 * (Parked and closing are the blob's `parked` and `closing`.) Restore rebuilds
 * the runtime's frames from these, so the same step is presented again.
 *
 * Nothing keyed to an ephemeral registered entity is written (its per-entity
 * variables, its memory keys); values naming one are, and survive restore
 * only if the entity is registered by then. Maps are written with sorted
 * keys and read in sorted order, so equal states give equal blobs and nothing
 * depends on a JSON writer's key order.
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
 *     node, variant, option, role, command, check model, entity) is dropped
 *     with everything above it; the frame below continues as if its callee
 *     had ended without a result; if no frame remains the dialogue ends as at
 *     an End (deferred commands are delivered);
 *   - the parked dialogue's frames are unwound the same way (none left: it is
 *     abandoned); a waited-for deferred command is waited for again.
 * A blob that is not a bdf-save version 4 restores nothing.
 */

import type { CommandArg, CommandCall, Step } from './host'
import type { PackNode } from './pack'
import type { PickState } from './pick'
import { drain } from './closing'
import { optionOf, type CheckRecord, type Frame, type OfferedRef, type RuntimeCore } from './core'
import { abandonParked } from './interrupts'
import { pump } from './machine'
import { present } from './steps'
import type { RuntimeError } from './runtime-errors'
import { RUNTIME_ID } from './entities'
import type { LoadedChunk } from './program'
import { argType } from './ty'
import type { JsonScalar, Uid } from './types'
import { fromJson, toJson, type Value } from './value'

export const SAVE_VERSION = 4

/** What a resting frame rests on (the closed set above). */
export type Rest =
  | { kind: 'line'; variant: Uid }
  | { kind: 'options'; options: OfferedRef[] }
  | { kind: 'check'; input: number; difficulty: number; roll?: number; dice?: number[]; outcome: string; remembered: boolean }
  | { kind: 'command'; in: 'node' | 'option'; option?: Uid; index: number; variant?: Uid; cmd: string; args: CommandArg[] }

export interface SavedFrame {
  conversation: Uid
  node: Uid
  partner?: string
  roles: Record<string, string>
  params: Record<string, JsonScalar>
  /** the result of the Call this node follows */
  result?: string
  resume?: true
  rest?: Rest
}

/** A persistent registered entity, as a save holds it. */
export interface SavedEntity {
  id: string
  type: string
  fields: Record<string, JsonScalar>
  variables?: Record<string, JsonScalar>
}

export interface SavedCommand { cmd: string; args: CommandArg[]; wait?: true; node: Uid }

export interface SaveBlob {
  format: 'bdf-save'
  version: typeof SAVE_VERSION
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
  deferred: SavedCommand[]
  stack: SavedFrame[]
  /** a dialogue interrupt() suspended: its stack, deferred queue and run-scope values */
  parked?: { stack: SavedFrame[]; deferred: SavedCommand[]; variables: Record<string, JsonScalar> }
  /** a dialogue that reached its End and waits for a blocking deferred command: the End's result, and that command */
  closing?: { result?: string; waiting: { cmd: string; args: CommandArg[]; node: Uid } }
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

const byCodePoint = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
const sorted = <T>(m: Iterable<[string, T]>): Record<string, T> => Object.fromEntries([...m].sort(([a], [b]) => byCodePoint(a, b)))
/** a JSON map's entries in ascending key order: restore never depends on how a writer ordered them */
const entriesOf = (v: unknown): [string, unknown][] => (isObj(v) ? Object.keys(v).sort(byCodePoint).map(k => [k, v[k]]) : [])
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const copyArgs = (args: readonly CommandArg[]): CommandArg[] => args.map(a => ({ name: a.name, value: a.value }))

// ───────────────────────── save ─────────────────────────

/** The blob of a resting runtime (the caller has checked it rests, runtime.ts). */
export function saveRuntime(rt: RuntimeCore): SaveBlob {
  // nothing keyed to an ephemeral entity is saved: its per-entity variables, its per-partner memory
  const ephemeral = (id: string | undefined) => id !== undefined && rt.entities.isEphemeral(id)
  const keyed = (key: string) => ephemeral(key.includes('@') ? key.slice(key.indexOf('@') + 1) : undefined)
  const entityOf = (key: string) => { const r = rt.vars.ref(key); return r?.k === 'entity' ? r.entity : undefined }
  return {
    format: 'bdf-save',
    version: SAVE_VERSION,
    content: rt.program.contentHash,
    entities: rt.entities.persistent().map(([id, d]) => ({ id, type: d.type, fields: sorted(Object.entries(d.fields ?? {})), ...(d.variables ? { variables: sorted(Object.entries(d.variables)) } : {}) })),
    variables: sorted([...rt.vars.values].filter(([k]) => !ephemeral(entityOf(k))).map(([k, v]) => [k, toJson(v)])),
    seen: sorted([...rt.seen].filter(([k]) => !keyed(k))),
    checks: sorted([...rt.checks].filter(([k]) => !keyed(k)).map(([k, v]) => [k, { outcome: v.outcome, input: v.input, difficulty: v.difficulty }])),
    picks: sorted([...rt.picks].filter(([k]) => !keyed(k)).map(([k, v]) => [k, { cursor: v.cursor, ...(v.order ? { order: [...v.order] } : {}) }])),
    random: rt.rng.state,
    deferred: rt.deferred.map(savedCommand),
    stack: savedStack(rt.stack),
    ...(rt.parked ? { parked: {
      stack: savedStack(rt.parked.stack),
      deferred: rt.parked.deferred.map(savedCommand),
      variables: sorted([...rt.parked.run].filter(([k]) => !ephemeral(entityOf(k))).map(([k, v]) => [k, toJson(v)])),
    } } : {}),
    ...(rt.closing?.waiting ? { closing: {
      ...(rt.closing.result !== undefined ? { result: rt.closing.result } : {}),
      waiting: { cmd: rt.closing.waiting.cmd, args: copyArgs(rt.closing.waiting.args), node: rt.closing.waiting.node },
    } } : {}),
  }
}

const savedCommand = (d: CommandCall): SavedCommand => ({ cmd: d.cmd, args: copyArgs(d.args), ...(d.wait ? { wait: true as const } : {}), node: d.node })

/** Does frame i rest (rather than wait for its callee)? The top frame, and the frame an on_resume call sits on. */
const rests = (stack: readonly { resume?: true }[], i: number) => i === stack.length - 1 || stack[i + 1].resume === true

function savedStack(stack: readonly Frame[]): SavedFrame[] {
  return stack.map((f, i) => {
    const rest = rests(stack, i) ? restOf(f) : undefined
    return {
      conversation: f.conversation, node: f.node,
      ...(f.partner !== undefined ? { partner: f.partner } : {}),
      roles: sorted(Object.entries(f.roles)),
      params: sorted(Object.entries(f.params).map(([k, v]) => [k, toJson(v)])),
      ...(f.result && f.result.node === f.node ? { result: f.result.value } : {}),
      ...(f.resume ? { resume: true as const } : {}),
      ...(rest ? { rest } : {}),
    }
  })
}

/** A resting frame's descriptor, from the reference runtime's phases. */
function restOf(f: Frame): Rest | undefined {
  switch (f.phase) {
    case 'line': return { kind: 'line', variant: f.variant! }
    case 'options': return { kind: 'options', options: (f.options ?? []).map(o => ({ uid: o.uid, conversation: o.conversation, locked: o.locked })) }
    case 'check': {
      const c = f.check!
      return {
        kind: 'check', input: c.input, difficulty: c.difficulty,
        ...(c.roll !== undefined ? { roll: c.roll, dice: [...(c.dice ?? [])] } : {}),
        outcome: c.outcome, remembered: c.remembered,
      }
    }
    case 'command': return {
      kind: 'command', in: f.option !== undefined ? 'option' : 'node', ...(f.option !== undefined ? { option: f.option } : {}),
      index: f.action ?? 0, ...(f.variant !== undefined ? { variant: f.variant } : {}),
      cmd: f.command!.cmd, args: copyArgs(f.command!.args),
    }
    default: return undefined
  }
}

// ───────────────────────── restore ─────────────────────────

export function restoreRuntime(rt: RuntimeCore, blob: unknown): RestoreReport {
  const before = rt.errors.length
  const report = (ok: boolean, contentChanged: boolean, step: Step): RestoreReport =>
    ({ ok, contentChanged, errors: rt.errors.slice(before), step })
  if (!isObj(blob) || blob.format !== 'bdf-save' || blob.version !== SAVE_VERSION) {
    rt.error('save.bad_format', `not a bdf-save version ${SAVE_VERSION} blob`)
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

  for (const [key, j] of entriesOf(blob.variables)) {
    const r = rt.vars.ref(key)
    if (!r || r.decl.owner === 'game') { rt.error('save.unknown_variable', `"${key}" is not a dialogue-owned variable`); continue }
    const v = fromJson(program.type(r.decl.type), j, program.schema, rt.entities)
    if (!v) { rt.error('save.bad_value', `${JSON.stringify(j)} does not fit "${key}" (${r.decl.type})`); continue }
    rt.vars.values.set(r.key, v)
  }
  for (const [key, n] of entriesOf(blob.seen)) {
    if (!known(key, 'seen')) continue
    if (typeof n === 'number' && Number.isInteger(n) && n > 0) rt.seen.set(key, n)
  }
  for (const [key, c] of entriesOf(blob.checks)) {
    if (!known(key, 'checks')) continue
    if (isObj(c) && typeof c.outcome === 'string' && typeof c.input === 'string' && typeof c.difficulty === 'string') {
      rt.checks.set(key, { outcome: c.outcome, input: c.input, difficulty: c.difficulty })
    }
  }
  for (const [key, p] of entriesOf(blob.picks)) {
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
    for (const [key, j] of entriesOf(p.variables)) {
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
    rt.error('save.unknown_command', 'the deferred command the dialogue was waiting for is no longer declared, or its arguments no longer fit')
    return report(true, contentChanged, drain(rt))
  }

  const saved = Array.isArray(blob.stack) ? blob.stack : []
  rt.stack = framesFrom(rt, saved)
  if (saved.length === 0) return report(true, contentChanged, rt.step = rt.parked ? { kind: 'suspended' } : { kind: 'end' })
  const top = rt.stack[rt.stack.length - 1]
  const step = top && rt.stack.length === saved.length ? present(rt, top) : pump(rt)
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
  const list = Array.isArray(raw) ? raw : []
  const out: Frame[] = []
  for (const [i, r] of list.entries()) {
    const f = frameFrom(rt, r, rests(list.map(x => (isObj(x) && x.resume === true ? { resume: true as const } : {})), i))
    if (!f) { rt.error('save.stale_frame', `a saved frame (${isObj(r) ? `${String(r.conversation)} ${String(r.node)}` : '?'}) points at content that no longer exists`); break }
    out.push(f)
  }
  return out
}

/**
 * A saved frame as a live one, or null when it points at missing content. A resting frame takes its
 * phase from its descriptor; a waiting one from its node (a Call waits for a call, a Choice for an include).
 */
function frameFrom(rt: RuntimeCore, raw: unknown, resting: boolean): Frame | null {
  const { program } = rt
  if (!isObj(raw) || typeof raw.conversation !== 'string' || typeof raw.node !== 'string') return null
  const conv = program.conversation(raw.conversation)
  const node = conv?.nodes.get(raw.node)
  if (!conv || !node) return null
  const f: Frame = { conversation: conv.chunk.uid, node: node.uid, phase: 'enter', roles: {}, params: {} }

  if (raw.partner !== undefined) {
    if (typeof raw.partner !== 'string' || !rt.entities.entries.has(raw.partner)) return null
    f.partner = raw.partner
  }
  for (const [role, id] of entriesOf(raw.roles)) {
    if (!conv.roleNames.has(role) || typeof id !== 'string' || !rt.entities.entries.has(id)) return null
    f.roles[role] = id
  }
  for (const [name, j] of entriesOf(raw.params)) {
    const decl = conv.chunk.params?.[name]
    const v = decl && fromJson(program.type(decl.type), j, program.schema, rt.entities)
    if (v) f.params[name] = v
    else rt.error('save.bad_value', `param "${name}" of ${conv.chunk.address} dropped`)
  }
  if (typeof raw.result === 'string') f.result = { node: node.uid, value: raw.result }
  if (raw.resume === true) f.resume = true

  if (!resting) {
    if (node.type === 'call') f.phase = 'call'
    else if (node.type === 'choice') f.phase = 'include'
    else return null
    return f
  }
  return restFrom(rt, f, conv, node, raw.rest) ? f : null
}

/** Rebuild the reference runtime's resting phase from a descriptor; false when it no longer fits the content. */
function restFrom(rt: RuntimeCore, f: Frame, conv: LoadedChunk, node: PackNode, r: unknown): boolean {
  const { program } = rt
  if (!isObj(r)) return false
  const variantOk = (v: unknown): v is Uid => typeof v === 'string' && node.type === 'line' && node.variants.some(x => x.uid === v)
  switch (r.kind) {
    case 'line':
      if (!variantOk(r.variant)) return false
      Object.assign(f, { phase: 'line', variant: r.variant })
      return true
    case 'options': {
      if (node.type !== 'choice' || !Array.isArray(r.options)) return false
      const options: OfferedRef[] = []
      for (const o of r.options) {
        if (!isObj(o) || typeof o.uid !== 'string' || typeof o.conversation !== 'string') return false
        const c = program.conversation(o.conversation)
        const home = c && (c.chunk.uid === conv.chunk.uid ? node : c.nodes.get(c.chunk.entries.start))
        if (!home || !optionOf(home, o.uid)) return false
        options.push({ uid: o.uid, locked: o.locked === true, conversation: o.conversation })
      }
      Object.assign(f, { phase: 'options', options })
      return true
    }
    case 'check': {
      const model = node.type === 'check' ? program.schema.checkModels.get(node.model)?.decl : undefined
      if (node.type !== 'check' || !model || typeof r.outcome !== 'string' || !model.outcomes.includes(r.outcome)) return false
      if (typeof r.input !== 'number' || typeof r.difficulty !== 'number') return false
      f.phase = 'check'
      f.check = {
        model: node.model, input: r.input, difficulty: r.difficulty, outcome: r.outcome, remembered: r.remembered === true,
        ...(typeof r.roll === 'number' ? { roll: r.roll, dice: Array.isArray(r.dice) ? r.dice.filter((x): x is number => typeof x === 'number') : [] } : {}),
      }
      return true
    }
    case 'command': {
      if (typeof r.cmd !== 'string' || !program.schema.commands.has(r.cmd) || typeof r.index !== 'number' || !Number.isInteger(r.index)) return false
      let list = node.do ?? []
      if (r.in === 'option') {
        const option = typeof r.option === 'string' ? optionOf(node, r.option) : undefined
        if (!option) return false
        f.option = option.uid
        list = option.do ?? []
      } else if (r.in !== 'node') return false
      // the action at index must still be that command
      const a = list[r.index]
      if (!a || !('cmd' in a) || a.cmd !== r.cmd) return false
      if (node.type === 'line' && r.in === 'node') {
        if (!variantOk(r.variant)) return false
        f.variant = r.variant
      }
      const args = commandArgs(rt, r.cmd, r.args)
      if (!args) return false
      Object.assign(f, { phase: 'command', action: r.index, command: { cmd: r.cmd, args, wait: true, deferred: false, node: node.uid } })
      return true
    }
    default: return false
  }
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
