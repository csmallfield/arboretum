/*
 * bdf4/conformance.ts — scripted playthroughs as plain-text transcripts
 * (spec §17). A runtime in any engine is correct when, given the same pack,
 * setup and inputs, it prints the same transcript byte for byte.
 *
 * A case is a setup (Setup, mock-host.ts: seed, variables, function results,
 * seen uids) and one or more runs played in order on the same state:
 *
 *   { start: { conversation, entry?, node?, partner?, roles?, args? }, inputs }
 *   { find: { entity, tag }, inputs }     find(), then start the match with partner = entity
 *   { bark: { entity, tag } }             bark()
 *   { evaluate: { rule, args? } }         evaluate(rule, args)
 *   { run: { conversation, entry?, partner?, roles?, args? } }   run() a logic graph
 *   { register: { id, type, fields?, variables?, ephemeral? } }  register() an entity
 *   { unregister: <id> }                  unregister() it
 *   { resume: {}, inputs }                resume() the parked dialogue and play on
 *   { stop: "parked" }                    stop('parked'): abandon the parked dialogue
 *
 * Inputs answer decisions only; lines advance and blocking commands finish
 * by themselves. An input is an option index (options), an outcome name
 * (check: impose it), "roll" (check: accept the runtime's outcome — rolled,
 * computed or remembered), "reload" (at any decision: save, restore into
 * a fresh runtime over the same game state, continue), "stop" (at any
 * decision: stop() abandons the dialogue; the run ends) or "leave" (at any
 * decision: the run ends with the dialogue still running, so the next
 * run's start() abandons it) or "interrupt" (at any decision: interrupt();
 * suspended, the run ends; abandoned, likewise; refused, the next input
 * answers the same decision).
 *
 * Transcript lines, in the order things happen:
 *
 *   @ start <address>[ entry=<e>][ node=<uid>][ partner=<id>][ role.<r>=<id>…][ arg.<p>=<v>…]
 *   @ find <entity> <tag> -> <address>|none
 *   @ bark <entity> <tag> -> <address>|none
 *   @ evaluate <rule>[ <param>=<value>…]               then = VALUE <value> or = ERROR <code>
 *   @ run <address>[ entry=<e>][ partner=<id>][ role.<r>=<id>…][ arg.<p>=<v>…]
 *                                                     then its calls, auto checks and errors as they
 *                                                     happen, the commands it returned (! / !>), = END
 *   @ register <id> <type>[ ephemeral] | @ unregister <id>
 *   @ reload | @ stop | @ leave | @ interrupt         those inputs
 *   @ resume | @ stop parked                          those runs
 *   = SUSPENDED                                       interrupt() parked the dialogue
 *   > <speaker id or ?> <line uid>: <text>
 *   ? <index> <option uid>[ (locked)] <text>          one line per option shown
 *   * <index> <option uid>                            the pick
 *   ! <command>[ <arg>=<value>…]                      a non-blocking command
 *   !! <command>[ <arg>=<value>…]                     a blocking command (waited for)
 *   !> <command>[ <arg>=<value>…]                     a deferred command, delivered at the close
 *   !!> <command>[ <arg>=<value>…]                    a blocking deferred command, delivered and waited
 *                                                     for after the End (an abandonment never waits: !>)
 *   % check <node uid> <model> input=<n> difficulty=<n>[ roll=<n> dice=<d>,<d>…][ remembered] -> <outcome>
 *   % <outcome>                                       the outcome taken
 *   % auto <node uid> <model> input=… … -> <outcome>  a check resolved without a step (bark, run)
 *   + call <address> <entry>
 *   + include <address>
 *   ~ jump <address> <entry>
 *   - return[ <result>]
 *   # <runtime error code>[ <uid>]
 *   = END[ <result>]                                  a run ended
 *   = ABANDONED                                       the host was told a dialogue was abandoned
 *   = END cut                                         inputs ran out at a decision (or 400 steps)
 *
 * then, after the last run:
 *
 *   errors=<number of # lines>
 *   var <name>=<value>       every dialogue-owned variable, per-entity ones as <entity id>.<name>,
 *                            whose value CHANGED during the case (see changedVariables), sorted by
 *                            name (code point order); "-" when it has no value
 *   seen <uid>=<count>       every non-zero count, sorted by uid
 *   check <uid>=<outcome>    every remembered check result, sorted by uid
 *   read <name>              every game-owned variable read through the host at least once (per-entity
 *                            as <entity id>.<name>), once each, sorted
 *   call <key>               every function called through the host at least once, by canonical key,
 *                            once each, sorted
 *   write <name>=<value>     every variable write through the host, in the order written
 *
 * Values print as value.ts formatValue does (spec §10.6): ints as plain
 * integers, floats in fixed point with at most four fractional digits,
 * true/false, enum member names, entity ids, strings as they are; a JSON
 * scalar prints as a value of its declared type, and a float the printer
 * refuses prints as `?`. Command arguments print in the order the action
 * wrote them; roles and args in the order given.
 */

import type { CheckStep, CommandCall, LineStep, Step, TraceEvent } from './host'
import { MockHost, applySetup, type EntitySpec, type Setup } from './mock-host'
import type { Program } from './program'
import { Runtime, type StartOptions } from './runtime'
import { argType, type EntityView } from './ty'
import type { JsonScalar, TypeName } from './types'
import { formatFloat, formatInt, formatValue, fromJson, type Value } from './value'

export type Input = number | string

export interface StartSpec extends StartOptions { conversation: string }

export type Run =
  | { start: StartSpec; inputs?: Input[] }
  | { find: { entity: string; tag: string }; inputs?: Input[] }
  | { bark: { entity: string; tag: string } }
  | { evaluate: { rule: string; args?: Record<string, JsonScalar> } }
  | { run: Omit<StartSpec, 'node'> }
  | { register: EntitySpec }
  | { unregister: string }
  | { resume: Record<string, never>; inputs?: Input[] }
  | { stop: 'parked' }

export interface ConformanceCase {
  name: string
  setup?: Setup
  runs: Run[]
  transcript: string[]
}

export interface ScriptResult {
  transcript: string[]
  /** the decisions on offer when the inputs ran out (empty when the case finished) */
  pending: Input[]
}

const MAX_STEPS = 400

/** Inputs that act on the runtime rather than answer the decision. */
const CONTROL: ReadonlySet<Input> = new Set(['reload', 'stop', 'leave', 'interrupt'])

/** A map's entries in ascending key order (code points): how a transcript prints roles and args (§17). */
const sortedEntries = <T>(m: Readonly<Record<string, T>>): [string, T][] => Object.keys(m).sort(byCodePoint).map(k => [k, m[k]])
const byCodePoint = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/** A value as a transcript prints it: formatValue, or `?` for a float the printer refuses (§17). */
export const shown = (v: Value): string => formatValue(v) ?? '?'

/**
 * A JSON scalar as a transcript prints it: as a value of its declared type when that is known and
 * the scalar fits it; otherwise a number prints as an int when it is an integer within ±(2^53 − 1),
 * else as a float.
 */
export function scalarText(program: Program, entities: EntityView, j: JsonScalar, type: TypeName | undefined): string {
  const v = type === undefined ? null : fromJson(program.type(type), j, program.schema, entities)
  if (v) return shown(v)
  if (typeof j === 'number') return Number.isSafeInteger(j) ? formatInt(j) : formatFloat(j) ?? '?'
  return String(j)
}

function traceLine(e: Exclude<TraceEvent, { kind: 'node' }>): string {
  switch (e.kind) {
    case 'call': return `+ call ${e.conversation} ${e.entry}`
    case 'include': return `+ include ${e.conversation}`
    case 'jump': return `~ jump ${e.conversation} ${e.entry}`
    case 'return': return `- return${e.result !== undefined ? ` ${e.result}` : ''}`
    case 'error': return `# ${e.error.code}${e.error.uid ? ` ${e.error.uid}` : ''}`
    case 'check': return `% auto ${checkText(e.check)}`
  }
}

/** A check's proposal: `<node> <model> input=… difficulty=…[ roll=… dice=…][ remembered] -> <outcome>`. */
const checkText = (s: CheckStep) => `${s.node} ${s.model} input=${formatFloat(s.input) ?? '?'} difficulty=${formatFloat(s.difficulty) ?? '?'}`
  + `${s.roll !== undefined ? ` roll=${s.roll} dice=${(s.dice ?? []).join(',')}` : ''}${s.remembered ? ' remembered' : ''} -> ${s.outcome}`


const lineText = (s: LineStep) => `> ${s.speaker ?? '?'} ${s.uid}: ${s.text}`

/** What a resumable runner needs to continue: used by `reload` and by the save/restore property test. */
export interface Snapshot {
  blob: unknown
  host: MockHost
  /** the variables' values at the start of the case (changedVariables) */
  baseline: Map<string, string>
  out: string[]
  run: number
  input: number
  started: boolean
}

/**
 * Plays a case one step at a time. tick() handles the current step and
 * returns false once the case is over; snapshot()/Runner.resume() let a test
 * stop anywhere, save, and continue in a fresh runtime.
 */
export class Runner {
  readonly program: Program
  readonly c: Pick<ConformanceCase, 'setup' | 'runs'>
  out: string[] = []
  pending: Input[] = []
  host: MockHost
  rt: Runtime
  private run = 0
  private input = 0
  private started = false
  private step: Step = { kind: 'end' }
  private steps = 0
  private done = false
  /** every dialogue-owned variable as printed right after the setup (changedVariables) */
  private baseline = new Map<string, string>()

  constructor(program: Program, c: Pick<ConformanceCase, 'setup' | 'runs'>, snapshot?: Snapshot) {
    this.program = program
    this.c = c
    this.host = snapshot ? snapshot.host : new MockHost(program)
    this.rt = this.runtime()
    this.host.onCommand = cmd => this.out.push(this.command(cmd))
    this.host.onEnded = e => { if (e.abandoned) this.out.push('= ABANDONED') }
    if (snapshot) {
      Object.assign(this, { out: [...snapshot.out], run: snapshot.run, input: snapshot.input, started: snapshot.started, baseline: new Map(snapshot.baseline) })
      this.step = this.rt.restore(snapshot.blob).step
    } else {
      applySetup(this.rt, this.host, c.setup ?? {})
      this.baseline = new Map(this.rt.vars.dump().map(([name, v]) => [name, v ? shown(v) : '-']))
    }
  }

  /** A fresh runtime over the host, with the ephemeral entities the game has registered (they are host state). */
  private runtime(): Runtime {
    const rt = new Runtime(this.program, { host: this.host, seed: this.c.setup?.seed ?? 1, trace: e => { if (e.kind !== 'node') this.out.push(traceLine(e)) } })
    for (const e of this.host.ephemeral.values()) rt.register(e.id, e.type, e.fields, e.variables, { ephemeral: true })
    this.host.entities = rt.entities
    return rt
  }

  /** A JSON scalar of a declared type, as printed. */
  private scalar(j: JsonScalar, type: TypeName | undefined): string {
    return scalarText(this.program, this.rt.entities, j, type)
  }

  /** `! cmd a=1 …`: a delivered (or returned) command, its arguments printed by their declared types. */
  private command(c: CommandCall): string {
    const decl = this.program.schema.commands.get(c.cmd)?.decl
    return `${c.deferred ? (c.wait ? '!!>' : '!>') : c.wait ? '!!' : '!'} ${c.cmd}${c.args.map(a => ` ${a.name}=${this.scalar(a.value, argType(decl?.args, a.name))}`).join('')}`
  }

  /** `<address>[ entry=…][ node=…][ partner=…][ role.r=…][ arg.p=…]` of a start or run run. */
  private startText(s: Partial<StartSpec>): string {
    const uid = s.conversation === undefined ? undefined : this.program.conversationUid(s.conversation)
    const params = uid === undefined ? undefined : this.program.conversation(uid)?.chunk.params
    return `${s.conversation}${s.entry ? ` entry=${s.entry}` : ''}${s.node ? ` node=${s.node}` : ''}`
      + `${s.partner ? ` partner=${s.partner}` : ''}`
      + sortedEntries(s.roles ?? {}).map(([k, v]) => ` role.${k}=${v}`).join('')
      + sortedEntries(s.args ?? {}).map(([k, v]) => ` arg.${k}=${this.scalar(v, params?.[k]?.type)}`).join('')
  }

  snapshot(): Snapshot {
    return { blob: JSON.parse(JSON.stringify(this.rt.save())), host: this.host.clone(), baseline: new Map(this.baseline), out: [...this.out], run: this.run, input: this.input, started: this.started }
  }

  get finished(): boolean { return this.done }

  /** The kind of step the runner rests on (meaningful once a run has started). */
  get resting(): Step['kind'] { return this.step.kind }

  /** Handle one step; false when the case is over. */
  tick(): boolean {
    if (this.done) return false
    const run = this.c.runs[this.run]
    if (!run) { this.finish(); return false }
    if (!this.started) { this.begin(run); return true }
    if (++this.steps > MAX_STEPS) { this.cut([]); return false }
    const s = this.step
    const inputs = 'inputs' in run ? run.inputs ?? [] : []
    switch (s.kind) {
      case 'line':
        this.out.push(lineText(s))
        this.step = this.rt.advance()
        return true
      case 'command':
        this.step = this.rt.commandDone()
        return true
      case 'suspended':
        this.nextRun()
        return true
      case 'end':
        // an abandonment was printed when the host was told (= ABANDONED)
        if (!s.abandoned) this.out.push(`= END${s.result !== undefined ? ` ${s.result}` : ''}`)
        this.nextRun()
        return true
      case 'options': {
        s.options.forEach((o, i) => this.out.push(`? ${i} ${o.uid}${o.locked ? ' (locked)' : ''} ${o.text}`))
        const pick = this.decision(inputs, s.options.flatMap((o, i) => (o.locked ? [] : [i])))
        if (pick === undefined) return false
        if (CONTROL.has(pick)) return true
        this.out.push(`* ${pick} ${s.options[Number(pick)]?.uid ?? '?'}`)
        this.step = this.rt.choose(Number(pick))
        return true
      }
      case 'check': {
        this.out.push(`% check ${checkText(s)}`)
        const how = this.decision(inputs, s.remembered ? ['roll'] : [...s.outcomes, 'roll'])
        if (how === undefined) return false
        if (CONTROL.has(how)) return true
        // printed before the runtime moves on, so what the outcome leads to follows it; a refused one is not printed
        if (how === 'roll' || s.outcomes.includes(String(how))) this.out.push(`% ${how === 'roll' ? s.outcome : how}`)
        this.step = how === 'roll' ? this.rt.checkDone() : this.rt.checkDone(String(how))
        return true
      }
    }
  }

  /** The next input, or undefined (case cut, pending set) when none is left; handles reload. */
  private decision(inputs: Input[], pending: Input[]): Input | undefined {
    const i = inputs[this.input]
    if (i === undefined) { this.cut(pending); return undefined }
    this.input++
    if (i === 'reload') {
      this.out.push('@ reload')
      const blob = JSON.parse(JSON.stringify(this.rt.save()))
      this.rt = this.runtime()
      this.step = this.rt.restore(blob).step
    }
    if (i === 'stop') {
      this.out.push('@ stop')
      this.step = this.rt.stop()
    }
    if (i === 'leave') {
      this.out.push('@ leave')
      this.nextRun()
    }
    if (i === 'interrupt') {
      this.out.push('@ interrupt')
      this.step = this.rt.interrupt()
      if (this.step.kind === 'suspended') {
        this.out.push('= SUSPENDED')
        this.nextRun()
      }
    }
    return i
  }

  private begin(run: Run): void {
    this.started = true
    this.input = 0
    this.steps = 0
    if ('evaluate' in run) {
      const { rule, args = {} } = run.evaluate
      const decl = this.program.schema.rules.get(rule)?.decl
      this.out.push(`@ evaluate ${rule}${sortedEntries(args).map(([k, v]) => ` ${k}=${this.scalar(v, argType(decl?.params, k))}`).join('')}`)
      const r = this.rt.evaluate(rule, args)
      this.out.push(r.ok ? `= VALUE ${this.scalar(r.value, decl?.returns)}` : `= ERROR ${r.error.code}`)
      this.nextRun()
      return
    }
    if ('bark' in run) {
      const found = this.rt.find(run.bark.entity, run.bark.tag)
      this.out.push(`@ bark ${run.bark.entity} ${run.bark.tag} -> ${found?.conversation ?? 'none'}`)
      const r = found ? this.rt.bark(run.bark.entity, run.bark.tag, l => this.out.push(lineText(l))) : null
      if (r) this.out.push(`= END${r.result !== undefined ? ` ${r.result}` : ''}`)
      this.nextRun()
      return
    }
    if ('resume' in run) {
      this.out.push('@ resume')
      const ok = this.rt.parked !== undefined && !this.rt.running
      this.step = this.rt.resume()
      if (!ok) this.nextRun()
      return
    }
    if ('stop' in run) {
      this.out.push('@ stop parked')
      this.rt.stop('parked')
      this.nextRun()
      return
    }
    if ('register' in run) {
      const e = run.register
      this.out.push(`@ register ${e.id} ${e.type}${e.ephemeral ? ' ephemeral' : ''}`)
      if (this.rt.register(e.id, e.type, e.fields, e.variables, { ephemeral: e.ephemeral }).ok && e.ephemeral) this.host.ephemeral.set(e.id, e)
      this.nextRun()
      return
    }
    if ('unregister' in run) {
      this.out.push(`@ unregister ${run.unregister}`)
      if (this.rt.unregister(run.unregister).ok) this.host.ephemeral.delete(run.unregister)
      this.nextRun()
      return
    }
    if ('run' in run) {
      const { conversation, ...opts } = run.run
      this.out.push(`@ run ${this.startText(run.run)}`)
      const r = this.rt.run(conversation, opts)
      for (const c of r.commands) this.out.push(this.command(c))
      this.out.push(`= END${r.result !== undefined ? ` ${r.result}` : ''}`)
      this.nextRun()
      return
    }
    let start: StartSpec
    if ('find' in run) {
      const found = this.rt.find(run.find.entity, run.find.tag)
      this.out.push(`@ find ${run.find.entity} ${run.find.tag} -> ${found?.conversation ?? 'none'}`)
      if (!found) { this.nextRun(); return }
      start = { conversation: found.conversation, partner: run.find.entity }
    } else {
      start = run.start
      this.out.push(`@ start ${this.startText(start)}`)
    }
    const { conversation, ...opts } = start
    this.step = this.rt.start(conversation, opts)
  }

  private nextRun(): void {
    this.run++
    this.started = false
  }

  private cut(pending: Input[]): void {
    this.out.push('= END cut')
    this.pending = pending
    this.finish()
  }

  private finish(): void {
    if (this.done) return
    this.done = true
    this.out.push(`errors=${this.out.filter(l => l.startsWith('# ')).length}`)
    for (const [name, v] of changedVariables(this.rt, this.baseline)) this.out.push(`var ${name}=${v}`)
    const sortedKeys = <T>(m: Map<string, T>) => [...m].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    for (const [uid, n] of sortedKeys(this.rt.seen)) if (n > 0) this.out.push(`seen ${uid}=${n}`)
    for (const [uid, c] of sortedKeys(this.rt.checks)) this.out.push(`check ${uid}=${c.outcome}`)
    const sortedSet = (m: Set<string>) => [...m].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    for (const name of sortedSet(this.host.reads)) this.out.push(`read ${name}`)
    for (const key of sortedSet(this.host.calls)) this.out.push(`call ${key}`)
    for (const [name, v, type] of this.host.writeLog) this.out.push(`write ${name}=${this.scalar(v, type)}`)
  }
}

/**
 * The final `var` lines (spec §17, the one statement of the rule): every dialogue-owned variable,
 * global or per-entity, whose value at the end of the case differs from its value at the start of
 * the case — after the setup, which may set it. A per-entity variable of an entity registered
 * during the case starts at its starting value (the entity's override, else the declared default).
 * Values are compared as printed ("-" for no value); the result is sorted by name.
 */
export function changedVariables(rt: Runtime, baseline: ReadonlyMap<string, string>): [string, string][] {
  const out: [string, string][] = []
  for (const [name, v] of rt.vars.dump()) {
    const now = v ? shown(v) : '-'
    let before = baseline.get(name)
    if (before === undefined) {
      const r = rt.vars.ref(name)
      const start = r ? rt.vars.start(r) : null
      before = start ? shown(start) : '-'
    }
    if (now !== before) out.push([name, now])
  }
  return out
}

/** Play a case to its end (or until its inputs run out). */
export function runScript(program: Program, c: Pick<ConformanceCase, 'setup' | 'runs'>): ScriptResult {
  const r = new Runner(program, c)
  while (r.tick()) { /* step */ }
  return { transcript: r.out, pending: r.pending }
}

/**
 * Every permutation of decisions through one run, depth-first: option
 * indexes in order, and for a check each outcome then "roll". Exploration
 * starts after the fixed `prefix` of inputs. Paths stop after `maxDecisions`
 * more (ending "= END cut", still a replayable case) and at most `maxPaths`
 * cases are produced. `before` runs are played first, unexplored (a registration, say).
 */
export function explore(program: Program, run: Run, opts: { label: string; setup?: Setup; before?: Run[]; prefix?: Input[]; maxDecisions?: number; maxPaths?: number }): ConformanceCase[] {
  const { maxDecisions = 6, maxPaths = 40, setup, before = [], prefix = [] } = opts
  const cases: ConformanceCase[] = []
  const walk = (inputs: Input[]) => {
    if (cases.length >= maxPaths) return
    const withInputs: Run = 'inputs' in run || 'start' in run || 'find' in run || 'resume' in run ? { ...run, inputs } : run
    const c = { ...(setup ? { setup } : {}), runs: [...before, withInputs] }
    const r = runScript(program, c)
    if (r.pending.length === 0 || inputs.length >= prefix.length + maxDecisions) {
      cases.push({ name: `${opts.label} [${inputs.join(',') || '-'}]`, ...c, transcript: r.transcript })
      return
    }
    for (const next of r.pending) walk([...inputs, next])
  }
  walk([...prefix])
  return cases
}
