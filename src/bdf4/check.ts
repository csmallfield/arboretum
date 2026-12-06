/*
 * bdf4/check.ts — resolving a check model (spec §5.6, §6.5, §16 #19).
 *
 * Given the evaluated input and difficulty, a model is resolved by:
 *
 *   1. rolling, if it has `roll` (NdM or NdM±K): N dice, each one draw
 *      (rng.die(M)), in order; `roll` = their sum + K;
 *   2. trying `auto` in the model's outcome order: the first whose condition
 *      is true is the outcome (a failed condition is false);
 *   3. else `compare`: true takes `pass` (default: the first outcome), false
 *      or failed takes `fail` (default: the last outcome).
 *
 * resolveCheck() is a Check node's work at run time (§10.1, §10.7): input,
 * then difficulty, then the outcome — a remembered one (`retry`), the host's
 * resolveCheck, or the model rolled and computed. checkDone() (steps.ts)
 * remembers the outcome taken, with the input and difficulty as printed text.
 *
 * `retry: after_change` (§5.6) compares those values through the value
 * printer (§10.6): unchanged means "prints identically". Comparing numbers
 * exactly would let a float that went through a save's JSON round trip — an
 * ulp away in some engines — re-roll after a reload. Input and difficulty
 * are floats in the model (§16 #19), so they print as floats; a value the
 * printer refuses prints as `?`, which never counts as unchanged.
 */

import type { Ctx, PendingCheck, RuntimeCore } from './core'
import { env } from './env'
import { evalGate, evalValue, type EvalEnv, type Report } from './eval'
import type { PackCheckModel, PackNode } from './pack'
import type { Rng } from './rng'
import { formatFloat, isNum, type Value } from './value'

type Model = Pick<PackCheckModel, 'roll' | 'outcomes' | 'pass' | 'fail' | 'auto' | 'compare'>

const DICE_RE = /^([1-9]\d*)d([1-9]\d*)(?:([+-])(\d+))?$/

export interface Dice { count: number; sides: number; modifier: number }

export function parseDice(s: string): Dice | null {
  const m = DICE_RE.exec(s)
  if (!m) return null
  return { count: Number(m[1]), sides: Number(m[2]), modifier: m[3] ? (m[3] === '-' ? -1 : 1) * Number(m[4]) : 0 }
}

export const passOutcome = (m: Model): string => m.pass ?? m.outcomes[0]
export const failOutcome = (m: Model): string => m.fail ?? m.outcomes[m.outcomes.length - 1]

/** A check's input or difficulty as remembered and compared (see the header): the float printer's text, or `?`. */
export function checkValueText(x: number): string {
  return formatFloat(x) ?? '?'
}

/** Whether a remembered value (checkValueText) still describes `x`: printed identically, and printable. */
export function unchangedCheckValue(remembered: string, x: number): boolean {
  return remembered !== '?' && remembered === checkValueText(x)
}

export interface Rolled { roll: number; dice: number[] }

/** Roll the model's dice, or undefined when it has none. */
export function rollDice(m: Model, rng: Rng): Rolled | undefined {
  const d = m.roll === undefined ? null : parseDice(m.roll)
  if (!d) return undefined
  const dice = Array.from({ length: d.count }, () => rng.die(d.sides))
  return { roll: dice.reduce((a, b) => a + b, 0) + d.modifier, dice }
}

/** The outcome steps 2 and 3 arrive at; `env` answers the locals roll, input and difficulty. */
export function modelOutcome(m: Model, env: EvalEnv, report: Report): string {
  for (const o of m.outcomes) {
    const c = m.auto?.[o]
    if (c !== undefined && evalGate(c, env, report)) return o
  }
  return evalGate(m.compare, env, report) ? passOutcome(m) : failOutcome(m)
}

/**
 * A Check node's proposal (§5.6, §10.1). A failed input or difficulty proposes the model's fail
 * outcome without rolling; a remembered result (retry never, or after_change with the same input
 * and difficulty) is proposed with `remembered`; else the host's resolveCheck, else the dice and
 * the model. null when the model is not declared (a stale pack: the caller dead-ends).
 */
export function resolveCheck(rt: RuntimeCore, ctx: Ctx, node: Extract<PackNode, { type: 'check' }>): PendingCheck | null {
  const model = rt.program.schema.checkModels.get(node.model)?.decl
  if (!model) return null
  const report = rt.reporter(node.uid)
  const iv = evalValue(node.input, env(rt, ctx), report)
  const dv = evalValue(node.difficulty, env(rt, ctx), report)
  if (!iv || !dv || !isNum(iv) || !isNum(dv)) {
    return { model: node.model, input: iv && isNum(iv) ? iv.v : 0, difficulty: dv && isNum(dv) ? dv.v : 0, outcome: failOutcome(model), remembered: false }
  }
  const base = { model: node.model, input: iv.v, difficulty: dv.v }
  const recKey = rt.keyIn(ctx.conv!.chunk.uid, ctx.frame.partner, node.uid)
  const rec = rt.checks.get(recKey)
  const retry = node.retry ?? 'never'
  if (rec && model.outcomes.includes(rec.outcome)
    && (retry === 'never' || (retry === 'after_change' && unchangedCheckValue(rec.input, base.input) && unchangedCheckValue(rec.difficulty, base.difficulty)))) {
    return { ...base, outcome: rec.outcome, remembered: true }
  }
  const hosted = rt.host.resolveCheck?.({ node: node.uid, ...base })
  if (hosted !== undefined) {
    if (model.outcomes.includes(hosted)) return { ...base, outcome: hosted, remembered: false }
    rt.error('check.bad_outcome', `the host resolved ${node.model} as "${hosted}"`, node.uid)
  }
  const rolled = rollDice(model, rt.rng)
  const locals = new Map<string, Value>([['input', { t: 'float', v: base.input }], ['difficulty', { t: 'float', v: base.difficulty }]])
  if (rolled) locals.set('roll', { t: 'int', v: rolled.roll })
  const outcome = modelOutcome(model, env(rt, { ...ctx, locals }), report)
  return { ...base, ...(rolled ? { roll: rolled.roll, dice: rolled.dice } : {}), outcome, remembered: false }
}
