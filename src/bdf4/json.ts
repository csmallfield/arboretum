/*
 * bdf4/json.ts — a small strict JSON parser that reports, never throws.
 *
 * Why not JSON.parse: source files are merged by git, and a botched merge
 * easily leaves an object with the same key twice. JSON.parse silently keeps
 * the last one and the other value vanishes. This parser keeps JSON.parse's
 * result (last key wins) but reports every duplicate, and gives 1-based
 * line/column for syntax errors so the editor and CLI can point at them.
 *
 * Strict RFC 8259: no comments, no trailing commas. A leading byte-order mark
 * is tolerated (the canonical writer never emits one, so it is still flagged
 * as not canonical).
 */

export type JsonValue = null | boolean | number | string | JsonValue[] | JsonObject
export interface JsonObject { [key: string]: JsonValue }

export interface JsonProblem {
  code: 'json.syntax' | 'json.duplicate_key'
  message: string
  line: number
  column: number
}

export interface JsonParseResult {
  /** undefined when the text has a syntax error */
  value: JsonValue | undefined
  problems: JsonProblem[]
}

class Fail { readonly message: string; readonly pos: number; constructor(message: string, pos: number) { this.message = message; this.pos = pos } }

export function lineColumn(text: string, pos: number): { line: number; column: number } {
  let line = 1
  let col = 1
  for (let i = 0; i < pos && i < text.length; i++) {
    if (text[i] === '\n') { line++; col = 1 } else col++
  }
  return { line, column: col }
}

export function isJsonObject(v: unknown): v is JsonObject {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

const NUMBER_RE = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y
const ESCAPES: Record<string, string> = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' }

export function parseJson(text: string): JsonParseResult {
  const problems: JsonProblem[] = []
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0

  const ws = () => {
    while (i < text.length) {
      const c = text[i]
      if (c === ' ' || c === '\t' || c === '\n' || c === '\r') i++
      else break
    }
  }
  const describe = (pos: number) => (pos >= text.length ? 'end of file' : `'${text[pos]}'`)

  const str = (): string => {
    const start = i
    i++ // opening quote
    let out = ''
    for (;;) {
      if (i >= text.length) throw new Fail('unterminated string', start)
      const c = text[i]
      if (c === '"') { i++; return out }
      if (c === '\\') {
        const e = text[i + 1]
        if (e === 'u') {
          const hex = text.slice(i + 2, i + 6)
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) throw new Fail('invalid \\u escape', i)
          out += String.fromCharCode(parseInt(hex, 16))
          i += 6
        } else if (e !== undefined && ESCAPES[e] !== undefined) {
          out += ESCAPES[e]
          i += 2
        } else throw new Fail('invalid escape in string', i)
        continue
      }
      if (c.charCodeAt(0) < 0x20) throw new Fail('control character in string', i)
      out += c
      i++
    }
  }

  const value = (): JsonValue => {
    ws()
    const c = text[i]
    if (c === '{') {
      i++
      const obj: JsonObject = {}
      const seen = new Set<string>()
      ws()
      if (text[i] === '}') { i++; return obj }
      for (;;) {
        ws()
        if (text[i] !== '"') throw new Fail(`expected a key in quotes, found ${describe(i)}`, i)
        const keyPos = i
        const key = str()
        ws()
        if (text[i] !== ':') throw new Fail(`expected ':' after key, found ${describe(i)}`, i)
        i++
        const v = value()
        if (seen.has(key)) {
          problems.push({ code: 'json.duplicate_key', message: `duplicate key "${key}"`, ...lineColumn(text, keyPos) })
        }
        seen.add(key)
        Object.defineProperty(obj, key, { value: v, enumerable: true, writable: true, configurable: true })
        ws()
        if (text[i] === ',') { i++; continue }
        if (text[i] === '}') { i++; return obj }
        throw new Fail(`expected ',' or '}', found ${describe(i)}`, i)
      }
    }
    if (c === '[') {
      i++
      const arr: JsonValue[] = []
      ws()
      if (text[i] === ']') { i++; return arr }
      for (;;) {
        arr.push(value())
        ws()
        if (text[i] === ',') { i++; continue }
        if (text[i] === ']') { i++; return arr }
        throw new Fail(`expected ',' or ']', found ${describe(i)}`, i)
      }
    }
    if (c === '"') return str()
    if (text.startsWith('true', i)) { i += 4; return true }
    if (text.startsWith('false', i)) { i += 5; return false }
    if (text.startsWith('null', i)) { i += 4; return null }
    NUMBER_RE.lastIndex = i
    const m = NUMBER_RE.exec(text)
    if (m) { i += m[0].length; return Number(m[0]) }
    throw new Fail(`unexpected ${describe(i)}`, i)
  }

  try {
    const v = value()
    ws()
    if (i < text.length) throw new Fail(`unexpected ${describe(i)} after the value`, i)
    return { value: v, problems }
  } catch (e) {
    if (!(e instanceof Fail)) throw e
    return { value: undefined, problems: [{ code: 'json.syntax', message: e.message, ...lineColumn(text, e.pos) }] }
  }
}
