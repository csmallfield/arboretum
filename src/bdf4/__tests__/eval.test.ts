/*
 * eval.test.ts — evaluating the compiled form (compile.ts → eval.ts) and
 * rendering compiled text at run time.
 */

import { describe, expect, it } from 'vitest'
import type { CExpr } from '../compiled'
import { compileExpression, compileText, type CompileEnv } from '../compile'
import { EvalFailure, evaluate, type EvalEnv } from '../eval'
import { memoryFs } from '../fs'
import { loadProject } from '../load'
import { conversationScopes } from '../model'
import { englishPlural, renderText, type PluralRule } from '../render'
import { float, formatFloat, formatInt, formatValue, fromJson, int, str, type Value } from '../value'
import { end, testFiles, testProgram, type TestProject } from './helpers'

const P: TestProject = {
  schema: {
    variables: { i: { type: 'int', default: 0 }, f: { type: 'float', default: 0 }, s: { type: 'string', default: '' }, r: { type: 'Rep', default: 'low' }, m: { type: 'Mood', default: 'calm' } },
    types: { Thing: { fields: { size: 'int' } } },
  },
  entities: { rock: { type: 'Thing', fields: { size: 3 } } },
  convs: { main: { nodes: [end('e')] } },
}
const program = testProgram(P)
const project = loadProject(memoryFs(testFiles(P)))
const cenv: CompileEnv = { scope: conversationScopes(project, project.conversations[0].file).base, memoryOf: () => 'global', debug: false }
const compile = (src: string): CExpr => compileExpression(src, cenv)

function env(vals: Record<string, Value>, draws: number[] = []): EvalEnv {
  const none = (): never => { throw new EvalFailure('eval.unresolved', 'not in this test') }
  return {
    entity: a => (a.k === 'pc' ? 'hero' : a.k === 'entity' ? a.id : none()),
    variable: name => vals[name] ?? none(),
    entityVariable: none, field: none, param: none, result: none, local: none, call: none, rule: none,
    random: () => draws.shift() ?? 0.5,
    count: () => 0,
    enumIndex: (e, m) => program.enumIndex(e, m),
  }
}
const ev = (src: string, vals: Record<string, Value> = {}, draws?: number[]) => evaluate(compile(src), env(vals, draws))
const shown = (src: string, vals: Record<string, Value> = {}) => { const v = ev(src, vals); return `${v.t}:${formatValue(v)}` }
const failure = (src: string, vals: Record<string, Value> = {}) => { try { ev(src, vals); return 'ok' } catch (e) { return (e as EvalFailure).code } }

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

  it('takes the operator\'s behaviour from the static types baked in at build, never from the values', () => {
    // a float variable that happens to hold a whole number still divides as float
    expect(shown('f / 2', { f: int(3) })).toBe('float:1.5')
    // ?: of int and float is float, so the division is float even when the int branch is taken
    expect(shown('(true ? 1 : 2.5) / 2')).toBe('float:0.5')
    expect(compile('(true ? 1 : 2.5) / 2')).toMatchObject({ k: 'div', type: 'float' })
    expect(compile('7 / 2')).toMatchObject({ k: 'div', type: 'int' })
    expect(compile("s + '!'")).toMatchObject({ k: 'concat' })
    expect(compile('r >= Rep.mid')).toEqual({ k: 'ge', type: 'enum', a: { k: 'var', name: 'r' }, b: { k: 'enum', enum: 'Rep', member: 'mid', index: 1 } })
    expect(compile('coins + rock.size')).toEqual({ k: 'add', type: 'int', a: { k: 'game', name: 'coins' }, b: { k: 'field', of: { k: 'entity', id: 'rock' }, name: 'size' } })
    // an int operation on a value that is not an int (a stale pack) fails instead of guessing
    expect(() => ev('i * 2', { i: float(1.5) })).toThrow(EvalFailure)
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
    expect(failure('pc.rep')).toBe('eval.unresolved')
  })
})

/**
 * The canonical printer's shared vectors (spec §10.6). godot/tests/unit_checks.gd embeds the same
 * list (each double as its IEEE-754 bit pattern, since GDScript float literals are not always
 * correctly rounded); change both together. null: the printer refuses (a runtime failure).
 */
const FLOAT_VECTORS: [string, number, string | null][] = [
  ['0', 0, '0'], ['-0', -0, '0'], ['20', 20, '20'], ['2.5', 2.5, '2.5'], ['-7.25', -7.25, '-7.25'],
  ['0.1 + 0.2', 0.1 + 0.2, '0.3'], ['1 / 3', 1 / 3, '0.3333'], ['2 / 3', 2 / 3, '0.6667'],
  ['0.00005', 0.00005, '0.0001'], ['0.00004999', 0.00004999, '0'], ['-0.00004', -0.00004, '0'], ['-0.00005', -0.00005, '-0.0001'],
  ['1e-7', 1e-7, '0'], ['123456.789', 123456.789, '123456.789'], ['1.23456789', 1.23456789, '1.2346'], ['0.99995', 0.99995, '1'],
  ['9.99999', 9.99999, '10'], ['2.675', 2.675, '2.675'], ['1.00005', 1.00005, '1.0001'], ['0.3692706737201661', 0.3692706737201661, '0.3693'],
  ['4294967295.5', 4294967295.5, '4294967295.5'], ['1e11', 1e11, '100000000000'],
  ['900719925474.0991', 900719925474.0991, '900719925474.0992'], ['-900719925474.099', -900719925474.099, '-900719925474.099'],
  ['2^53 / 10000', 2 ** 53 / 10000, null], ['-(2^53 / 10000)', -(2 ** 53 / 10000), null], ['1e12', 1e12, null],
  ['1.7976931348623157e308', 1.7976931348623157e308, null], ['NaN', NaN, null], ['Infinity', Infinity, null], ['-Infinity', -Infinity, null],
]
const INT_VECTORS: [number, string][] = [
  [0, '0'], [-7, '-7'], [20, '20'], [4294967296, '4294967296'], [9007199254740991, '9007199254740991'], [-9007199254740991, '-9007199254740991'],
]

/**
 * The value range's shared vectors (spec §10.6): compiled expressions at the int and float
 * boundaries, evaluated with random() = 0.5. godot/tests/unit_checks.gd (INT_RANGE) embeds the
 * same list; change both together.
 */
const RANGE_VECTORS: [string, string, string][] = [
  ["int max literal", "{\"k\":\"int\",\"v\":9007199254740991}", "int:9007199254740991"],
  ["int max + 0", "{\"k\":\"add\",\"type\":\"int\",\"a\":{\"k\":\"int\",\"v\":9007199254740991},\"b\":{\"k\":\"int\",\"v\":0}}", "int:9007199254740991"],
  ["int max + 1", "{\"k\":\"add\",\"type\":\"int\",\"a\":{\"k\":\"int\",\"v\":9007199254740991},\"b\":{\"k\":\"int\",\"v\":1}}", "fail:eval.out_of_range"],
  ["int -max - 1", "{\"k\":\"sub\",\"type\":\"int\",\"a\":{\"k\":\"int\",\"v\":-9007199254740991},\"b\":{\"k\":\"int\",\"v\":1}}", "fail:eval.out_of_range"],
  ["int -max - 0", "{\"k\":\"sub\",\"type\":\"int\",\"a\":{\"k\":\"int\",\"v\":-9007199254740991},\"b\":{\"k\":\"int\",\"v\":0}}", "int:-9007199254740991"],
  ["int 2^52 * 2", "{\"k\":\"mul\",\"type\":\"int\",\"a\":{\"k\":\"int\",\"v\":4503599627370496},\"b\":{\"k\":\"int\",\"v\":2}}", "fail:eval.out_of_range"],
  ["int (2^52 - 1) * 2", "{\"k\":\"mul\",\"type\":\"int\",\"a\":{\"k\":\"int\",\"v\":4503599627370495},\"b\":{\"k\":\"int\",\"v\":2}}", "int:9007199254740990"],
  ["int 94906265 * 94906265", "{\"k\":\"mul\",\"type\":\"int\",\"a\":{\"k\":\"int\",\"v\":94906265},\"b\":{\"k\":\"int\",\"v\":94906265}}", "int:9007199136250225"],
  ["int 94906266 * 94906266", "{\"k\":\"mul\",\"type\":\"int\",\"a\":{\"k\":\"int\",\"v\":94906266},\"b\":{\"k\":\"int\",\"v\":94906266}}", "fail:eval.out_of_range"],
  ["int max * max", "{\"k\":\"mul\",\"type\":\"int\",\"a\":{\"k\":\"int\",\"v\":9007199254740991},\"b\":{\"k\":\"int\",\"v\":9007199254740991}}", "fail:eval.out_of_range"],
  ["int -max / -1", "{\"k\":\"div\",\"type\":\"int\",\"a\":{\"k\":\"int\",\"v\":-9007199254740991},\"b\":{\"k\":\"int\",\"v\":-1}}", "int:9007199254740991"],
  ["int max / 2", "{\"k\":\"div\",\"type\":\"int\",\"a\":{\"k\":\"int\",\"v\":9007199254740991},\"b\":{\"k\":\"int\",\"v\":2}}", "int:4503599627370495"],
  ["int -max % 10", "{\"k\":\"mod\",\"type\":\"int\",\"a\":{\"k\":\"int\",\"v\":-9007199254740991},\"b\":{\"k\":\"int\",\"v\":10}}", "int:-1"],
  ["neg int -max", "{\"k\":\"neg\",\"type\":\"int\",\"a\":{\"k\":\"int\",\"v\":-9007199254740991}}", "int:9007199254740991"],
  ["int literal 2^53", "{\"k\":\"int\",\"v\":9007199254740992}", "fail:eval.out_of_range"],
  ["float 1e308 * 10", "{\"k\":\"mul\",\"type\":\"float\",\"a\":{\"k\":\"float\",\"v\":1e+308},\"b\":{\"k\":\"int\",\"v\":10}}", "fail:eval.out_of_range"],
  ["float -1e308 - 1e308", "{\"k\":\"sub\",\"type\":\"float\",\"a\":{\"k\":\"float\",\"v\":-1e+308},\"b\":{\"k\":\"float\",\"v\":1e+308}}", "fail:eval.out_of_range"],
  ["float 1e308 * 1", "{\"k\":\"mul\",\"type\":\"float\",\"a\":{\"k\":\"float\",\"v\":1e+308},\"b\":{\"k\":\"int\",\"v\":1}}", "float:?"],
  ["float max int + 1.0", "{\"k\":\"add\",\"type\":\"float\",\"a\":{\"k\":\"int\",\"v\":9007199254740991},\"b\":{\"k\":\"float\",\"v\":1}}", "float:?"],
  ["random_int full range", "{\"k\":\"random_int\",\"min\":{\"k\":\"int\",\"v\":-9007199254740991},\"max\":{\"k\":\"int\",\"v\":9007199254740991}}", "fail:eval.out_of_range"],
  ["random_int span 2^53 - 1", "{\"k\":\"random_int\",\"min\":{\"k\":\"int\",\"v\":0},\"max\":{\"k\":\"int\",\"v\":9007199254740990}}", "int:4503599627370495"],
]

describe('the value range (§10.6)', () => {
  it('fails an int result outside ±(2^53 − 1) and a float result that is not finite, and nothing else', () => {
    const half = { ...env({}), random: () => 0.5 }
    for (const [label, json, want] of RANGE_VECTORS) {
      let got: string
      try { const v = evaluate(JSON.parse(json) as CExpr, half); got = `${v.t}:${formatValue(v) ?? '?'}` } catch (e) { got = `fail:${(e as EvalFailure).code}` }
      expect(got, label).toBe(want)
    }
  })

  it('refuses an out-of-range int from the host, a save or a setup', () => {
    expect(fromJson({ k: 'int' }, 9007199254740991, program.schema, program.entities)).toEqual(int(9007199254740991))
    expect(fromJson({ k: 'int' }, 9007199254740992, program.schema, program.entities)).toBeNull()
    expect(fromJson({ k: 'int' }, -9007199254740992, program.schema, program.entities)).toBeNull()
  })
})

describe('the canonical printer (§10.6)', () => {
  it('prints floats in fixed point with at most four fractional digits, half away from zero, refusing what it cannot print exactly', () => {
    for (const [label, x, want] of FLOAT_VECTORS) expect(formatFloat(x) ?? null, label).toBe(want)
  })

  it('prints ints as plain decimal integers', () => {
    for (const [n, want] of INT_VECTORS) expect(formatInt(n)).toBe(want)
  })

  it('a float the printer refuses fails its placeholder', () => {
    const errors: string[] = []
    const out = renderText(compileText('[{f}]', cenv), {
      env: env({ f: float(1e12) }), report: code => errors.push(code), plural: englishPlural, schema: program.schema, entities: program.entities,
    })
    expect([out, errors]).toEqual(['[]', ['eval.out_of_range']])
  })
})

describe('text rendering', () => {
  const render = (src: string, vals: Record<string, Value>, plural: PluralRule = englishPlural) => {
    const errors: string[] = []
    const out = renderText(compileText(src, cenv), {
      env: env(vals), report: code => errors.push(code), plural, schema: program.schema, entities: program.entities,
    })
    return errors.length ? `${out} [${errors.join(',')}]` : out
  }

  it('substitutes values without decimal noise and entities by name', () => {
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
