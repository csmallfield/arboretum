/*
 * bdf4/closing.ts — how a dialogue closes, and the deferred queue
 * (spec §10.1, §10.2).
 *
 * A dialogue closes when it reaches its final End (or a dead end with no
 * caller) — a normal close — or when it is abandoned: by start() over it,
 * by stop(), or by interrupt() under `abandon`. On every close, in order:
 * the deferred queue is delivered in queue order; run-scope variables are
 * reset; the host is told (provider.ended: the End's result, or
 * `abandoned`); the runtime rests on `end`.
 *
 *   finish()   a normal close: each blocking deferred command is delivered with
 *              wait and awaited as a `command` step (drain); the dialogue is
 *              `closing` meanwhile — still running, its stack empty;
 *   leave()    the host leaves the running dialogue (start(), stop()): it is
 *              abandoned, or, if it is closing, the wait is cut short and it
 *              closes with its End's result;
 *   close()    the close itself; nothing is waited for (an abandonment hands a
 *              blocking deferred command over with wait false).
 *
 * In a bark or a run() nothing is ever waited for, run scope is the aside's
 * own and the host is not told.
 */

import { END, type RuntimeCore } from './core'
import type { CommandCall, EndStep, Step } from './host'

/**
 * The dialogue reached its final End (or a dead end with no caller): it closes normally. First its
 * deferred queue is delivered in order, and each blocking deferred command is awaited as a
 * `command` step (the dialogue is `closing` meanwhile); then it closes. A bark or a run() never waits.
 */
export function finish(rt: RuntimeCore, result: string | undefined): Step {
  rt.stack = []
  if (rt.mode !== 'dialogue') return close(rt, result !== undefined ? { result } : {})
  rt.closing = result !== undefined ? { result } : {}
  return drain(rt)
}

/** Deliver the closing dialogue's deferred queue up to the next blocking command (a step), else close it. */
export function drain(rt: RuntimeCore): Step {
  const closing = rt.closing!
  while (rt.deferred.length > 0) {
    const call: CommandCall = { ...rt.deferred.shift()!, deferred: true }
    rt.host.command(call)
    if (call.wait) {
      closing.waiting = call
      return rt.setStep({ kind: 'command', command: call })
    }
  }
  rt.closing = undefined
  return close(rt, closing.result !== undefined ? { result: closing.result } : {})
}

/**
 * The host leaves the running dialogue (start() over it, stop()): it is abandoned — unless it has
 * already reached its End and is only awaiting deferred commands, in which case the wait is cut
 * short: the rest of the queue is delivered without waiting and it closes with its End's result.
 */
export function leave(rt: RuntimeCore): Step {
  if (rt.closing) {
    const { result } = rt.closing
    rt.closing = undefined
    return close(rt, result !== undefined ? { result } : {})
  }
  return rt.running ? close(rt, { abandoned: true }) : rt.step
}

/**
 * Close the dialogue (§10.1): deliver what is left of the deferred queue in order without waiting
 * (after a normal End, finish() has already delivered and awaited it; after an abandonment the
 * host may still run a blocking one to completion on its own), reset run scope, tell the host,
 * rest on `end`. A bark or a run() keeps its (private) scope and tells no one.
 */
export function close(rt: RuntimeCore, how: { result?: string; abandoned?: true }): Step {
  rt.stack = []
  const deferred = rt.deferred
  rt.deferred = []
  for (const d of deferred) deliver(rt, { ...d, wait: false, deferred: true })
  if (rt.mode !== 'dialogue') return rt.setStep(how.result !== undefined ? { kind: 'end', result: how.result } : END)
  rt.vars.reset('run')
  const step: EndStep = how.abandoned ? { kind: 'end', abandoned: true } : how.result !== undefined ? { kind: 'end', result: how.result } : END
  rt.host.ended?.(step)
  return rt.setStep(step)
}

/** Hand a command over: to the host, or in a run() to the caller's list. */
export function deliver(rt: RuntimeCore, call: CommandCall): void {
  if (rt.collected) rt.collected.push(call)
  else rt.host.command(call)
}
