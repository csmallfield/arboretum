/*
 * expr.test.ts — the expression parser and the strict type checker.
 */

import { describe, expect, it } from 'vitest'
import type { DiagnosticCode } from '../diagnostics'
import { parseExpr, type Expr } from '../expr'
import { T, type Declared, type Scope, type Ty } from '../scope'
import { checkExpr } from '../typecheck'
import type { EntityDecl, EntityTypeDecl, CheckModelDecl, CommandDecl, EnumDecl, FunctionDecl, VariableDecl } from '../types'

const d = <X>(decl: X): Declared<X> => ({ decl, file: 'schema/test.schema.json', path: '' })
const map = <X>(o: Record<string, X>) => new Map(Object.entries(o).map(([k, v]) => [k, d(v)]))

function scope(over: Partial<Scope> = {}): Scope {
  return {
    schema: {
      enums: map<EnumDecl>({ Rep: { members: ['low', 'mid', 'high'], ordered: true }, Mood: { members: ['calm', 'cross'] } }),
      variables: map<VariableDecl>({
        'flag.met': { type: 'bool' }, coins: { type: 'int', owner: 'game', access: 'read_write' },
        ratio: { type: 'float' }, label: { type: 'string' }, mood: { type: 'Mood' }, 'quest.stage': { type: 'Rep' },
      }),
      functions: map<FunctionDecl>({ has_item: { args: [{ name: 'item', type: 'ref:Item' }], returns: 'bool' }, dist: { args: [{ name: 'to', type: 'ref:Person' }, { name: 'scale', type: 'float' }], returns: 'float' } }),
      commands: map<CommandDecl>({}),
      checkModels: map<CheckModelDecl>({}),
      tags: new Map(),
      rules: new Map(),
      types: map<EntityTypeDecl>({
        Person: { speaks: true, fields: { name: 'string' }, variables: { rep: { type: 'Rep' } } },
        Item: { fields: { name: 'string' } },
      }),
    },
    entities: {
      entries: map<EntityDecl>({ hero: { type: 'Person', player: true }, ann: { type: 'Person' }, key: { type: 'Item' } }),
      player: 'hero',
    },
    roles: new Map([['merchant', 'Person']]),
    params: new Map<string, Ty>([['discount', T.int]]),
    partner: 'Person',
    result: false,
    hasUid: u => u === 'l_9b4t6y1r8e' || u === 'n_3f8w0p5d2a',
    ...over,
  }
}

const typeOf = (src: string, s = scope()) => {
  const r = checkExpr(src, s)
  expect(r.diagnostics, src).toEqual([])
  return r.type.k === 'enum' ? `enum:${r.type.name}` : r.type.k === 'ref' ? `ref:${r.type.entityType}` : r.type.k
}
const codes = (src: string, s = scope()): DiagnosticCode[] => checkExpr(src, s).diagnostics.map(x => x.code)

describe('parser', () => {
  const shape = (e: Expr): string => {
    switch (e.k) {
      case 'number': case 'bool': return String(e.value)
      case 'string': return `'${e.value}'`
      case 'name': return e.name
      case 'call': return `${e.callee}(${e.args.map(shape).join(', ')})`
      case 'unary': return `(${e.op} ${shape(e.operand)})`
      case 'binary': return `(${shape(e.left)} ${e.op} ${shape(e.right)})`
      case 'cond': return `(${shape(e.test)} ? ${shape(e.then)} : ${shape(e.else)})`
    }
  }
  const p = (src: string) => { const r = parseExpr(src); if (!r.ok) throw new Error(r.error.message); return shape(r.expr) }

  it('follows the precedence of §9.1', () => {
    expect(p('1 + 2 * 3')).toBe('(1 + (2 * 3))')
    expect(p('a or b and c')).toBe('(a or (b and c))')
    expect(p('not a == b')).toBe('(not (a == b))')
    expect(p('a ? b : c ? d : e')).toBe('(a ? b : (c ? d : e))')
    expect(p('-x * 2')).toBe('((neg x) * 2)')
    expect(p('x - 1 >= y and not z')).toBe('(((x - 1) >= y) and (not z))')
  })

  it('reads dotted names, calls, uids and quoted strings', () => {
    expect(p('quest.ledger.stage >= Stage.active')).toBe('(quest.ledger.stage >= Stage.active)')
    expect(p('seen(l_9b4t6y1r8e)')).toBe('seen(l_9b4t6y1r8e)')
    expect(p("label == 'don\\'t'")).toBe("(label == 'don't')")
    expect(p('random()')).toBe('random()')
  })

  it('keeps source spans', () => {
    const r = parseExpr('flag.met and coins > 3')
    if (!r.ok) throw new Error()
    expect(r.expr.span).toEqual({ start: 0, end: 22 })
    if (r.expr.k !== 'binary') throw new Error()
    expect(r.expr.right.span).toEqual({ start: 13, end: 22 })
  })

  it('reports assignments and 0.3 spellings', () => {
    const err = (src: string) => { const r = parseExpr(src); return r.ok ? null : r.error.code }
    expect(err('x = 1')).toBe('expr.assignment')
    expect(err('x += 1')).toBe('expr.assignment')
    expect(err('a && b')).toBe('expr.syntax')
    expect(err('a || b')).toBe('expr.syntax')
    expect(err('!a')).toBe('expr.syntax')
    expect(err('"text"')).toBe('expr.syntax')
    expect(err('a < b < c')).toBe('expr.syntax')
    expect(err('1.')).toBe('expr.syntax')
    expect(err('(a')).toBe('expr.syntax')
    expect(err('')).toBe('expr.syntax')
  })
})

describe('type checker', () => {
  it('types literals, variables, enums and arithmetic', () => {
    expect(typeOf('1')).toBe('int')
    expect(typeOf('1.5')).toBe('float')
    expect(typeOf('coins + 1')).toBe('int')
    expect(typeOf('coins + ratio')).toBe('float')
    expect(typeOf('coins / 2')).toBe('int')
    expect(typeOf("label + '!'")).toBe('string')
    expect(typeOf('Rep.high')).toBe('enum:Rep')
    expect(typeOf('flag.met ? 1 : 2.5')).toBe('float')
  })

  it('resolves entities, per-entity variables, fields, params and result', () => {
    expect(typeOf('ann')).toBe('ref:Person')
    expect(typeOf('ann.rep >= Rep.mid')).toBe('bool')
    expect(typeOf('pc.name')).toBe('string')
    expect(typeOf('merchant.rep')).toBe('enum:Rep')
    expect(typeOf('partner.name')).toBe('string')
    expect(typeOf('discount * 2')).toBe('int')
    expect(codes('result')).toEqual(['name.unknown'])
    expect(typeOf('result', scope({ result: true }))).toBe('string')
    expect(codes('partner.name', scope({ partner: null }))).toEqual(['name.unknown'])
    // `speaker` is not reserved: in an expression it is simply an unknown name
    expect(codes('speaker.name')).toEqual(['name.unknown'])
    expect(codes('speaker')).toEqual(['name.unknown'])
  })

  it('is strict: no bare words, no coercion', () => {
    expect(codes('friend')).toEqual(['name.unknown'])
    expect(codes('mood == calm')).toEqual(['name.unknown'])
    expect(codes('mood == Mood.happy')).toEqual(['enum.unknown_member'])
    expect(codes("coins == '3'")).toEqual(['type.mismatch'])
    expect(codes('flag.met + 1')).toEqual(['type.mismatch'])
    expect(codes("label + 1")).toEqual(['type.mismatch'])
    expect(codes('not coins')).toEqual(['type.mismatch'])
    expect(codes('coins and flag.met')).toEqual(['type.mismatch'])
    expect(codes("flag.met ? 1 : 'x'")).toEqual(['type.mismatch'])
    expect(codes('mood == Rep.low')).toEqual(['type.mismatch'])
    expect(codes('ann == key')).toEqual(['type.mismatch'])
    expect(typeOf('ann == merchant')).toBe('bool')
  })

  it('orders only numbers and ordered enums', () => {
    expect(typeOf('quest.stage < Rep.high')).toBe('bool')
    expect(codes('mood < Mood.cross')).toEqual(['type.unordered_compare'])
    expect(codes("label < 'b'")).toEqual(['type.unordered_compare'])
    expect(codes('flag.met > false')).toEqual(['type.unordered_compare'])
  })

  it('checks builtins and declared functions', () => {
    expect(typeOf('seen(l_9b4t6y1r8e)')).toBe('bool')
    expect(typeOf('count(n_3f8w0p5d2a)')).toBe('int')
    expect(typeOf('random()')).toBe('float')
    expect(typeOf('random(1, 6)')).toBe('int')
    expect(codes('seen(l_0000000000)')).toEqual(['ref.unknown_uid'])
    expect(codes('seen(flag.met)')).toEqual(['type.mismatch'])
    expect(codes('random(1)')).toEqual(['type.arity'])
    expect(codes('random(1.5, 2)')).toEqual(['type.mismatch'])
    expect(typeOf('has_item(key)')).toBe('bool')
    expect(typeOf('dist(merchant, 2)')).toBe('float')
    expect(typeOf('dist(partner, 1.5)')).toBe('float')
    expect(codes('has_item(ann)')).toEqual(['type.mismatch'])
    expect(codes('has_item()')).toEqual(['type.arity'])
    expect(codes('nope(1)')).toEqual(['ref.unknown_function'])
  })

  it('reports one problem per broken sub-expression', () => {
    expect(codes('(unknown_a + 1) > 2 and flag.met')).toEqual(['name.unknown'])
  })

  it('records name resolutions for a later evaluator', () => {
    const r = checkExpr('ann.rep >= Rep.mid', scope())
    expect([...r.names.values()].map(x => x.k)).toEqual(['entity_variable', 'enum_member'])
  })
})
