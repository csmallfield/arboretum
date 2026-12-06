/*
 * bdf4/rng.ts — the runtime's one random source, and every way it is drawn.
 *
 * A 32-bit linear congruential generator, identical to the 0.3 conformance
 * module so every engine port can match it draw for draw:
 *
 *   s = (s * 1664525 + 1013904223) mod 2^32        value = s / 2^32  in [0, 1)
 *
 * The state is a plain unsigned 32-bit integer and is part of save state
 * (§10.4 `random`). A seed is used as the initial state; the first value
 * comes from the first step.
 *
 * Draw accounting (spec §10.7) — each operation below consumes exactly the
 * draws listed, in this order, and nothing else in the runtime draws:
 *
 *   next()            1 draw
 *   below(n)          1 draw:  floor(value * n)
 *   between(a, b)     1 draw:  a + floor(value * (b - a + 1))     (b >= a)
 *   die(m)            1 draw:  1 + floor(value * m)
 *   permutation(n)    n - 1 draws, Fisher–Yates from the top:
 *                       a = [0, 1, …, n-1]
 *                       for i = n-1 down to 1: j = floor(value * (i + 1)); swap a[i], a[j]
 */

export class Rng {
  /** the generator state, an unsigned 32-bit integer */
  state: number

  constructor(seed: number) {
    this.state = seed >>> 0
  }

  next(): number {
    this.state = (Math.imul(this.state, 1664525) + 1013904223) >>> 0
    return this.state / 4294967296
  }

  below(n: number): number {
    return Math.floor(this.next() * n)
  }

  between(a: number, b: number): number {
    return a + Math.floor(this.next() * (b - a + 1))
  }

  die(sides: number): number {
    return 1 + Math.floor(this.next() * sides)
  }

  permutation(n: number): number[] {
    const a = Array.from({ length: n }, (_, i) => i)
    for (let i = n - 1; i >= 1; i--) {
      const j = Math.floor(this.next() * (i + 1))
      const t = a[i]; a[i] = a[j]; a[j] = t
    }
    return a
  }
}
