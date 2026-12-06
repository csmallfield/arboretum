/*
 * lib/exprTokens.ts — a forgiving tokenizer for syntax colouring of BDF
 * expressions (§9.1) and texts (§9.2) in the canvas and inspector.
 *
 * Display only: it never rejects input (a half-typed or broken expression
 * still colours sensibly), and it knows nothing of names' meaning — the
 * library's parser and type checker own that. Kinds: string literals,
 * numbers, keywords (and or not true false), operators, calls (a name
 * followed by "("), Enum.member-looking names, uids, other names, and
 * whitespace/punctuation as plain text. For texts, {placeholders} are
 * split out and their contents tokenized as expressions.
 */

export type TokenKind = 'str' | 'num' | 'kw' | 'op' | 'call' | 'uid' | 'name' | 'plain' | 'brace' | 'lit'

export interface Token { k: TokenKind; t: string }

const RE = /('(?:[^'\\]|\\.)*'?)|(\d+(?:\.\d+)?)|([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*)|(==|!=|<=|>=|[-+*/%<>?:])|(\s+)|(.)/g
const KEYWORDS = new Set(['and', 'or', 'not', 'true', 'false'])
const UID = /^[cnls]_[0-9a-hjkmnp-tv-z]{10}$/

export function exprTokens(src: string): Token[] {
  const out: Token[] = []
  for (const m of src.matchAll(RE)) {
    const [t, str, num, name, op] = m
    if (str !== undefined) out.push({ k: 'str', t })
    else if (num !== undefined) out.push({ k: 'num', t })
    else if (name !== undefined) {
      const next = src.slice((m.index ?? 0) + t.length).trimStart()[0]
      out.push({ k: KEYWORDS.has(t) ? 'kw' : UID.test(t) ? 'uid' : next === '(' ? 'call' : 'name', t })
    } else if (op !== undefined) out.push({ k: 'op', t })
    else out.push({ k: 'plain', t })
  }
  return out
}

/** A text as literal runs and placeholders; a placeholder's expression part is tokenized, its ICU form kept plain. */
export function textTokens(src: string): Token[] {
  const out: Token[] = []
  let i = 0
  while (i < src.length) {
    const open = findUnescaped(src, '{', i)
    if (open < 0) { out.push({ k: 'lit', t: src.slice(i) }); break }
    if (open > i) out.push({ k: 'lit', t: src.slice(i, open) })
    // the matching close, counting nested braces (plural / select cases)
    let depth = 0, j = open
    for (; j < src.length; j++) {
      if (src[j] === '\\') { j++; continue }
      if (src[j] === '{') depth++
      else if (src[j] === '}' && --depth === 0) break
    }
    const inner = src.slice(open + 1, j)
    const comma = topLevelComma(inner)
    out.push({ k: 'brace', t: '{' })
    out.push(...exprTokens(comma < 0 ? inner : inner.slice(0, comma)))
    if (comma >= 0) out.push({ k: 'plain', t: inner.slice(comma) })
    if (j < src.length) out.push({ k: 'brace', t: '}' })
    i = j + 1
  }
  return out
}

function findUnescaped(s: string, ch: string, from: number): number {
  for (let i = from; i < s.length; i++) {
    if (s[i] === '\\') { i++; continue }
    if (s[i] === ch) return i
  }
  return -1
}

function topLevelComma(s: string): number {
  let paren = 0, str = false
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (str) { if (c === '\\') i++; else if (c === "'") str = false; continue }
    if (c === "'") str = true
    else if (c === '(') paren++
    else if (c === ')') paren--
    else if (c === ',' && paren === 0) return i
  }
  return -1
}
