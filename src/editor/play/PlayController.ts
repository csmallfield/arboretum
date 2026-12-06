/*
 * editor/play/PlayController.ts — Playtest: the library's runtime on an
 * in-memory build of the current, unsaved project, with no game behind it.
 *
 * One controller per build (the pack of one project revision; buildPack
 * with debug sources). It runs a dialogue from a start point — an entry, any
 * node, a layout-file scenario, or "talk to" an entity with a dispatch tag
 * (dispatch picks the conversation; explainFind says why the others lost) —
 * on a Runtime whose host is the library's MockHost (game variables and
 * functions mocked, commands logged), and turns everything that happens into
 * a transcript.
 *
 * Determinism is what makes "step back" work. When a run starts, the state
 * it starts from is captured (the runtime's save blob plus the mock host's
 * values and the ephemeral entities registered): the run's BASELINE. Every
 * input after that — advance, choose, a check outcome, a command finished,
 * every state edit and tool call — is appended to `inputs`. Step back drops
 * the inputs from the last decision (a choice or a check) on and replays the
 * rest from the baseline with the same seed: the same transcript, one
 * decision earlier. Automatic behaviour (auto-finishing blocking commands)
 * is recorded as inputs too, so a replay never depends on a toggle.
 *
 * "Keep state between runs" starts the next run from the previous run's
 * end state (its save blob and host values) instead of a fresh one — across
 * a rebuild as well, since restore tolerates changed content.
 *
 * Nothing here touches React; playStore.ts wraps it.
 */

import {
  applySetup, buildPack, formatValue, fromJson, memorySource, MockHost, Program, Runtime, scenarioStart, toJson, varRef, zeroValue,
  type CommandCall, type Diagnostic, type EntitySpec, type FindCandidate, type JsonScalar, type LineStep, type Project,
  type SaveBlob, type Scenario, type ScenarioEntity, type Step, type TraceEvent, type Value,
} from '@/bdf4'

export type StartPoint =
  | { kind: 'entry'; conversation: string; entry: string }
  | { kind: 'node'; conversation: string; node: string }
  | { kind: 'scenario'; conversation: string; scenario: string }
  | { kind: 'talk'; entity: string; tag: string }

export interface RunOptions {
  seed: number
  /** the entity the conversation is with (entry and node starts) */
  partner?: string
  roles?: Record<string, string>
  /** the locale lines are rendered in (a translation, falling back to the source per line); default the source */
  locale?: string
}

/** Where a transcript item happened, to select it on the canvas. */
export interface At { conversation: string; node: string }

export type ItemBody =
  | { k: 'start'; label: string }
  | { k: 'dispatch'; entity: string; tag: string; candidates: FindCandidate[] }
  | { k: 'line'; at: At; uid: string; speaker: string | null; speakerName: string | null; text: string; direction?: string; tags: string[] }
  | { k: 'pick'; at: At; uid: string; index: number; text: string }
  | { k: 'command'; at?: At; cmd: string; args: string; wait: boolean; deferred: boolean; done: boolean }
  | { k: 'check'; at?: At; model: string; input: number; difficulty: number; roll?: number; dice?: number[]; proposed: string; outcomes: string[]; remembered: boolean; outcome?: string; auto?: boolean }
  | { k: 'call' | 'include' | 'jump'; conversation: string; entry?: string }
  | { k: 'return'; result?: string }
  | { k: 'error'; code: string; message: string; uid?: string; at?: At }
  | { k: 'end'; result?: string; abandoned?: boolean }
  | { k: 'suspended' }
  | { k: 'note'; text: string; detail?: string }

export type Item = ItemBody & { id: number }

export type Input =
  | { k: 'advance' }
  | { k: 'choose'; index: number }
  | { k: 'command' }
  | { k: 'check'; outcome?: string }
  | { k: 'interrupt' } | { k: 'resume' } | { k: 'stop' }
  | { k: 'setVar'; key: string; value: JsonScalar }
  | { k: 'setGame'; key: string; value: JsonScalar }
  | { k: 'mockFn'; call: string; value: JsonScalar }
  | { k: 'register'; spec: EntitySpec }
  | { k: 'unregister'; id: string }
  | { k: 'resetMemory' }
  | { k: 'restore'; blob: unknown }
  | { k: 'evaluate'; rule: string; args: Record<string, JsonScalar> }
  | { k: 'run'; conversation: string; partner?: string; args?: Record<string, JsonScalar> }
  | { k: 'bark'; entity: string; tag: string }

/** The state a run starts from (see the header). */
interface Baseline {
  blob: SaveBlob
  values: [string, JsonScalar][]
  functions: [string, JsonScalar][]
  ephemeral: EntitySpec[]
  /** printed value of every dialogue-owned variable at the start, for "changed since start" */
  vars: Map<string, string>
}

export type ToolResult =
  | { k: 'evaluate'; ok: boolean; text: string }
  | { k: 'run'; result?: string; path: At[]; commands: string[]; errors: string[] }
  | { k: 'bark'; conversation?: string; lines: { speaker: string | null; text: string; at: At }[]; result?: string }

export type BuildResult = { ok: true; controller: PlayController } | { ok: false; errors: Diagnostic[] }

const argsText = (c: CommandCall, program: Program) => c.args.map(a => {
  const t = program.schema.commands.get(c.cmd)?.decl.args?.find(x => x.name === a.name)?.type
  const v = t ? fromJson(program.type(t), a.value, program.schema, program.entities) : null
  return `${a.name}=${v ? formatValue(v) ?? '?' : JSON.stringify(a.value)}`
}).join(' ')

export class PlayController {
  readonly program: Program
  /** the project revision this build was made from (ProjectDoc.revision) */
  readonly revision: number
  readonly items: Item[] = []
  readonly inputs: Input[] = []
  rt: Runtime
  host: MockHost
  point: StartPoint | null = null
  options: RunOptions = { seed: 1 }
  autoCommands = false
  /** the node the run is at (follow on canvas) */
  current: At | null = null
  /** the latest result of each tool, for the Tools tab */
  tools: { [K in ToolResult['k']]?: Extract<ToolResult, { k: K }> } = {}
  /** bumped on every change, for subscribers */
  version = 0
  private baseline: Baseline | null = null
  private nextId = 1
  private replaying = false
  private readonly listeners = new Set<() => void>()

  /** Build the project; refused with its error diagnostics when it has any. */
  static build(project: Project, revision: number): BuildResult {
    const built = buildPack(project, { debug: true })
    if (!built.ok) return { ok: false, errors: built.diagnostics.filter(d => d.severity === 'error') }
    const controller = new PlayController(new Program(memorySource(built.pack)), revision)
    // scenarios are editor data (the pack has no layout files): a snapshot of this revision's
    const scenarios = new Map([...project.index.scenarioByUid].map(([uid, h]) => [uid, h.scenario]))
    controller.scenarioLookup = (_conversation, uid) => scenarios.get(uid)
    return { ok: true, controller }
  }

  private constructor(program: Program, revision: number) {
    this.program = program
    this.revision = revision
    this.host = new MockHost(program)
    this.rt = this.makeRuntime(1)
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  private changed(): void {
    this.version++
    if (!this.replaying) for (const fn of this.listeners) fn()
  }

  // ───────────────────────── runtime and host ─────────────────────────

  private makeRuntime(seed: number): Runtime {
    const host = new MockHost(this.program)
    host.onCommand = c => this.onCommand(c)
    this.host = host
    const rt = new Runtime(this.program, { host, seed, trace: e => this.onTrace(e), ...(this.options.locale ? { locale: this.options.locale } : {}) })
    host.entities = rt.entities
    this.rt = rt
    return rt
  }

  private push(body: ItemBody): Item {
    const item = { ...body, id: this.nextId++ } as Item
    this.items.push(item)
    return item
  }

  private at(conversation: string, node: string): At {
    return { conversation: this.program.addressOf(conversation) ?? conversation, node }
  }

  private onTrace(e: TraceEvent): void {
    switch (e.kind) {
      case 'node': this.current = this.at(e.conversation, e.node); this.path?.push(this.current); break
      case 'call': this.push({ k: 'call', conversation: e.conversation, entry: e.entry }); break
      case 'include': this.push({ k: 'include', conversation: e.conversation }); break
      case 'jump': this.push({ k: 'jump', conversation: e.conversation, entry: e.entry }); break
      case 'return': this.push({ k: 'return', ...(e.result !== undefined ? { result: e.result } : {}) }); break
      case 'error': {
        const home = e.error.uid ? this.homeOf(e.error.uid) : undefined
        this.push({ k: 'error', code: e.error.code, message: e.error.message, ...(e.error.uid ? { uid: e.error.uid } : {}), ...(home ? { at: home } : {}) })
        break
      }
      case 'check': this.push({ k: 'check', at: this.homeOf(e.check.node), ...checkBody(e.check), outcome: e.check.outcome, auto: true }); break
    }
  }

  /** collects the nodes a logic run() takes */
  private path: At[] | null = null

  private homeOf(uid: string): At | undefined {
    const conv = this.program.index.uids[uid]
    return conv ? this.at(conv, uid) : undefined
  }

  private onCommand(c: CommandCall): void {
    this.push({ k: 'command', at: this.homeOf(c.node), cmd: c.cmd, args: argsText(c, this.program), wait: c.wait, deferred: c.deferred, done: !c.wait })
  }

  private speakerName(id: string | null): string | null {
    if (!id) return null
    const name = this.rt.entities.entries.get(id)?.decl.fields?.name
    return typeof name === 'string' ? name : id
  }

  // ───────────────────────── starting ─────────────────────────

  /**
   * Start a run. `carry` (keep state between runs) starts from a previous run's end state instead
   * of a fresh one; a scenario start applies its setup (variables, mocks, seen, seed).
   */
  start(point: StartPoint, options: RunOptions, carry?: PlayController): void {
    this.point = point
    this.options = { ...options }
    this.items.length = 0
    this.inputs.length = 0
    let seed = options.seed
    let setup: ReturnType<typeof scenarioStart> | null = null
    if (point.kind === 'scenario') {
      const s = this.scenario(point)
      if (s) { setup = scenarioStart(s); seed = s.seed ?? seed }
    }
    const rt = this.makeRuntime(seed)
    if (carry && carry.rt.parked === undefined) {
      const blob = carry.rt.save()
      if (blob) rt.restore(blob)
      for (const [k, v] of carry.host.values) this.host.values.set(k, v)
      for (const [k, v] of carry.host.functions) this.host.functions.set(k, v)
      for (const spec of carry.ephemeral()) rt.register(spec.id, spec.type, spec.fields, spec.variables, { ephemeral: true })
      if (rt.running) rt.stop()
      this.items.length = 0
    }
    if (setup) {
      for (const key of applySetup(rt, this.host, setup.setup)) this.push({ k: 'error', code: 'scenario.value', message: `the scenario's "${key}" does not fit the project and was not applied` })
    }
    this.baseline = this.capture()
    this.begin()
    this.changed()
  }

  private scenario(point: Extract<StartPoint, { kind: 'scenario' }>): Scenario | undefined {
    return this.scenarioLookup?.(point.conversation, point.scenario)
  }

  /** How scenarios are found (they are editor data: the pack does not carry layout files). */
  scenarioLookup: ((conversation: string, uid: string) => Scenario | undefined) | null = null

  /** Snapshot what the run starts from. */
  private capture(): Baseline {
    const vars = new Map<string, string>()
    for (const [k, v] of this.rt.vars.dump()) vars.set(k, v ? formatValue(v) ?? '?' : '-')
    return {
      blob: this.rt.save()!,
      values: [...this.host.values], functions: [...this.host.functions],
      ephemeral: this.ephemeral(), vars,
    }
  }

  /** Registered ephemeral entities as specs (host state: re-registered on replay). */
  ephemeral(): EntitySpec[] {
    return [...this.rt.entities.registered].filter(([, r]) => r.ephemeral).map(([id]) => {
      const d = this.rt.entities.entries.get(id)!.decl
      return { id, type: d.type, fields: { ...d.fields }, variables: { ...d.variables }, ephemeral: true }
    })
  }

  /** The start call itself, from the baseline. */
  private begin(): void {
    const p = this.point!
    const rt = this.rt
    this.current = null
    if (p.kind === 'talk') {
      const candidates = rt.explainFind(p.entity, p.tag)
      this.push({ k: 'dispatch', entity: p.entity, tag: p.tag, candidates })
      const won = candidates.find(c => c.verdict === 'chosen')
      if (!won) { this.push({ k: 'note', text: `Nobody answers: no conversation for ${p.entity} / ${p.tag}.` }); this.push({ k: 'end' }); return }
      this.push({ k: 'start', label: `${won.conversation} — talking to ${this.speakerName(p.entity)}` })
      this.settle(rt.start(won.conversation, { partner: p.entity }))
      return
    }
    const o = this.options
    let start: Parameters<Runtime['start']>[1]
    if (p.kind === 'scenario') {
      const s = this.scenario(p)
      start = s ? scenarioStart(s).start : {}
      // a scenario that names no partner or roles plays with the ones chosen in the panel
      if (start.partner === undefined && o.partner) start = { ...start, partner: o.partner }
      if (!start.roles && o.roles && Object.keys(o.roles).length) start = { ...start, roles: o.roles }
      this.push({ k: 'start', label: `${p.conversation} — scenario “${s?.title ?? p.scenario}”` })
    } else {
      start = {
        ...(p.kind === 'entry' ? { entry: p.entry } : { node: p.node }),
        ...(o.partner ? { partner: o.partner } : {}),
        ...(o.roles && Object.keys(o.roles).length ? { roles: o.roles } : {}),
      }
      this.push({ k: 'start', label: `${p.conversation} — ${p.kind === 'entry' ? `entry ${p.entry}` : `from node ${p.node}`}${o.partner ? ` with ${this.speakerName(o.partner)}` : ''}` })
    }
    this.settle(rt.start(p.conversation, start))
  }

  /** Present the step the runtime rests on. */
  private settle(step: Step): void {
    switch (step.kind) {
      case 'line': this.pushLine(step); break
      case 'command': {
        const waiting = [...this.items].reverse().find(i => i.k === 'command' && i.wait && !i.done)
        if (!waiting) this.push({ k: 'command', at: this.homeOf(step.command.node), cmd: step.command.cmd, args: argsText(step.command, this.program), wait: true, deferred: step.command.deferred, done: false })
        if (this.autoCommands && !this.replaying) this.input({ k: 'command' })
        break
      }
      case 'check': this.push({ k: 'check', at: this.homeOf(step.node), ...checkBody(step) }); break
      case 'end': this.push({ k: 'end', ...(step.result !== undefined ? { result: step.result } : {}), ...(step.abandoned ? { abandoned: true } : {}) }); break
      case 'suspended': this.push({ k: 'suspended' }); break
      case 'options': break
    }
  }

  private pushLine(s: LineStep): void {
    this.push({ k: 'line', at: this.at(s.conversation, s.node), uid: s.uid, speaker: s.speaker, speakerName: this.speakerName(s.speaker), text: s.text, ...(s.direction ? { direction: s.direction } : {}), tags: s.tags })
  }

  // ───────────────────────── inputs ─────────────────────────

  get step(): Step {
    return this.rt.step
  }

  /** Apply one input, record it, and present what follows. */
  input(i: Input): void {
    this.inputs.push(i)
    this.apply(i)
    this.changed()
  }

  private apply(i: Input): void {
    const rt = this.rt
    switch (i.k) {
      case 'advance': this.settle(rt.advance()); break
      case 'choose': {
        const s = rt.step
        if (s.kind === 'options' && s.options[i.index]) {
          const o = s.options[i.index]
          const home = this.homeOf(o.uid)
          this.push({ k: 'pick', at: home ?? this.at(s.conversation, s.node), uid: o.uid, index: i.index, text: o.text })
        }
        this.settle(rt.choose(i.index))
        break
      }
      case 'command': {
        const waiting = [...this.items].reverse().find(x => x.k === 'command' && x.wait && !x.done)
        if (waiting && waiting.k === 'command') waiting.done = true
        this.settle(rt.commandDone())
        break
      }
      case 'check': {
        const pending = [...this.items].reverse().find(x => x.k === 'check' && x.outcome === undefined)
        const s = rt.step
        if (pending && pending.k === 'check' && s.kind === 'check') pending.outcome = i.outcome ?? s.outcome
        this.settle(rt.checkDone(i.outcome))
        break
      }
      case 'interrupt': this.settle(rt.interrupt()); break
      case 'resume': this.settle(rt.resume()); break
      case 'stop': this.settle(rt.stop()); break
      case 'setVar':
        if (!rt.setVariable(i.key, i.value)) this.push({ k: 'error', code: 'state.value', message: `${JSON.stringify(i.value)} does not fit "${i.key}"` })
        break
      case 'setGame': {
        const r = varRef({ schema: this.program.schema, entities: rt.entities }, i.key)
        if (r && fromJson(this.program.type(r.decl.type), i.value, this.program.schema, rt.entities)) this.host.values.set(r.key, i.value)
        else this.push({ k: 'error', code: 'state.value', message: `${JSON.stringify(i.value)} does not fit "${i.key}"` })
        break
      }
      case 'mockFn':
        if (!this.host.mockFunction(i.call, i.value)) this.push({ k: 'error', code: 'state.value', message: `"${i.call}" is not a call of a declared function with literal arguments` })
        break
      case 'register': {
        const r = rt.register(i.spec.id, i.spec.type, i.spec.fields ?? {}, i.spec.variables ?? {}, { ephemeral: !!i.spec.ephemeral })
        if (r.ok) this.push({ k: 'note', text: `Registered ${i.spec.id} (${i.spec.type}${i.spec.ephemeral ? ', ephemeral' : ''})` })
        break
      }
      case 'unregister': {
        const r = rt.unregister(i.id)
        if (r.ok) this.push({ k: 'note', text: `Unregistered ${i.id}` })
        break
      }
      case 'resetMemory': rt.seen.clear(); rt.checks.clear(); rt.picks.clear(); this.push({ k: 'note', text: 'Memory reset: counts, check results and pick state forgotten' }); break
      case 'restore': {
        const r = rt.restore(i.blob)
        this.push({ k: 'note', text: r.ok ? 'State restored from the save' : 'The save could not be restored', ...(r.contentChanged ? { detail: 'made with another build of the project' } : {}) })
        this.settle(r.step)
        break
      }
      case 'evaluate': {
        const before = this.items.length
        const r = rt.evaluate(i.rule, i.args)
        this.items.length = before                 // the result (or refusal) is the Tools tab's, not the dialogue's
        const text = r.ok ? formatScalar(this.program, this.program.schema.rules.get(i.rule)?.decl.returns, r.value) : `${r.error.code}: ${r.error.message}`
        this.tools.evaluate = { k: 'evaluate', ok: r.ok, text }
        break
      }
      case 'run': {
        this.path = []
        const before = this.items.length
        const r = rt.run(i.conversation, { ...(i.partner ? { partner: i.partner } : {}), ...(i.args ? { args: i.args } : {}) })
        const path = this.path
        this.path = null
        this.items.length = before                 // a run's trace belongs to the Tools tab, not the dialogue
        this.tools.run = {
          k: 'run', ...(r.result !== undefined ? { result: r.result } : {}), path,
          commands: r.commands.map(c => `${c.deferred ? 'at end: ' : ''}${c.cmd} ${argsText(c, this.program)}`.trim()),
          errors: r.errors.map(e => `${e.code}: ${e.message}`),
        }
        break
      }
      case 'bark': {
        const lines: { speaker: string | null; text: string; at: At }[] = []
        const before = this.items.length
        const r = rt.bark(i.entity, i.tag, l => lines.push({ speaker: this.speakerName(l.speaker), text: l.text, at: this.at(l.conversation, l.node) }))
        this.items.length = before
        this.tools.bark = { k: 'bark', ...(r ? { conversation: r.conversation } : {}), lines, ...(r?.result !== undefined ? { result: r.result } : {}) }
        break
      }
    }
  }

  /** Re-run from the baseline with these inputs (restart: none). */
  replay(inputs: readonly Input[]): void {
    if (!this.baseline || !this.point) return
    const b = this.baseline
    const keep = [...inputs]
    this.items.length = 0
    this.inputs.length = 0
    this.tools = {}
    const rt = this.makeRuntime(this.options.seed)
    for (const spec of b.ephemeral) rt.register(spec.id, spec.type, spec.fields, spec.variables, { ephemeral: true })
    rt.restore(b.blob)
    rt.errors.length = 0
    for (const [k, v] of b.values) this.host.values.set(k, v)
    for (const [k, v] of b.functions) this.host.functions.set(k, v)
    this.replaying = true
    try {
      this.begin()
      for (const i of keep) { this.inputs.push(i); this.apply(i) }
    } finally {
      this.replaying = false
    }
    this.changed()
  }

  restart(): void {
    this.replay([])
  }

  /** Back to the previous decision (a choice or a check): replay everything before it. */
  stepBack(): boolean {
    let i = this.inputs.length - 1
    while (i >= 0 && this.inputs[i].k !== 'choose' && this.inputs[i].k !== 'check') i--
    if (i < 0) { this.restart(); return false }
    this.replay(this.inputs.slice(0, i))
    return true
  }

  /** The save blob of the resting runtime (null while not resting). */
  save(): SaveBlob | null {
    const blob = this.rt.save()
    if (blob) { this.push({ k: 'note', text: 'State saved' }); this.changed() }
    return blob
  }

  // ───────────────────────── state views ─────────────────────────

  /** Dialogue-owned variables (global, then per entity): live value, and whether it changed since the run started. */
  variables(): { key: string; type: string; value: JsonScalar | null; text: string; changed: boolean; scope: string }[] {
    return this.rt.vars.dump().map(([key, v]) => {
      const r = varRef({ schema: this.program.schema, entities: this.rt.entities }, key)!
      const text = v ? formatValue(v) ?? '?' : '-'
      return { key, type: r.decl.type, value: v ? toJson(v) : null, text, changed: (this.baseline?.vars.get(key) ?? text) !== text, scope: r.decl.scope ?? 'save' }
    })
  }

  /** Game-owned variables (global, then per entity): what the mock host answers. */
  gameVariables(): { key: string; type: string; value: JsonScalar | null; access: string }[] {
    const out: { key: string; type: string; value: JsonScalar | null; access: string }[] = []
    const add = (key: string, decl: { type: string; mock?: JsonScalar; access?: string }) => {
      const v = this.host.values.get(key) ?? decl.mock
      const zero = v === undefined ? zeroValue(this.program.type(decl.type), this.program.schema) : null
      out.push({ key, type: decl.type, value: v ?? (zero ? toJson(zero) : null), access: decl.access ?? 'read' })
    }
    for (const [name, d] of [...this.program.schema.variables].sort(([a], [b]) => (a < b ? -1 : 1))) if (d.decl.owner === 'game') add(name, d.decl)
    for (const [id, e] of [...this.rt.entities.entries].sort(([a], [b]) => (a < b ? -1 : 1))) {
      for (const [v, decl] of Object.entries(this.program.schema.types.get(e.decl.type)?.decl.variables ?? {})) if (decl.owner === 'game') add(`${id}.${v}`, decl)
    }
    return out
  }

  /** Declared functions with the results mocked for exact calls, and the calls made so far. */
  functions(): { name: string; returns: string; args: string[]; mocked: [string, JsonScalar][]; called: string[] }[] {
    return [...this.program.schema.functions].sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, d]) => ({
      name, returns: d.decl.returns, args: (d.decl.args ?? []).map(a => `${a.name}: ${a.type}`),
      mocked: [...this.host.functions].filter(([k]) => k.startsWith(`${name}(`)),
      called: [...this.host.calls].filter(k => k.startsWith(`${name}(`)).sort(),
    }))
  }

  /** Memory: counts by memory key, and remembered check results. */
  memory(): { seen: [string, number][]; checks: [string, string][] } {
    return {
      seen: [...this.rt.seen].sort(([a], [b]) => (a < b ? -1 : 1)),
      checks: [...this.rt.checks].map(([k, c]) => [k, c.outcome] as [string, string]).sort(([a], [b]) => (a < b ? -1 : 1)),
    }
  }

  /** The interrupt policy that governs the running dialogue (its outermost conversation's), or null. */
  get policy(): 'abandon' | 'suspend' | 'never' | null {
    const bottom = this.rt.stack[0]
    if (!bottom) return null
    return this.program.conversation(bottom.conversation)?.chunk.interrupt ?? 'abandon'
  }

  get parked(): boolean {
    return this.rt.parked !== undefined
  }

  /**
   * The current state as a scenario starting at the run's start point (store/canvasActions.ts
   * saveScenario writes it). Entities registered at run time go into the scenario's `entities`
   * (persistent and ephemeral alike, so the scenario plays as the run did), and with them whatever
   * names or is keyed to them: a partner, roles, per-entity variables, memory keys. `dropped` lists
   * what could not be kept (nothing, today; kept for the caller's report).
   */
  asScenario(uid: string, title: string): { conversation: string; scenario: Scenario; dropped: string[] } | null {
    const p = this.point
    if (!p) return null
    let conversation: string, start: string | undefined, partner = this.options.partner
    let roles = this.options.roles
    if (p.kind === 'talk') {
      const won = this.items.find(i => i.k === 'dispatch')
      const c = won?.k === 'dispatch' ? won.candidates.find(x => x.verdict === 'chosen') : undefined
      if (!c) return null
      conversation = c.conversation
      partner = p.entity
      roles = undefined
    } else conversation = p.conversation
    if (p.kind === 'node') start = p.node
    if (p.kind === 'entry' && p.entry !== 'start') start = this.program.conversation(this.program.conversationUid(conversation)!)?.chunk.entries[p.entry]
    if (p.kind === 'scenario') {
      const s = this.scenario(p)
      start = s?.start
      partner = s?.partner
      roles = s?.roles
    }
    const dropped: string[] = []
    const entities: ScenarioEntity[] = [...this.rt.entities.registered].sort(([a], [b]) => (a < b ? -1 : 1)).map(([id, r]) => {
      const d = this.rt.entities.entries.get(id)!.decl
      return {
        id, type: d.type,
        ...(d.fields && Object.keys(d.fields).length ? { fields: sortKeys(d.fields) } : {}),
        ...(d.variables && Object.keys(d.variables).length ? { variables: sortKeys(d.variables) } : {}),
        ...(r.ephemeral ? { ephemeral: true } : {}),
      }
    })
    const variables: Record<string, JsonScalar> = {}
    for (const [k, v] of this.rt.vars.values) variables[k] = toJson(v as Value)
    for (const [k, v] of this.host.values) variables[k] = v
    const seen = [...this.rt.seen].filter(([, n]) => n > 0).map(([k]) => k).sort()
    const scenario: Scenario = {
      uid, title,
      ...(start ? { start } : {}),
      ...(partner ? { partner } : {}),
      ...(roles && Object.keys(roles).length ? { roles } : {}),
      ...(Object.keys(variables).length ? { variables: sortKeys(variables) } : {}),
      ...(this.host.functions.size ? { functions: sortKeys(Object.fromEntries(this.host.functions)) } : {}),
      ...(seen.length ? { seen } : {}),
      seed: this.options.seed,
      ...(entities.length ? { entities } : {}),
    }
    return { conversation, scenario, dropped }
  }
}

function checkBody(s: { model: string; input: number; difficulty: number; roll?: number; dice?: number[]; outcome: string; outcomes: string[]; remembered: boolean }) {
  return {
    model: s.model, input: s.input, difficulty: s.difficulty,
    ...(s.roll !== undefined ? { roll: s.roll, dice: s.dice } : {}),
    proposed: s.outcome, outcomes: s.outcomes, remembered: s.remembered,
  }
}

function sortKeys<T>(o: Record<string, T>): Record<string, T> {
  return Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
}

/** A JSON scalar printed as a value of a declared type (the value printer), or as JSON. */
export function formatScalar(program: Program, type: string | undefined, j: JsonScalar): string {
  const v = type ? fromJson(program.type(type), j, program.schema, program.entities) : null
  return v ? formatValue(v) ?? '?' : JSON.stringify(j)
}
