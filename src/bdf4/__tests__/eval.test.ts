/*
 * eval.test.ts — expression evaluation and text rendering at run time.
 */

import { describe, expect, it } from 'vitest'
import { EvalFailure, evaluate, type EvalEnv } from '../eval'
import { compileText, englishPlural, renderText, type PluralRule } from '../render'
import type { Resolution } from '../scope'
import { float, formatValue, int, str, type Value } from '../value'
import { c, end, testProgram } from './helpers'

const program = testProgram({
  schema: {
    variables: { i: { type: 'int', default: 0 }, f: { type: 'float', default: 0 }, s: { type: 'string', default: '' }, r: { type: 'Rep', default: 'low' }, m: { type: 'Mood', default: 'calm' } },
    types: { Thing: { fields: { size: 'int' } } },
  },
  cast: { rock: { type: 'Thing', fields: { size: 3 } } },
  convs: { main: { nodes: [end('e')] } },
})
const conv = program.conversation(c('main'))!

function env(vals: Record<string, Value>, draws: number[] = []): EvalEnv {
  return {
    read: (r: Resolution) => {
      if (r.k === 'variable' && vals[r.name]) return vals[r.name]
      if (r.k === 'actor') return { t: 'ref', v: r.actor === 'pc' ? 'hero' : r.actor }
      throw new EvalFailure('eval.unresolved', 'not in this test')
    },
    call: () => { throw new EvalFailure('eval.unresolved', 'no functions') },
    random: () => draws.shift() ?? 0.5,
    count: () => 0,
    enumMembers: name => program.schema.enums.get(name)?.decl.members,
  }
}
const ev = (src: string, vals: Record<string, Value> = {}, draws?: number[]) => evaluate(program.expr(conv, src), env(vals, draws))
const shown = (src: string, vals: Record<string, Value> = {}) => { const v = ev(src, vals); return `${v.t}:${formatValue(v)}` }
const failure = (src: string) => { try { ev(src); return 'ok' } catch (e) { return (e as EvalFailure).code } }

describe('evaluation', () => {
  it('keeps int and float apart: int / int truncates toward zero, % takes the dividend\'s sign', () => {
    expect(shown('7 / 2')).toBe('int:3')
    expect(shown('-7 / 2')).toBe('int:-3')
    expect(shown('-7 % 2')).toBe('int:-1')
    expect(shown('7 / 2.0')).toBe('float:3.5')
    expect(shown('1 + 2.5')).toBe('float:3.5')
    expect(shown('f / 2', { f: float(3) })).toBe('float:1.5')
    expect(shown('i * 2', { i: int(-4) })).toBe('int:-8')
    expect(shown('-(0 * 1)')).toBe('int:0')
  })

  it('concatenates strings and compares numbers across int and float', () => {
    expect(shown("s + '!'", { s: str('hey') })).toBe('string:hey!')
    expect(shown('1 == 1.0')).toBe('bool:true')
    expect(shown("'a' != 'b'")).toBe('bool:true')
  })

  it('orders members of an ordered enum by declaration index', () => {
    expect(shown('Rep.low < Rep.high')).toBe('bool:true')
    expect(shown('r >= Rep.mid', { r: { t: 'enum', e: 'Rep', v: 'high' } })).toBe('bool:true')
    expect(shown('m == Mood.calm', { m: { t: 'enum', e: 'Mood', v: 'calm' } })).toBe('bool:true')
  })

  it('short-circuits and, or and ?:', () => {
    expect(shown('false and 1 / 0 > 0')).toBe('bool:false')
    expect(shown('true or 1 / 0 > 0')).toBe('bool:true')
    expect(shown('true ? 1 : 1 / 0')).toBe('int:1')
  })

  it('draws for random: one value each', () => {
    expect(shown('random()')).toBe('float:0.5')
    expect(formatValue(ev('random(1, 3)', {}, [0.99]))).toBe('3')
    expect(formatValue(ev('random(1, 3)', {}, [0]))).toBe('1')
  })

  it('fails the whole expression on a runtime failure', () => {
    expect(failure('1 / 0')).toBe('eval.division_by_zero')
    expect(failure('1.5 % 0')).toBe('eval.division_by_zero')
    expect(failure('random(3, 1)')).toBe('eval.bad_range')
    expect(failure('nobody.rep')).toBe('eval.unresolved')
  })
})

describe('text rendering', () => {
  const render = (src: string, vals: Record<string, Value>, plural: PluralRule = englishPlural) => {
    const errors: string[] = []
    const out = renderText(compileText(src, conv.scope), {
      env: env(vals), report: code => errors.push(code), plural, schema: program.schema, cast: program.cast,
    })
    return errors.length ? `${out} [${errors.join(',')}]` : out
  }

  it('substitutes values without decimal noise and actors by name', () => {
    expect(render('{i} {f} {s}', { i: int(20), f: float(2.5), s: str('x') })).toBe('20 2.5 x')
    expect(render('{f}', { f: float(20) })).toBe('20')
    expect(render('{pc} {rock}', {})).toBe('Hero rock')
  })

  it('plural: exact keys first, then the rule, then other; # is the innermost number', () => {
    const t = '{i, plural, =0 {none} one {# coin} other {# coins}}'
    expect([0, 1, 2].map(n => render(t, { i: int(n) }))).toEqual(['none', '1 coin', '2 coins'])
    expect(render('{f, plural, one {# thing} other {# things}}', { f: float(1.5) })).toBe('1.5 things')
    expect(render('{i, plural, other {# and {f, plural, one {# one} other {# many}}}}', { i: int(3), f: float(1) })).toBe('3 and 1 one')
  })

  it('takes a plural rule per locale', () => {
    const few: PluralRule = n => (n === 1 ? 'one' : n >= 2 && n <= 4 ? 'few' : 'other')
    const t = '{i, plural, one {# kamień} few {# kamienie} other {# kamieni}}'
    expect([1, 3, 7].map(n => render(t, { i: int(n) }, few))).toEqual(['1 kamień', '3 kamienie', '7 kamieni'])
  })

  it('select: enum member or string key, else other; a failed placeholder renders empty', () => {
    expect(render('{m, select, calm {Easy.} other {Hm.}}', { m: { t: 'enum', e: 'Mood', v: 'calm' } })).toBe('Easy.')
    expect(render('{s, select, yes {Y} other {N}}', { s: str('no') })).toBe('N')
    expect(render('[{i}]', {})).toBe('[] [eval.unresolved]')
  })
})
