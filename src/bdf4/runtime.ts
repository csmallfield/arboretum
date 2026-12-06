/*
 * bdf4/runtime.ts — the reference runtime (spec §5–§8, §10).
 *
 *   const rt = new Runtime(program, { host, seed: 7 })
 *   let step = rt.start('inn/marta_greeting', { partner: 'marta' })
 *   while (step.kind !== 'end') step = …advance() / choose(i) / commandDone() / checkDone()
 *
 * A synchronous pull machine over a call stack of frames. Each frame is one
 * running conversation: where it is (node + phase), who `partner` and its
 * roles are, its params, and `result` after a Call. The frame is also exactly
 * what a save stores (save.ts), so a phase never holds anything that cannot
 * be written down.
 *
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
 *                (text is rendered now, after the node's actions);
 *        choice  the menu is built; with no open option it takes `otherwise`;
 *        do      next;
 *        select  every case's `when` is evaluated, one is picked;
 *        check   input, difficulty, then the outcome (remembered, the host's,
 *                or rolled) — it rests on a `check` step;
 *        call    a new frame (args evaluated in the caller), at the entry;
 *        jump    `#uid` moves within the frame; a conversation replaces the frame;
 *        end     pops the frame: the caller continues (Call: at `next`, with
 *                `result`; include: re-entering its Choice), or the dialogue ends.
 * Picking an option counts its line, then runs its `do` (in the included
 * conversation's frame for an included option) and goes to its `next`.
 *
 * When the dialogue closes — its final End, or abandonment (start() over a
 * running dialogue, stop(), interrupt() under abandon) — deferred commands
 * are handed to the host in the order queued (at a normal End a blocking
 * one is awaited as a `command` step: the dialogue is `closing`), run-scope
 * variables reset, the host is told (provider.ended: the result, or
 * `abandoned`), and the runtime rests on `end`.
 *
 * interrupt() parks a `suspend` dialogue (`parked`: stack, deferred queue,
 * run scope) and rests on `suspended`; resume() brings it back, plays its
 * on_resume entry as a call and presents its resting step again (§10.11).
 * bark() and run() play a conversation aside — a private stack, deferred
 * queue and run scope — without touching the dialogue (§10.1, §10.12);
 * evaluate() evaluates a rule. Entities the host registers live in
 * `entities` (entities.ts) with the authored ones.
 *
 * Safety: a bounded number of nodes may be entered without presenting
 * anything (loop guard) and calls nest to a bounded depth; nothing throws —
 * problems are runtime errors (runtime-errors.ts) with defined fallbacks.
 */

import { failOutcome, modelOutcome, rollDice } from './check'
import type { CEntity, CRoot, CTarget, Memory } from './compiled'
import { evalGate, evalValue, evaluate, EvalFailure, type EvalEnv, type Report } from './eval'
import type { CheckStep, CommandCall, EndStep, HostProvider, LineStep, OptionsStep, Step, TraceEvent } from './host'
import type { PackChunk, PackNode, PackOption } from './pack'
import { pickIndex, type PickState } from './pick'
import type { LoadedChunk, Program } from './program'
import { EntityRegistry, RUNTIME_ID } from './entities'
import { englishPlural, renderText, type PluralRule } from './render'
import { Rng } from './rng'
import { defaultRoute } from './routing'
import type { RuntimeError, RuntimeErrorCode } from './runtime-errors'
import { restoreRuntime, saveRuntime, type RestoreReport, type SaveBlob } from './save'
import type { JsonScalar, Uid } from './types'
import { coerce, fromJson, isNum, str, toJson, zeroValue, type Value } from './value'
import { Variables, type VarRef } from './vars'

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

export interface CheckRecord { outcome: string; input: number; difficulty: number }

export interface FindResult { conversation: string; uid: Uid }
export type EntityResult = { ok: true } | { ok: false; error: RuntimeError }
export type EvaluateResult = { ok: true; value: JsonScalar } | { ok: false; error: RuntimeError }
export interface BarkResult { conversation: string; lines: LineStep[]; result?: string }
/** What run() returns: the End's result (absent when it had none or the run did not reach an End), the commands in order, the errors it raised. */
export interface RunResult { result?: string; commands: CommandCall[]; errors: RuntimeError[] }

/** A context expressions are evaluated in: a frame (or a frame-like view) and its conversation. */
interface Ctx {
  frame: Pick<Frame, 'node' | 'partner' | 'roles' | 'params' | 'result'>
  conv?: LoadedChunk
  locals?: ReadonlyMap<string, Value>
}

const END: EndStep = { kind: 'end' }

export class Runtime {
  readonly program: Program
  readonly host: HostProvider
  readonly locale: string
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
  private readonly opts: RuntimeOptions
  /** dialogue, or what aside() is playing: a bark or a logic run() */
  private mode: 'dialogue' | 'bark' | 'run' = 'dialogue'
  /** in a run(): where commands go instead of the host */
  private collected: CommandCall[] | undefined
  /** nesting depth of pump(): non-zero while the machine runs (so inside every host callback) */
  private pumping = 0
  private ruleDepth = 0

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

  // ───────────────────────── the host's API ─────────────────────────

  /**
   * Start a conversation (address or uid) at top level. A dialogue already running is closed
   * first, as abandoned: its deferred commands are delivered and the host is told, then the new
   * one starts (or is refused).
   */
  start(conversation: string, opts: StartOptions = {}): Step {
    if (this.stack.length > 0 && this.policy() === 'never') {
      this.error('start.refused', `the running dialogue (${this.program.addressOf(this.stack[0].conversation)}) cannot be interrupted`)
      return this.step
    }
    this.leave()
    const uid = this.program.conversationUid(conversation)
    const conv = uid === undefined ? undefined : this.program.conversation(uid)
    if (!conv) {
      this.error('flow.missing_conversation', `no conversation "${conversation}"`)
      return this.setStep(END)
    }
    const refused = this.refusal(conv, opts.partner)
    if (refused) {
      this.error('start.refused', refused)
      return this.setStep(END)
    }
    this.vars.reset('run')
    const frame = this.topFrame(conv, opts)
    if (!frame) return this.finish(undefined)
    this.stack.push(frame)
    return this.pump()
  }

  /**
   * The bottom frame of a dialogue or a run(): partner, roles and args from the host (a role that is
   * not the conversation's, an arg that does not fit, an unbound role are reported and skipped), at
   * an entry (default start) or a node. undefined, reported, when that entry or node does not exist.
   */
  private topFrame(conv: LoadedChunk, opts: StartOptions): Frame | undefined {
    const frame = this.newFrame(conv, opts.partner)
    for (const [role, id] of Object.entries(opts.roles ?? {})) {
      if (!conv.roleNames.has(role)) this.error('input.invalid', `${conv.chunk.address} has no role "${role}"`)
      else if (!this.entities.entries.has(id)) this.error('state.unknown_entity', `no entity "${id}"`)
      else frame.roles[role] = id
    }
    for (const role of conv.roleNames) if (frame.roles[role] === undefined) this.error('input.invalid', `role "${role}" of ${conv.chunk.address} is not bound`)
    for (const [name, j] of Object.entries(opts.args ?? {})) {
      const decl = conv.chunk.params?.[name]
      const v = decl ? fromJson(this.program.type(decl.type), j, this.program.schema, this.entities) : null
      if (v) frame.params[name] = v
      else this.error('input.invalid', `"${name}" is not a param of ${conv.chunk.address}, or ${JSON.stringify(j)} does not fit it`)
    }
    const node = opts.node ?? conv.chunk.entries[opts.entry ?? 'start']
    if (node === undefined || !conv.nodes.has(node)) {
      this.error('flow.missing_node', `${conv.chunk.address} has no ${opts.node ? `node ${opts.node}` : `entry "${opts.entry ?? 'start'}"`}`)
      return undefined
    }
    frame.node = node
    return frame
  }

  /** Why start() refuses a conversation, or undefined (§7: topics and logic graphs are not started; a declared partner must be given, of its type). */
  private refusal(conv: LoadedChunk, partner: string | undefined): string | undefined {
    const c = conv.chunk
    if (c.kind === 'topic') return `${c.address} is a topic; call or include it instead`
    if (c.kind === 'logic') return `${c.address} is a logic graph; call it or run() it instead`
    return this.partnerRefusal(conv, partner)
  }

  /** Why a declared partner type is not met by `partner`, or undefined. */
  private partnerRefusal(conv: LoadedChunk, partner: string | undefined): string | undefined {
    const c = conv.chunk
    if (c.partner === undefined) return undefined
    if (partner === undefined) return `${c.address} needs a ${c.partner} partner`
    const type = this.entities.entries.get(partner)?.decl.type
    if (type !== c.partner) return `${c.address} needs a ${c.partner} partner; "${partner}" is ${type === undefined ? 'not an entity' : `a ${type}`}`
    return undefined
  }

  /** Abandon the running dialogue: it closes (deferred commands, run-scope reset, the host told) and rests on an `abandoned` end. */
  stop(which: 'running' | 'parked' = 'running'): Step {
    if (which === 'parked') return this.abandonParked()
    if (!this.running) return this.step
    return this.leave()
  }

  /**
   * Interrupt the running dialogue (§10.11). The policy of its OUTERMOST conversation (the bottom
   * frame) decides: abandon — it closes as abandoned, like stop(); suspend — it is parked (stack,
   * run scope, deferred queue kept, nothing delivered) and the runtime rests on a `suspended` step;
   * never — refused (`interrupt.refused`). At most one dialogue is parked: interrupting a suspend
   * dialogue while another is parked is refused. With nothing running it does nothing; a dialogue
   * already past its End (closing) has its wait cut short instead, as by stop().
   */
  interrupt(): Step {
    if (this.busy('interrupt')) return this.step
    if (!this.running) return this.step
    if (this.closing) return this.leave()
    const policy = this.policy()
    if (policy === 'abandon') return this.close({ abandoned: true })
    const refuse = (why: string) => { this.error('interrupt.refused', why); return this.step }
    if (policy === 'never') return refuse(`${this.program.addressOf(this.stack[0].conversation)} cannot be interrupted`)
    if (this.parked) return refuse('another dialogue is already parked')
    this.parked = { stack: this.stack, deferred: this.deferred, run: this.vars.takeRun() }
    this.stack = []
    this.deferred = []
    return this.setStep({ kind: 'suspended' })
  }

  /**
   * Resume the parked dialogue (§10.11); refused (`resume.refused`) when nothing is parked or a
   * dialogue is running. Its stack, deferred queue and run scope come back; its outermost
   * conversation's on_resume entry, if it declares one, plays first as a call (same partner, roles
   * and params); then the step it was resting on is presented again: a line is shown again (text
   * rendered now), options are evaluated again, a blocking command it was waiting for is waited for
   * again (not delivered again), a check proposes the same outcome again.
   */
  resume(): Step {
    if (this.busy('resume')) return this.step
    const p = this.parked
    if (!p || this.running) {
      this.error('resume.refused', p ? 'a dialogue is running' : 'no dialogue is parked')
      return this.step
    }
    this.parked = undefined
    this.stack = p.stack
    this.deferred = p.deferred
    this.vars.restoreRun(p.run)
    const outer = this.stack[0]
    const conv = this.program.conversation(outer.conversation)
    const entry = conv?.chunk.on_resume
    if (conv && entry !== undefined) {
      const node = conv.chunk.entries[entry]
      if (node !== undefined && conv.nodes.has(node) && this.stack.length < (this.opts.maxDepth ?? 64)) {
        this.trace({ kind: 'call', conversation: conv.chunk.address, entry })
        this.stack.push({ ...this.newFrame(conv, outer.partner), roles: { ...outer.roles }, params: { ...outer.params }, node, resume: true })
        return this.pump()
      }
      this.error('flow.missing_node', `${conv.chunk.address} has no entry "${entry}" to resume with`, outer.node)
    }
    return this.represent(this.top()!)
  }

  /** The interrupt policy of the running dialogue: its outermost conversation's. */
  private policy(): 'abandon' | 'suspend' | 'never' {
    return this.program.conversation(this.stack[0].conversation)?.chunk.interrupt ?? 'abandon'
  }

  /** Abandon the parked dialogue: its deferred queue is delivered (never awaited), its run scope dropped, the host told. Whatever runs is untouched. */
  private abandonParked(): Step {
    const p = this.parked
    if (!p) return this.step
    this.parked = undefined
    for (const d of p.deferred) this.deliver({ ...d, wait: false, deferred: true })
    const end: EndStep = { kind: 'end', abandoned: true }
    this.host.ended?.(end)
    return this.running ? this.step : this.setStep(end)
  }

  /**
   * Present a resting frame again after an interruption: options are evaluated again (taking
   * otherwise, or ending, if none is open now); a line, a waited-for command and a check are
   * presented as they were. A frame that is not resting (after a stale restore) just continues.
   */
  private represent(f: Frame): Step {
    if (f.phase === 'options') {
      const conv = this.program.conversation(f.conversation)
      const node = conv?.nodes.get(f.node)
      if (conv && node?.type === 'choice') return this.offer(f, conv, node) ?? this.pump()
    }
    if (f.phase === 'line' || f.phase === 'command' || f.phase === 'check' || f.phase === 'options') return this.present(f)
    return this.pump()
  }

  /**
   * The host leaves the running dialogue (start() over it, stop()): it is abandoned — unless it has
   * already reached its End and is only awaiting deferred commands, in which case the wait is cut
   * short: the rest of the queue is delivered without waiting and it closes with its End's result.
   */
  private leave(): Step {
    if (this.closing) {
      const { result } = this.closing
      this.closing = undefined
      return this.close(result !== undefined ? { result } : {})
    }
    return this.running ? this.close({ abandoned: true }) : this.step
  }

  advance(): Step {
    const f = this.resting('line')
    if (!f) return this.step
    const node = this.node(f)
    this.goTo(f, node && 'next' in node ? node.next : undefined)
    return this.pump()
  }

  choose(index: number): Step {
    const f = this.resting('options')
    if (!f) return this.step
    const o = f.options?.[index]
    if (!o || o.locked) {
      this.error('input.invalid', o ? `option ${index} is locked` : `there is no option ${index}`, f.node)
      return this.step
    }
    this.bump(this.keyIn(o.conversation, f.partner, o.uid))
    delete f.options
    if (o.conversation === f.conversation) {
      Object.assign(f, { phase: 'actions', option: o.uid, action: 0 })
    } else {
      const inc = this.program.conversation(o.conversation)!
      f.phase = 'include'
      this.trace({ kind: 'include', conversation: inc.chunk.address })
      this.stack.push({ ...this.newFrame(inc, f.partner), node: inc.chunk.entries.start, phase: 'actions', option: o.uid, action: 0 })
    }
    return this.pump()
  }

  commandDone(): Step {
    if (this.closing?.waiting && this.stack.length === 0) {
      delete this.closing.waiting
      return this.drain()
    }
    const f = this.resting('command')
    if (!f) return this.step
    f.phase = 'actions'
    f.action = (f.action ?? 0) + 1
    delete f.command
    return this.pump()
  }

  /** Accept the proposed outcome, or impose one of the model's outcomes. */
  checkDone(outcome?: string): Step {
    const f = this.resting('check')
    if (!f || !f.check) return this.step
    const node = this.node(f)
    const model = this.program.schema.checkModels.get(f.check.model)?.decl
    const chosen = outcome ?? f.check.outcome
    if (!model?.outcomes.includes(chosen)) {
      this.error('check.bad_outcome', `"${chosen}" is not an outcome of ${f.check.model}`, f.node)
      return this.step
    }
    const c = f.check
    if (!c.remembered || chosen !== c.outcome) this.checks.set(this.keyIn(f.conversation, f.partner, f.node), { outcome: chosen, input: c.input, difficulty: c.difficulty })
    const target = node?.type === 'check' ? node.outcomes?.[chosen] : undefined
    if (target === undefined) return this.deadEnd(f, `no route for outcome "${chosen}"`) ?? this.pump()
    this.goTo(f, target)
    return this.pump()
  }

  /** The best dispatch candidate for an entity and tag (§8), or null. Touches no conversation chunk. */
  find(entity: string, tag: string): FindResult | null {
    const entry = this.entities.entries.get(entity)?.decl
    if (!entry) { this.error('state.unknown_entity', `no entity "${entity}"`); return null }
    for (const c of this.program.index.dispatch[tag] ?? []) {
      if (c.entity !== undefined && c.entity !== entity && c.entity !== entry.type) continue
      if (c.when !== undefined) {
        const ctx: Ctx = { frame: { node: c.conversation, partner: entity, roles: {}, params: {} } }
        if (!evalGate(c.when, this.env(ctx), this.reporter(c.conversation))) continue
      }
      return { conversation: this.program.addressOf(c.conversation) ?? c.conversation, uid: c.conversation }
    }
    return null
  }

  /**
   * Run a bark (§7): find(entity, tag), then play the conversation to its end
   * without entering dialogue mode, collecting its lines. A running dialogue
   * is left untouched, its run-scope variables included: the bark runs with
   * a fresh, private run scope that is discarded when it ends. A bark plays
   * Lines and non-blocking commands; a Check is resolved without yielding
   * (remembered, the host's, or rolled — the proposal is taken); the first
   * Choice or blocking command ends the bark there, with `bark.stopped`
   * (the blocking command is not delivered). Deferred commands queued by
   * the bark are delivered when it ends; the host is not told it ended.
   */
  bark(entity: string, tag: string, onLine?: (line: LineStep) => void): BarkResult | null {
    if (this.busy('bark')) return null
    const found = this.find(entity, tag)
    if (!found) return null
    const conv = this.program.conversation(found.uid)
    if (!conv) return null
    const lines: LineStep[] = []
    const end = this.aside('bark', { ...this.newFrame(conv, entity), node: conv.chunk.entries.start }, s => {
      if (s.kind !== 'line') return undefined
      lines.push(s)
      onLine?.(s)
      return this.advance()
    })
    return { conversation: found.conversation, lines, ...(end.result !== undefined ? { result: end.result } : {}) }
  }

  /**
   * Run a logic graph (§7.1) to its End, synchronously, and return its result and the commands it
   * ran. Like a bark it uses a private run scope and a private stack, so a running or parked
   * dialogue is not disturbed; unlike a bark it is started by address like start(), with an entry,
   * args, roles and a partner (refused, `run.refused`, for a conversation that is not a logic graph
   * or a partner that is missing or of the wrong type). Checks are resolved without yielding
   * (remembered, the host's resolveCheck, or rolled — the proposal is taken). Commands are NOT
   * delivered to the host: they are returned, in the order they ran, followed by the deferred ones
   * (`at: "end"`), so the caller decides what to do with them. A Line, a Choice or a blocking
   * command (which the validator rules out) ends the run there with `run.stopped`. seen/count,
   * check memory, picks and the loop guard work as in a dialogue.
   */
  run(logic: string, opts: Omit<StartOptions, 'node'> = {}): RunResult {
    const before = this.errors.length
    const commands: CommandCall[] = []
    const done = (result?: string): RunResult => ({ ...(result !== undefined ? { result } : {}), commands, errors: this.errors.slice(before) })
    if (this.busy('run')) return done()
    const uid = this.program.conversationUid(logic)
    const conv = uid === undefined ? undefined : this.program.conversation(uid)
    if (!conv) { this.error('flow.missing_conversation', `no conversation "${logic}"`); return done() }
    const refused = conv.chunk.kind !== 'logic' ? `${conv.chunk.address} is a ${conv.chunk.kind}, not a logic graph` : this.partnerRefusal(conv, opts.partner)
    if (refused) { this.error('run.refused', refused); return done() }
    const frame = this.topFrame(conv, opts)
    if (!frame) return done()
    const end = this.aside('run', frame, () => undefined, commands)
    return done(end.result)
  }

  /** Refuse bark() and run() from inside a host callback while the machine runs (they swap its state). */
  private busy(what: string): boolean {
    if (this.pumping === 0) return false
    this.error('input.invalid', `${what}() cannot be called from inside a host callback while the runtime is running`)
    return true
  }

  /**
   * Play `frame` to its end beside whatever the host is running (a bark or a run()): with its own
   * stack, deferred queue and a fresh run scope, all put back afterwards. `handle` takes the steps
   * the mode can take (a bark's lines); a Check is resolved without yielding, its proposal taken and
   * traced; anything else stops the play there (`bark.stopped` / `run.stopped`). In a run() the
   * commands go to `collect` instead of the host.
   */
  private aside(mode: 'bark' | 'run', frame: Frame, handle: (s: Step) => Step | undefined, collect?: CommandCall[]): EndStep {
    const saved = { stack: this.stack, step: this.step, deferred: this.deferred, closing: this.closing, mode: this.mode, collected: this.collected }
    const run = this.vars.takeRun()
    this.stack = [frame]
    this.deferred = []
    this.closing = undefined
    this.mode = mode
    this.collected = collect
    let s = this.pump()
    while (s.kind !== 'end') {
      const next = handle(s)
      if (next) { s = next; continue }
      if (s.kind === 'check') {
        this.trace({ kind: 'check', check: s })
        s = this.checkDone()
        continue
      }
      const what = s.kind === 'options' ? 'present options' : s.kind === 'line' ? 'present a line' : 'wait'
      this.error(mode === 'bark' ? 'bark.stopped' : 'run.stopped', `a ${mode === 'bark' ? 'bark' : 'logic run'} cannot ${what}; it ends here`, this.top()?.node)
      s = this.finish(undefined)
    }
    this.vars.restoreRun(run)
    Object.assign(this, saved)
    return s
  }

  /**
   * Evaluate a rule (§9.3) for the host, with or without a dialogue running; nothing in dialogue
   * state changes (a rule that calls random() draws from the generator). `args` bind the rule's
   * params by name and are checked against their types: an unknown rule, a missing, unknown or
   * ill-typed argument refuses the call (`rule.refused`). A failure while evaluating is reported
   * like any expression failure and returned as the error.
   */
  evaluate(rule: string, args: Record<string, JsonScalar> = {}): EvaluateResult {
    const failed = (): EvaluateResult => ({ ok: false, error: this.errors[this.errors.length - 1] })
    const decl = this.program.schema.rules.get(rule)?.decl
    if (!decl) { this.error('rule.refused', `no rule "${rule}"`); return failed() }
    const params = decl.params ?? {}
    const values: Value[] = []
    for (const name of Object.keys(args)) if (!Object.hasOwn(params, name)) { this.error('rule.refused', `rule ${rule} has no param "${name}"`); return failed() }
    for (const [name, t] of Object.entries(params)) {
      const v = Object.hasOwn(args, name) ? fromJson(this.program.type(t), args[name], this.program.schema, this.entities) : null
      if (!v) { this.error('rule.refused', `rule ${rule} needs a ${t} for "${name}", got ${JSON.stringify(args[name])}`); return failed() }
      values.push(v)
    }
    try {
      return { ok: true, value: toJson(this.callRule(rule, values)) }
    } catch (e) {
      if (!(e instanceof EvalFailure)) throw e
      this.error(e.code, e.message)
      return failed()
    }
  }

  /**
   * Register an entity while the game runs (§10.10). It is then an entity like an authored one: a
   * partner, a role, a Call/Jump partner, a ref argument, a speaker; text and memory work for it.
   * Refused (`register.refused`), changing nothing, when the id has no ':' (authored ids never
   * do) or is already an entity, the type is not declared, a declared field is missing, unknown or
   * of the wrong type, or a variable override is not a dialogue-owned per-entity variable of the
   * type or does not fit it. A persistent entity is save state; an ephemeral one is the host's
   * (never saved, nor anything keyed to it).
   */
  register(id: string, type: string, fields: Record<string, JsonScalar> = {}, variables: Record<string, JsonScalar> = {}, opts: { ephemeral?: boolean } = {}): EntityResult {
    const refuse = (why: string): EntityResult => { this.error('register.refused', `cannot register "${id}": ${why}`); return { ok: false, error: this.errors[this.errors.length - 1] } }
    if (!RUNTIME_ID.test(id)) return refuse('a runtime entity id is identifiers joined by ":" (like gen:vendor_4821)')
    if (this.entities.entries.has(id)) return refuse('it is already an entity')
    const decl = this.program.schema.types.get(type)?.decl
    if (!decl) return refuse(`no entity type "${type}"`)
    const declared = decl.fields ?? {}
    for (const name of Object.keys(fields)) if (!Object.hasOwn(declared, name)) return refuse(`${type} has no field "${name}"`)
    for (const [name, t] of Object.entries(declared)) {
      if (!Object.hasOwn(fields, name)) return refuse(`field "${name}" is not given`)
      if (!fromJson(this.program.type(t), fields[name], this.program.schema, this.entities)) return refuse(`field "${name}" is not a ${t}`)
    }
    for (const [name, j] of Object.entries(variables)) {
      const v = decl.variables?.[name]
      if (!v || v.owner === 'game') return refuse(`${type} has no dialogue-owned per-entity variable "${name}"`)
      if (!fromJson(this.program.type(v.type), j, this.program.schema, this.entities)) return refuse(`variable "${name}" is not a ${v.type}`)
    }
    this.entities.add(id, { type, fields: { ...fields }, ...(Object.keys(variables).length ? { variables: { ...variables } } : {}) }, opts.ephemeral === true)
    return { ok: true }
  }

  /**
   * Unregister a registered entity (§10.10): everything keyed to it (its per-entity variables, its
   * per-partner memory) and every stored variable holding it are dropped. Refused
   * (`unregister.refused`), changing nothing, for an id that is not registered, and while the
   * entity is in use by the running dialogue or the parked one (a partner, a role, a param, a
   * deferred or waited-for command argument).
   */
  unregister(id: string): EntityResult {
    const refuse = (why: string): EntityResult => { this.error('unregister.refused', `cannot unregister "${id}": ${why}`); return { ok: false, error: this.errors[this.errors.length - 1] } }
    if (!this.entities.registered.has(id)) return refuse(this.entities.entries.has(id) ? 'it is authored, not registered' : 'no such entity')
    if (this.inUse(id)) return refuse('it is in use by the running or the parked dialogue')
    this.forget(id)
    this.entities.remove(id)
    return { ok: true }
  }

  /** Does dialogue state in play (running, closing or parked) refer to an entity? */
  private inUse(id: string): boolean {
    const refers = (v: JsonScalar | Value | undefined) => (typeof v === 'object' && v !== null ? v.t === 'ref' && v.v === id : v === id)
    const frames = [...this.stack, ...(this.parked?.stack ?? [])]
    for (const f of frames) {
      if (f.partner === id || Object.values(f.roles).includes(id) || Object.values(f.params).some(refers)) return true
      if (f.command && Object.values(f.command.args).some(refers)) return true
    }
    if (this.closing?.waiting && Object.values(this.closing.waiting.args).some(refers)) return true
    return [...this.deferred, ...(this.parked?.deferred ?? [])].some(d => Object.values(d.args).some(refers))
  }

  /** Drop everything keyed to an entity, and stored variables holding it (unregister, and ephemeral entities at save). */
  private forget(id: string): void {
    const suffix = `@${id}`
    for (const m of [this.seen, this.checks, this.picks] as Map<string, unknown>[]) for (const k of [...m.keys()]) if (k.endsWith(suffix)) m.delete(k)
    for (const values of [this.vars.values, this.parked?.run ?? new Map<string, Value>()]) {
      for (const [k, v] of [...values]) if (k.startsWith(`${id}.`) || (v.t === 'ref' && v.v === id)) values.delete(k)
    }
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

  save(): SaveBlob {
    return saveRuntime(this)
  }

  restore(blob: unknown): RestoreReport {
    return restoreRuntime(this, blob)
  }

  // ───────────────────────── the machine ─────────────────────────

  /** Continue until a step is reached. @internal (save.ts resumes through it) */
  pump(): Step {
    this.pumping++
    try {
      return this.machine()
    } finally {
      this.pumping--
    }
  }

  private machine(): Step {
    let budget = this.opts.loopLimit ?? 10000
    for (;;) {
      const f = this.top()
      if (!f) return this.finish(undefined)
      let s: Step | null
      switch (f.phase) {
        case 'enter':
          if (budget-- <= 0) {
            this.error('flow.loop_guard', `more than ${this.opts.loopLimit ?? 10000} nodes ran without presenting anything`, f.node)
            this.stack = []
            return this.finish(undefined)
          }
          s = this.enter(f)
          break
        case 'actions': s = this.actions(f); break
        case 'call': case 'include': s = this.returnTo(f, undefined); break
        default: return this.present(f)
      }
      if (s) return s
    }
  }

  private enter(f: Frame): Step | null {
    const conv = this.program.conversation(f.conversation)
    const node = conv?.nodes.get(f.node)
    if (!conv || !node) return this.deadEnd(f, `no node ${f.node}`, 'flow.missing_node')
    if (f.result && f.result.node !== node.uid) delete f.result
    const ctx: Ctx = { frame: f, conv }
    const report = this.reporter(node.uid)
    if (!evalGate(node.when, this.env(ctx), report)) {
      const skip = defaultRoute(node, '')?.target
      if (skip === undefined) return this.deadEnd(f, `${node.type} ${node.uid} was skipped but has no default route`)
      this.goTo(f, skip)
      return null
    }
    if (node.type === 'line') {
      const passing = node.variants.map(v => evalGate(v.when, this.env(ctx), report))
      const i = this.pick(this.keyIn(f.conversation, f.partner, node.uid), node.pick ?? 'first', passing, undefined)
      if (i < 0) { this.goTo(f, node.next); return null }
      f.variant = node.variants[i].uid
    }
    this.bump(this.keyIn(f.conversation, f.partner, node.uid))
    f.phase = 'actions'
    f.action = 0
    delete f.option
    return null
  }

  private actions(f: Frame): Step | null {
    const conv = this.program.conversation(f.conversation)
    const node = conv?.nodes.get(f.node)
    if (!conv || !node) return this.deadEnd(f, `no node ${f.node}`, 'flow.missing_node')
    const option = f.option === undefined ? undefined : this.optionOf(node, f.option)
    if (f.option !== undefined && !option) return this.deadEnd(f, `no option ${f.option}`, 'flow.missing_node')
    const list = (option ? option.do : node.do) ?? []
    for (let i = f.action ?? 0; i < list.length; i++) {
      const a = list[i]
      if ('set' in a) { this.doSet({ frame: f, conv }, a.set, a.to, node.uid); continue }
      if (!('cmd' in a)) continue
      // a bark ends at a blocking command, which is not delivered (§10.1)
      if (this.mode !== 'dialogue' && a.wait === true && a.at !== 'end') return this.setStep({ kind: 'command', command: { cmd: a.cmd, args: {}, wait: true, deferred: false, node: node.uid } })
      const call = this.command({ frame: f, conv }, a.cmd, a.args ?? {}, a.wait === true, a.at === 'end', node.uid)
      if (!call) continue
      if (call.deferred) { this.deferred.push(call); continue }
      this.deliver(call)
      if (call.wait) {
        Object.assign(f, { phase: 'command', action: i, command: call })
        return this.setStep({ kind: 'command', command: call })
      }
    }
    if (option) { this.goTo(f, option.next); return null }
    return this.body(f, conv, node)
  }

  private body(f: Frame, conv: LoadedChunk, node: PackNode): Step | null {
    const ctx: Ctx = { frame: f, conv }
    const report = this.reporter(node.uid)
    switch (node.type) {
      case 'line':
        this.bump(this.keyIn(f.conversation, f.partner, f.variant!))
        f.phase = 'line'
        return this.present(f)
      case 'choice': return this.offer(f, conv, node)
      case 'do':
        this.goTo(f, node.next)
        return null
      case 'select': {
        const passing = node.cases.map(c => evalGate(c.when, this.env(ctx), report))
        const i = this.pick(this.keyIn(f.conversation, f.partner, node.uid), node.pick ?? 'first', passing, node.cases.map(c => c.weight))
        if (i < 0) return this.deadEnd(f, `select ${node.uid} has no passing case`)
        this.goTo(f, node.cases[i].next)
        return null
      }
      case 'check': {
        const check = this.resolveCheck(ctx, node)
        if (!check) return this.deadEnd(f, `no check model "${node.model}"`, 'check.unknown_model')
        Object.assign(f, { phase: 'check', check })
        return this.present(f)
      }
      case 'call': return this.call(f, conv, node)
      case 'jump': return this.jump(f, conv, node)
      case 'end': return this.endConversation(node.result)
    }
  }

  /** Build a Choice's menu and rest on it; with nothing open, take otherwise (or a topic set returns, or a dead end). */
  private offer(f: Frame, conv: LoadedChunk, node: Extract<PackNode, { type: 'choice' }>): Step | null {
    const offered = this.menu(f, conv, node)
    if (!offered.some(o => !o.locked)) {
      // a topic's start Choice that has run out of options returns to its caller (§5.3)
      if (node.otherwise === undefined && conv.chunk.kind === 'topic' && node.uid === conv.chunk.entries.start) return this.endConversation(undefined)
      if (node.otherwise === undefined) return this.deadEnd(f, `choice ${node.uid} has no open option and no otherwise`)
      this.goTo(f, node.otherwise)
      return null
    }
    Object.assign(f, { phase: 'options', options: offered })
    return this.present(f)
  }

  private menu(f: Frame, conv: LoadedChunk, node: Extract<PackNode, { type: 'choice' }>): OfferedRef[] {
    const out: OfferedRef[] = []
    const consider = (o: PackOption, c: LoadedChunk, ctx: Ctx) => {
      if (o.once && (this.seen.get(this.keyIn(c.chunk.uid, ctx.frame.partner, o.uid)) ?? 0) > 0) return
      if (evalGate(o.when, this.env(ctx), this.reporter(o.uid))) out.push({ uid: o.uid, locked: false, conversation: c.chunk.uid })
      else if (o.if_unavailable === 'lock') out.push({ uid: o.uid, locked: true, conversation: c.chunk.uid })
    }
    for (const row of node.options) {
      if (!('include' in row)) { consider(row, conv, { frame: f, conv }); continue }
      if (!evalGate(row.when, this.env({ frame: f, conv }), this.reporter(node.uid))) continue
      const inc = this.includeTarget(row.include, node.uid)
      if (!inc) continue
      const ctx = this.includeCtx(inc.conv, f)
      for (const o of inc.choice.options) if (!('include' in o)) consider(o, inc.conv, ctx)
    }
    return out
  }

  private includeTarget(address: string, at: Uid): { conv: LoadedChunk; choice: Extract<PackNode, { type: 'choice' }> } | undefined {
    const uid = this.program.conversationUid(address)
    const conv = uid === undefined ? undefined : this.program.conversation(uid)
    const start = conv?.nodes.get(conv.chunk.entries.start)
    if (!conv || start?.type !== 'choice') { this.error('flow.missing_conversation', `cannot include "${address}"`, at); return undefined }
    return { conv, choice: start }
  }

  /** An included conversation's scope: its params at their defaults, no roles, the includer's partner. */
  private includeCtx(conv: LoadedChunk, f: Frame): Ctx {
    return { frame: { node: conv.chunk.entries.start, partner: f.partner, roles: {}, params: {} }, conv }
  }

  private call(f: Frame, conv: LoadedChunk, node: Extract<PackNode, { type: 'call' }>): Step | null {
    const target = this.target(node.target, node.entry, node.uid)
    if (!target || this.stack.length >= (this.opts.maxDepth ?? 64)) {
      if (target) this.error('flow.stack_overflow', `calls nest deeper than ${this.opts.maxDepth ?? 64}`, node.uid)
      return this.returnTo(Object.assign(f, { phase: 'call' }), undefined)
    }
    const callee = this.bind({ frame: f, conv }, target.conv, node.args, node.partner, node.uid)
    callee.node = target.node
    f.phase = 'call'
    this.trace({ kind: 'call', conversation: target.conv.chunk.address, entry: node.entry ?? 'start' })
    this.stack.push(callee)
    return null
  }

  private jump(f: Frame, conv: LoadedChunk, node: Extract<PackNode, { type: 'jump' }>): Step | null {
    if (node.target.startsWith('#')) { this.goTo(f, node.target.slice(1)); return null }
    const target = this.target(node.target, node.entry, node.uid)
    if (!target) return this.endConversation(undefined)
    const next = this.bind({ frame: f, conv }, target.conv, node.args, node.partner, node.uid)
    next.node = target.node
    this.trace({ kind: 'jump', conversation: target.conv.chunk.address, entry: node.entry ?? 'start' })
    if (f.resume) next.resume = true
    this.stack[this.stack.length - 1] = next
    return null
  }

  private target(address: string, entry: string | undefined, at: Uid): { conv: LoadedChunk; node: Uid } | undefined {
    const uid = this.program.conversationUid(address)
    const conv = uid === undefined ? undefined : this.program.conversation(uid)
    if (!conv) { this.error('flow.missing_conversation', `no conversation "${address}"`, at); return undefined }
    const node = conv.chunk.entries[entry ?? 'start']
    if (node === undefined || !conv.nodes.has(node)) { this.error('flow.missing_node', `${address} has no entry "${entry ?? 'start'}"`, at); return undefined }
    return { conv, node }
  }

  /**
   * A new frame for `target`, its params and roles bound from args evaluated in `ctx`. The partner
   * passes on, unless the node hands over another (evaluated like an arg; a failure leaves it unbound).
   */
  private bind(ctx: Ctx, target: LoadedChunk, args: Record<string, CRoot> | undefined, partner: CRoot | undefined, at: Uid): Frame {
    const report = this.reporter(at)
    let handed = ctx.frame.partner
    if (partner !== undefined) {
      const v = evalValue(partner, this.env(ctx), report)
      const type = target.chunk.partner
      handed = v?.t === 'ref' && (type === undefined || this.entities.entries.get(v.v)?.decl.type === type) ? v.v : undefined
      if (v && handed === undefined) this.error('eval.type', `the partner handed to ${target.chunk.address} is not a ${type}`, at)
    }
    const frame = this.newFrame(target, handed)
    for (const [name, expr] of Object.entries(args ?? {})) {
      const v = evalValue(expr, this.env(ctx), report)
      if (target.roleNames.has(name)) {
        if (v?.t === 'ref') frame.roles[name] = v.v
        continue
      }
      const decl = target.chunk.params?.[name]
      if (!decl) { this.error('eval.unresolved', `${target.chunk.address} has no param or role "${name}"`, at); continue }
      const c = v && coerce(this.program.type(decl.type), v, this.entities)
      const fallback = this.paramDefault(target.chunk, name)
      if (c) frame.params[name] = c
      else if (fallback) frame.params[name] = fallback
    }
    return frame
  }

  private endConversation(result: string | undefined): Step | null {
    const done = this.stack.pop()
    const caller = this.top()
    if (!caller) return this.finish(result)
    this.trace({ kind: 'return', ...(result !== undefined ? { result } : {}) })
    // the on_resume call ended: the resumed dialogue presents the step it rested on again
    if (done?.resume) return this.represent(caller)
    return this.returnTo(caller, result)
  }

  /** The caller of a frame that ended continues: after a Call at its next (with result), after an include at its Choice. */
  private returnTo(caller: Frame, result: string | undefined): Step | null {
    if (caller.phase === 'include') { this.goTo(caller, caller.node); return null }
    const node = this.node(caller)
    const next = node && 'next' in node ? node.next : undefined
    this.goTo(caller, next)
    if (next !== undefined) caller.result = { node: next, value: result ?? '' }
    return null
  }

  private deadEnd(f: Frame, message: string, code: RuntimeErrorCode = 'flow.dead_end'): Step | null {
    this.error(code, message, f.node)
    return this.endConversation(undefined)
  }

  /**
   * The dialogue reached its final End (or a dead end with no caller): it closes normally. First its
   * deferred queue is delivered in order, and each blocking deferred command is awaited as a
   * `command` step (the dialogue is `closing` meanwhile); then it closes. A bark or a run() never waits.
   */
  private finish(result: string | undefined): Step {
    this.stack = []
    if (this.mode !== 'dialogue') return this.close(result !== undefined ? { result } : {})
    this.closing = result !== undefined ? { result } : {}
    return this.drain()
  }

  /** Continue a closing dialogue restored without a valid waited-for command. @internal (save.ts) */
  resumeClosing(): Step {
    return this.drain()
  }

  /** Deliver the closing dialogue's deferred queue up to the next blocking command (a step), else close it. */
  private drain(): Step {
    const closing = this.closing!
    while (this.deferred.length > 0) {
      const call: CommandCall = { ...this.deferred.shift()!, deferred: true }
      this.host.command(call)
      if (call.wait) {
        closing.waiting = call
        return this.setStep({ kind: 'command', command: call })
      }
    }
    this.closing = undefined
    return this.close(closing.result !== undefined ? { result: closing.result } : {})
  }

  /**
   * Close the dialogue (§10.1): deliver what is left of the deferred queue in order without waiting
   * (after a normal End, finish() has already delivered and awaited it; after an abandonment the
   * host may still run a blocking one to completion on its own), reset run scope, tell the host,
   * rest on `end`. A bark or a run() keeps its (private) scope and tells no one.
   */
  private close(how: { result?: string; abandoned?: true }): Step {
    this.stack = []
    const deferred = this.deferred
    this.deferred = []
    for (const d of deferred) this.deliver({ ...d, wait: false, deferred: true })
    if (this.mode !== 'dialogue') return this.setStep(how.result !== undefined ? { kind: 'end', result: how.result } : END)
    this.vars.reset('run')
    const step: EndStep = how.abandoned ? { kind: 'end', abandoned: true } : how.result !== undefined ? { kind: 'end', result: how.result } : END
    this.host.ended?.(step)
    return this.setStep(step)
  }

  /** Hand a command over: to the host, or in a run() to the caller's list. */
  private deliver(call: CommandCall): void {
    if (this.collected) this.collected.push(call)
    else this.host.command(call)
  }

  private goTo(f: Frame, uid: Uid | undefined): void {
    for (const k of ['action', 'option', 'variant', 'options', 'check', 'command'] as const) delete f[k]
    f.phase = 'enter'
    f.node = uid ?? ''
  }

  // ───────────────────────── steps ─────────────────────────

  /** The step a resting frame presents (also used after restore). @internal */
  present(f: Frame): Step {
    const conv = this.program.conversation(f.conversation)
    const node = conv?.nodes.get(f.node)
    if (!conv || !node) return this.deadEnd(f, `no node ${f.node}`, 'flow.missing_node') ?? this.pump()
    switch (f.phase) {
      case 'line': {
        if (node.type !== 'line') break
        const v = node.variants.find(x => x.uid === f.variant)
        if (!v) break
        const step: LineStep = {
          kind: 'line', conversation: f.conversation, node: node.uid, uid: v.uid,
          speaker: this.entityOrNull({ frame: f, conv }, node.speaker, node.uid),
          text: this.text({ frame: f, conv }, v.uid),
          ...(v.direction !== undefined ? { direction: v.direction } : {}),
          tags: [...(node.tags ?? []), ...(v.tags ?? [])],
        }
        return this.setStep(step)
      }
      case 'options': {
        if (node.type !== 'choice') break
        const options = (f.options ?? []).map(o => {
          const c = this.program.conversation(o.conversation)!
          const opt = c.chunk.uid === f.conversation ? this.optionOf(node, o.uid) : this.optionOf(c.nodes.get(c.chunk.entries.start)!, o.uid)
          const ctx = c.chunk.uid === f.conversation ? { frame: f, conv } : this.includeCtx(c, f)
          return {
            uid: o.uid, text: this.text(ctx, o.uid), locked: o.locked,
            ...(opt?.direction !== undefined ? { direction: opt.direction } : {}),
            tags: [...(opt?.tags ?? [])],
          }
        })
        const step: OptionsStep = { kind: 'options', conversation: f.conversation, node: node.uid, options }
        return this.setStep(step)
      }
      case 'command':
        if (f.command) return this.setStep({ kind: 'command', command: f.command })
        break
      case 'check': {
        const c = f.check
        if (!c) break
        const step: CheckStep = {
          kind: 'check', node: f.node, model: c.model, input: c.input, difficulty: c.difficulty,
          ...(c.roll !== undefined ? { roll: c.roll, dice: [...(c.dice ?? [])] } : {}),
          outcome: c.outcome, outcomes: [...(this.program.schema.checkModels.get(c.model)?.decl.outcomes ?? [])],
          remembered: c.remembered,
        }
        return this.setStep(step)
      }
    }
    return this.deadEnd(f, `cannot present ${f.phase} at ${f.node}`, 'flow.missing_node') ?? this.pump()
  }

  private text(ctx: Ctx, lineUid: Uid): string {
    const t = this.program.lineText(ctx.conv!, lineUid, this.locale)
    if (!t) { this.error('flow.missing_node', `no text for line ${lineUid}`, lineUid); return '' }
    return renderText(t, {
      env: this.env(ctx), report: this.reporter(lineUid), plural: this.opts.plural ?? englishPlural,
      schema: this.program.schema, entities: this.entities,
    })
  }

  // ───────────────────────── actions ─────────────────────────

  /** An assignment (compound operators were spelled out at build: `to` already reads the target). */
  private doSet(ctx: Ctx, target: CTarget, to: CRoot, at: Uid): void {
    const report = this.reporter(at)
    try {
      const vr = this.varRef(ctx, target)
      const value = evalValue(to, this.env(ctx), report)
      if (value === undefined) return
      this.vars.write(vr, value, target.k === 'game' || target.k === 'entity_game')
    } catch (e) {
      if (e instanceof EvalFailure) report(e.code, e.message)
      else throw e
    }
  }

  private varRef(ctx: Ctx, t: CTarget | undefined): VarRef {
    let vr: VarRef | undefined
    if (t?.k === 'var' || t?.k === 'game') vr = this.vars.ref(t.name)
    else if (t?.k === 'entity_var' || t?.k === 'entity_game') vr = this.vars.entityRef(this.entity(ctx, t.of), t.name)
    if (!vr) throw new EvalFailure('state.not_writable', 'the set target is not a variable')
    return vr
  }

  private command(ctx: Ctx, cmd: string, args: Record<string, CRoot>, wait: boolean, deferred: boolean, at: Uid): CommandCall | null {
    const decl = this.program.schema.commands.get(cmd)?.decl
    if (!decl) { this.error('command.unknown', `no command "${cmd}"`, at); return null }
    const out: Record<string, JsonScalar> = {}
    for (const [name, expr] of Object.entries(args)) {
      const v = evalValue(expr, this.env(ctx), this.reporter(at))
      if (v === undefined) return null
      const type = decl.args?.[name]
      const c = type === undefined ? null : coerce(this.program.type(type), v, this.entities)
      if (!c) { this.error('eval.type', `argument "${name}" of ${cmd} does not fit its type`, at); return null }
      out[name] = c.v
    }
    // a deferred blocking command keeps wait: it is awaited when the dialogue reaches its End
    return { cmd, args: out, wait: wait && this.mode === 'dialogue', deferred, node: at }
  }

  // ───────────────────────── checks ─────────────────────────

  private resolveCheck(ctx: Ctx, node: Extract<PackNode, { type: 'check' }>): PendingCheck | null {
    const model = this.program.schema.checkModels.get(node.model)?.decl
    if (!model) return null
    const report = this.reporter(node.uid)
    const iv = evalValue(node.input, this.env(ctx), report)
    const dv = evalValue(node.difficulty, this.env(ctx), report)
    if (!iv || !dv || !isNum(iv) || !isNum(dv)) {
      return { model: node.model, input: iv && isNum(iv) ? iv.v : 0, difficulty: dv && isNum(dv) ? dv.v : 0, outcome: failOutcome(model), remembered: false }
    }
    const base = { model: node.model, input: iv.v, difficulty: dv.v }
    const recKey = this.keyIn(ctx.conv!.chunk.uid, ctx.frame.partner, node.uid)
    const rec = this.checks.get(recKey)
    const retry = node.retry ?? 'never'
    if (rec && model.outcomes.includes(rec.outcome)
      && (retry === 'never' || (retry === 'after_change' && rec.input === base.input && rec.difficulty === base.difficulty))) {
      return { ...base, outcome: rec.outcome, remembered: true }
    }
    const hosted = this.host.resolveCheck?.({ node: node.uid, ...base })
    if (hosted !== undefined) {
      if (model.outcomes.includes(hosted)) return { ...base, outcome: hosted, remembered: false }
      this.error('check.bad_outcome', `the host resolved ${node.model} as "${hosted}"`, node.uid)
    }
    const rolled = rollDice(model, this.rng)
    const locals = new Map<string, Value>([['input', { t: 'float', v: base.input }], ['difficulty', { t: 'float', v: base.difficulty }]])
    if (rolled) locals.set('roll', { t: 'int', v: rolled.roll })
    const outcome = modelOutcome(model, this.env({ ...ctx, locals }), report)
    return { ...base, ...(rolled ? { roll: rolled.roll, dice: rolled.dice } : {}), outcome, remembered: false }
  }

  // ───────────────────────── evaluation ─────────────────────────

  private env(ctx: Ctx): EvalEnv {
    const { schema } = this.program
    const entities = this.entities
    return {
      entity: a => this.entity(ctx, a),
      variable: (name, game) => {
        const vr = this.vars.ref(name)
        if (!vr) throw new EvalFailure('eval.unresolved', `no variable "${name}"`)
        return this.vars.read(vr, game)
      },
      entityVariable: (id, name, game) => {
        const vr = this.vars.entityRef(id, name)
        if (!vr) throw new EvalFailure('eval.unresolved', `${id} has no variable "${name}"`)
        return this.vars.read(vr, game)
      },
      field: (id, name) => {
        const entry = entities.entries.get(id)?.decl
        const type = entry && schema.types.get(entry.type)?.decl.fields?.[name]
        const v = type === undefined ? null : fromJson(this.program.type(type), entry?.fields?.[name], schema, entities)
        if (!v) throw new EvalFailure('eval.unresolved', `${id} has no field "${name}"`)
        return v
      },
      param: name => {
        const v = ctx.frame.params[name] ?? (ctx.conv && this.paramDefault(ctx.conv.chunk, name))
        if (!v) throw new EvalFailure('state.unbound', `param "${name}" has no value`)
        return v
      },
      result: () => {
        if (ctx.frame.result && ctx.frame.result.node === ctx.frame.node) return str(ctx.frame.result.value)
        throw new EvalFailure('state.unbound', '"result" is only readable in the node a Call continues to')
      },
      local: name => {
        const v = ctx.locals?.get(name)
        if (!v) throw new EvalFailure('eval.unresolved', `"${name}" is not available here`)
        return v
      },
      call: (name, args) => {
        const decl = schema.functions.get(name)?.decl
        if (!decl) throw new EvalFailure('eval.unresolved', `no function "${name}"`)
        const j = this.host.callFunction(name, args.map(a => a.v))
        const v = j === undefined ? null : fromJson(this.program.type(decl.returns), j, schema, entities)
        if (!v) throw new EvalFailure('host.bad_value', `${name}() returned ${JSON.stringify(j)}, not a ${decl.returns}`)
        return v
      },
      rule: (name, args) => this.callRule(name, args),
      random: () => this.rng.next(),
      count: (uid, memory) => this.seen.get(this.memoryKey(uid, memory, ctx.frame.partner)) ?? 0,
      enumIndex: (e, m) => this.program.enumIndex(e, m),
    }
  }

  /**
   * A rule (§9.3), evaluated in its own scope: its params bound to `args`, no partner, no roles.
   * A failure inside throws EvalFailure, so it fails the expression that called the rule.
   */
  private callRule(name: string, args: Value[]): Value {
    const decl = this.program.schema.rules.get(name)?.decl
    if (!decl) throw new EvalFailure('eval.unresolved', `no rule "${name}"`)
    const params = Object.entries(decl.params ?? {})
    if (params.length !== args.length) throw new EvalFailure('eval.unresolved', `rule ${name} takes ${params.length} arguments, found ${args.length}`)
    const bound: Record<string, Value> = {}
    params.forEach(([p, t], i) => {
      const c = coerce(this.program.type(t), args[i], this.entities)
      if (!c) throw new EvalFailure('eval.type', `argument "${p}" of rule ${name} is not a ${t}`)
      bound[p] = c
    })
    if (this.ruleDepth >= (this.opts.maxDepth ?? 64)) throw new EvalFailure('flow.stack_overflow', `rules nest deeper than ${this.opts.maxDepth ?? 64}`)
    this.ruleDepth++
    try {
      const v = evaluate(decl.expr, this.env({ frame: { node: '', roles: {}, params: bound } }))
      const c = coerce(this.program.type(decl.returns), v, this.entities)
      if (!c) throw new EvalFailure('eval.type', `rule ${name} did not evaluate to a ${decl.returns}`)
      return c
    } finally {
      this.ruleDepth--
    }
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

  /** The memory key of a uid owned by a conversation, for the partner current there. */
  private keyIn(conversation: Uid, partner: string | undefined, uid: Uid): string {
    return this.memoryKey(uid, this.program.conversation(conversation)?.chunk.memory ?? 'global', partner)
  }

  /** The entity id an entity node names here: a role, partner, pc or an entity id. Throws EvalFailure. */
  private entity(ctx: Ctx, a: CEntity): string {
    switch (a.k) {
      case 'role': {
        const id = ctx.frame.roles[a.name]
        if (id === undefined) throw new EvalFailure('state.unbound', `role "${a.name}" is not bound`)
        return id
      }
      case 'partner':
        if (ctx.frame.partner === undefined) throw new EvalFailure('state.unbound', 'no partner was given')
        return ctx.frame.partner
      case 'pc':
        if (this.entities.player === null) throw new EvalFailure('state.unbound', 'there is no player entity')
        return this.entities.player
      case 'param': {
        const v = this.env(ctx).param(a.name)
        if (v.t !== 'ref') throw new EvalFailure('eval.type', `param "${a.name}" is not an entity`)
        return v.v
      }
      case 'entity':
        if (!this.entities.entries.has(a.id)) throw new EvalFailure('state.unknown_entity', `no entity "${a.id}"`)
        return a.id
    }
    throw new EvalFailure('eval.unresolved', 'not an entity')
  }

  private entityOrNull(ctx: Ctx, head: CEntity, at: Uid): string | null {
    try {
      return this.entity(ctx, head)
    } catch (e) {
      if (!(e instanceof EvalFailure)) throw e
      this.error(e.code, e.message, at)
      return null
    }
  }

  private paramDefault(chunk: PackChunk, name: string): Value | undefined {
    const decl = chunk.params?.[name]
    if (!decl) return undefined
    const ty = this.program.type(decl.type)
    return (decl.default !== undefined ? fromJson(ty, decl.default, this.program.schema, this.entities) : zeroValue(ty, this.program.schema)) ?? undefined
  }

  // ───────────────────────── helpers ─────────────────────────

  private pick(key: string, mode: NonNullable<Extract<PackNode, { type: 'line' }>['pick']>, passing: boolean[], weights: (number | undefined)[] | undefined): number {
    const r = pickIndex(mode, passing, weights, this.picks.get(key), this.rng)
    if (r.state) this.picks.set(key, r.state)
    return r.index
  }

  private optionOf(node: PackNode, uid: Uid): PackOption | undefined {
    if (node.type !== 'choice') return undefined
    return node.options.find((o): o is PackOption => 'uid' in o && o.uid === uid)
  }

  private newFrame(conv: LoadedChunk, partner: string | undefined): Frame {
    if (partner !== undefined && !this.entities.entries.has(partner)) {
      this.error('state.unknown_entity', `no entity "${partner}" for partner`)
      partner = undefined
    }
    return { conversation: conv.chunk.uid, node: '', phase: 'enter', ...(partner !== undefined ? { partner } : {}), roles: {}, params: {} }
  }

  private node(f: Frame): PackNode | undefined {
    return this.program.conversation(f.conversation)?.nodes.get(f.node)
  }

  private top(): Frame | undefined {
    return this.stack[this.stack.length - 1]
  }

  private resting(phase: Phase): Frame | undefined {
    const f = this.top()
    if (f?.phase === phase) return f
    this.error('input.invalid', `the runtime is not waiting at a ${phase === 'options' ? 'choice' : phase} (current step: ${this.step.kind})`)
    return undefined
  }

  private bump(key: string): void {
    this.seen.set(key, (this.seen.get(key) ?? 0) + 1)
  }

  private setStep(s: Step): Step {
    this.step = s
    return s
  }

  private reporter(uid: Uid | undefined): Report {
    return (code, message) => this.error(code, message, uid)
  }

  /** Record a runtime error. @internal */
  error(code: RuntimeErrorCode, message: string, uid?: Uid): void {
    const e: RuntimeError = { code, message, ...(uid ? { uid } : {}) }
    this.errors.push(e)
    this.trace({ kind: 'error', error: e })
  }

  private trace(e: TraceEvent): void {
    this.opts.trace?.(e)
  }
}
