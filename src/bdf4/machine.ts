/*
 * bdf4/machine.ts — the step machine: entering nodes, running their
 * actions, and the flow between frames (spec §5, §7, §10.7, §10.9).
 *
 * pump() runs the top frame until something must be presented (a step).
 * Entering a node (phase `enter`), in this order:
 *   1. gate: a false `when` skips the node through its default route
 *      (routing.ts) — no actions, no count;
 *   2. Line only: every variant's `when` is evaluated and one is picked
 *      (pick.ts); if none passes, the Line is skipped like a failed gate;
 *   3. count: the node's count goes up by one (seen(node) / count(node));
 *   4. actions: the node's `do` list runs (phase `actions`); a blocking
 *      command rests on a `command` step;
 *   5. the node's own work:
 *        line    its variant's line count goes up, then it rests on a `line` step
 *                (text is rendered now, after the node's actions — steps.ts);
 *        choice  the menu is built; with no open option it takes `otherwise` (steps.ts);
 *        do      next;
 *        select  every case's `when` is evaluated, one is picked;
 *        check   input, difficulty, then the outcome (check.ts) — it rests on a `check` step;
 *        call    a new frame (args evaluated in the caller), at the entry;
 *        jump    `#uid` moves within the frame; a conversation replaces the frame;
 *        end     pops the frame: the caller continues (Call: at `next`, with
 *                `result`; include: re-entering its Choice), or the dialogue
 *                closes (closing.ts).
 * Picking an option (steps.ts choose()) counts its line, then runs its `do`
 * here (in the included conversation's frame for an included option) and
 * goes to its `next`.
 *
 * Safety: at most loopLimit nodes are entered without presenting anything
 * (flow.loop_guard ends the dialogue); calls nest at most maxDepth deep
 * (flow.stack_overflow skips the call). Flow failures — a missing node or
 * conversation, a Select with no passing case — are dead ends: the current
 * conversation ends as at an End with no result.
 */

import { resolveCheck } from './check'
import { deliver, finish } from './closing'
import type { CRoot, CTarget } from './compiled'
import { optionOf, type Ctx, type Frame, type RuntimeCore } from './core'
import { entity, env, paramDefault } from './env'
import { evalGate, evalValue, EvalFailure } from './eval'
import type { CommandArg, CommandCall, Step } from './host'
import { represent } from './interrupts'
import type { PackArg, PackNode } from './pack'
import { pickIndex } from './pick'
import type { LoadedChunk } from './program'
import { defaultRoute } from './routing'
import type { RuntimeErrorCode } from './runtime-errors'
import { offer, present } from './steps'
import { argType } from './ty'
import type { Uid } from './types'
import { coerce } from './value'
import type { VarRef } from './vars'

/** Continue until a step is reached. */
export function pump(rt: RuntimeCore): Step {
  rt.pumping++
  try {
    return machine(rt)
  } finally {
    rt.pumping--
  }
}

function machine(rt: RuntimeCore): Step {
  let budget = rt.loopLimit
  for (;;) {
    const f = rt.top()
    if (!f) return finish(rt, undefined)
    let s: Step | null
    switch (f.phase) {
      case 'enter':
        if (budget-- <= 0) {
          rt.error('flow.loop_guard', `more than ${rt.loopLimit} nodes ran without presenting anything`, f.node)
          rt.stack = []
          return finish(rt, undefined)
        }
        s = enter(rt, f)
        break
      case 'actions': s = actions(rt, f); break
      case 'call': case 'include': s = returnTo(rt, f, undefined); break
      default: return present(rt, f)
    }
    if (s) return s
  }
}

function enter(rt: RuntimeCore, f: Frame): Step | null {
  const conv = rt.program.conversation(f.conversation)
  const node = conv?.nodes.get(f.node)
  if (!conv || !node) return deadEnd(rt, f, `no node ${f.node}`, 'flow.missing_node')
  if (f.result && f.result.node !== node.uid) delete f.result
  const ctx: Ctx = { frame: f, conv }
  const report = rt.reporter(node.uid)
  if (!evalGate(node.when, env(rt, ctx), report)) {
    const skip = defaultRoute(node, '')?.target
    if (skip === undefined) return deadEnd(rt, f, `${node.type} ${node.uid} was skipped but has no default route`)
    goTo(f, skip)
    return null
  }
  if (node.type === 'line') {
    const passing = node.variants.map(v => evalGate(v.when, env(rt, ctx), report))
    const i = pick(rt, rt.keyIn(f.conversation, f.partner, node.uid), node.pick ?? 'first', passing, undefined)
    if (i < 0) { goTo(f, node.next); return null }
    f.variant = node.variants[i].uid
  }
  rt.bump(rt.keyIn(f.conversation, f.partner, node.uid))
  rt.trace({ kind: 'node', conversation: f.conversation, node: node.uid })
  f.phase = 'actions'
  f.action = 0
  delete f.option
  return null
}

function actions(rt: RuntimeCore, f: Frame): Step | null {
  const conv = rt.program.conversation(f.conversation)
  const node = conv?.nodes.get(f.node)
  if (!conv || !node) return deadEnd(rt, f, `no node ${f.node}`, 'flow.missing_node')
  const option = f.option === undefined ? undefined : optionOf(node, f.option)
  if (f.option !== undefined && !option) return deadEnd(rt, f, `no option ${f.option}`, 'flow.missing_node')
  const list = (option ? option.do : node.do) ?? []
  for (let i = f.action ?? 0; i < list.length; i++) {
    const a = list[i]
    if ('set' in a) { doSet(rt, { frame: f, conv }, a.set, a.to, node.uid); continue }
    if (!('cmd' in a)) continue
    // a bark (or a run()) ends at a blocking command, which is not delivered (§10.1)
    if (rt.mode !== 'dialogue' && a.wait === true && a.at !== 'end') return rt.setStep({ kind: 'command', command: { cmd: a.cmd, args: [], wait: true, deferred: false, node: node.uid } })
    const call = command(rt, { frame: f, conv }, a.cmd, a.args ?? [], a.wait === true, a.at === 'end', node.uid)
    if (!call) continue
    if (call.deferred) { rt.deferred.push(call); continue }
    deliver(rt, call)
    if (call.wait) {
      Object.assign(f, { phase: 'command', action: i, command: call })
      return rt.setStep({ kind: 'command', command: call })
    }
  }
  if (option) { goTo(f, option.next); return null }
  return body(rt, f, conv, node)
}

function body(rt: RuntimeCore, f: Frame, conv: LoadedChunk, node: PackNode): Step | null {
  const ctx: Ctx = { frame: f, conv }
  const report = rt.reporter(node.uid)
  switch (node.type) {
    case 'line':
      rt.bump(rt.keyIn(f.conversation, f.partner, f.variant!))
      f.phase = 'line'
      return present(rt, f)
    case 'choice': return offer(rt, f, conv, node)
    case 'do':
      goTo(f, node.next)
      return null
    case 'select': {
      const passing = node.cases.map(c => evalGate(c.when, env(rt, ctx), report))
      const i = pick(rt, rt.keyIn(f.conversation, f.partner, node.uid), node.pick ?? 'first', passing, node.cases.map(c => c.weight))
      if (i < 0) return deadEnd(rt, f, `select ${node.uid} has no passing case`)
      goTo(f, node.cases[i].next)
      return null
    }
    case 'check': {
      const check = resolveCheck(rt, ctx, node)
      if (!check) return deadEnd(rt, f, `no check model "${node.model}"`, 'check.unknown_model')
      Object.assign(f, { phase: 'check', check })
      return present(rt, f)
    }
    case 'call': return call(rt, f, conv, node)
    case 'jump': return jump(rt, f, conv, node)
    case 'end': return endConversation(rt, node.result)
  }
}

// ───────────────────────── Call, Jump, End ─────────────────────────

function call(rt: RuntimeCore, f: Frame, conv: LoadedChunk, node: Extract<PackNode, { type: 'call' }>): Step | null {
  const t = target(rt, node.target, node.entry, node.uid)
  if (!t || rt.stack.length >= rt.maxDepth) {
    if (t) rt.error('flow.stack_overflow', `calls nest deeper than ${rt.maxDepth}`, node.uid)
    return returnTo(rt, Object.assign(f, { phase: 'call' as const }), undefined)
  }
  const callee = bind(rt, { frame: f, conv }, t.conv, node.args, node.partner, node.uid)
  callee.node = t.node
  f.phase = 'call'
  rt.trace({ kind: 'call', conversation: t.conv.chunk.address, entry: node.entry ?? 'start' })
  rt.stack.push(callee)
  return null
}

function jump(rt: RuntimeCore, f: Frame, conv: LoadedChunk, node: Extract<PackNode, { type: 'jump' }>): Step | null {
  if (node.target.startsWith('#')) { goTo(f, node.target.slice(1)); return null }
  const t = target(rt, node.target, node.entry, node.uid)
  if (!t) return endConversation(rt, undefined)
  const next = bind(rt, { frame: f, conv }, t.conv, node.args, node.partner, node.uid)
  next.node = t.node
  rt.trace({ kind: 'jump', conversation: t.conv.chunk.address, entry: node.entry ?? 'start' })
  if (f.resume) next.resume = true
  rt.stack[rt.stack.length - 1] = next
  return null
}

function target(rt: RuntimeCore, address: string, entry: string | undefined, at: Uid): { conv: LoadedChunk; node: Uid } | undefined {
  const uid = rt.program.conversationUid(address)
  const conv = uid === undefined ? undefined : rt.program.conversation(uid)
  if (!conv) { rt.error('flow.missing_conversation', `no conversation "${address}"`, at); return undefined }
  const node = conv.chunk.entries[entry ?? 'start']
  if (node === undefined || !conv.nodes.has(node)) { rt.error('flow.missing_node', `${address} has no entry "${entry ?? 'start'}"`, at); return undefined }
  return { conv, node }
}

/**
 * A new frame for `target`, its params and roles bound from args evaluated in `ctx`, in the order the
 * pack lists them (ascending by name). The partner passes on, unless the node hands over another
 * (evaluated like an arg; a failure leaves it unbound).
 */
function bind(rt: RuntimeCore, ctx: Ctx, target: LoadedChunk, args: readonly PackArg[] | undefined, partner: CRoot | undefined, at: Uid): Frame {
  const report = rt.reporter(at)
  let handed = ctx.frame.partner
  if (partner !== undefined) {
    const v = evalValue(partner, env(rt, ctx), report)
    const type = target.chunk.partner
    handed = v?.t === 'ref' && (type === undefined || rt.entities.entries.get(v.v)?.decl.type === type) ? v.v : undefined
    if (v && handed === undefined) rt.error('eval.type', `the partner handed to ${target.chunk.address} is not a ${type}`, at)
  }
  const frame = rt.newFrame(target, handed)
  for (const { name, value: expr } of args ?? []) {
    const v = evalValue(expr, env(rt, ctx), report)
    if (target.roleNames.has(name)) {
      if (v?.t === 'ref') frame.roles[name] = v.v
      continue
    }
    const decl = target.chunk.params?.[name]
    if (!decl) { rt.error('eval.unresolved', `${target.chunk.address} has no param or role "${name}"`, at); continue }
    const c = v && coerce(rt.program.type(decl.type), v, rt.entities)
    const fallback = paramDefault(rt, target.chunk, name)
    if (c) frame.params[name] = c
    else if (fallback) frame.params[name] = fallback
  }
  return frame
}

/** The current conversation ends (an End, a dead end, a topic set run dry): its caller continues, or the dialogue closes. */
export function endConversation(rt: RuntimeCore, result: string | undefined): Step | null {
  const done = rt.stack.pop()
  const caller = rt.top()
  if (!caller) return finish(rt, result)
  rt.trace({ kind: 'return', ...(result !== undefined ? { result } : {}) })
  // the on_resume call ended: the resumed dialogue presents the step it rested on again
  if (done?.resume) return represent(rt, caller)
  return returnTo(rt, caller, result)
}

/** The caller of a frame that ended continues: after a Call at its next (with result), after an include at its Choice. */
function returnTo(rt: RuntimeCore, caller: Frame, result: string | undefined): Step | null {
  if (caller.phase === 'include') { goTo(caller, caller.node); return null }
  const node = rt.node(caller)
  const next = node && 'next' in node ? node.next : undefined
  goTo(caller, next)
  if (next !== undefined) caller.result = { node: next, value: result ?? '' }
  return null
}

export function deadEnd(rt: RuntimeCore, f: Frame, message: string, code: RuntimeErrorCode = 'flow.dead_end'): Step | null {
  rt.error(code, message, f.node)
  return endConversation(rt, undefined)
}

/** Move a frame to a node (phase enter), clearing what it rested on. */
export function goTo(f: Frame, uid: Uid | undefined): void {
  for (const k of ['action', 'option', 'variant', 'options', 'check', 'command'] as const) delete f[k]
  f.phase = 'enter'
  f.node = uid ?? ''
}

// ───────────────────────── actions ─────────────────────────

/** An assignment (compound operators were spelled out at build: `to` already reads the target). */
function doSet(rt: RuntimeCore, ctx: Ctx, t: CTarget, to: CRoot, at: Uid): void {
  const report = rt.reporter(at)
  try {
    const vr = varRef(rt, ctx, t)
    const value = evalValue(to, env(rt, ctx), report)
    if (value === undefined) return
    rt.vars.write(vr, value, t.k === 'game' || t.k === 'entity_game')
  } catch (e) {
    if (e instanceof EvalFailure) report(e.code, e.message)
    else throw e
  }
}

function varRef(rt: RuntimeCore, ctx: Ctx, t: CTarget | undefined): VarRef {
  let vr: VarRef | undefined
  if (t?.k === 'var' || t?.k === 'game') vr = rt.vars.ref(t.name)
  else if (t?.k === 'entity_var' || t?.k === 'entity_game') vr = rt.vars.entityRef(entity(rt, ctx, t.of), t.name)
  if (!vr) throw new EvalFailure('state.not_writable', 'the set target is not a variable')
  return vr
}

/**
 * A command with its arguments evaluated (in the order the pack lists them: the command's declaration
 * order) and checked against the declaration; null (reported) when it is skipped.
 */
function command(rt: RuntimeCore, ctx: Ctx, cmd: string, args: readonly PackArg[], wait: boolean, deferred: boolean, at: Uid): CommandCall | null {
  const decl = rt.program.schema.commands.get(cmd)?.decl
  if (!decl) { rt.error('command.unknown', `no command "${cmd}"`, at); return null }
  const out: CommandArg[] = []
  for (const { name, value: expr } of args) {
    const v = evalValue(expr, env(rt, ctx), rt.reporter(at))
    if (v === undefined) return null
    const type = argType(decl.args, name)
    const c = type === undefined ? null : coerce(rt.program.type(type), v, rt.entities)
    if (!c) { rt.error('eval.type', `argument "${name}" of ${cmd} does not fit its type`, at); return null }
    out.push({ name, value: c.v })
  }
  // a deferred blocking command keeps wait: it is awaited when the dialogue reaches its End
  return { cmd, args: out, wait: wait && rt.mode === 'dialogue', deferred, node: at }
}

function pick(rt: RuntimeCore, key: string, mode: NonNullable<Extract<PackNode, { type: 'line' }>['pick']>, passing: boolean[], weights: (number | undefined)[] | undefined): number {
  const r = pickIndex(mode, passing, weights, rt.picks.get(key), rt.rng)
  if (r.state) rt.picks.set(key, r.state)
  return r.index
}
