/*
 * bdf4/runtime.ts — the reference runtime's public face (spec §5–§8, §10).
 *
 *   const rt = new Runtime(program, { host, seed: 7 })
 *   let step = rt.start('inn/marta_greeting', { partner: 'marta' })
 *   while (step.kind !== 'end') step = …advance() / choose(i) / commandDone() / checkDone()
 *
 * A synchronous pull machine over a call stack of frames. This class is only
 * the API a host calls; the state lives in RuntimeCore (core.ts) and the
 * behaviour in one module per concern, the split spec §19 lists for a port:
 *
 *   start, advance, choose, commandDone, checkDone   steps.ts (and machine.ts)
 *   stop                                             closing.ts, interrupts.ts
 *   interrupt, resume                                interrupts.ts
 *   find                                             dispatch.ts
 *   bark, run                                        asides.ts
 *   evaluate                                         evaluate.ts
 *   register, unregister                             registration.ts
 *   save, restore                                    save.ts
 *
 * Nothing throws: problems are runtime errors (runtime-errors.ts, `errors`)
 * with defined fallbacks.
 */

import { bark, run } from './asides'
import { leave } from './closing'
import { RuntimeCore, type BarkResult, type EntityResult, type EvaluateResult, type FindResult, type RunResult, type StartOptions } from './core'
import { explainFind, find, type FindCandidate } from './dispatch'
import { evaluate } from './evaluate'
import type { LineStep, Step } from './host'
import { abandonParked, interrupt, resume } from './interrupts'
import { register, unregister } from './registration'
import { restoreRuntime, saveRuntime, type RestoreReport, type SaveBlob } from './save'
import { advance, checkDone, choose, commandDone, start } from './steps'
import type { JsonScalar } from './types'
import { fromJson } from './value'

export type { FindCandidate } from './dispatch'
export type {
  BarkResult, CheckRecord, EntityResult, EvaluateResult, FindResult, Frame, OfferedRef, Parked, PendingCheck, Phase, RunResult,
  RuntimeOptions, StartOptions,
} from './core'

export class Runtime extends RuntimeCore {
  /**
   * Start a conversation (address or uid) at top level. A dialogue already running is closed
   * first, as abandoned: its deferred commands are delivered and the host is told, then the new
   * one starts (or is refused) — unless it is `interrupt: never`, which refuses the start.
   */
  start(conversation: string, opts: StartOptions = {}): Step {
    return this.call(() => start(this, conversation, opts))
  }

  /** Abandon the running dialogue (it closes: deferred commands, run-scope reset, the host told; rests on an `abandoned` end), or the parked one. */
  stop(which: 'running' | 'parked' = 'running'): Step {
    return this.call(() => {
      if (which === 'parked') return abandonParked(this)
      if (!this.running) return this.step
      return leave(this)
    })
  }

  /** Interrupt the running dialogue: its outermost conversation's policy decides (abandon, suspend → `suspended`, never → refused). */
  interrupt(): Step {
    return this.call(() => interrupt(this))
  }

  /** Resume the parked dialogue (on_resume first, then its resting step again). */
  resume(): Step {
    return this.call(() => resume(this))
  }

  advance(): Step {
    return this.call(() => advance(this))
  }

  choose(index: number): Step {
    return this.call(() => choose(this, index))
  }

  commandDone(): Step {
    return this.call(() => commandDone(this))
  }

  /** Accept the proposed outcome, or impose one of the model's outcomes. */
  checkDone(outcome?: string): Step {
    return this.call(() => checkDone(this, outcome))
  }

  /** The best dispatch candidate for an entity and tag (§8), or null. Touches no conversation chunk. */
  find(entity: string, tag: string): FindResult | null {
    return this.call(() => find(this, entity, tag))
  }

  /** Every dispatch candidate for an entity and tag, best first, with why it was or was not chosen (a tool's view of find()). */
  explainFind(entity: string, tag: string): FindCandidate[] {
    return this.call(() => explainFind(this, entity, tag))
  }

  /** Play a bark beside the dialogue and return its lines (§10.1). */
  bark(entity: string, tag: string, onLine?: (line: LineStep) => void): BarkResult | null {
    return this.call(() => bark(this, entity, tag, onLine))
  }

  /** Run a logic graph to its End and return its result and commands (§10.12). */
  run(logic: string, opts: Omit<StartOptions, 'node'> = {}): RunResult {
    return this.call(() => run(this, logic, opts))
  }

  /** Evaluate a rule for the host, args by name (§10.12). */
  evaluate(rule: string, args: Record<string, JsonScalar> = {}): EvaluateResult {
    return this.call(() => evaluate(this, rule, args))
  }

  /** Register an entity while the game runs (§10.10); persistent unless ephemeral. */
  register(id: string, type: string, fields: Record<string, JsonScalar> = {}, variables: Record<string, JsonScalar> = {}, opts: { ephemeral?: boolean } = {}): EntityResult {
    return this.call(() => register(this, id, type, fields, variables, opts))
  }

  /** Unregister a registered entity (§10.10); refused while it is in use. */
  unregister(id: string): EntityResult {
    return this.call(() => unregister(this, id))
  }

  /** Set a dialogue-owned variable from a JSON literal (scenario setup); false if it is not one or the value does not fit. */
  setVariable(key: string, value: JsonScalar): boolean {
    const r = this.vars.ref(key)
    if (!r || r.decl.owner === 'game') return false
    const v = fromJson(this.program.type(r.decl.type), value, this.program.schema, this.entities)
    if (!v) return false
    this.vars.values.set(r.key, v)
    return true
  }

  /** Mark a memory key (a uid, or uid@<entity id> for per-partner memory) as seen (scenario setup). */
  markSeen(key: string, times = 1): void {
    this.seen.set(key, (this.seen.get(key) ?? 0) + times)
  }

  /**
   * The save blob (§10.4) — only while the runtime rests: from inside a host callback (a command,
   * a variable read, ended, a bark's line) it is refused with save.refused and returns null.
   */
  save(): SaveBlob | null {
    if (this.calls > 0) {
      this.error('save.refused', 'save() was called while the runtime was running (from inside a host callback); save between steps')
      return null
    }
    return saveRuntime(this)
  }

  restore(blob: unknown): RestoreReport {
    return this.call(() => restoreRuntime(this, blob))
  }

  /** Run a public call: inside it (in every host callback) the runtime is not resting, so save() is refused. */
  private call<T>(f: () => T): T {
    this.calls++
    try {
      return f()
    } finally {
      this.calls--
    }
  }
}
