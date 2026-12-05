/*
 * lib/conformance.ts — scripted playthroughs, as plain text.
 *
 * A BDF runtime in any engine can prove it matches the reference interpreter
 * by replaying the same inputs and producing the same transcript. This module
 * defines the transcript format, replays a script against lib/runtime.ts, and
 * enumerates every permutation of player decisions through a conversation so
 * the expected transcripts can be generated rather than hand-written.
 *
 * Transcript lines:
 *   > Speaker: text              a spoken line ("Narration" when speakerless)
 *   ? option | option (locked)   a menu
 *   * option                     the option picked
 *   % check input=3 difficulty=9 resolution=2d6
 *   % success | % failure        how the check resolved
 *   ! name                       an engine event (silent node with text)
 *   = END reason                 ends_conversation | dead_end | blocked | error | cut
 *   errors=N                     runtime errors logged during the run
 *   name=value                   every variable, sorted by name
 *
 * Inputs answer decisions only (lines advance by themselves): a number picks
 * that menu option; 'success' / 'failure' force a check; 'roll' rolls it with
 * the run's seeded random source.
 */
import { DialogueRuntime } from '@/lib/runtime'
import type { Value } from '@/lib/expr'
import type { ComposedModel, Key } from '@/types/model'

export type ScriptInput = number | 'success' | 'failure' | 'roll'

export interface ConformanceCase {
  name: string
  conversation: Key
  seed: number
  variables?: Record<string, Value>
  inventory?: Record<string, number>
  inputs: ScriptInput[]
  transcript: string[]
}

/** The shared random source: a 32-bit LCG, identical in every port. */
export function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}

/** Values as text: whole numbers without a decimal point, text as-is. */
export function formatValue(v: Value | undefined): string {
  if (v === null || v === undefined) return 'null'
  return String(v)
}

const MAX_LINES = 200

export interface RunResult {
  transcript: string[]
  /** decisions on offer when the inputs ran out (empty when the run finished) */
  pending: ScriptInput[]
}

export function runScript(model: ComposedModel, c: Omit<ConformanceCase, 'name' | 'transcript'>): RunResult {
  const rt = new DialogueRuntime(model, { random: lcg(c.seed), variables: c.variables, inventory: c.inventory })
  const out: string[] = []
  let traceAt = 0
  const flushEvents = () => {
    for (; traceAt < rt.trace.length; traceAt++) {
      if (rt.trace[traceAt].kind === 'event') out.push(`! ${rt.trace[traceAt].message}`)
    }
  }
  const inputs = [...c.inputs]
  let pending: ScriptInput[] = []
  let step = rt.start({ conversation: c.conversation })
  let lines = 0
  for (;;) {
    flushEvents()
    if (step.type === 'line') {
      out.push(`> ${step.speaker ?? 'Narration'}: ${step.text}`)
      if (++lines > MAX_LINES) { out.push('= END cut'); break }
      step = rt.advance()
    } else if (step.type === 'menu') {
      out.push(`? ${step.options.map(o => o.text + (o.locked ? ' (locked)' : '')).join(' | ')}`)
      const pick = inputs.shift()
      if (pick === undefined) {
        pending = step.options.map((o, i) => (o.locked ? -1 : i)).filter(i => i >= 0)
        out.push('= END cut'); break
      }
      const opt = typeof pick === 'number' ? step.options[pick] : undefined
      if (!opt || opt.locked) { out.push('= END error'); break }
      out.push(`* ${opt.text}`)
      step = rt.choose(pick as number)
    } else if (step.type === 'check') {
      const k = step.check
      out.push(`% check input=${formatValue(k.inputValue)} difficulty=${formatValue(k.difficulty)} resolution=${k.resolution}`)
      const how = inputs.shift()
      if (how === undefined) { pending = ['success', 'failure', 'roll']; out.push('= END cut'); break }
      const success = how === 'roll' ? rt.rollCheck().success : how === 'success'
      out.push(`% ${success ? 'success' : 'failure'}`)
      step = rt.resolveCheck(success)
    } else if (step.type === 'end') {
      out.push(`= END ${step.reason}`)
      break
    } else break
  }
  flushEvents()
  out.push(`errors=${rt.trace.filter(t => t.kind === 'error').length}`)
  for (const name of Object.keys(rt.vars).sort()) out.push(`${name}=${formatValue(rt.vars[name])}`)
  return { transcript: out, pending }
}

/**
 * Every permutation of decisions through a conversation, depth-first, up to
 * `maxDecisions` per path and `maxPaths` in total. Paths that hit the decision
 * limit end with "= END cut" — still a valid, replayable case.
 */
export function explore(model: ComposedModel, conversation: Key, opts: {
  seed?: number; maxDecisions?: number; maxPaths?: number
  variables?: Record<string, Value>; inventory?: Record<string, number>; label?: string
} = {}): ConformanceCase[] {
  const { seed = 1, maxDecisions = 6, maxPaths = 60, variables, inventory } = opts
  const cases: ConformanceCase[] = []
  const walk = (inputs: ScriptInput[]) => {
    if (cases.length >= maxPaths) return
    const r = runScript(model, { conversation, seed, variables, inventory, inputs })
    if (r.pending.length === 0 || inputs.length >= maxDecisions) {
      cases.push({
        name: `${opts.label ?? conversation} [${inputs.join(',') || '-'}]`,
        conversation, seed, ...(variables ? { variables } : {}), ...(inventory ? { inventory } : {}),
        inputs, transcript: r.transcript,
      })
      return
    }
    for (const next of r.pending) walk([...inputs, next])
  }
  walk([])
  return cases
}
