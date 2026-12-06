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
 * Retry rules, the host's resolveCheck and remembering results are the
 * runtime's (runtime.ts); this module only computes an outcome.
 */

import { evalGate, type Compiled, type EvalEnv, type Report } from './eval'
import type { Rng } from './rng'
import type { CheckModelDecl } from './types'

const DICE_RE = /^([1-9]\d*)d([1-9]\d*)(?:([+-])(\d+))?$/

export interface Dice { count: number; sides: number; modifier: number }

export function parseDice(s: string): Dice | null {
  const m = DICE_RE.exec(s)
  if (!m) return null
  return { count: Number(m[1]), sides: Number(m[2]), modifier: m[3] ? (m[3] === '-' ? -1 : 1) * Number(m[4]) : 0 }
}

export const passOutcome = (m: CheckModelDecl): string => m.pass ?? m.outcomes[0]
export const failOutcome = (m: CheckModelDecl): string => m.fail ?? m.outcomes[m.outcomes.length - 1]

export interface Rolled { roll: number; dice: number[] }

/** Roll the model's dice, or undefined when it has none. */
export function rollDice(m: CheckModelDecl, rng: Rng): Rolled | undefined {
  const d = m.roll === undefined ? null : parseDice(m.roll)
  if (!d) return undefined
  const dice = Array.from({ length: d.count }, () => rng.die(d.sides))
  return { roll: dice.reduce((a, b) => a + b, 0) + d.modifier, dice }
}

/** The outcome steps 2 and 3 arrive at; `compiled` compiles a model condition, `env` sees roll/input/difficulty. */
export function modelOutcome(m: CheckModelDecl, compiled: (src: string) => Compiled, env: EvalEnv, report: Report): string {
  for (const o of m.outcomes) {
    const src = m.auto?.[o]
    if (src !== undefined && evalGate(compiled(src), env, report)) return o
  }
  return evalGate(compiled(m.compare), env, report) ? passOutcome(m) : failOutcome(m)
}
