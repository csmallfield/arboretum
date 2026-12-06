/*
 * bdf4/steps.ts — starting a dialogue, the steps it rests on, and the host's
 * answers to them (spec §5.3, §7, §10.1).
 *
 *   start()         closes a running dialogue first (as abandoned — or refused over
 *                   an `interrupt: never` one), checks the conversation may be
 *                   started, resets run scope and runs the bottom frame;
 *   present()       the step a resting frame shows: a line (text rendered now), the
 *                   menu as offered, the awaited command, the check's proposal;
 *   offer()/menu()  a Choice's menu: rows in order, `once` options already picked
 *                   hidden without evaluating their `when`, include rows gating the
 *                   whole set, included options evaluated in the included
 *                   conversation's scope (its params at defaults, no roles, the
 *                   includer's partner);
 *   advance() choose() commandDone() checkDone()   the host's answers; a call that
 *                   does not fit the step is refused (input.invalid) and the
 *                   runtime stays on the same step.
 */

import { checkValueText } from './check'
import { drain, finish, leave } from './closing'
import { END, optionOf, type Ctx, type Frame, type OfferedRef, type RuntimeCore, type StartOptions } from './core'
import { entityOrNull, env, lineText } from './env'
import { evalGate } from './eval'
import type { CheckStep, LineStep, OptionsStep, Step } from './host'
import { deadEnd, endConversation, goTo, pump } from './machine'
import type { PackNode, PackOption } from './pack'
import type { LoadedChunk } from './program'
import type { Uid } from './types'
import { fromJson } from './value'

const sortedEntries = <T>(m: Readonly<Record<string, T>>): [string, T][] =>
  Object.keys(m).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).map(k => [k, m[k]])

// ───────────────────────── start ─────────────────────────

/**
 * Start a conversation (address or uid) at top level. A dialogue already running is closed
 * first, as abandoned: its deferred commands are delivered and the host is told, then the new
 * one starts (or is refused).
 */
export function start(rt: RuntimeCore, conversation: string, opts: StartOptions = {}): Step {
  if (rt.stack.length > 0 && rt.policy() === 'never') {
    rt.error('start.refused', `the running dialogue (${rt.program.addressOf(rt.stack[0].conversation)}) cannot be interrupted`)
    return rt.step
  }
  leave(rt)
  const uid = rt.program.conversationUid(conversation)
  const conv = uid === undefined ? undefined : rt.program.conversation(uid)
  if (!conv) {
    rt.error('flow.missing_conversation', `no conversation "${conversation}"`)
    return rt.setStep(END)
  }
  const refused = refusal(rt, conv, opts.partner)
  if (refused) {
    rt.error('start.refused', refused)
    return rt.setStep(END)
  }
  rt.vars.reset('run')
  const frame = topFrame(rt, conv, opts)
  if (!frame) return finish(rt, undefined)
  rt.stack.push(frame)
  return pump(rt)
}

/**
 * The bottom frame of a dialogue or a run(): partner, roles and args from the host (a role that is
 * not the conversation's, an arg that does not fit, an unbound role are reported and skipped), at
 * an entry (default start) or a node. undefined, reported, when that entry or node does not exist.
 */
export function topFrame(rt: RuntimeCore, conv: LoadedChunk, opts: StartOptions): Frame | undefined {
  const frame = rt.newFrame(conv, opts.partner)
  // host maps are unordered: read in ascending key order, so what is reported does not depend on it
  for (const [role, id] of sortedEntries(opts.roles ?? {})) {
    if (!conv.roleNames.has(role)) rt.error('input.invalid', `${conv.chunk.address} has no role "${role}"`)
    else if (!rt.entities.entries.has(id)) rt.error('state.unknown_entity', `no entity "${id}"`)
    else frame.roles[role] = id
  }
  for (const role of conv.roleNames) if (frame.roles[role] === undefined) rt.error('input.invalid', `role "${role}" of ${conv.chunk.address} is not bound`)
  for (const [name, j] of sortedEntries(opts.args ?? {})) {
    const decl = conv.chunk.params?.[name]
    const v = decl ? fromJson(rt.program.type(decl.type), j, rt.program.schema, rt.entities) : null
    if (v) frame.params[name] = v
    else rt.error('input.invalid', `"${name}" is not a param of ${conv.chunk.address}, or ${JSON.stringify(j)} does not fit it`)
  }
  const node = opts.node ?? conv.chunk.entries[opts.entry ?? 'start']
  if (node === undefined || !conv.nodes.has(node)) {
    rt.error('flow.missing_node', `${conv.chunk.address} has no ${opts.node ? `node ${opts.node}` : `entry "${opts.entry ?? 'start'}"`}`)
    return undefined
  }
  frame.node = node
  return frame
}

/** Why start() refuses a conversation, or undefined (§7: topics and logic graphs are not started; a declared partner must be given, of its type). */
function refusal(rt: RuntimeCore, conv: LoadedChunk, partner: string | undefined): string | undefined {
  const c = conv.chunk
  if (c.kind === 'topic') return `${c.address} is a topic; call or include it instead`
  if (c.kind === 'logic') return `${c.address} is a logic graph; call it or run() it instead`
  return partnerRefusal(rt, conv, partner)
}

/** Why a declared partner type is not met by `partner`, or undefined. */
export function partnerRefusal(rt: RuntimeCore, conv: LoadedChunk, partner: string | undefined): string | undefined {
  const c = conv.chunk
  if (c.partner === undefined) return undefined
  if (partner === undefined) return `${c.address} needs a ${c.partner} partner`
  const type = rt.entities.entries.get(partner)?.decl.type
  if (type !== c.partner) return `${c.address} needs a ${c.partner} partner; "${partner}" is ${type === undefined ? 'not an entity' : `a ${type}`}`
  return undefined
}

// ───────────────────────── the host's answers ─────────────────────────

export function advance(rt: RuntimeCore): Step {
  const f = rt.resting('line')
  if (!f) return rt.step
  const node = rt.node(f)
  goTo(f, node && 'next' in node ? node.next : undefined)
  return pump(rt)
}

export function choose(rt: RuntimeCore, index: number): Step {
  const f = rt.resting('options')
  if (!f) return rt.step
  const o = f.options?.[index]
  if (!o || o.locked) {
    rt.error('input.invalid', o ? `option ${index} is locked` : `there is no option ${index}`, f.node)
    return rt.step
  }
  rt.bump(rt.keyIn(o.conversation, f.partner, o.uid))
  delete f.options
  if (o.conversation === f.conversation) {
    Object.assign(f, { phase: 'actions', option: o.uid, action: 0 })
  } else {
    const inc = rt.program.conversation(o.conversation)!
    f.phase = 'include'
    rt.trace({ kind: 'include', conversation: inc.chunk.address })
    rt.stack.push({ ...rt.newFrame(inc, f.partner), node: inc.chunk.entries.start, phase: 'actions', option: o.uid, action: 0 })
  }
  return pump(rt)
}

export function commandDone(rt: RuntimeCore): Step {
  if (rt.closing?.waiting && rt.stack.length === 0) {
    delete rt.closing.waiting
    return drain(rt)
  }
  const f = rt.resting('command')
  if (!f) return rt.step
  f.phase = 'actions'
  f.action = (f.action ?? 0) + 1
  delete f.command
  return pump(rt)
}

/** Accept the proposed outcome, or impose one of the model's outcomes. */
export function checkDone(rt: RuntimeCore, outcome?: string): Step {
  const f = rt.resting('check')
  if (!f || !f.check) return rt.step
  const node = rt.node(f)
  const model = rt.program.schema.checkModels.get(f.check.model)?.decl
  const chosen = outcome ?? f.check.outcome
  if (!model?.outcomes.includes(chosen)) {
    rt.error('check.bad_outcome', `"${chosen}" is not an outcome of ${f.check.model}`, f.node)
    return rt.step
  }
  const c = f.check
  if (!c.remembered || chosen !== c.outcome) rt.checks.set(rt.keyIn(f.conversation, f.partner, f.node), { outcome: chosen, input: checkValueText(c.input), difficulty: checkValueText(c.difficulty) })
  const target = node?.type === 'check' ? node.outcomes?.[chosen] : undefined
  if (target === undefined) return deadEnd(rt, f, `no route for outcome "${chosen}"`) ?? pump(rt)
  goTo(f, target)
  return pump(rt)
}

// ───────────────────────── menus ─────────────────────────

/** Build a Choice's menu and rest on it; with nothing open, take otherwise (or a topic set returns, or a dead end). */
export function offer(rt: RuntimeCore, f: Frame, conv: LoadedChunk, node: Extract<PackNode, { type: 'choice' }>): Step | null {
  const offered = menu(rt, f, conv, node)
  if (!offered.some(o => !o.locked)) {
    // a topic's start Choice that has run out of options returns to its caller (§5.3)
    if (node.otherwise === undefined && conv.chunk.kind === 'topic' && node.uid === conv.chunk.entries.start) return endConversation(rt, undefined)
    if (node.otherwise === undefined) return deadEnd(rt, f, `choice ${node.uid} has no open option and no otherwise`)
    goTo(f, node.otherwise)
    return null
  }
  Object.assign(f, { phase: 'options', options: offered })
  return present(rt, f)
}

function menu(rt: RuntimeCore, f: Frame, conv: LoadedChunk, node: Extract<PackNode, { type: 'choice' }>): OfferedRef[] {
  const out: OfferedRef[] = []
  const consider = (o: PackOption, c: LoadedChunk, ctx: Ctx) => {
    if (o.once && (rt.seen.get(rt.keyIn(c.chunk.uid, ctx.frame.partner, o.uid)) ?? 0) > 0) return
    if (evalGate(o.when, env(rt, ctx), rt.reporter(o.uid))) out.push({ uid: o.uid, locked: false, conversation: c.chunk.uid })
    else if (o.if_unavailable === 'lock') out.push({ uid: o.uid, locked: true, conversation: c.chunk.uid })
  }
  for (const row of node.options) {
    if (!('include' in row)) { consider(row, conv, { frame: f, conv }); continue }
    if (!evalGate(row.when, env(rt, { frame: f, conv }), rt.reporter(node.uid))) continue
    const inc = includeTarget(rt, row.include, node.uid)
    if (!inc) continue
    const ctx = includeCtx(inc.conv, f)
    for (const o of inc.choice.options) if (!('include' in o)) consider(o, inc.conv, ctx)
  }
  return out
}

function includeTarget(rt: RuntimeCore, address: string, at: Uid): { conv: LoadedChunk; choice: Extract<PackNode, { type: 'choice' }> } | undefined {
  const uid = rt.program.conversationUid(address)
  const conv = uid === undefined ? undefined : rt.program.conversation(uid)
  const start = conv?.nodes.get(conv.chunk.entries.start)
  if (!conv || start?.type !== 'choice') { rt.error('flow.missing_conversation', `cannot include "${address}"`, at); return undefined }
  return { conv, choice: start }
}

/** An included conversation's scope: its params at their defaults, no roles, the includer's partner. */
function includeCtx(conv: LoadedChunk, f: Frame): Ctx {
  return { frame: { node: conv.chunk.entries.start, partner: f.partner, roles: {}, params: {} }, conv }
}

// ───────────────────────── steps ─────────────────────────

/** The step a resting frame presents (also used after restore and resume). */
export function present(rt: RuntimeCore, f: Frame): Step {
  const conv = rt.program.conversation(f.conversation)
  const node = conv?.nodes.get(f.node)
  if (!conv || !node) return deadEnd(rt, f, `no node ${f.node}`, 'flow.missing_node') ?? pump(rt)
  switch (f.phase) {
    case 'line': {
      if (node.type !== 'line') break
      const v = node.variants.find(x => x.uid === f.variant)
      if (!v) break
      const step: LineStep = {
        kind: 'line', conversation: f.conversation, node: node.uid, uid: v.uid,
        speaker: entityOrNull(rt, { frame: f, conv }, node.speaker, node.uid),
        text: lineText(rt, { frame: f, conv }, v.uid),
        ...(v.direction !== undefined ? { direction: v.direction } : {}),
        tags: [...(node.tags ?? []), ...(v.tags ?? [])],
      }
      return rt.setStep(step)
    }
    case 'options': {
      if (node.type !== 'choice') break
      const options = (f.options ?? []).map(o => {
        const c = rt.program.conversation(o.conversation)!
        const opt = c.chunk.uid === f.conversation ? optionOf(node, o.uid) : optionOf(c.nodes.get(c.chunk.entries.start)!, o.uid)
        const ctx = c.chunk.uid === f.conversation ? { frame: f, conv } : includeCtx(c, f)
        return {
          uid: o.uid, text: lineText(rt, ctx, o.uid), locked: o.locked,
          ...(opt?.direction !== undefined ? { direction: opt.direction } : {}),
          tags: [...(opt?.tags ?? [])],
        }
      })
      const step: OptionsStep = { kind: 'options', conversation: f.conversation, node: node.uid, options }
      return rt.setStep(step)
    }
    case 'command':
      if (f.command) return rt.setStep({ kind: 'command', command: f.command })
      break
    case 'check': {
      const c = f.check
      if (!c) break
      const step: CheckStep = {
        kind: 'check', node: f.node, model: c.model, input: c.input, difficulty: c.difficulty,
        ...(c.roll !== undefined ? { roll: c.roll, dice: [...(c.dice ?? [])] } : {}),
        outcome: c.outcome, outcomes: [...(rt.program.schema.checkModels.get(c.model)?.decl.outcomes ?? [])],
        remembered: c.remembered,
      }
      return rt.setStep(step)
    }
  }
  return deadEnd(rt, f, `cannot present ${f.phase} at ${f.node}`, 'flow.missing_node') ?? pump(rt)
}
