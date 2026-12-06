/*
 * validate.test.ts — semantic checks exercised by small mutations of the
 * Wayside project (which is otherwise clean), for rules the one-code-per-case
 * negative fixtures only touch once.
 */

import { withoutExampleLocaleInfo } from './helpers'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { formatFiles } from '../format'
import { memoryFs } from '../fs'
import { nodeFs } from '../fs-node'
import { parseJson } from '../json'
import { loadProject } from '../load'
import { validateProject } from '../validate'

const WAYSIDE = join(__dirname, '../../../examples/wayside.bdf')
type Obj = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

/** Load Wayside with some files changed; returns the diagnostics as "code @ path". */
function withChanges(changes: Record<string, (o: Obj) => void>): string[] {
  const fs = nodeFs(WAYSIDE)
  const files: Record<string, string> = Object.fromEntries(fs.list().map(p => [p, fs.read(p)]))
  const values: Record<string, unknown> = Object.fromEntries(Object.entries(files).map(([p, t]) => [p, parseJson(t).value]))
  for (const [path, change] of Object.entries(changes)) {
    const o = (values[path] ?? { format: 'bdf', version: '0.4' }) as Obj
    change(o)
    values[path] = o
  }
  Object.assign(files, formatFiles(values))
  return withoutExampleLocaleInfo(validateProject(loadProject(memoryFs(files)))).map(d => `${d.code} @ ${d.path ?? ''}`)
}

const MARTA = 'dialogue/inn/marta_greeting.conv.json'
const MARTA_LAYOUT = 'dialogue/inn/marta_greeting.layout.json'
const BARTER = 'dialogue/shared/barter.conv.json'
const node = (o: Obj, type: string, i = 0) => o.nodes.filter((n: Obj) => n.type === type)[i]

describe('calls', () => {
  it('type-checks args against the target params and roles', () => {
    expect(withChanges({ [MARTA]: o => { node(o, 'call', 1).args.discount = "'lots'" } })).toEqual(['type.mismatch @ nodes[11].args.discount'])
    expect(withChanges({ [MARTA]: o => { node(o, 'call', 1).args.merchant = 'ale' } })).toEqual(['type.mismatch @ nodes[11].args.merchant'])
  })

  it('requires every role and every param without a default', () => {
    expect(withChanges({ [MARTA]: o => { delete node(o, 'call', 1).args.merchant } })).toEqual(['binding.missing @ nodes[11]'])
    expect(withChanges({ [MARTA]: o => { delete node(o, 'call', 1).args.discount } })).toEqual([])
  })

  it('makes result readable only where a Call continues', () => {
    expect(withChanges({ [MARTA]: o => { node(o, 'line', 1).variants[0].when = "result == 'x'" } })).toEqual(['name.unknown @ nodes[4].variants[0].when'])
  })
})

describe('partner', () => {
  const PEDLAR = 'dialogue/road/bryn_pedlar.conv.json'
  const TOPICS = 'dialogue/shared/common_topics.conv.json'
  it('is an unknown name where the conversation declares none (no inference)', () => {
    expect(withChanges({ [TOPICS]: o => { delete o.partner } })).toEqual([
      'memory.needs_partner @ memory', 'ref.unknown_speaker @ nodes[1].speaker', 'ref.unknown_speaker @ nodes[2].speaker',
      'name.unknown @ nodes[0].options[1].do[0].args.actor',
    ])
  })

  it('must be declared by a caller or includer of a conversation that needs one, with a compatible type', () => {
    expect(withChanges({ [PEDLAR]: o => { delete o.partner } })).toEqual(['partner.missing @ nodes[1].options[2].include', 'partner.missing @ nodes[2].target'])
    expect(withChanges({ [PEDLAR]: o => { o.partner = 'ref:Item'; delete o.dispatch.entity } })).toEqual(['partner.mismatch @ nodes[1].options[2].include', 'partner.mismatch @ nodes[2].target'])
    // a Call that hands over its own partner needs none of its own
    expect(withChanges({ [PEDLAR]: o => { delete o.partner; delete o.nodes[1].options[2]; o.nodes[1].options = o.nodes[1].options.filter(Boolean); node(o, 'call').partner = 'bryn' } })).toEqual([])
  })

  it('may be handed over explicitly by a Call or Jump, type-checked against the callee', () => {
    expect(withChanges({ [MARTA]: o => { node(o, 'call', 0).partner = 'marta' } })).toEqual(['binding.unknown @ nodes[2].partner'])
    expect(withChanges({ [PEDLAR]: o => { node(o, 'jump', 0).partner = 'bryn' } })).toEqual(['binding.unknown @ nodes[8].partner'])
  })

  it('a scenario may name the partner, of the declared type', () => {
    expect(withChanges({ [MARTA_LAYOUT]: o => { o.scenarios[0].partner = 'marta' } })).toEqual([])
    expect(withChanges({ [MARTA_LAYOUT]: o => { o.scenarios[0].partner = 'ale' } })).toEqual(['type.mismatch @ scenarios[0].partner'])
  })
})

describe('memory', () => {
  const PEDLAR = 'dialogue/road/bryn_pedlar.conv.json'
  const FAREWELL = 'dialogue/road/bryn_farewell.conv.json'
  it('seen()/count() of a per-partner uid needs a declared partner of the owner\'s type', () => {
    // l_pqx4p1w7cg is a common_topics option, remembered per partner
    expect(withChanges({ [PEDLAR]: o => { o.nodes[1].options[3].when = 'not seen(l_pqx4p1w7cg)' } })).toEqual([])
    expect(withChanges({ [FAREWELL]: o => { o.nodes[0].variants[0].when = 'not seen(l_pqx4p1w7cg)' } })).toEqual(['memory.needs_partner @ nodes[0].variants[0].when'])
  })

  it('scenario seen keys name the partner exactly for per-partner uids', () => {
    expect(withChanges({ [MARTA_LAYOUT]: o => { o.scenarios[0].seen = ['l_pcg5trpnv1', 'l_pqx4p1w7cg@marta'] } })).toEqual([])
    expect(withChanges({ [MARTA_LAYOUT]: o => { o.scenarios[0].seen = ['l_pqx4p1w7cg'] } })).toEqual(['memory.bad_key @ scenarios[0].seen[0]'])
    expect(withChanges({ [MARTA_LAYOUT]: o => { o.scenarios[0].seen = ['l_pqx4p1w7cg@nobody'] } })).toEqual(['ref.unknown_entity @ scenarios[0].seen[0]'])
  })
})

describe('topics', () => {
  const TOPICS = 'dialogue/shared/common_topics.conv.json'
  it('a topic\'s start Choice needs no otherwise (it returns when empty), any other Choice does; only topics are included', () => {
    expect(withChanges({ [TOPICS]: o => { o.kind = 'scene' } })).toEqual(['include.not_topic @ nodes[1].options[5].include', 'include.not_topic @ nodes[1].options[2].include', 'flow.soft_lock @ nodes[0]'])
  })
})

describe('names', () => {
  it('rejects a role that shadows an entity id, and a variable a role would shadow', () => {
    // the new role is also unbound at all three call sites
    expect(withChanges({ [BARTER]: o => { o.roles.marta = 'ref:Character' } })).toEqual(['binding.missing @ nodes[11]', 'binding.missing @ nodes[2]', 'binding.missing @ nodes[2]', 'name.ambiguous @ roles.marta'])
    expect(withChanges({
      'schema/core.schema.json': o => { o.variables['merchant.rep'] = { type: 'int' } },
    // rule (a) then reads merchant.rep as the int variable, so the barter gate no longer type-checks either
    })).toEqual(['name.ambiguous @ roles.merchant', 'type.mismatch @ nodes[0].variants[0].when', 'type.mismatch @ nodes[3].do[0].to'])
  })

  it('rejects an entity type field and variable with the same name', () => {
    expect(withChanges({ 'schema/core.schema.json': o => { o.types.Character.fields.rep = 'string' } }))
      .toEqual(expect.arrayContaining(['name.ambiguous @ types.Character.variables.rep']))
  })
})

describe('schema', () => {
  it('checks owner-specific members and default values', () => {
    expect(withChanges({ 'schema/core.schema.json': o => { o.variables.coins.default = 3 } })).toEqual(['struct.misplaced_member @ variables.coins.default'])
    expect(withChanges({ 'schema/core.schema.json': o => { o.variables['inn.tab'].access = 'read' } })).toEqual(['struct.misplaced_member @ variables["inn.tab"].access'])
    expect(withChanges({ 'schema/core.schema.json': o => { o.variables['last.tone'].default = 'cold' } })).toEqual(['enum.unknown_member @ variables["last.tone"].default'])
    expect(withChanges({ 'schema/core.schema.json': o => { o.variables['inn.last_server'].default = 'ale' } })).toEqual(['type.mismatch @ variables["inn.last_server"].default'])
  })

  it('checks function mocks and check-model conditions', () => {
    expect(withChanges({ 'schema/core.schema.json': o => { o.functions.distance.mock = "'far'" } })).toEqual(['type.mismatch @ functions.distance.mock'])
    expect(withChanges({ 'schema/core.schema.json': o => { o.check_models.threshold.compare = 'input + difficulty' } })).toEqual(['type.not_bool @ check_models.threshold.compare'])
    expect(withChanges({ 'schema/core.schema.json': o => { o.check_models.threshold.compare = 'roll >= difficulty' } })).toEqual(['name.unknown @ check_models.threshold.compare'])
    expect(withChanges({ 'schema/core.schema.json': o => { delete o.check_models.d20_crit.pass } })).toEqual(['struct.missing_member @ check_models.d20_crit'])
  })
})

describe('entities', () => {
  const INN = 'entities/inn.entities.json'
  it('checks per-entity variable overrides on entities', () => {
    expect(withChanges({ [INN]: o => { o.entities.marta.variables = { rep: 'friend', met: true } } })).toEqual([])
    expect(withChanges({ [INN]: o => { o.entities.marta.variables = { mood: 'x' } } })).toEqual(['entity.unknown_variable @ entities.marta.variables.mood'])
    expect(withChanges({ [INN]: o => { o.entities.marta.variables = { rep: 'besotted' } } })).toEqual(['enum.unknown_member @ entities.marta.variables.rep'])
    expect(withChanges({ [INN]: o => { o.entities.ale.variables = { rep: 'friend' } } })).toEqual(['entity.unknown_variable @ entities.ale.variables.rep'])
    expect(withChanges({
      'schema/core.schema.json': o => { o.types.Character.variables.mood = { type: 'int', owner: 'game' } },
      [INN]: o => { o.entities.marta.variables = { mood: 1 } },
    })).toEqual(['struct.misplaced_member @ entities.marta.variables.mood'])
  })
})

describe('nodes', () => {
  it('checks check input and dispatch when', () => {
    expect(withChanges({ [MARTA]: o => { node(o, 'check').input = "'high'" } })).toEqual(['type.mismatch @ nodes[8].input'])
    expect(withChanges({ [MARTA]: o => { o.dispatch.when = 'coins' } })).toEqual(['type.not_bool @ dispatch.when'])
  })

  it('accepts wait on a blocking command and at: end on any command', () => {
    expect(withChanges({ [MARTA]: o => { node(o, 'do').do[4].wait = true; node(o, 'do').do[5].at = 'end' } })).toEqual([])
  })

  it('rejects a when on a Choice without otherwise', () => {
    expect(withChanges({ [MARTA]: o => { const c = node(o, 'choice'); c.when = 'true'; delete c.otherwise } })).toEqual(['flow.gate_without_default @ nodes[1].when'])
  })

  it('reports a non-speaking role as a speaker', () => {
    expect(withChanges({ [BARTER]: o => { o.roles.merchant = 'ref:Item' } }))
      .toEqual(expect.arrayContaining(['ref.not_a_speaker @ nodes[0].speaker']))
  })
})

describe('scenarios', () => {
  const scenario = (f: (s: Obj) => void) => withChanges({ [MARTA_LAYOUT]: o => f(o.scenarios[0]) })

  it('checks values, roles, function keys, start and seen', () => {
    expect(scenario(s => { s.variables['marta.rep'] = 'besotted' })).toEqual(['enum.unknown_member @ scenarios[0].variables["marta.rep"]'])
    expect(scenario(s => { s.variables['nobody.rep'] = 'friend' })).toEqual(['name.unknown @ scenarios[0].variables["nobody.rep"]'])
    expect(scenario(s => { s.variables['pc.name'] = 'Zed' })).toEqual(['type.not_writable @ scenarios[0].variables["pc.name"]'])
    expect(scenario(s => { s.roles = { guard: 'oskar' } })).toEqual(['binding.unknown @ scenarios[0].roles.guard'])
    expect(scenario(s => { s.functions['price_of(ale)'] = true })).toEqual(['type.mismatch @ scenarios[0].functions["price_of(ale)"]'])
    expect(scenario(s => { s.functions['has_item(nothing)'] = true })).toEqual(['name.unknown @ scenarios[0].functions["has_item(nothing)"]'])
    expect(scenario(s => { s.start = 'n_0000000000' })).toEqual(['ref.unknown_node @ scenarios[0].start'])
    expect(scenario(s => { s.seen = ['l_0000000000'] })).toEqual(['ref.unknown_uid @ scenarios[0].seen[0]'])
  })
})

describe('rules', () => {
  const R = 'rules/test.rules.json'
  const rules = (r: Obj) => withChanges({ [R]: o => { o.rules = r } })
  it('type-checks a rule in its own scope: its params (ref-typed ones are entity heads), entities, pc; no partner, no roles', () => {
    expect(rules({ 'ok.one': { params: [{ name: 'who', type: 'ref:Character' }, { name: 'n', type: 'int' }], returns: 'bool', expr: 'who.rep >= Rep.friend and n > world.hour and pc.met' } })).toEqual([])
    expect(rules({ bad: { returns: 'bool', expr: 'partner.met' } })).toEqual(['name.unknown @ rules.bad.expr'])
    expect(rules({ bad: { returns: 'int', expr: 'result' } })).toEqual(['name.unknown @ rules.bad.expr'])
    // a rule has no partner, so it reads only global memory
    expect(rules({ ok: { returns: 'bool', expr: 'seen(l_5kekc5cggj)' }, bad: { returns: 'bool', expr: 'seen(l_8hvap5zp87)' } })).toEqual(['memory.needs_partner @ rules.bad.expr'])
    expect(rules({ bad: { returns: 'int', expr: "'x'" } })).toEqual(['type.mismatch @ rules.bad.expr'])
    expect(rules({ bad: { returns: 'Nope', expr: '1' } })).toEqual(['ref.unknown_type @ rules.bad.returns'])
  })
  it('keeps one function namespace, refuses reserved names and recursion, and checks calls like functions', () => {
    expect(rules({ has_item: { returns: 'bool', expr: 'true' } })).toEqual(['decl.duplicate @ rules.has_item'])
    expect(rules({ seen: { returns: 'bool', expr: 'true' }, 'pc.x': { returns: 'bool', expr: 'true' } })).toEqual(['name.reserved @ rules["pc.x"]', 'name.reserved @ rules.seen'])
    expect(rules({ loop: { returns: 'int', expr: 'loop() + 1' } })).toEqual(['rule.recursive @ rules.loop.expr'])
    expect(rules({ two: { params: [{ name: 'a', type: 'int' }], returns: 'int', expr: 'a' }, three: { returns: 'int', expr: "two('x') + two()" } }))
      .toEqual(['type.mismatch @ rules.three.expr', 'type.arity @ rules.three.expr'])
    expect(rules({ who: { params: [{ name: 'marta', type: 'int' }], returns: 'int', expr: '1' } })).toEqual(['name.ambiguous @ rules.who.params[0].name'])
  })
})
