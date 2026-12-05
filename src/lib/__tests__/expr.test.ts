import { describe, it, expect } from 'vitest'
import {
  parseExpression, parseEffect, parseTemplate, evaluate, execute, renderTemplate,
  tryParseExpression, tryParseEffect, collectRefs, templateErrors, type EvalEnv, type Value,
} from '@/lib/expr'
import { validate } from '@/lib/validate'
import { demoModel, exampleModel } from './fixtures'

function env(vars: Record<string, Value>, enums: Record<string, string[]> = {}): EvalEnv & { vars: Record<string, Value> } {
  return {
    vars,
    get: n => vars[n],
    call: (name, args) => {
      if (name === 'has_item') return args[0] === 'guild_seal'
      if (name === 'two') return 2
      throw new Error(`unknown function ${name}`)
    },
    enumMembers: n => enums[n],
  }
}
const ev = (src: string, vars: Record<string, Value> = {}, enums = {}) => evaluate(parseExpression(src), env(vars, enums))

describe('expressions', () => {
  it('arithmetic and precedence', () => {
    expect(ev('1 + 2 * 3')).toBe(7)
    expect(ev('(1 + 2) * 3')).toBe(9)
    expect(ev('-2 + 5')).toBe(3)
    expect(ev('7 % 4')).toBe(3)
    expect(ev('10 / 4')).toBe(2.5)
  })
  it('logic: words and symbols', () => {
    expect(ev('true and not false')).toBe(true)
    expect(ev('true && !false')).toBe(true)
    expect(ev('false or 0 or 3')).toBe(3)
    expect(ev('not a.b', { 'a.b': false })).toBe(true)
  })
  it('comparison binds tighter than not/and/or', () => {
    expect(ev('not x == 1', { x: 2 })).toBe(true)
    expect(ev('x >= 3 and y < 2', { x: 3, y: 1 })).toBe(true)
  })
  it('ternary, including nested', () => {
    expect(ev('mod.drunk ? -2 : 0', { 'mod.drunk': true })).toBe(-2)
    expect(ev('12 + (mod.drunk ? 2 : 0)', { 'mod.drunk': false })).toBe(12)
    expect(ev('a ? 1 : b ? 2 : 3', { a: false, b: true })).toBe(2)
  })
  it('strings and concatenation', () => {
    expect(ev("'a' + 'b'")).toBe('ab')
    expect(ev('"it\'s"')).toBe("it's")
    expect(ev("'n=' + 3")).toBe('n=3')
  })
  it('function calls', () => {
    expect(ev("flag.met and has_item('guild_seal')", { 'flag.met': true })).toBe(true)
    expect(ev('two() + two()')).toBe(4)
  })
  it('ordered enum comparison follows member order', () => {
    const enums = { 'faction.guild': ['Exiled', 'Hostile', 'Neutral', 'Accepted', 'Honored'] }
    expect(ev("faction.guild >= 'Accepted'", { 'faction.guild': 'Honored' }, enums)).toBe(true)
    expect(ev("faction.guild >= 'Accepted'", { 'faction.guild': 'Neutral' }, enums)).toBe(false)
    expect(ev("'Hostile' < faction.guild", { 'faction.guild': 'Neutral' }, enums)).toBe(true)
  })
  it('bare unknown word reads as its own name', () => {
    expect(ev('mood == aggressive', { mood: 'aggressive' })).toBe(true)
    expect(ev('mood == aggressive', { mood: 'calm' })).toBe(false)
  })
  it('loose equality across bool/number text', () => {
    expect(ev('flag == true', { flag: true })).toBe(true)
    expect(ev("n == '3'", { n: 3 })).toBe(true)
  })
  it('reports syntax errors with a position', () => {
    for (const bad of ['a ==', '(a', 'a b', "'open", 'a = 1', 'a ? 1', '1 +* 2', 'f(1,']) {
      const r = tryParseExpression(bad)
      expect(r.ok, bad).toBe(false)
      if (!r.ok) expect(typeof r.error.pos).toBe('number')
    }
  })
  it('runtime errors are ExprErrors, not crashes', () => {
    expect(() => ev('1 / 0')).toThrow(/division by zero/)
    expect(() => ev("'x' * 2")).toThrow(/needs a number/)
  })
  it('collects refs with comparison partner', () => {
    expect(collectRefs(parseExpression('a.b == c and d'))).toMatchObject([
      { name: 'a.b', comparedWith: 'c' }, { name: 'c', comparedWith: 'a.b' }, { name: 'd' },
    ])
  })
})

describe('effects', () => {
  const run = (src: string, vars: Record<string, Value>) => {
    const e = env(vars)
    for (const st of parseEffect(src)) execute(st, e, (n, v) => { e.vars[n] = v })
    return e.vars
  }
  it('assignment forms', () => {
    expect(run('flag.x = true', {})).toEqual({ 'flag.x': true })
    expect(run('set flag.x = true', {})).toEqual({ 'flag.x': true })
    expect(run('gold -= 30', { gold: 100 })).toEqual({ gold: 70 })
    expect(run('gold += 5; gold *= 2', { gold: 1 })).toEqual({ gold: 12 })
    expect(run('a = 1\nb = a + 1\n', {})).toEqual({ a: 1, b: 2 })
    expect(run('f = not f', { f: false })).toEqual({ f: true })
    expect(run("s = 'x' + s", { s: 'y' })).toEqual({ s: 'xy' })
  })
  it('tolerates blank lines and trailing separators', () => {
    expect(parseEffect('\n\na = 1;\n;\n')).toHaveLength(1)
    expect(parseEffect('')).toEqual([])
  })
  it('rejects two statements on one line without a separator', () => {
    expect(tryParseEffect('a = 1 b = 2').ok).toBe(false)
  })
})

describe('text templates', () => {
  const r = (text: string, vars: Record<string, Value>) => renderTemplate(parseTemplate(text), env(vars))
  it('plain text passes through', () => {
    expect(r("Don't think we've met: really.", {})).toBe("Don't think we've met: really.")
  })
  it('value and alternative forms', () => {
    expect(r('Hi {pc.Title}.', { 'pc.Title': 'Magus' })).toBe('Hi Magus.')
    expect(r('{flag.met: Back again. | Welcome!}', { 'flag.met': true })).toBe('Back again.')
    expect(r('{flag.met: Back again. | Welcome!}', { 'flag.met': false })).toBe('Welcome!')
    expect(r('{flag.met: Hello again.}', { 'flag.met': false })).toBe('')
  })
  it('nested parts (the example project greeting)', () => {
    const t = '{flag.has_met_borin: Back again, {pc.Title} {pc.LastName}. | You must be {pc.Title} {pc.LastName}.}'
    expect(r(t, { 'flag.has_met_borin': false, 'pc.Title': 'Magus', 'pc.LastName': 'Vey' })).toBe('You must be Magus Vey.')
  })
  it('ternary inside a value part is not mistaken for an alternative', () => {
    expect(r("{n > 1 ? 'coins' : 'coin'}", { n: 2 })).toBe('coins')
  })
  it('unbalanced and escaped braces are literal; broken parts are reported', () => {
    expect(r('a { b', {})).toBe('a { b')
    expect(r('a \\{b\\}', {})).toBe('a {b}')
    expect(templateErrors(parseTemplate('x {a ==} y'))).toHaveLength(1)
  })
})

describe('validator on the parser', () => {
  it('flags syntax errors, unknown names, unknown functions and bad assignments', () => {
    const m = exampleModel()
    const [k1, k2, k3, k4] = Object.keys(m.entries)
    m.entries[k1].condition = 'flag.has_met_borin and'
    m.entries[k2].condition = 'nope.missing == 1'
    m.entries[k3].condition = 'frobnicate(1)'
    m.entries[k4].effect = 'social.diplomatic_effective = 3; ghost.var = 1'
    const msgs = validate(m).map(p => p.message).join('\n')
    expect(msgs).toMatch(/syntax error/)
    expect(msgs).toMatch(/unknown variable 'nope.missing'/)
    expect(msgs).toMatch(/unknown function 'frobnicate\(\)'/)
    expect(msgs).toMatch(/assigns to computed variable 'social.diplomatic_effective'/)
    expect(msgs).toMatch(/assigns to unknown variable 'ghost.var'/)
  })
  it('accepts a bare enum member next to its enum, warns otherwise', () => {
    const m = demoModel()
    const bare = () => validate(m).filter(p => p.message.includes('will be read as the text'))
    expect(bare().length).toBeGreaterThan(0)          // temprament is typed bool in the demo
    m.variables['temprament'].type = 'enum'
    m.variables['temprament'].members = ['cooperative', 'aggressive', 'evasive']
    m.variables['temprament'].default = 'cooperative'
    expect(bare()).toEqual([])
  })
  it('reports a speakerless line', () => {
    expect(validate(demoModel()).some(p => p.message.endsWith('has no speaker assigned'))).toBe(true)
  })
})
