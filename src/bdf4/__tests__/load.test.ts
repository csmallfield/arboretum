/*
 * load.test.ts — the loader on both file-system adapters, the Wayside
 * fixture, canonical round-trips, indexes and uid generation.
 */

import { withoutExampleLocaleInfo } from './helpers'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { formatFile, formatFiles } from '../format'
import { memoryFs } from '../fs'
import { nodeFs } from '../fs-node'
import { parseJson } from '../json'
import { loadProject } from '../load'
import { isUid, newUid, seededRandom, uidGenerator, uidKind, UID_ALPHABET } from '../uid'
import { validateProject } from '../validate'

const WAYSIDE = join(__dirname, '../../../examples/wayside.bdf')
const wayside = () => loadProject(nodeFs(WAYSIDE))

/** The Wayside files as an in-memory map. */
function waysideFiles(): Record<string, string> {
  const fs = nodeFs(WAYSIDE)
  return Object.fromEntries(fs.list().map(p => [p, fs.read(p)]))
}

describe('Wayside fixture', () => {
  it('loads with zero diagnostics of any severity', () => {
    expect(withoutExampleLocaleInfo(validateProject(wayside()))).toEqual([])
  })

  it('is a real project of the intended size', () => {
    const p = wayside()
    const nodes = p.conversations.flatMap(c => c.file.nodes)
    expect(p.conversations.length).toBeGreaterThanOrEqual(8)
    expect(p.conversations.length).toBeLessThanOrEqual(14)
    expect(nodes.length).toBeGreaterThanOrEqual(60)
    expect(nodes.length).toBeLessThanOrEqual(120)
    expect(new Set(nodes.map(n => n.type))).toEqual(new Set(['line', 'choice', 'do', 'select', 'check', 'call', 'jump', 'end']))
    const picks = new Set(nodes.flatMap(n => (n.type === 'line' ? [n.pick ?? 'first'] : [])))
    expect(picks).toEqual(new Set(['first', 'sequence', 'cycle', 'shuffle', 'random']))
    const retries = new Set(nodes.flatMap(n => (n.type === 'check' ? [n.retry ?? 'never'] : [])))
    expect(retries).toEqual(new Set(['never', 'always', 'after_change']))
    expect(new Set(p.conversations.map(c => c.file.kind))).toEqual(new Set(['scene', 'topic', 'bark', 'logic']))
    expect(new Set(p.conversations.map(c => c.file.interrupt ?? 'abandon'))).toEqual(new Set(['abandon', 'suspend', 'never']))
    expect(p.schema.rules.size).toBeGreaterThan(0)
  })

  it('round-trips every file byte for byte through the canonical writer', () => {
    const files = waysideFiles()
    const values: Record<string, unknown> = {}
    for (const [path, text] of Object.entries(files)) {
      const parsed = parseJson(text)
      expect(parsed.problems, path).toEqual([])
      values[path] = parsed.value
    }
    const formatted = formatFiles(values)
    for (const [path, text] of Object.entries(files)) expect(formatted[path], path).toBe(text)
  })

  it('loads the same through the in-memory adapter', () => {
    const fromMemory = loadProject(memoryFs(waysideFiles()))
    expect(withoutExampleLocaleInfo(validateProject(fromMemory))).toEqual([])
    expect(fromMemory.conversations.map(c => c.address)).toEqual(wayside().conversations.map(c => c.address))
  })
})

describe('indexes', () => {
  const p = wayside()
  const addresses = (refs: { conversation?: string }[] | undefined) => [...new Set((refs ?? []).flatMap(r => (r.conversation === undefined ? [] : [r.conversation])))].sort()
  const rules = (refs: { rule?: string }[] | undefined) => [...new Set((refs ?? []).flatMap(r => (r.rule === undefined ? [] : [r.rule])))].sort()

  it('finds conversations, nodes and lines by uid and address', () => {
    const marta = p.index.conversationByAddress.get('inn/marta_greeting')!
    expect(p.index.conversationByUid.get(marta.file.uid)).toBe(marta)
    const hub = marta.file.nodes.find(n => n.type === 'choice')!
    expect(p.index.nodeByUid.get(hub.uid)?.conversation).toBe(marta)
    const firstOption = hub.type === 'choice' ? hub.options[0] : undefined
    expect(firstOption && !('include' in firstOption) && p.index.lineByUid.get(firstOption.uid)?.node).toBe(hub)
    expect(p.index.duplicates).toEqual([])
  })

  it('records callers of a conversation', () => {
    expect(p.index.callers.get('shared/barter')?.map(r => `${r.kind}:${r.conversation}`).sort()).toEqual(['call:inn/marta_greeting', 'call:road/bryn_pedlar', 'call:road/wandering_pedlar'])
    expect(p.index.callers.get('shared/common_topics')?.map(r => r.kind)).toEqual(['include', 'include'])
    expect(p.index.callers.get('road/bryn_farewell')?.every(r => r.kind === 'jump')).toBe(true)
  })

  it('records uses of variables, functions, commands and speakers', () => {
    expect(addresses(p.index.uses.variables.get('quest.ledger'))).toEqual(['inn/cellar_dispute', 'inn/ledger_quest', 'inn/marta_greeting'])
    expect(addresses(p.index.uses.entityVariables.get('Character.rep'))).toContain('shared/barter')
    expect(addresses(p.index.uses.functions.get('distance'))).toEqual(['barks/patron_barks'])
    expect(addresses(p.index.uses.commands.get('start_combat'))).toEqual(['inn/cellar_dispute'])
    expect(addresses(p.index.uses.speakers.get('bryn'))).toEqual(['road/bryn_farewell', 'road/bryn_pedlar'])
  })

  it('records what each rule uses, and rules among the uses of variables, entities and other rules', () => {
    expect(p.index.ruleUses.get('raid_news')).toEqual({ variables: [], entityVariables: ['Event.stage'], functions: [], entities: ['raid'], rules: [] })
    expect(p.index.ruleUses.get('served_today')).toEqual({ variables: ['world.day'], entityVariables: ['Character.last_served_day'], functions: [], entities: [], rules: [] })
    expect(p.index.ruleUses.get('haggle_bonus')).toEqual({ variables: [], entityVariables: ['Character.rep'], functions: [], entities: [], rules: [] })
    // find-usages sees rules beside conversations
    expect(rules(p.index.uses.variables.get('world.day'))).toEqual(['served_today'])
    expect(rules(p.index.uses.entityVariables.get('Character.rep'))).toEqual(['haggle_bonus'])
    expect(rules(p.index.uses.entities.get('raid'))).toEqual(['raid_news'])
    expect(p.index.uses.entities.get('raid')?.find(r => r.rule)).toEqual({ rule: 'raid_news', file: 'rules/inn.rules.json', path: 'rules.raid_news.expr' })
    // calls of a rule are rule uses, not function uses
    expect(addresses(p.index.uses.rules.get('raid_news'))).toEqual(['inn/marta_greeting', 'road/wandering_pedlar'])
    expect(addresses(p.index.uses.rules.get('haggle_bonus'))).toEqual(['inn/marta_greeting', 'road/wandering_pedlar'])
    expect(p.index.uses.functions.has('raid_news')).toBe(false)
    expect(addresses(p.index.uses.entities.get('marta'))).toContain('inn/marta_greeting')
  })

  it('records a rule calling a rule and a function', () => {
    const H = { format: 'bdf', version: '0.4' }
    const files: Record<string, unknown> = {
      'project.json': { ...H, name: 'R', source_locale: 'en' },
      'schema/core.schema.json': { ...H,
        variables: { gold: { type: 'int', default: 0 } },
        functions: { price: { args: [{ name: 'item', type: 'ref:Item' }], returns: 'int' } },
        types: { Person: { speaks: true, fields: { name: 'string' } }, Item: { fields: { name: 'string' } } } },
      'entities/main.entities.json': { ...H, entities: { hero: { type: 'Person', player: true, fields: { name: 'Hero' } }, key: { type: 'Item', fields: { name: 'Key' } } } },
      'rules/main.rules.json': { ...H, rules: {
        cost: { returns: 'int', expr: 'price(key)' },
        affordable: { returns: 'bool', expr: 'gold >= cost() and pc.name != \'\'' },
      } },
    }
    const q = loadProject(memoryFs(formatFiles(files)))
    expect(q.index.ruleUses.get('affordable')).toEqual({ variables: ['gold'], entityVariables: [], functions: [], entities: ['hero'], rules: ['cost'] })
    expect(q.index.ruleUses.get('cost')).toEqual({ variables: [], entityVariables: [], functions: ['price'], entities: ['key'], rules: [] })
    expect(rules(q.index.uses.rules.get('cost'))).toEqual(['affordable'])
  })

  it('orders dispatch candidates by priority, then specificity', () => {
    const talk = p.index.dispatch.get('talk')!.map(c => `${c.conversation.address}:${c.specificity}`)
    expect(talk).toEqual(['inn/marta_greeting:entity', 'road/bryn_pedlar:entity', 'road/wandering_pedlar:type', 'inn/patron_greeting:type'])
    expect(p.index.dispatch.get('bark')!.map(c => c.priority)).toEqual([5, 0])
  })
})

describe('loader robustness', () => {
  it('never throws on garbage and keeps what is sound', () => {
    const files = waysideFiles()
    files['dialogue/broken.conv.json'] = '{ "nodes": [ '
    files['dialogue/weird.conv.json'] = '[1, 2, 3]\n'
    files['schema/null.schema.json'] = 'null'
    files['entities/odd.entities.json'] = '{"format": "bdf", "version": "0.4", "entities": {"x": 5}}'
    const p = loadProject(memoryFs(files))
    const ds = validateProject(p)
    expect(ds.find(d => d.file === 'dialogue/broken.conv.json')).toMatchObject({ code: 'json.syntax', line: 1 })
    expect(ds.some(d => d.file === 'dialogue/weird.conv.json' && d.code === 'struct.wrong_type')).toBe(true)
    expect(ds.some(d => d.file === 'entities/odd.entities.json' && d.path === 'entities.x')).toBe(true)
    expect(p.conversations.length).toBe(wayside().conversations.length)
  })

  it('reports duplicate keys with their position', () => {
    const r = parseJson('{\n  "a": 1,\n  "a": 2\n}')
    expect(r.value).toEqual({ a: 2 })
    expect(r.problems).toEqual([{ code: 'json.duplicate_key', message: 'duplicate key "a"', line: 3, column: 3 }])
  })

  it('formats idempotently and never drops unknown members', () => {
    const messy = '{"nodes":[{"next":"n_1","type":"line","zzz":true,"uid":"n_0","variants":[{"text":"Hi","uid":"l_0"}],"speaker":"a","tags":[]}],"entries":{"start":"n_0"},"uid":"c_0","version":"0.4","format":"bdf"}'
    const once = formatFile('conversation', parseJson(messy).value)
    expect(formatFile('conversation', parseJson(once).value)).toBe(once)
    expect(once).toContain('"zzz": true')
    expect(once).not.toContain('"tags"')
    expect(once.indexOf('"uid": "n_0"')).toBeLessThan(once.indexOf('"type": "line"'))
    expect(once.indexOf('"variants"')).toBeLessThan(once.indexOf('"next"'))
    expect(once.indexOf('"next"')).toBeLessThan(once.indexOf('"zzz"'))
  })

  it('reads the negative base project from disk like the Wayside', () => {
    const base = join(__dirname, '../../../examples/negative/base')
    expect(readFileSync(join(base, 'project.json'), 'utf8').endsWith('\n')).toBe(true)
    expect(withoutExampleLocaleInfo(validateProject(loadProject(nodeFs(base))))).toEqual([])
  })
})

describe('uids', () => {
  it('generates valid, deterministic uids from a seeded source', () => {
    const a = uidGenerator(seededRandom(1))
    const b = uidGenerator(seededRandom(1))
    const xs = ['c', 'n', 'l', 's'].map(k => a(k as 'c'))
    expect(xs).toEqual(['c', 'n', 'l', 's'].map(k => b(k as 'c')))
    for (const x of xs) expect(isUid(x)).toBe(true)
    expect(xs.map(uidKind)).toEqual(['c', 'n', 'l', 's'])
    expect(isUid(newUid('n'), 'n')).toBe(true)
  })

  it('uses only the Crockford lowercase alphabet', () => {
    expect(UID_ALPHABET).toHaveLength(32)
    expect(UID_ALPHABET).not.toMatch(/[ilou]/)
    expect(isUid('n_3f8w0p5d2a')).toBe(true)
    expect(isUid('n_gg55hh66ii')).toBe(false)
    expect(isUid('n_3F8W0P5D2A')).toBe(false)
    expect(isUid('x_3f8w0p5d2a')).toBe(false)
    expect(isUid('n_3f8w0p5d2')).toBe(false)
    expect(isUid('n_3f8w0p5d2a', 'l')).toBe(false)
  })

  it('never hands out the same uid twice', () => {
    const taken = new Set<string>()
    const gen = uidGenerator(seededRandom(9), taken)
    for (let i = 0; i < 2000; i++) gen('n')
    expect(taken.size).toBe(2000)
  })
})
