/*
 * bdf4/uid.ts — permanent identities for conversations, nodes, lines,
 * scenarios, rows (Select cases, include rows) and board items (backdrops,
 * notes).
 *
 * A uid is a one-letter kind prefix, an underscore and 10 characters of
 * Crockford-style lowercase base32 (digits and letters without i, l, o, u):
 *
 *   c_7h2k9m4q1x   conversation        n_3f8w0p5d2a   node
 *   l_9b4t6y1r8e   line (variant/option)  s_1a2b3c4d5e   scenario
 *   k_4d7f2m9q0x   row (a Select case, a Choice include row)
 *   b_8t1w5c3n6h   board item (a layout backdrop or note)
 *
 * Uids are random, never derived from content or position, so twenty writers
 * adding nodes to one file on different branches never collide. Generation
 * takes an injectable random source so tests and fixture scripts are
 * deterministic.
 */

export const UID_ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz'
export const UID_BODY_LENGTH = 10

export type UidKind = 'c' | 'n' | 'l' | 's' | 'k' | 'b'
export const UID_KINDS: readonly UidKind[] = ['c', 'n', 'l', 's', 'k', 'b']

/** Returns a float in [0, 1), like Math.random. */
export type RandomSource = () => number

const UID_RE = /^([cnlskb])_([0-9a-hjkmnp-tv-z]{10})$/

export function isUid(s: string, kind?: UidKind): boolean {
  const m = UID_RE.exec(s)
  return m !== null && (kind === undefined || m[1] === kind)
}

export function uidKind(s: string): UidKind | null {
  const m = UID_RE.exec(s)
  return m ? (m[1] as UidKind) : null
}

export function newUid(kind: UidKind, random: RandomSource = defaultRandom): string {
  let body = ''
  for (let i = 0; i < UID_BODY_LENGTH; i++) body += UID_ALPHABET[Math.floor(random() * 32) % 32]
  return `${kind}_${body}`
}

/** Generates uids of a kind, skipping any already in `taken` (which it extends). */
export function uidGenerator(random: RandomSource = defaultRandom, taken: Set<string> = new Set()) {
  return (kind: UidKind): string => {
    for (;;) {
      const u = newUid(kind, random)
      if (!taken.has(u)) { taken.add(u); return u }
    }
  }
}

/** A small deterministic generator (mulberry32) for tests and fixture scripts. */
export function seededRandom(seed: number): RandomSource {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Cryptographic randomness where available (browsers, Node 19+), else Math.random. */
export const defaultRandom: RandomSource = () => {
  const c = (globalThis as { crypto?: { getRandomValues?: (a: Uint32Array) => Uint32Array } }).crypto
  if (c?.getRandomValues) return c.getRandomValues(new Uint32Array(1))[0] / 4294967296
  return Math.random()
}
