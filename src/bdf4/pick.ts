/*
 * bdf4/pick.ts — how a Line chooses a variant and a Select a case (§5.2, §5.5).
 *
 * The caller evaluates every candidate's `when` first (all of them, in
 * declared order, whatever the mode), then asks pickIndex() to choose among
 * the passing ones. When none passes nothing is drawn and the state is left
 * alone. Otherwise, with P the passing indices in declared order:
 *
 *   first     the first of P.                                         no draw
 *   random    uniform over P: P[below(|P|)]; with weights (Select     1 draw
 *             cases, default weight 1, weights <= 0 never chosen):
 *             r = next() * total, the first p whose running total
 *             exceeds r.
 *   sequence  the first p in P with p >= cursor, else the last of P   no draw
 *             ("then stay on the last"); cursor = chosen + 1.
 *   cycle     the first p in P with p >= cursor, else the first of P  no draw
 *             (wrap around); cursor = chosen + 1.
 *   shuffle   a bag over all n candidates: `order` is a permutation    n - 1 draws
 *             of 0..n-1 and `cursor` a position in it. Take the first  per reshuffle
 *             order[k], k >= cursor, that passes; cursor = k + 1.
 *             Entries skipped because they did not pass are used up
 *             for this round. If none is left, reshuffle
 *             (rng.permutation(n)) and take the first passing from the
 *             start. With no saved state (or a state that no longer
 *             fits n) the first pick shuffles first.
 *
 * State is per node, persistent, and part of save state (§10.4 `picks`).
 */

import type { Rng } from './rng'
import type { Pick } from './types'

export interface PickState {
  cursor: number
  /** shuffle only: the current permutation */
  order?: number[]
}

export interface Picked {
  /** -1 when nothing passed */
  index: number
  /** the node's new pick state, for the stateful modes */
  state?: PickState
}

export function pickIndex(mode: Pick, passing: readonly boolean[], weights: readonly (number | undefined)[] | undefined, state: PickState | undefined, rng: Rng): Picked {
  const P = passing.flatMap((ok, i) => (ok ? [i] : []))
  if (P.length === 0) return { index: -1 }
  const cursor = state?.cursor ?? 0
  switch (mode) {
    case 'first':
      return { index: P[0] }
    case 'random': {
      if (!weights) return { index: P[rng.below(P.length)] }
      const w = P.map(i => Math.max(0, weights[i] ?? 1))
      const total = w.reduce((a, b) => a + b, 0)
      const r = rng.next() * total
      let run = 0
      for (let k = 0; k < P.length; k++) {
        run += w[k]
        if (r < run) return { index: P[k] }
      }
      return { index: -1 }
    }
    case 'sequence': {
      const p = P.find(i => i >= cursor) ?? P[P.length - 1]
      return { index: p, state: { cursor: p + 1 } }
    }
    case 'cycle': {
      const p = P.find(i => i >= cursor) ?? P[0]
      return { index: p, state: { cursor: p + 1 } }
    }
    case 'shuffle': {
      const n = passing.length
      let order = state?.order && isPermutation(state.order, n) ? state.order : undefined
      let from = order ? cursor : 0
      for (let round = 0; round < 2; round++) {
        if (!order) { order = rng.permutation(n); from = 0 }
        for (let k = from; k < n; k++) if (passing[order[k]]) return { index: order[k], state: { cursor: k + 1, order } }
        order = undefined
      }
      return { index: -1 }
    }
  }
}

function isPermutation(a: readonly number[], n: number): boolean {
  if (a.length !== n) return false
  const seen = new Set(a)
  return seen.size === n && a.every(x => Number.isInteger(x) && x >= 0 && x < n)
}
