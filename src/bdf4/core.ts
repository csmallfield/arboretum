/*
 * bdf4/core.ts — the runtime's state and the small helpers every part of it
 * uses (spec §10). The reference runtime is one object, `Runtime`
 * (runtime.ts), whose behaviour is split by concern into modules of plain
 * functions over this state — the same split spec §19 lists for a port:
 *
 *   core.ts           state, frames, memory keys, errors, trace      (this file)
 *   env.ts            the evaluation environment: names, rules, text  §19 #3 (with eval.ts)
 *   check.ts          check models and resolving a Check              §19 #6
 *   machine.ts        entering nodes, actions, Call / Jump / End      §19 #9
 *   steps.ts          start(), resting steps, menus, host inputs      §19 #9
 *   closing.ts        closing a dialogue, the deferred queue          §19 #10
 *   interrupts.ts     interrupt(), resume(), stop('parked')           §19 #11
 *   asides.ts         bark() and run()                                §19 #12
 *   dispatch.ts       find()                                          §19 #12
 *   evaluate.ts       evaluate() a rule for the host                  §19 #12
 *   registration.ts   register() / unregister()                       §19 #8 (with entities.ts)
 *   runtime.ts        the public facade                               §19 #14
 *
 * A frame is one running conversation: where it is (node + phase), who
 * `partner` and its roles are, its params, and `result` after a Call. The
 * phases are this runtime's own; a save (save.ts) stores only what a resting
 * frame is — its node, bindings and a resting descriptor — and restore
 * rebuilds the phase from that, so no port needs these internals.
 *
 * Members marked @internal are shared between the modules above and are not
 * part of the host's API.
 */

import type { Memory } from './compiled'
import type { Report } from './eval'
import type { CommandCall, EndStep, HostProvider, LineStep, Step, TraceEvent } from './host'
import type { PackNode, PackOption } from './pack'
import type { PickState } from './pick'
import type { LoadedChunk, Program } from './program'
import { EntityRegistry } from './entities'
import type { PluralRule } from './render'
import { Rng } from './rng'
import type { RuntimeError, RuntimeErrorCode } from './runtime-errors'
import type { JsonScalar, Uid } from './types'
import type { Value } from './value'
import { Variables } from './vars'

export interface RuntimeOptions {
  host: HostProvider
  /** initial state of the random generator */
  seed?: number
  /** locale for line text; default the pack's source locale */
  locale?: string
  /** plural rule for that locale; default English */
  plural?: PluralRule
  trace?: (e: TraceEvent) => void
  /** nodes entered without presenting anything before the loop guard ends the dialogue (default 10000) */
  loopLimit?: number
  /** deepest call stack allowed (default 64) */
  maxDepth?: number
}

export interface StartOptions {
  /** an entry name (default "start") */
  entry?: string
  /** or any node of the conversation (scenarios) */
  node?: Uid
  /** the entity id the conversation is with */
  partner?: string
  /** role → entity id */
  roles?: Record<string, string>
  /** param → value */
  args?: Record<string, JsonScalar>
}

export type Phase = 'enter' | 'actions' | 'command' | 'line' | 'options' | 'check' | 'call' | 'include'

export interface PendingCheck {
  model: string
  input: number
  difficulty: number
  roll?: number
  dice?: number[]
  outcome: string
  remembered: boolean
}

export interface OfferedRef { uid: Uid; locked: boolean; conversation: Uid }

export interface Frame {
  conversation: Uid
  /** the node being run; for `call` / `include` the Call / Choice waiting for its callee */
  node: Uid
  phase: Phase
  partner?: string
  roles: Record<string, string>
  /** params that were bound (others read as their defaults) */
  params: Record<string, Value>
  /** set when a Call returned; readable while `node` is the Call's next */
  result?: { node: Uid; value: string }
  /** actions / command: index into the action list */
  action?: number
  /** actions / command: the list is this option's `do` (else the node's) */
  option?: Uid
  /** line: the variant picked on entry */
  variant?: Uid
  options?: OfferedRef[]
  check?: PendingCheck
  command?: CommandCall
  /** the on_resume call of a resumed dialogue: when it ends, its caller's resting step is presented again */
  resume?: true
}

/** A suspended dialogue (§10.11). */
export interface Parked {
  stack: Frame[]
  deferred: CommandCall[]
  /** its run-scope values, put back on resume */
  run: Map<string, Value>
}

/**
 * A remembered check result (§5.6). `input` and `difficulty` are the values it was resolved with as
 * the value printer prints them (§10.6; check.ts checkValueText): retry after_change compares
 * printed text, so a float that came back from a save an ulp away is still unchanged.
 */
export interface CheckRecord { outcome: string; input: string; difficulty: string }

export interface FindResult { conversation: string; uid: Uid }
export type EntityResult = { ok: true } | { ok: false; error: RuntimeError }
export type EvaluateResult = { ok: true; value: JsonScalar } | { ok: false; error: RuntimeError }
export interface BarkResult { conversation: string; lines: LineStep[]; result?: string }
/** What run() returns: the End's result (absent when it had none or the run did not reach an End), the commands in order, the errors it raised. */
export interface RunResult { result?: string; commands: CommandCall[]; errors: RuntimeError[] }

/** A context expressions are evaluated in: a frame (or a frame-like view) and its conversation. */
export interface Ctx {
  frame: Pick<Frame, 'node' | 'partner' | 'roles' | 'params' | 'result'>
  conv?: LoadedChunk
  locals?: ReadonlyMap<string, Value>
}

export const END: EndStep = { kind: 'end' }

export class RuntimeCore {
  /** Render line text in another locale from now on (lines it has no translation for fall back to the source). Not saved. */
  setLocale(locale: string): void { this.locale = locale }

  readonly program: Program
  readonly host: HostProvider
  /** the locale line text is rendered in (setLocale); a line it lacks falls back to the source locale */
  locale: string
  // ── dialogue-owned state (all of it is in a save) ──
  /** authored and registered entities; persistent registered ones are saved, ephemeral ones are the host's */
  readonly entities: EntityRegistry
  readonly vars: Variables
  /** counts, check results and pick state, each keyed by memory key (memoryKey: uid, or uid@partner) */
  readonly seen = new Map<string, number>()
  readonly checks = new Map<string, CheckRecord>()
  readonly picks = new Map<string, PickState>()
  deferred: CommandCall[] = []
  /** after the final End, while the deferred queue is delivered: the End's result, and the blocking deferred command awaited */
  closing: { result?: string; waiting?: CommandCall } | undefined
  /** a dialogue interrupt() suspended: its stack, deferred queue and run scope, untouched until resume() or stop('parked') */
  parked: Parked | undefined
  readonly rng: Rng
  stack: Frame[] = []
  // ── not saved ──
  step: Step = END
  readonly errors: RuntimeError[] = []
  /** @internal */
  readonly opts: RuntimeOptions
  /** @internal dialogue, or what an aside is playing: a bark or a logic run() */
  mode: 'dialogue' | 'bark' | 'run' = 'dialogue'
  /** @internal in a run(): where commands go instead of the host */
  collected: CommandCall[] | undefined
  /** @internal nesting depth of pump(): non-zero while the machine runs (so inside every host callback) */
  pumping = 0
  /** @internal */
  ruleDepth = 0
  /** @internal nesting depth of calls into the public API (runtime.ts): non-zero inside every host callback */
  calls = 0

  constructor(program: Program, opts: RuntimeOptions) {
    this.program = program
    this.host = opts.host
    this.opts = opts
    this.locale = opts.locale ?? program.index.source_locale
    this.entities = new EntityRegistry(program.entities)
    this.vars = new Variables(program, opts.host, this.entities)
    this.rng = new Rng(opts.seed ?? 1)
  }

  /** A dialogue is running: on its stack, or closing (awaiting a blocking deferred command after its End). */
  get running(): boolean {
    return this.stack.length > 0 || this.closing !== undefined
  }

  /** @internal the deepest call stack (and rule nesting) allowed */
  get maxDepth(): number {
    return this.opts.maxDepth ?? 64
  }

  /** @internal nodes entered without presenting anything before the loop guard */
  get loopLimit(): number {
    return this.opts.loopLimit ?? 10000
  }

  /** Record a runtime error. @internal */
  error(code: RuntimeErrorCode, message: string, uid?: Uid): void {
    const e: RuntimeError = { code, message, ...(uid ? { uid } : {}) }
    this.errors.push(e)
    this.trace({ kind: 'error', error: e })
  }

  /** @internal */
  trace(e: TraceEvent): void {
    this.opts.trace?.(e)
  }

  /** @internal */
  reporter(uid: Uid | undefined): Report {
    return (code, message) => this.error(code, message, uid)
  }

  /** @internal */
  setStep(s: Step): Step {
    this.step = s
    return s
  }

  /** @internal */
  top(): Frame | undefined {
    return this.stack[this.stack.length - 1]
  }

  /** The top frame if it rests on `phase`; otherwise the call is refused (input.invalid). @internal */
  resting(phase: Phase): Frame | undefined {
    const f = this.top()
    if (f?.phase === phase) return f
    this.error('input.invalid', `the runtime is not waiting at a ${phase === 'options' ? 'choice' : phase} (current step: ${this.step.kind})`)
    return undefined
  }

  /** @internal */
  bump(key: string): void {
    this.seen.set(key, (this.seen.get(key) ?? 0) + 1)
  }

  /**
   * The memory key (§10.7) every count, once, check result and pick state is kept under: the uid
   * itself, or uid@<partner entity id> when the owning conversation's memory is per_partner. Without a
   * partner (a stale pack) per-partner memory falls back to the global key, with a runtime error.
   */
  memoryKey(uid: Uid, memory: Memory, partner: string | undefined): string {
    if (memory !== 'per_partner') return uid
    if (partner !== undefined) return `${uid}@${partner}`
    this.error('memory.no_partner', `${uid} is remembered per partner, but there is no partner; the global key is used`, uid)
    return uid
  }

  /** The memory key of a uid owned by a conversation, for the partner current there. @internal */
  keyIn(conversation: Uid, partner: string | undefined, uid: Uid): string {
    return this.memoryKey(uid, this.program.conversation(conversation)?.chunk.memory ?? 'global', partner)
  }

  /** A fresh frame (phase enter, no node yet); a partner that is not an entity is reported and dropped. @internal */
  newFrame(conv: LoadedChunk, partner: string | undefined): Frame {
    if (partner !== undefined && !this.entities.entries.has(partner)) {
      this.error('state.unknown_entity', `no entity "${partner}" for partner`)
      partner = undefined
    }
    return { conversation: conv.chunk.uid, node: '', phase: 'enter', ...(partner !== undefined ? { partner } : {}), roles: {}, params: {} }
  }

  /** @internal */
  node(f: Frame): PackNode | undefined {
    return this.program.conversation(f.conversation)?.nodes.get(f.node)
  }

  /** The interrupt policy of the running dialogue: its outermost conversation's. @internal */
  policy(): 'abandon' | 'suspend' | 'never' {
    return this.program.conversation(this.stack[0].conversation)?.chunk.interrupt ?? 'abandon'
  }

  /** Refuse bark() and run() from inside a host callback while the machine runs (they swap its state). @internal */
  busy(what: string): boolean {
    if (this.pumping === 0) return false
    this.error('input.invalid', `${what}() cannot be called from inside a host callback while the runtime is running`)
    return true
  }
}

/** A Choice's option row by uid (not an include row). */
export function optionOf(node: PackNode, uid: Uid): PackOption | undefined {
  if (node.type !== 'choice') return undefined
  return node.options.find((o): o is PackOption => !('include' in o) && o.uid === uid)
}
