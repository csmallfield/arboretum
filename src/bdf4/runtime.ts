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
 * When the dialogue ends: deferred commands are handed to the host in the
 * order queued, run-scope variables reset, and the runtime rests on `end`.
 *
 * Safety: a bounded number of nodes may be entered without presenting
 * anything (loop guard) and calls nest to a bounded depth; nothing throws —
 * problems are runtime errors (runtime-errors.ts) with defined fallbacks.
 */

import { failOutcome, modelOutcome, rollDice } from './check'
import { arithmetic, evalGate, evalValue, EvalFailure, type EvalEnv, type Report } from './eval'
import type { CheckStep, CommandCall, HostProvider, LineStep, OptionsStep, Step, TraceEvent } from './host'
import type { PackChunk, PackNode, PackOption } from './pack'
import { pickIndex, type PickState } from './pick'
import type { LoadedChunk, Program } from './program'
import { englishPlural, renderText, type PluralRule } from './render'
import { Rng } from './rng'
import { defaultRoute } from './routing'
import type { RuntimeError, RuntimeErrorCode } from './runtime-errors'
import type { Resolution } from './scope'
import { restoreRuntime, saveRuntime, type RestoreReport, type SaveBlob } from './save'
import type { JsonScalar, Uid } from './types'
import { coerce, fromJson, isNum, ref, str, zeroValue, type Value } from './value'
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
  /** the cast id the conversation is with */
  partner?: string
  /** role → cast id */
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
}

export interface CheckRecord { outcome: string; input: number; difficulty: number }

export interface FindResult { conversation: string; uid: Uid }
export interface BarkResult { conversation: string; lines: LineStep[]; result?: string }

/** A context expressions are evaluated in: a frame (or a frame-like view) and its conversation. */
interface Ctx {
  frame: Pick<Frame, 'node' | 'partner' | 'roles' | 'params' | 'result'>
  conv?: LoadedChunk
  locals?: ReadonlyMap<string, Value>
}

const END: Step = { kind: 'end' }

export class Runtime {
  readonly program: Program
  readonly host: HostProvider
  readonly locale: string
  // ── dialogue-owned state (all of it is in a save) ──
  readonly vars: Variables
  readonly seen = new Map<Uid, number>()
  readonly checks = new Map<Uid, CheckRecord>()
  readonly picks = new Map<Uid, PickState>()
  deferred: CommandCall[] = []
  readonly rng: Rng
  stack: Frame[] = []
  // ── not saved ──
  step: Step = END
  readonly errors: RuntimeError[] = []
  private readonly opts: RuntimeOptions
  private barking = false

  constructor(program: Program, opts: RuntimeOptions) {
    this.program = program
    this.host = opts.host
    this.opts = opts
    this.locale = opts.locale ?? program.index.source_locale
    this.vars = new Variables(program, opts.host)
    this.rng = new Rng(opts.seed ?? 1)
  }

  get running(): boolean {
    return this.stack.length > 0
  }

  // ───────────────────────── the host's API ─────────────────────────

  /** Start a conversation (address or uid) at top level. A dialogue already running is abandoned (no End, no deferred commands). */
  start(conversation: string, opts: StartOptions = {}): Step {
    this.stack = []
    this.deferred = []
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
    const frame = this.newFrame(conv, opts.partner)
    for (const [role, id] of Object.entries(opts.roles ?? {})) {
      if (!conv.roleNames.has(role)) this.error('input.invalid', `${conv.chunk.address} has no role "${role}"`)
      else if (!this.program.cast.entries.has(id)) this.error('state.unknown_actor', `no cast entry "${id}"`)
      else frame.roles[role] = id
    }
    for (const role of conv.roleNames) if (frame.roles[role] === undefined) this.error('input.invalid', `role "${role}" of ${conv.chunk.address} is not bound`)
    for (const [name, j] of Object.entries(opts.args ?? {})) {
      const decl = conv.chunk.params?.[name]
      const v = decl ? fromJson(this.program.type(decl.type), j, this.program.schema, this.program.cast) : null
      if (v) frame.params[name] = v
      else this.error('input.invalid', `"${name}" is not a param of ${conv.chunk.address}, or ${JSON.stringify(j)} does not fit it`)
    }
    const node = opts.node ?? conv.chunk.entries[opts.entry ?? 'start']
    if (node === undefined || !conv.nodes.has(node)) {
      this.error('flow.missing_node', `${conv.chunk.address} has no ${opts.node ? `node ${opts.node}` : `entry "${opts.entry ?? 'start'}"`}`)
      return this.finish(undefined)
    }
    frame.node = node
    this.stack.push(frame)
    return this.run()
  }

  /** Why start() refuses a conversation, or undefined (§7: topics are not started; a declared partner must be given, of its type). */
  private refusal(conv: LoadedChunk, partner: string | undefined): string | undefined {
    const c = conv.chunk
    if (c.kind === 'topic') return `${c.address} is a topic; call or include it instead`
    if (c.partner === undefined) return undefined
    if (partner === undefined) return `${c.address} needs a ${c.partner} partner`
    const type = this.program.cast.entries.get(partner)?.decl.type
    if (type !== c.partner) return `${c.address} needs a ${c.partner} partner; "${partner}" is ${type === undefined ? 'not in the cast' : `a ${type}`}`
    return undefined
  }

  advance(): Step {
    const f = this.resting('line')
    if (!f) return this.step
    const node = this.node(f)
    this.goTo(f, node && 'next' in node ? node.next : undefined)
    return this.run()
  }

  choose(index: number): Step {
    const f = this.resting('options')
    if (!f) return this.step
    const o = f.options?.[index]
    if (!o || o.locked) {
      this.error('input.invalid', o ? `option ${index} is locked` : `there is no option ${index}`, f.node)
      return this.step
    }
    this.bump(o.uid)
    delete f.options
    if (o.conversation === f.conversation) {
      Object.assign(f, { phase: 'actions', option: o.uid, action: 0 })
    } else {
      const inc = this.program.conversation(o.conversation)!
      f.phase = 'include'
      this.trace({ kind: 'include', conversation: inc.chunk.address })
      this.stack.push({ ...this.newFrame(inc, f.partner), node: inc.chunk.entries.start, phase: 'actions', option: o.uid, action: 0 })
    }
    return this.run()
  }

  commandDone(): Step {
    const f = this.resting('command')
    if (!f) return this.step
    f.phase = 'actions'
    f.action = (f.action ?? 0) + 1
    delete f.command
    return this.run()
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
    if (!c.remembered || chosen !== c.outcome) this.checks.set(f.node, { outcome: chosen, input: c.input, difficulty: c.difficulty })
    const target = node?.type === 'check' ? node.outcomes?.[chosen] : undefined
    if (target === undefined) return this.deadEnd(f, `no route for outcome "${chosen}"`) ?? this.run()
    this.goTo(f, target)
    return this.run()
  }

  /** The best dispatch candidate for an actor and tag (§8), or null. Touches no conversation chunk. */
  find(actor: string, tag: string): FindResult | null {
    const entry = this.program.cast.entries.get(actor)?.decl
    if (!entry) { this.error('state.unknown_actor', `no cast entry "${actor}"`); return null }
    for (const c of this.program.index.dispatch[tag] ?? []) {
      if (c.actor !== undefined && c.actor !== actor && c.actor !== entry.type) continue
      if (c.when !== undefined) {
        const ctx: Ctx = { frame: { node: c.conversation, partner: actor, roles: {}, params: {} } }
        if (!evalGate(this.program.dispatchExpr(c), this.env(ctx), this.reporter(c.conversation))) continue
      }
      return { conversation: this.program.addressOf(c.conversation) ?? c.conversation, uid: c.conversation }
    }
    return null
  }

  /**
   * Run a bark (§7): find(actor, tag), then play the conversation to its end
   * without entering dialogue mode, collecting its lines. A running dialogue
   * is left untouched, its run-scope variables included: the bark runs with
   * a fresh, private run scope that is discarded when it ends. Blocking commands do not wait, checks take their proposed
   * outcome, and options (a bark cannot present them) end the bark.
   */
  bark(actor: string, tag: string, onLine?: (line: LineStep) => void): BarkResult | null {
    const found = this.find(actor, tag)
    if (!found) return null
    const conv = this.program.conversation(found.uid)
    if (!conv) return null
    const saved = { stack: this.stack, step: this.step, deferred: this.deferred }
    const run = this.vars.takeRun()
    this.stack = [{ ...this.newFrame(conv, actor), node: conv.chunk.entries.start }]
    this.deferred = []
    this.barking = true
    const lines: LineStep[] = []
    let s = this.run()
    while (s.kind !== 'end') {
      if (s.kind === 'line') { lines.push(s); onLine?.(s); s = this.advance() }
      else if (s.kind === 'check') s = this.checkDone()
      else if (s.kind === 'command') s = this.commandDone()
      else {
        this.error('input.invalid', 'a bark cannot present options; the bark ends', this.top()?.node)
        this.stack = []
        s = this.finish(undefined)
      }
    }
    this.barking = false
    this.vars.restoreRun(run)
    Object.assign(this, saved)
    return { conversation: found.conversation, lines, ...(s.result !== undefined ? { result: s.result } : {}) }
  }

  /** Set a dialogue-owned variable from a JSON literal (scenario setup); false if it is not one or the value does not fit. */
  setVariable(key: string, value: JsonScalar): boolean {
    const r = this.vars.ref(key)
    if (!r || r.decl.owner === 'game') return false
    const v = fromJson(this.program.type(r.decl.type), value, this.program.schema, this.program.cast)
    if (!v) return false
    this.vars.values.set(r.key, v)
    return true
  }

  /** Mark a line or node as seen (scenario setup). */
  markSeen(uid: Uid, times = 1): void {
    this.seen.set(uid, (this.seen.get(uid) ?? 0) + times)
  }

  save(): SaveBlob {
    return saveRuntime(this)
  }

  restore(blob: unknown): RestoreReport {
    return restoreRuntime(this, blob)
  }

  // ───────────────────────── the machine ─────────────────────────

  /** Continue until a step is reached. @internal (save.ts resumes through it) */
  run(): Step {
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
    if (!evalGate(this.compiled(conv, node.when), this.env(ctx), report)) {
      const skip = defaultRoute(node, '')?.target
      if (skip === undefined) return this.deadEnd(f, `${node.type} ${node.uid} was skipped but has no default route`)
      this.goTo(f, skip)
      return null
    }
    if (node.type === 'line') {
      const passing = node.variants.map(v => evalGate(this.compiled(conv, v.when), this.env(ctx), report))
      const i = this.pick(node.uid, node.pick ?? 'first', passing, undefined)
      if (i < 0) { this.goTo(f, node.next); return null }
      f.variant = node.variants[i].uid
    }
    this.bump(node.uid)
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
      if (a.set !== undefined) { this.doSet({ frame: f, conv }, a.set, a.op ?? '=', a.to ?? '', node.uid); continue }
      if (a.cmd === undefined) continue
      const call = this.command({ frame: f, conv }, a.cmd, a.args ?? {}, a.wait, a.at === 'end', node.uid)
      if (!call) continue
      if (call.deferred) { this.deferred.push(call); continue }
      this.host.command(call)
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
        this.bump(f.variant!)
        f.phase = 'line'
        return this.present(f)
      case 'choice': {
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
      case 'do':
        this.goTo(f, node.next)
        return null
      case 'select': {
        const passing = node.cases.map(c => evalGate(this.compiled(conv, c.when), this.env(ctx), report))
        const i = this.pick(node.uid, node.pick ?? 'first', passing, node.cases.map(c => c.weight))
        if (i < 0) return this.deadEnd(f, `select ${node.uid} has no passing case`)
        this.goTo(f, node.cases[i].next)
        return null
      }
      case 'check': {
        const check = this.resolveCheck(ctx, conv, node)
        if (!check) return this.deadEnd(f, `no check model "${node.model}"`, 'check.unknown_model')
        Object.assign(f, { phase: 'check', check })
        return this.present(f)
      }
      case 'call': return this.call(f, conv, node)
      case 'jump': return this.jump(f, conv, node)
      case 'end': return this.endConversation(node.result)
    }
  }

  private menu(f: Frame, conv: LoadedChunk, node: Extract<PackNode, { type: 'choice' }>): OfferedRef[] {
    const out: OfferedRef[] = []
    const consider = (o: PackOption, c: LoadedChunk, ctx: Ctx) => {
      if (o.once && (this.seen.get(o.uid) ?? 0) > 0) return
      if (evalGate(this.compiled(c, o.when), this.env(ctx), this.reporter(o.uid))) out.push({ uid: o.uid, locked: false, conversation: c.chunk.uid })
      else if (o.if_unavailable === 'lock') out.push({ uid: o.uid, locked: true, conversation: c.chunk.uid })
    }
    for (const row of node.options) {
      if (!('include' in row)) { consider(row, conv, { frame: f, conv }); continue }
      if (!evalGate(this.compiled(conv, row.when), this.env({ frame: f, conv }), this.reporter(node.uid))) continue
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
  private bind(ctx: Ctx, target: LoadedChunk, args: Record<string, string> | undefined, partner: string | undefined, at: Uid): Frame {
    const report = this.reporter(at)
    let handed = ctx.frame.partner
    if (partner !== undefined) {
      const v = evalValue(this.program.expr(ctx.conv!, partner), this.env(ctx), report)
      const type = target.chunk.partner
      handed = v?.t === 'ref' && (type === undefined || this.program.cast.entries.get(v.v)?.decl.type === type) ? v.v : undefined
      if (v && handed === undefined) this.error('eval.type', `the partner handed to ${target.chunk.address} is not a ${type}`, at)
    }
    const frame = this.newFrame(target, handed)
    for (const [name, src] of Object.entries(args ?? {})) {
      const v = evalValue(this.program.expr(ctx.conv!, src), this.env(ctx), report)
      if (target.roleNames.has(name)) {
        if (v?.t === 'ref') frame.roles[name] = v.v
        continue
      }
      const decl = target.chunk.params?.[name]
      if (!decl) { this.error('eval.unresolved', `${target.chunk.address} has no param or role "${name}"`, at); continue }
      const c = v && coerce(this.program.type(decl.type), v, this.program.cast)
      const fallback = this.paramDefault(target.chunk, name)
      if (c) frame.params[name] = c
      else if (fallback) frame.params[name] = fallback
    }
    return frame
  }

  private endConversation(result: string | undefined): Step | null {
    this.stack.pop()
    const caller = this.top()
    if (!caller) return this.finish(result)
    this.trace({ kind: 'return', ...(result !== undefined ? { result } : {}) })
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

  /** The dialogue is over: deferred commands, run-scope reset, the end step. A bark keeps its scopes. */
  private finish(result: string | undefined): Step {
    this.stack = []
    const deferred = this.deferred
    this.deferred = []
    for (const d of deferred) this.host.command({ ...d, wait: false, deferred: true })
    if (!this.barking) this.vars.reset('run')
    return this.setStep(result !== undefined ? { kind: 'end', result } : END)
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
    if (!conv || !node) return this.deadEnd(f, `no node ${f.node}`, 'flow.missing_node') ?? this.run()
    switch (f.phase) {
      case 'line': {
        if (node.type !== 'line') break
        const v = node.variants.find(x => x.uid === f.variant)
        if (!v) break
        const step: LineStep = {
          kind: 'line', conversation: f.conversation, node: node.uid, uid: v.uid,
          speaker: this.actorOrNull({ frame: f, conv }, node.speaker, node.uid),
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
    return this.deadEnd(f, `cannot present ${f.phase} at ${f.node}`, 'flow.missing_node') ?? this.run()
  }

  private text(ctx: Ctx, lineUid: Uid): string {
    const t = this.program.lineText(ctx.conv!, lineUid, this.locale)
    if (!t) { this.error('flow.missing_node', `no text for line ${lineUid}`, lineUid); return '' }
    return renderText(t, {
      env: this.env(ctx), report: this.reporter(lineUid), plural: this.opts.plural ?? englishPlural,
      schema: this.program.schema, cast: this.program.cast,
    })
  }

  // ───────────────────────── actions ─────────────────────────

  private doSet(ctx: Ctx, target: string, op: string, to: string, at: Uid): void {
    const report = this.reporter(at)
    const conv = ctx.conv!
    const t = this.program.expr(conv, target)
    const r = t.expr ? t.names.get(t.expr) : undefined
    try {
      const vr = this.varRef(ctx, r)
      const value = evalValue(this.program.expr(conv, to), this.env(ctx), report)
      if (value === undefined) return
      const next = op === '=' ? value : arithmetic(op.slice(0, 1) as '+', this.vars.read(vr), value)
      this.vars.write(vr, next)
    } catch (e) {
      if (e instanceof EvalFailure) report(e.code, e.message)
      else throw e
    }
  }

  private varRef(ctx: Ctx, r: Resolution | undefined): VarRef {
    let vr: VarRef | undefined
    if (r?.k === 'variable') vr = this.vars.ref(r.name)
    else if (r?.k === 'actor_variable') vr = this.vars.actorRef(this.actor(ctx, r.actor), r.variable)
    if (!vr) throw new EvalFailure('state.not_writable', 'the set target is not a variable')
    return vr
  }

  private command(ctx: Ctx, cmd: string, args: Record<string, string>, wait: boolean | undefined, deferred: boolean, at: Uid): CommandCall | null {
    const decl = this.program.schema.commands.get(cmd)?.decl
    if (!decl) { this.error('command.unknown', `no command "${cmd}"`, at); return null }
    const out: Record<string, JsonScalar> = {}
    for (const [name, src] of Object.entries(args)) {
      const v = evalValue(this.program.expr(ctx.conv!, src), this.env(ctx), this.reporter(at))
      if (v === undefined) return null
      const type = decl.args?.[name]
      const c = type === undefined ? null : coerce(this.program.type(type), v, this.program.cast)
      if (!c) { this.error('eval.type', `argument "${name}" of ${cmd} does not fit its type`, at); return null }
      out[name] = c.v
    }
    return { cmd, args: out, wait: decl.blocking === true && wait !== false && !deferred && !this.barking, deferred, node: at }
  }

  // ───────────────────────── checks ─────────────────────────

  private resolveCheck(ctx: Ctx, conv: LoadedChunk, node: Extract<PackNode, { type: 'check' }>): PendingCheck | null {
    const model = this.program.schema.checkModels.get(node.model)?.decl
    if (!model) return null
    const report = this.reporter(node.uid)
    const iv = evalValue(this.program.expr(conv, node.input), this.env(ctx), report)
    const dv = evalValue(this.program.expr(conv, node.difficulty), this.env(ctx), report)
    if (!iv || !dv || !isNum(iv) || !isNum(dv)) {
      return { model: node.model, input: iv && isNum(iv) ? iv.v : 0, difficulty: dv && isNum(dv) ? dv.v : 0, outcome: failOutcome(model), remembered: false }
    }
    const base = { model: node.model, input: iv.v, difficulty: dv.v }
    const rec = this.checks.get(node.uid)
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
    const outcome = modelOutcome(model, src => this.program.modelExpr(node.model, src, rolled !== undefined), this.env({ ...ctx, locals }), report)
    return { ...base, ...(rolled ? { roll: rolled.roll, dice: rolled.dice } : {}), outcome, remembered: false }
  }

  // ───────────────────────── evaluation ─────────────────────────

  private env(ctx: Ctx): EvalEnv {
    return {
      read: r => this.read(ctx, r),
      call: (name, args) => {
        const decl = this.program.schema.functions.get(name)?.decl
        if (!decl) throw new EvalFailure('eval.unresolved', `no function "${name}"`)
        const j = this.host.callFunction(name, args.map(a => a.v))
        const v = j === undefined ? null : fromJson(this.program.type(decl.returns), j, this.program.schema, this.program.cast)
        if (!v) throw new EvalFailure('host.bad_value', `${name}() returned ${JSON.stringify(j)}, not a ${decl.returns}`)
        return v
      },
      random: () => this.rng.next(),
      count: uid => this.seen.get(uid) ?? 0,
      enumMembers: name => this.program.schema.enums.get(name)?.decl.members,
    }
  }

  private read(ctx: Ctx, r: Resolution): Value {
    const { schema, cast } = this.program
    switch (r.k) {
      case 'variable': {
        const vr = this.vars.ref(r.name)
        if (!vr) throw new EvalFailure('eval.unresolved', `no variable "${r.name}"`)
        return this.vars.read(vr)
      }
      case 'actor': return ref(this.actor(ctx, r.actor))
      case 'actor_variable': {
        const id = this.actor(ctx, r.actor)
        const vr = this.vars.actorRef(id, r.variable)
        if (!vr) throw new EvalFailure('eval.unresolved', `${id} has no variable "${r.variable}"`)
        return this.vars.read(vr)
      }
      case 'actor_field': {
        const id = this.actor(ctx, r.actor)
        const entry = cast.entries.get(id)!.decl
        const type = schema.types.get(entry.type)?.decl.fields?.[r.field]
        const v = type === undefined ? null : fromJson(this.program.type(type), entry.fields?.[r.field], schema, cast)
        if (!v) throw new EvalFailure('eval.unresolved', `${id} has no field "${r.field}"`)
        return v
      }
      case 'param': {
        const v = ctx.frame.params[r.name] ?? (ctx.conv && this.paramDefault(ctx.conv.chunk, r.name))
        if (!v) throw new EvalFailure('state.unbound', `param "${r.name}" has no value`)
        return v
      }
      case 'result':
        if (ctx.frame.result && ctx.frame.result.node === ctx.frame.node) return str(ctx.frame.result.value)
        throw new EvalFailure('state.unbound', '"result" is only readable in the node a Call continues to')
      case 'local': {
        const v = ctx.locals?.get(r.name)
        if (!v) throw new EvalFailure('eval.unresolved', `"${r.name}" is not available here`)
        return v
      }
      default:
        throw new EvalFailure('eval.unresolved', 'the name does not resolve')
    }
  }

  /** The cast id an actor head names here: a role, partner, pc or a cast id. Throws EvalFailure. */
  private actor(ctx: Ctx, head: string): string {
    if (ctx.conv?.roleNames.has(head)) {
      const id = ctx.frame.roles[head]
      if (id === undefined) throw new EvalFailure('state.unbound', `role "${head}" is not bound`)
      return id
    }
    if (head === 'partner') {
      if (ctx.frame.partner === undefined) throw new EvalFailure('state.unbound', 'no partner was given')
      return ctx.frame.partner
    }
    if (head === 'pc') {
      if (this.program.cast.player === null) throw new EvalFailure('state.unbound', 'the cast has no player')
      return this.program.cast.player
    }
    if (!this.program.cast.entries.has(head)) throw new EvalFailure('state.unknown_actor', `no cast entry "${head}"`)
    return head
  }

  private actorOrNull(ctx: Ctx, head: string, at: Uid): string | null {
    try {
      return this.actor(ctx, head)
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
    return (decl.default !== undefined ? fromJson(ty, decl.default, this.program.schema, this.program.cast) : zeroValue(ty, this.program.schema)) ?? undefined
  }

  // ───────────────────────── helpers ─────────────────────────

  private compiled(conv: LoadedChunk, src: string | undefined) {
    return src === undefined ? undefined : this.program.expr(conv, src)
  }

  private pick(node: Uid, mode: NonNullable<Extract<PackNode, { type: 'line' }>['pick']>, passing: boolean[], weights: (number | undefined)[] | undefined): number {
    const r = pickIndex(mode, passing, weights, this.picks.get(node), this.rng)
    if (r.state) this.picks.set(node, r.state)
    return r.index
  }

  private optionOf(node: PackNode, uid: Uid): PackOption | undefined {
    if (node.type !== 'choice') return undefined
    return node.options.find((o): o is PackOption => 'uid' in o && o.uid === uid)
  }

  private newFrame(conv: LoadedChunk, partner: string | undefined): Frame {
    if (partner !== undefined && !this.program.cast.entries.has(partner)) {
      this.error('state.unknown_actor', `no cast entry "${partner}" for partner`)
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

  private bump(uid: Uid): void {
    this.seen.set(uid, (this.seen.get(uid) ?? 0) + 1)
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
