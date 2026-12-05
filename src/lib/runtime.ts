/*
 * lib/runtime.ts — a reference interpreter for composed BDF.
 *
 * This is the piece that proves the format: it walks a conversation exactly as
 * a game engine would, with no React and no store, so it doubles as (a) the
 * engine behind the editor's Playtest panel and (b) executable documentation
 * for anyone porting BDF to Godot, Unity or elsewhere. docs/runtime-semantics.md
 * states the same rules in prose; if the two ever disagree, this file wins.
 *
 * Shape: a small state machine. After every call the runtime rests on one
 * `step` the host must answer:
 *
 *   line   → show it, then call advance()
 *   menu   → show the options, then call choose(i)
 *   check  → resolve the roll, then call resolveCheck(success)
 *   end    → conversation over
 *
 * Everything the runtime did on the way (effects, skipped nodes, branch
 * decisions, engine events) is appended to `trace`.
 */

import type { ComposedModel, EntryRec, Key, LinkRec } from '@/types/model'
import { key, findTextField } from '@/types/model'
import {
  ExprError, evaluate, execute, parseEffect, parseExpression, parseTemplate, renderTemplate, truthy,
  type EvalEnv, type Expr, type Stmt, type TextPart, type Value,
} from '@/lib/expr'

export interface MenuOption {
  entryKey: Key
  text: string
  speaker: string | null
  /** shown but not selectable (visibility: locked, condition false) */
  locked: boolean
}

export interface CheckInfo {
  input: string
  inputValue: Value
  difficulty: Value
  resolution: string
  rollFn: string
  /** a remembered one-shot result, when this check was already resolved */
  remembered?: boolean
}

export type Step =
  | { type: 'idle' }
  | { type: 'line'; entryKey: Key; speaker: string | null; text: string }
  | { type: 'menu'; options: MenuOption[] }
  | { type: 'check'; entryKey: Key; check: CheckInfo }
  | { type: 'end'; reason: 'ends_conversation' | 'dead_end' | 'blocked' | 'error'; entryKey?: Key; message: string }

export interface TraceEvent {
  kind: 'enter' | 'set' | 'skip' | 'branch' | 'event' | 'choice' | 'check' | 'note' | 'error'
  entryKey?: Key
  message: string
}

export interface RuntimeOptions {
  /** random source in [0, 1) — inject for deterministic tests */
  random?: () => number
  /** stand-in inventory for has_item / item_count, keyed by asset external_id */
  inventory?: Record<string, number>
  /** initial variable overrides (on top of declared defaults) */
  variables?: Record<string, Value>
}

const PRIORITY: Record<string, number> = { High: 0, Normal: 1, Low: 2 }
const MAX_SILENT_CHAIN = 500

function defaultValue(type: string, def: unknown, members?: string[]): Value {
  if (def !== null && def !== undefined) return def as Value
  switch (type) {
    case 'bool': return false
    case 'int': case 'float': return 0
    case 'enum': return members?.[0] ?? null
    default: return ''
  }
}

export class DialogueRuntime {
  readonly model: ComposedModel
  vars: Record<string, Value> = {}
  inventory: Record<string, number>
  visits: Record<Key, number> = {}
  trace: TraceEvent[] = []
  step: Step = { type: 'idle' }
  /** the entry the runtime is currently resting on / last presented */
  current: Key | null = null

  private random: () => number
  private checkResults: Record<Key, boolean> = {}
  private pending: EntryRec | null = null
  private chain = 0
  private computing = new Set<string>()
  private exprCache = new Map<string, Expr | ExprError>()
  private effectCache = new Map<string, Stmt[] | ExprError>()
  private textCache = new Map<string, TextPart[]>()
  private env: EvalEnv

  constructor(model: ComposedModel, opts: RuntimeOptions = {}) {
    this.model = model
    this.random = opts.random ?? Math.random
    this.inventory = { ...(opts.inventory ?? {}) }
    this.resetVariables()
    Object.assign(this.vars, opts.variables ?? {})
    this.env = {
      get: n => this.getVar(n),
      call: (name, args) => this.callBuiltin(name, args),
      enumMembers: n => this.model.variables[n]?.members,
    }
  }

  /* ───────────── public API ───────────── */

  /** Reset every variable to its declared default. */
  resetVariables(): void {
    this.vars = {}
    for (const v of Object.values(this.model.variables)) this.vars[v.name] = defaultValue(v.type, v.default, v.members)
  }

  /** Begin at a conversation's root, or at a specific entry (for spot tests). */
  start(at: { conversation: Key } | { entry: Key }): Step {
    // conversation- and temp-scoped variables do not outlive a conversation
    for (const v of Object.values(this.model.variables)) {
      if (v.scope !== 'global') this.vars[v.name] = defaultValue(v.type, v.default, v.members)
    }
    this.pending = null
    this.chain = 0
    let entryKey: Key
    if ('entry' in at) entryKey = at.entry
    else {
      const conv = this.model.conversations[at.conversation]
      if (!conv) return this.end('error', `conversation ${at.conversation} does not exist`)
      entryKey = key(conv.module, conv.root_entry_id)
    }
    const e = this.model.entries[entryKey]
    if (!e) return this.end('error', `entry ${entryKey} does not exist`)
    // a conversation that opens on a player option presents it as a one-item menu
    if (e.role === 'choice') return this.offer([this.optionFor(e, false)])
    return this.goto(entryKey)
  }

  /** Continue after a `line` step. */
  advance(): Step {
    if (this.step.type !== 'line' || !this.pending) return this.step
    const e = this.pending
    this.pending = null
    this.chain = 0
    return this.afterPresent(e)
  }

  /** Pick option `index` of the current `menu` step. */
  choose(index: number): Step {
    if (this.step.type !== 'menu') return this.step
    const opt = this.step.options[index]
    if (!opt || opt.locked) return this.step
    const e = this.model.entries[opt.entryKey]
    this.chain = 0
    this.current = opt.entryKey
    this.visits[opt.entryKey] = (this.visits[opt.entryKey] ?? 0) + 1
    this.log('choice', opt.text || '(empty option)', opt.entryKey)
    this.applyEffect(e)
    return this.afterPresent(e)
  }

  /** Roll the current check with its resolution model. Does not advance. */
  rollCheck(): { success: boolean; detail: string } {
    if (this.step.type !== 'check') return { success: false, detail: 'no check pending' }
    const c = this.step.check
    if (c.remembered !== undefined) return { success: c.remembered, detail: 'one-shot check — result remembered' }
    const input = Number(c.inputValue) || 0
    const difficulty = Number(c.difficulty) || 0
    const dice = /^(\d+)d(\d+)$/i.exec(c.rollFn.trim())
    if (!dice) {
      const success = input >= difficulty
      return { success, detail: `${input} vs ${difficulty} (no roll)` }
    }
    const n = Number(dice[1]); const sides = Number(dice[2])
    const rolls = Array.from({ length: n }, () => 1 + Math.floor(this.random() * sides))
    const total = rolls.reduce((a, b) => a + b, 0) + input
    const model = this.model.resolution_models[c.resolution]
    const allSame = (face: number) => rolls.every(r => r === face)
    const doubleRule = (rule: string | undefined) => {
      const m = /^double-(\d+)$/.exec(rule ?? '')
      return m ? allSame(Number(m[1])) : false
    }
    let success = total >= difficulty
    let note = ''
    if (doubleRule(model?.auto_success)) { success = true; note = ' — automatic success' }
    else if (doubleRule(model?.auto_fail)) { success = false; note = ' — automatic failure' }
    return { success, detail: `rolled ${rolls.join(' + ')} + ${input} = ${total} vs ${difficulty}${note}` }
  }

  /** Answer a `check` step. */
  resolveCheck(success: boolean): Step {
    if (this.step.type !== 'check') return this.step
    const k = this.step.entryKey
    const e = this.model.entries[k]
    const persistence = e.check?.persistence ?? this.presetFor(e)?.persistence
    if (persistence === 'one_shot') this.checkResults[k] = success
    this.log('check', success ? 'success' : 'failure', k)
    this.chain = 0
    const linkId = success ? e.check?.on_success : e.check?.on_failure
    const outs = this.outgoing(e)
    // wires not bound to an outcome leave from "success" (mirrors lib/ports.ts)
    const link = outs.find(l => l.id === linkId)
      ?? (success ? outs.find(l => l.id !== e.check?.on_failure) : undefined)
    if (!link) return this.end('dead_end', `check ${success ? 'success' : 'failure'} is not wired to anything`, k)
    return this.goto(key(link.destination_module, link.destination_entry_id))
  }

  /** Set a variable from the host (playtest variable editor). */
  setVar(name: string, value: Value): void { this.vars[name] = value }

  /** Current value of a variable, computed variable or pc.* descriptor. */
  getVar(name: string): Value | undefined {
    if (name in this.vars) return this.vars[name]
    const c = this.model.computed[name]
    if (c) {
      if (this.computing.has(name)) throw new ExprError(`computed variable '${name}' refers to itself`, 0)
      this.computing.add(name)
      try { return this.evalExpr(c.expression) } finally { this.computing.delete(name) }
    }
    if (name.startsWith('pc.')) {
      const field = name.slice(3).toLowerCase()
      const pc = Object.values(this.model.assets).find(a => a.is_pc)
      const hit = pc?.fields.find(f => f.title.toLowerCase() === field)
      if (hit) return hit.value
      return `[${name}]`     // engine-supplied descriptor the project doesn't define: show a visible placeholder
    }
    return undefined
  }

  /** Evaluate an arbitrary expression against the live state (host tooling). */
  evalExpr(src: string): Value {
    let ast = this.exprCache.get(src)
    if (!ast) {
      try { ast = parseExpression(src) } catch (e) { if (e instanceof ExprError) ast = e; else throw e }
      this.exprCache.set(src, ast)
    }
    if (ast instanceof ExprError) throw ast
    return evaluate(ast, this.env)
  }

  /* ───────────── flow ───────────── */

  private goto(entryKey: Key): Step {
    for (;;) {
      if (++this.chain > MAX_SILENT_CHAIN) {
        return this.end('error', 'followed 500 nodes without showing a line — is there a silent loop?', entryKey)
      }
      const e = this.model.entries[entryKey]
      if (!e) return this.end('error', `link leads to missing entry ${entryKey}`)
      this.current = entryKey

      if (!this.test(e.condition, entryKey)) {
        if (e.false_condition_action === 'Block') return this.end('blocked', `entry ${entryKey} is blocked by its condition`, entryKey)
        this.log('skip', 'condition false — passed through', entryKey)
        const next = this.next(e)
        if (typeof next !== 'string') return next
        entryKey = next
        continue
      }

      this.visits[entryKey] = (this.visits[entryKey] ?? 0) + 1

      if (e.role === 'say' || e.role === 'hub') {
        // text is rendered BEFORE the effect runs, so the common idiom
        // `{flag.met: Back again. | Welcome!}` + `flag.met = true` on one node works
        const text = this.textOf(e)
        this.applyEffect(e)
        if (e.role === 'hub' && !text) {        // a prompt-less hub is a pure junction
          const next = this.afterPresentTarget(e)
          if (typeof next !== 'string') return next
          entryKey = next
          continue
        }
        this.pending = e
        return (this.step = { type: 'line', entryKey, speaker: this.speakerOf(e), text })
      }

      if (e.role === 'choice') {
        // reached by a plain link rather than a menu: offer it on its own
        this.visits[entryKey] -= 1
        return this.offer([this.optionFor(e, false)])
      }

      if (e.role === 'branch') {
        const outs = this.model.links.filter(l => l.origin_module === e.module && l.origin_entry_id === e.id)
        const hit = outs.find(l => l.branch !== 'default' && !l.detached && l.condition && this.test(l.condition, entryKey))
          ?? outs.find(l => l.branch === 'default' && !l.detached)
        if (!hit) return this.end('dead_end', 'branch matched no case and has no default exit', entryKey)
        this.log('branch', hit.branch === 'default' ? 'no case matched → default' : `case '${hit.condition}' matched`, entryKey)
        entryKey = key(hit.destination_module, hit.destination_entry_id)
        continue
      }

      // silent: apply the effect, emit a signal when it carries text, move on
      this.applyEffect(e)
      const signal = this.textOf(e)
      if (signal) this.log('event', signal, entryKey)
      const next = this.afterPresentTarget(e)
      if (typeof next !== 'string') return next
      entryKey = next
    }
  }

  /** What follows a presented entry: its check, its end, or its links. */
  private afterPresent(e: EntryRec): Step {
    const next = this.afterPresentTarget(e)
    return typeof next === 'string' ? this.goto(next) : next
  }

  private afterPresentTarget(e: EntryRec): Step | Key {
    const k = key(e.module, e.id)
    if (e.check) {
      const info = this.checkInfo(e)
      if (info.remembered !== undefined) {
        this.step = { type: 'check', entryKey: k, check: info }
        return this.resolveCheck(info.remembered)
      }
      return (this.step = { type: 'check', entryKey: k, check: info })
    }
    return this.next(e)
  }

  /** Resolve an entry's outgoing links to the next entry key, a menu, or an end. */
  private next(e: EntryRec): Step | Key {
    const k = key(e.module, e.id)
    if (e.ends_conversation) return this.end('ends_conversation', 'conversation ended', k)
    const outs = this.outgoing(e)
    if (outs.length === 0) return this.end('dead_end', `entry ${k} has no way forward`, k)

    const options: MenuOption[] = []
    let firstSpoken: Key | null = null
    let firstIsChoice: boolean | null = null
    for (const l of outs) {
      if (l.condition && !this.test(l.condition, k)) continue
      const dk = key(l.destination_module, l.destination_entry_id)
      const d = this.model.entries[dk]
      if (!d) { this.log('error', `link ${l.id} leads to missing entry ${dk}`, k); continue }
      const ok = this.test(d.condition, dk)
      if (d.role === 'choice') {
        if (ok) { options.push(this.optionFor(d, false)); if (firstIsChoice === null) firstIsChoice = true }
        else if (d.visibility === 'locked') options.push(this.optionFor(d, true))
      } else if (ok || d.false_condition_action !== 'Block') {
        if (firstSpoken === null) firstSpoken = dk
        if (firstIsChoice === null) firstIsChoice = false
      }
    }

    const open = options.filter(o => !o.locked)
    // the first valid link decides the kind of turn: an NPC/flow node is taken
    // outright; a player option opens a menu of every option on offer
    if (firstIsChoice && open.length > 0) {
      return this.offer(e.link_policy === 'first_true' ? [open[0]] : options)
    }
    if (firstSpoken) return firstSpoken
    if (open.length > 0) return this.offer(options)
    return this.end('dead_end', options.length
      ? `every option after ${k} is locked: ${options.map(o => `"${o.text}"`).join(', ')}`
      : `no link out of ${k} is currently valid`, k)
  }

  private offer(options: MenuOption[]): Step {
    return (this.step = { type: 'menu', options })
  }

  private end(reason: Extract<Step, { type: 'end' }>['reason'], message: string, entryKey?: Key): Step {
    if (reason === 'error') this.log('error', message, entryKey)
    this.pending = null
    return (this.step = { type: 'end', reason, message, entryKey })
  }

  /* ───────────── helpers ───────────── */

  private outgoing(e: EntryRec): LinkRec[] {
    return this.model.links
      .filter(l => l.origin_module === e.module && l.origin_entry_id === e.id && !l.detached)
      .sort((a, b) => (PRIORITY[a.priority] - PRIORITY[b.priority]) || (a.id - b.id))
  }

  private optionFor(e: EntryRec, locked: boolean): MenuOption {
    return { entryKey: key(e.module, e.id), text: this.textOf(e), speaker: this.speakerOf(e), locked }
  }

  private presetFor(e: EntryRec) {
    return e.check ? this.model.template.check_presets?.[e.check.resolution] : undefined
  }

  private checkInfo(e: EntryRec): CheckInfo {
    const c = e.check!
    const k = key(e.module, e.id)
    const resolution = this.model.resolution_models[c.resolution] ? c.resolution : (this.presetFor(e)?.resolution ?? c.resolution)
    let inputValue: Value = 0
    let difficulty: Value = 0
    try { inputValue = c.input ? this.evalExpr(c.input) : 0 } catch (err) { this.log('error', `check input: ${(err as Error).message}`, k) }
    try { difficulty = typeof c.difficulty === 'number' ? c.difficulty : this.evalExpr(String(c.difficulty)) }
    catch (err) { this.log('error', `check difficulty: ${(err as Error).message}`, k) }
    return {
      input: c.input, inputValue, difficulty, resolution,
      rollFn: this.model.resolution_models[resolution]?.roll_fn ?? 'none',
      ...(k in this.checkResults ? { remembered: this.checkResults[k] } : {}),
    }
  }

  private speakerOf(e: EntryRec): string | null {
    let asset = e.speaker_ref !== undefined && e.speaker_ref !== null
      ? this.model.assets[key(e.speaker_module ?? e.module, e.speaker_ref)]
      : undefined
    if (!asset && e.role === 'choice') asset = Object.values(this.model.assets).find(a => a.is_pc)
    if (!asset) return null
    const name = asset.fields.find(f => ['displayname', 'name', 'display name'].includes(f.title.toLowerCase()) && f.value.trim())
    return name?.value ?? asset.external_id ?? `${asset.type} ${asset.id}`
  }

  /** The entry's rendered text. Hubs pick from menu_variants by visit count. */
  private textOf(e: EntryRec): string {
    let raw = findTextField(e.fields)?.value ?? ''
    const variants = (e.menu_variants ?? []).filter(v => v.trim())
    if (e.role === 'hub' && variants.length) {
      const visit = this.visits[key(e.module, e.id)] ?? 1      // 1 on first presentation
      if (visit <= 1) raw = variants[0]
      else {
        const pool = variants.length > 1 ? variants.slice(1) : variants
        const n = visit - 2
        raw = e.menu_mode === 'random' ? pool[Math.floor(this.random() * pool.length)]
          : e.menu_mode === 'cycle' ? pool[n % pool.length]
          : pool[Math.min(n, pool.length - 1)]                  // clamp (default)
      }
    }
    if (!raw.includes('{')) return raw
    let parts = this.textCache.get(raw)
    if (!parts) { parts = parseTemplate(raw); this.textCache.set(raw, parts) }
    try { return renderTemplate(parts, this.env) }
    catch (err) { this.log('error', `text: ${(err as Error).message}`, key(e.module, e.id)); return raw }
  }

  /** Evaluate a condition; empty is true, an error is logged and counts as false. */
  private test(src: string | null | undefined, at: Key): boolean {
    if (!src || !src.trim()) return true
    try { return truthy(this.evalExpr(src)) }
    catch (err) { this.log('error', `condition '${src}': ${(err as Error).message}`, at); return false }
  }

  private applyEffect(e: EntryRec): void {
    const src = e.effect
    if (!src || !src.trim()) return
    const k = key(e.module, e.id)
    let stmts = this.effectCache.get(src)
    if (!stmts) {
      try { stmts = parseEffect(src) } catch (err) { if (err instanceof ExprError) stmts = err; else throw err }
      this.effectCache.set(src, stmts)
    }
    if (stmts instanceof ExprError) { this.log('error', `effect '${src.trim()}': ${stmts.message}`, k); return }
    for (const st of stmts) {
      try {
        execute(st, this.env, (name, value) => {
          this.vars[name] = value
          this.log('set', `${name} = ${JSON.stringify(value)}`, k)
        })
      } catch (err) { this.log('error', `effect: ${(err as Error).message}`, k) }
    }
  }

  private resolveEntryArg(arg: Value): Key {
    const s = String(arg)
    if (this.model.entries[s]) return s
    const here = this.current ? this.model.entries[this.current]?.module : undefined
    return here ? key(here, Number(s)) : s
  }

  private callBuiltin(name: string, args: Value[]): Value {
    switch (name) {
      case 'has_item': return (this.inventory[String(args[0])] ?? 0) > 0
      case 'item_count': return this.inventory[String(args[0])] ?? 0
      case 'visited': return (this.visits[this.resolveEntryArg(args[0])] ?? 0) > 0
      case 'visit_count': return this.visits[this.resolveEntryArg(args[0])] ?? 0
      case 'random': {
        if (args.length < 2) return this.random()
        const lo = Number(args[0]); const hi = Number(args[1])
        return lo + Math.floor(this.random() * (hi - lo + 1))
      }
      case 'faction_rank': {
        const v = this.model.variables[`faction.${String(args[0])}`]
        if (!v) return 0
        const cur = this.vars[v.name]
        return typeof cur === 'number' ? cur : Math.max(0, v.members?.indexOf(String(cur)) ?? 0)
      }
      default: throw new ExprError(`unknown function '${name}()'`, 0)
    }
  }

  private log(kind: TraceEvent['kind'], message: string, entryKey?: Key): void {
    this.trace.push({ kind, message, entryKey })
  }
}
