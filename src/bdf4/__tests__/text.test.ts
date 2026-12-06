/*
 * text.test.ts — line text: literals, {expression}, ICU plural/select, escapes.
 */

import { describe, expect, it } from 'vitest'
import { T, type Declared, type Scope } from '../scope'
import { checkText, parseText, type TextPart } from '../text'
import type { EntityDecl, EntityTypeDecl, EnumDecl, FunctionDecl, VariableDecl } from '../types'

const d = <X>(decl: X): Declared<X> => ({ decl, file: 'x', path: '' })
const map = <X>(o: Record<string, X>) => new Map(Object.entries(o).map(([k, v]) => [k, d(v)]))
const scope: Scope = {
  schema: {
    enums: map<EnumDecl>({ Weather: { members: ['clear', 'rain'] } }),
    variables: map<VariableDecl>({ coins: { type: 'int' }, weather: { type: 'Weather' }, flag: { type: 'bool' }, word: { type: 'string' } }),
    functions: map<FunctionDecl>({ larger: { args: [{ name: 'a', type: 'int' }, { name: 'b', type: 'int' }], returns: 'int' } }), commands: new Map(), checkModels: new Map(), tags: new Map(), rules: new Map(),
    types: map<EntityTypeDecl>({ Person: { speaks: true, fields: { name: 'string' } } }),
  },
  entities: { entries: map<EntityDecl>({ hero: { type: 'Person', player: true } }), player: 'hero' },
  roles: new Map(), params: new Map([['n', T.float]]), partner: null, result: false,
}

const flat = (parts: TextPart[]): string => parts.map(p => {
  switch (p.k) {
    case 'literal': return p.text
    case 'value': return `<${p.src.trim()}>`
    case 'number': return '#'
    default: return `<${p.src.trim()} ${p.k}: ${p.cases.map(c => `${c.key}=${flat(c.parts)}`).join(' | ')}>`
  }
}).join('')

const ok = (src: string) => {
  const r = checkText(src, scope)
  expect(r.diagnostics, src).toEqual([])
  return flat(r.parts)
}
const codes = (src: string) => checkText(src, scope).diagnostics.map(x => x.code)

describe('text', () => {
  it('splits literals and substitutions', () => {
    expect(ok('Plain prose, with apostrophes: don\'t.')).toBe('Plain prose, with apostrophes: don\'t.')
    expect(ok('Hello, {pc.name}. You have {coins}.')).toBe('Hello, <pc.name>. You have <coins>.')
    expect(ok('{ coins }')).toBe('<coins>')
  })

  it('takes a full expression, split from its form at the first comma outside parentheses and strings', () => {
    expect(ok('{coins * 2 - 1} coins')).toBe('<coins * 2 - 1> coins')
    expect(ok('{coins * 2, plural, one {# cap} other {# caps}}')).toBe('<coins * 2 plural: one=# cap | other=# caps>')
    expect(ok('{larger(coins, 2), plural, one {#} other {#s}}')).toBe('<larger(coins, 2) plural: one=# | other=#s>')
    expect(ok("{word + ', and }', select, other {y}}")).toBe("<word + ', and }' select: other=y>")
    expect(ok("{flag ? 'yes' : 'no'}")).toBe("<flag ? 'yes' : 'no'>")
  })

  it('parses plural with exact keys and #, and select', () => {
    expect(ok('{coins, plural, =0 {none} one {# coin} other {# coins}}')).toBe('<coins plural: =0=none | one=# coin | other=# coins>')
    expect(ok('{n, plural, other {# left}}')).toBe('<n plural: other=# left>')
    expect(ok('{weather, select, rain {Wet.} other {Dry.}}')).toBe('<weather select: rain=Wet. | other=Dry.>')
    expect(ok('{word, select, yes {Y} other {N}}')).toBe('<word select: yes=Y | other=N>')
  })

  it('nests forms and keeps # outside a plural literal', () => {
    expect(ok('#1 {weather, select, rain {{coins, plural, one {# drop} other {# drops}}} other {dry}}'))
      .toBe('#1 <weather select: rain=<coins plural: one=# drop | other=# drops> | other=dry>')
  })

  it('uses backslash escapes', () => {
    expect(ok('a \\{literal\\} brace and \\\\ and \\x')).toBe('a {literal} brace and \\ and \\x')
    expect(ok('{coins, plural, other {\\# is #}}')).toBe('<coins plural: other=# is #>')
  })

  it('reports syntax problems', () => {
    expect(codes('Hello {pc.name')).toEqual(['text.unbalanced'])
    expect(codes('Hello pc.name}')).toEqual(['text.unbalanced'])
    expect(codes('{coins, plural, one {x}')).toEqual(['text.unbalanced'])
    expect(codes('{}')).toEqual(['text.syntax'])
    expect(codes('{coins, number}')).toEqual(['text.syntax'])
    expect(codes('{coins, plural, several {x} other {y}}')).toEqual(['text.syntax'])
    expect(codes('{coins, plural, one {x} one {y} other {z}}')).toEqual(['text.syntax'])
    expect(codes('{coins, plural, one {x}}')).toEqual(['text.missing_other'])
    expect(parseText('{coins, plural, one x}').diagnostics.map(x => x.code)).toEqual(['text.syntax'])
  })

  it('reports name and type problems', () => {
    expect(codes('{nobody}')).toEqual(['name.unknown'])
    expect(codes('{flag, plural, other {x}}')).toEqual(['text.plural_not_numeric'])
    expect(codes('{coins, select, other {x}}')).toEqual(['text.select_bad_type'])
    expect(codes('{weather, select, snow {x} other {y}}')).toEqual(['text.unknown_select_key'])
    expect(codes('{flag}')).toEqual([])
    expect(codes('{coins + word}')).toEqual(['type.mismatch'])
    expect(codes('{coins +}')).toEqual(['expr.syntax'])
    expect(codes('{coins = 1}')).toEqual(['expr.assignment'])
    expect(codes('{coins / 2, plural, other {x}}')).toEqual([])
    expect(codes("{coins > 1 ? 'many' : 'one', select, many {x} other {y}}")).toEqual([])
  })

  it('gives spans inside the text', () => {
    const r = checkText('Hi {nobody}!', scope)
    expect(r.diagnostics[0].span).toEqual({ start: 4, end: 10 })
    expect(checkText('Hi {coins + nobody}!', scope).diagnostics[0].span).toEqual({ start: 12, end: 18 })
    expect(checkText('Hi {coins +}!', scope).diagnostics[0].span).toEqual({ start: 11, end: 12 })
  })
})
