/*
 * bdf4/asides.ts — playing a conversation beside the dialogue: bark() and
 * run() (spec §10.1, §10.12).
 *
 * Both swap in a private stack, deferred queue and fresh run scope, play to
 * the end synchronously, and put the dialogue's state back, so a running or
 * parked dialogue is not disturbed. A Check is resolved without yielding
 * (remembered, the host's resolveCheck, or rolled — the proposal is taken)
 * and traced. Anything an aside cannot present ends it there
 * (`bark.stopped` / `run.stopped`). Both are refused from inside a host
 * callback while the machine runs (core.ts busy()).
 *
 *   bark(entity, tag)   find() then play Lines and non-blocking commands, collecting
 *                       the lines; deferred commands are delivered at its end; the
 *                       host is not told it ended; reports its End's result.
 *   run(logic, opts)    started like start(); commands are RETURNED, not delivered,
 *                       in the order they ran, the deferred ones last.
 */

import { finish } from './closing'
import type { BarkResult, Frame, RunResult, RuntimeCore, StartOptions } from './core'
import { find } from './dispatch'
import type { CommandCall, EndStep, LineStep, Step } from './host'
import { pump } from './machine'
import { advance, checkDone, partnerRefusal, topFrame } from './steps'

/** Run a bark (§7): find(entity, tag), then play the conversation to its end without entering dialogue mode. */
export function bark(rt: RuntimeCore, entity: string, tag: string, onLine?: (line: LineStep) => void): BarkResult | null {
  if (rt.busy('bark')) return null
  const found = find(rt, entity, tag)
  if (!found) return null
  const conv = rt.program.conversation(found.uid)
  if (!conv) return null
  const lines: LineStep[] = []
  const end = aside(rt, 'bark', { ...rt.newFrame(conv, entity), node: conv.chunk.entries.start }, s => {
    if (s.kind !== 'line') return undefined
    lines.push(s)
    onLine?.(s)
    return advance(rt)
  })
  return { conversation: found.conversation, lines, ...(end.result !== undefined ? { result: end.result } : {}) }
}

/**
 * Run a logic graph (§7.1) to its End, synchronously, and return its result and the commands it
 * ran (refused, `run.refused`, for a conversation that is not a logic graph or a partner that is
 * missing or of the wrong type). A Line, a Choice or a blocking command (which the validator rules
 * out) ends the run there with `run.stopped`. seen/count, check memory, picks and the loop guard
 * work as in a dialogue.
 */
export function run(rt: RuntimeCore, logic: string, opts: Omit<StartOptions, 'node'> = {}): RunResult {
  const before = rt.errors.length
  const commands: CommandCall[] = []
  const done = (result?: string): RunResult => ({ ...(result !== undefined ? { result } : {}), commands, errors: rt.errors.slice(before) })
  if (rt.busy('run')) return done()
  const uid = rt.program.conversationUid(logic)
  const conv = uid === undefined ? undefined : rt.program.conversation(uid)
  if (!conv) { rt.error('flow.missing_conversation', `no conversation "${logic}"`); return done() }
  const refused = conv.chunk.kind !== 'logic' ? `${conv.chunk.address} is a ${conv.chunk.kind}, not a logic graph` : partnerRefusal(rt, conv, opts.partner)
  if (refused) { rt.error('run.refused', refused); return done() }
  const frame = topFrame(rt, conv, opts)
  if (!frame) return done()
  const end = aside(rt, 'run', frame, () => undefined, commands)
  return done(end.result)
}

/**
 * Play `frame` to its end beside whatever the host is running (a bark or a run()): with its own
 * stack, deferred queue and a fresh run scope, all put back afterwards. `handle` takes the steps
 * the mode can take (a bark's lines); a Check is resolved without yielding, its proposal taken and
 * traced; anything else stops the play there (`bark.stopped` / `run.stopped`). In a run() the
 * commands go to `collect` instead of the host.
 */
function aside(rt: RuntimeCore, mode: 'bark' | 'run', frame: Frame, handle: (s: Step) => Step | undefined, collect?: CommandCall[]): EndStep {
  const saved = { stack: rt.stack, step: rt.step, deferred: rt.deferred, closing: rt.closing, mode: rt.mode, collected: rt.collected }
  const runScope = rt.vars.takeRun()
  rt.stack = [frame]
  rt.deferred = []
  rt.closing = undefined
  rt.mode = mode
  rt.collected = collect
  let s = pump(rt)
  while (s.kind !== 'end') {
    const next = handle(s)
    if (next) { s = next; continue }
    if (s.kind === 'check') {
      rt.trace({ kind: 'check', check: s })
      s = checkDone(rt)
      continue
    }
    const what = s.kind === 'options' ? 'present options' : s.kind === 'line' ? 'present a line' : 'wait'
    rt.error(mode === 'bark' ? 'bark.stopped' : 'run.stopped', `a ${mode === 'bark' ? 'bark' : 'logic run'} cannot ${what}; it ends here`, rt.top()?.node)
    s = finish(rt, undefined)
  }
  rt.vars.restoreRun(runScope)
  Object.assign(rt, saved)
  return s
}
