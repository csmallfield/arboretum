/*
 * workspace-decls.test.ts — declaration edits refresh incrementally and stay exact.
 *
 * A schema, entities or rules edit re-checks only the conversations whose
 * index part or checks read a declaration that changed (deps.ts). This test
 * makes every kind of declaration edit on Wayside — variables, enums and
 * members, functions, commands (argument order: the canonical form), check
 * models, entity types and their variables and fields, tags, entities and the
 * player, rules, whole files added, broken and deleted — applies each, then
 * reverts it, and after every step requires the workspace to equal a full
 * load and validation. Then random sequences of them, cumulative, with and
 * without deferring (queued re-checks drained in small budgets).
 */

import { describe, expect, it } from 'vitest'
import { renameEnumMember, renameVariable } from '../refactor-decl'
import { seededRandom } from '../uid'
import { Workspace } from '../workspace'
import { canonical, expectSame, readAll } from './workspace-helpers'

type Obj = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

const CORE = 'schema/core.schema.json'
const QUESTS = 'schema/quests.schema.json'
const INN_ENTITIES = 'entities/inn.entities.json'
const RULES = 'rules/inn.rules.json'

type Shape = 'schema' | 'entities' | 'rules'
interface Edit { name: string; path: string; shape: Shape; f: (v: Obj) => void }

const shapeOf = (path: string): Shape => (path.startsWith('schema/') ? 'schema' : path.startsWith('entities/') ? 'entities' : 'rules')
const e = (name: string, path: string, f: (v: Obj) => void): Edit => ({ name, path, shape: shapeOf(path), f })

/** One of every kind of declaration edit (each a mutation of a fresh copy of the file's current value). */
const EDITS: Edit[] = [
  // variables
  e('variable default', CORE, v => { v.variables['inn.tab'].default = 7 }),
  e('variable default of the wrong type', CORE, v => { v.variables['inn.tab'].default = 'seven' }),
  e('variable type int → bool', CORE, v => { v.variables['inn.tab'] = { ...v.variables['inn.tab'], type: 'bool', default: false } }),
  e('variable type → enum', CORE, v => { v.variables['coins'] = { ...v.variables['coins'], type: 'Rep', default: 'neutral' } }),
  e('variable type → unknown type', CORE, v => { v.variables['world.day'].type = 'Nope' }),
  e('variable owner → game', CORE, v => { v.variables['inn.rounds'].owner = 'game'; delete v.variables['inn.rounds'].default; v.variables['inn.rounds'].mock = '0' }),
  e('variable added', CORE, v => { v.variables['inn.fresh'] = { type: 'int', default: 0 } }),
  e('variable added that a role would shadow', CORE, v => { v.variables['seller.mood'] = { type: 'int', default: 0 } }),
  e('variable removed', CORE, v => { delete v.variables['stats.wits'] }),
  e('variable renamed (uses left behind)', CORE, v => { v.variables['inn.tab2'] = v.variables['inn.tab']; delete v.variables['inn.tab'] }),
  // enums
  e('enum member added', CORE, v => { v.enums.Rep.members.push('family') }),
  e('enum member renamed', CORE, v => { v.enums.Rep.members[3] = 'pal' }),
  e('enum member removed', CORE, v => { v.enums.Weather.members = ['clear', 'storm'] }),
  e('enum members reordered', CORE, v => { v.enums.Tone.members.reverse() }),
  e('enum ordered off', CORE, v => { delete v.enums.Rep.ordered }),
  e('enum removed', CORE, v => { delete v.enums.Tone }),
  e('enum added with a variable head name', CORE, v => { v.enums.inn = { members: ['a', 'b'] } }),
  // functions
  e('function arg type', CORE, v => { v.functions.has_item.args[0].type = 'int' }),
  e('function arg added', CORE, v => { v.functions.price_of.args.push({ name: 'count', type: 'int' }) }),
  e('function returns', CORE, v => { v.functions.distance.returns = 'int'; v.functions.distance.mock = '5' }),
  e('function removed', CORE, v => { delete v.functions.item_count }),
  // commands (argument order is the canonical form of every action naming it)
  e('command arg type', CORE, v => { v.commands.give_item.args[1].type = 'string' }),
  e('command args reordered', CORE, v => { v.commands.give_item.args.reverse() }),
  e('command arg renamed', CORE, v => { v.commands.give_item.args[1].name = 'amount' }),
  e('command blocking', CORE, v => { v.commands.give_item.blocking = true }),
  e('command removed', CORE, v => { delete v.commands.play_anim }),
  // check models
  e('check model outcomes reordered', CORE, v => { v.check_models.d20.outcomes.reverse() }),
  e('check model outcome renamed', CORE, v => { v.check_models.d20_crit.outcomes[0] = 'great'; v.check_models.d20_crit.auto = { great: 'roll == 20', fumble: 'roll == 1' } }),
  e('check model removed', CORE, v => { delete v.check_models.threshold }),
  e('check model compare', CORE, v => { v.check_models.d20.compare = 'roll >= difficulty' }),
  // entity types
  e('type variable type', CORE, v => { v.types.Character.variables.met.type = 'int'; v.types.Character.variables.met.default = 0 }),
  e('type variable added', CORE, v => { v.types.Character.variables.mood = { type: 'Tone', default: 'warm' } }),
  e('type variable removed', CORE, v => { delete v.types.Character.variables.rep }),
  e('type field type', CORE, v => { v.types.Item.fields.price = 'string' }),
  e('type field removed', CORE, v => { delete v.types.Character.fields.voice }),
  e('type speaks off', CORE, v => { delete v.types.Character.speaks }),
  e('type removed', CORE, v => { delete v.types.Event }),
  // tags
  e('tag removed from a namespace', CORE, v => { v.tags.tone = ['warm', 'dry'] }),
  e('dispatch tag removed', CORE, v => { v.tags.dispatch = ['talk'] }),
  e('tag namespace removed', CORE, v => { delete v.tags.gesture }),
  // the other schema file
  e('quests: every declaration dropped', QUESTS, v => { for (const k of Object.keys(v)) if (k !== 'format' && k !== 'version') delete v[k] }),
  // entities
  e('entity type changed', INN_ENTITIES, v => { v.entities.ale.type = 'Character'; v.entities.ale.fields = { name: 'Ale', voice: 'x' } }),
  e('entity field value', INN_ENTITIES, v => { v.entities.marta.fields.name = 'Marta' }),
  e('entity field of the wrong type', INN_ENTITIES, v => { v.entities.ale.fields.price = 'two' }),
  e('entity variable value', INN_ENTITIES, v => { v.entities.dov.variables.rep = 'ally' }),
  e('entity removed', INN_ENTITIES, v => { delete v.entities.oskar }),
  e('entity added', INN_ENTITIES, v => { v.entities.mug = { type: 'Item', fields: { name: 'Mug', price: 1 } } }),
  e('player flag on another entity', INN_ENTITIES, v => { v.entities.marta.player = true }),
  // rules
  e('rule expression', RULES, v => { v.rules.served_today.expr = 'who.met' }),
  e('rule expression broken', RULES, v => { v.rules.raid_news.expr = 'raid.stage >= ' }),
  e('rule returns', RULES, v => { v.rules.haggle_bonus.returns = 'bool'; v.rules.haggle_bonus.expr = 'seller.rep >= Rep.friend' }),
  e('rule param added', RULES, v => { v.rules.served_today.params.push({ name: 'extra', type: 'int' }) }),
  e('rule removed', RULES, v => { delete v.rules.raid_news }),
  e('rule added', RULES, v => { v.rules.tipsy = { returns: 'bool', expr: 'inn.rounds > 3' } }),
]

function setup() {
  const texts = readAll()
  const ws = new Workspace(texts)
  const values: Record<string, Obj> = {}
  for (const p of Object.keys(texts)) if (/^(schema|entities|rules)\//.test(p)) values[p] = JSON.parse(texts[p])
  /** Apply an edit to the current value of its file (as a parsed value, the editor's way); returns the report. */
  const apply = (edit: Edit) => {
    const v = structuredClone(values[edit.path])
    edit.f(v)
    values[edit.path] = v
    texts[edit.path] = canonical(texts, edit.path, v, edit.shape)
    return ws.set(edit.path, { value: v })
  }
  const restore = (path: string, original: string) => {
    values[path] = JSON.parse(original)
    texts[path] = original
    return ws.set(path, { value: values[path] })
  }
  return { texts, ws, values, apply, restore }
}

describe('Workspace: declaration edits', () => {
  it('each kind of declaration edit, applied and reverted, equals a full recompute', () => {
    const { texts, ws, apply, restore } = setup()
    const original = { ...texts }
    const all = ws.project.conversations.length
    let bounded = 0
    for (const edit of EDITS) {
      const r = apply(edit)
      expectSame(ws, texts, edit.name)
      if (r.revalidated.length < all) bounded++
      restore(edit.path, original[edit.path])
      expectSame(ws, texts, `${edit.name} (reverted)`)
    }
    // most edits reach only some conversations (Wayside is small and dense, so some reach them all)
    expect(bounded).toBeGreaterThan(EDITS.length / 2)
  })

  it('a default change re-checks only the conversations that use the variable', () => {
    const { ws, apply } = setup()
    const users = new Set((ws.project.index.uses.variables.get('inn.tab') ?? []).map(r => r.conversation))
    const r = apply(EDITS.find(x => x.name === 'variable default')!)
    expect(r.scope).toBe('project')
    expect(new Set(r.revalidated)).toEqual(users)
  })

  it('whole declaration files added, broken, deleted and restored', () => {
    const { texts, ws } = setup()
    const set = (path: string, text: string | null) => {
      if (text === null) delete texts[path]
      else texts[path] = text
      ws.set(path, text)
      expectSame(ws, texts, `${path} ← ${text === null ? 'deleted' : text.slice(0, 40)}`)
    }
    const core = texts[CORE], ents = texts[INN_ENTITIES], rules = texts[RULES]
    set(CORE, core.slice(0, 300))                   // broken JSON: every core declaration gone
    set(CORE, core)
    set(INN_ENTITIES, null)
    set(INN_ENTITIES, ents)
    set(RULES, null)
    set(RULES, rules)
    // a new schema file declaring a duplicate and a new variable
    const extra = canonical(texts, 'schema/extra.schema.json', { format: 'bdf', version: '0.4', variables: { coins: { type: 'int', default: 0 }, extra: { type: 'bool', default: false } } }, 'schema')
    set('schema/extra.schema.json', extra)
    set('schema/extra.schema.json', null)
    // a new entities file declaring the player again
    const more = canonical(texts, 'entities/more.entities.json', { format: 'bdf', version: '0.4', entities: { hero2: { type: 'Character', player: true, fields: { name: 'H', voice: 'h' } } } }, 'entities')
    set('entities/more.entities.json', more)
    set('entities/more.entities.json', null)
  })

  it('random sequences of declaration edits stay equal to a full recompute, deferred or not', () => {
    for (const [seed, defer] of [[1, null], [2, 0], [3, 0], [4, null]] as const) {
      const { texts, ws, apply } = setup()
      ws.deferMs = defer
      const rnd = seededRandom(seed)
      for (let step = 0; step < 40; step++) {
        const edit = EDITS[Math.floor(rnd() * EDITS.length)]
        try { apply(edit) } catch { continue }   // an edit whose target an earlier one removed
        if (defer !== null) {
          // drain the queue in tiny budgets, as the editor does in idle time; the settled state is exact
          let guard = 0
          while (ws.pending && guard++ < 10000) ws.runPending(0)
          expect(ws.pending).toBe(0)
        }
        expectSame(ws, texts, `seed ${seed} step ${step}: ${edit.name}`)
      }
    }
  })

  it('refactorings through setMany (declarations first, file by file or one full refresh, deferred or not) equal a full recompute', () => {
    for (const defer of [null, 0] as const) {
      const { texts, ws, values } = setup()
      ws.deferMs = defer
      const files = (): Record<string, unknown> => Object.fromEntries(Object.keys(texts).map(p => [p, values[p] ?? JSON.parse(texts[p])]))
      const batch = (changes: Record<string, unknown>, label: string) => {
        const shape = (p: string) => (p.startsWith('schema/') ? 'schema' : p.startsWith('entities/') ? 'entities' : p.startsWith('rules/') ? 'rules' : p.startsWith('locales/') ? 'strings' : p.endsWith('.layout.json') ? 'layout' : 'conversation') as Parameters<typeof canonical>[3]
        // schema files first, so the canonical texts below follow the new declarations
        const paths = Object.keys(changes).sort((a, b) => Number(!a.startsWith('schema/')) - Number(!b.startsWith('schema/')) || (a < b ? -1 : 1))
        for (const p of paths) {
          if (/^(schema|entities|rules)\//.test(p)) values[p] = changes[p] as Obj
          texts[p] = canonical(texts, p, changes[p], shape(p))
        }
        ws.setMany(paths.map(path => ({ path, input: { value: changes[path] } })))
        while (ws.pending) ws.runPending(0)
        expectSame(ws, texts, label)
      }
      const r1 = renameEnumMember(ws.project, files(), 'Rep', 'friend', 'pal')
      if (!r1.ok) throw new Error(r1.error)
      batch(r1.changes, `rename an enum member (${Object.keys(r1.changes).length} files), defer ${defer}`)
      const r2 = renameVariable(ws.project, files(), 'inn.rounds', 'inn.drinks')
      if (!r2.ok) throw new Error(r2.error)
      batch(r2.changes, `rename a variable, defer ${defer}`)
      // every conversation re-set with a schema change in the same batch: more than twelve files
      const core = structuredClone(values[CORE]); core.variables['inn.tab'].default = 9
      const all: Record<string, unknown> = { [CORE]: core }
      for (const p of Object.keys(texts).filter(x => x.endsWith('.conv.json'))) all[p] = JSON.parse(texts[p])
      batch(all, `${Object.keys(all).length} files at once, defer ${defer}`)
    }
  })

  it('a deferred re-check leaves the rest queued, stale until drained, and diagnostics settle it', () => {
    const { texts, ws, apply } = setup()
    ws.deferMs = 0
    const r = apply(EDITS.find(x => x.name === 'variable type int → bool')!)
    expect(r.pending).toBeGreaterThan(0)
    expect(ws.pending).toBe(r.pending)
    expect(ws.runPending(0)).toBe(r.pending! - 1)
    expectSame(ws, texts, 'settled by reading diagnostics')
    expect(ws.pending).toBe(0)
  })
})
