/*
 * bdf4/interrupts.ts — interrupt(), resume() and stop('parked') (spec §10.11).
 *
 * The policy of the running dialogue's OUTERMOST conversation (the bottom
 * frame, read when interrupt() is called) decides:
 *
 *   abandon   it closes as abandoned, as by stop() (closing.ts);
 *   suspend   it is parked — stack, deferred queue and run scope kept, nothing
 *             delivered, the host not told — and the runtime rests on a
 *             `suspended` step. At most one dialogue is parked;
 *   never     refused (interrupt.refused); the dialogue goes on.
 *
 * resume() puts the parked dialogue back, plays its outermost conversation's
 * on_resume entry as a call (same partner, roles and params; its End returns
 * to the parked step), then presents the resting step again: a line is shown
 * again (text rendered now), a menu is rebuilt from the current state, a
 * waited-for command is waited for again (not delivered again), a check
 * proposes the same outcome. stop('parked') abandons the parked dialogue.
 */

import { close, deliver, leave } from './closing'
import type { Frame, RuntimeCore } from './core'
import type { EndStep, Step } from './host'
import { pump } from './machine'
import { offer, present } from './steps'

/**
 * Interrupt the running dialogue (§10.11). With nothing running it does nothing; a dialogue already
 * past its End (closing) has its wait cut short instead, as by stop().
 */
export function interrupt(rt: RuntimeCore): Step {
  if (rt.busy('interrupt')) return rt.step
  if (!rt.running) return rt.step
  if (rt.closing) return leave(rt)
  const policy = rt.policy()
  if (policy === 'abandon') return close(rt, { abandoned: true })
  const refuse = (why: string) => { rt.error('interrupt.refused', why); return rt.step }
  if (policy === 'never') return refuse(`${rt.program.addressOf(rt.stack[0].conversation)} cannot be interrupted`)
  if (rt.parked) return refuse('another dialogue is already parked')
  rt.parked = { stack: rt.stack, deferred: rt.deferred, run: rt.vars.takeRun() }
  rt.stack = []
  rt.deferred = []
  return rt.setStep({ kind: 'suspended' })
}

/** Resume the parked dialogue; refused (`resume.refused`) when nothing is parked or a dialogue is running. */
export function resume(rt: RuntimeCore): Step {
  if (rt.busy('resume')) return rt.step
  const p = rt.parked
  if (!p || rt.running) {
    rt.error('resume.refused', p ? 'a dialogue is running' : 'no dialogue is parked')
    return rt.step
  }
  rt.parked = undefined
  rt.stack = p.stack
  rt.deferred = p.deferred
  rt.vars.restoreRun(p.run)
  const outer = rt.stack[0]
  const conv = rt.program.conversation(outer.conversation)
  const entry = conv?.chunk.on_resume
  if (conv && entry !== undefined) {
    const node = conv.chunk.entries[entry]
    if (node !== undefined && conv.nodes.has(node) && rt.stack.length < rt.maxDepth) {
      rt.trace({ kind: 'call', conversation: conv.chunk.address, entry })
      rt.stack.push({ ...rt.newFrame(conv, outer.partner), roles: { ...outer.roles }, params: { ...outer.params }, node, resume: true })
      return pump(rt)
    }
    rt.error('flow.missing_node', `${conv.chunk.address} has no entry "${entry}" to resume with`, outer.node)
  }
  return represent(rt, rt.top()!)
}

/** Abandon the parked dialogue: its deferred queue is delivered (never awaited), its run scope dropped, the host told. Whatever runs is untouched. */
export function abandonParked(rt: RuntimeCore): Step {
  const p = rt.parked
  if (!p) return rt.step
  rt.parked = undefined
  for (const d of p.deferred) deliver(rt, { ...d, wait: false, deferred: true })
  const end: EndStep = { kind: 'end', abandoned: true }
  rt.host.ended?.(end)
  return rt.running ? rt.step : rt.setStep(end)
}

/**
 * Present a resting frame again after an interruption: options are evaluated again (taking
 * otherwise, or ending, if none is open now); a line, a waited-for command and a check are
 * presented as they were. A frame that is not resting (after a stale restore) just continues.
 */
export function represent(rt: RuntimeCore, f: Frame): Step {
  if (f.phase === 'options') {
    const conv = rt.program.conversation(f.conversation)
    const node = conv?.nodes.get(f.node)
    if (conv && node?.type === 'choice') return offer(rt, f, conv, node) ?? pump(rt)
  }
  if (f.phase === 'line' || f.phase === 'command' || f.phase === 'check' || f.phase === 'options') return present(rt, f)
  return pump(rt)
}
