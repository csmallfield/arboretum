/*
 * editing.test.ts — the library's support for an editor, without a DOM:
 * ports, new nodes and rows, field scopes and expected types, completions,
 * quick fixes and canonical call keys.
 */

import { withoutExampleLocaleInfo } from './helpers'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { completeExpr, completeText, placeholderAt } from '../complete'
import { checkExprField, checkTextField, expectedAt, fieldScope } from '../fields'
import { formatFiles } from '../format'
import { memoryFs } from '../fs'
import { nodeFs } from '../fs-node'
import { parseJson } from '../json'
import { loadProject } from '../load'
import { functionCallKey, MockHost } from '../mock-host'
import { moveRow, newAction, newNode } from '../nodekit'
import { buildPack } from '../build'
import { memorySource } from '../pack'
import { Program } from '../program'
import { firstOpenPort, portsOf, setPort } from '../ports'
import { quickFixes } from '../quickfix'
import { NODE_TYPES } from '../shapes'
import type { CheckNode, ChoiceNode, ConversationFile, Node, SelectNode } from '../types'
import { seededRandom, uidGenerator } from '../uid'
import { validateProject } from '../validate'
import { end, line, n, play, testProgram } from './helpers'

const WAYSIDE = join(__dirname, '../../../examples/wayside.bdf')
function load() {
  const fs = nodeFs(WAYSIDE)
  const files: Record<string, unknown> = Object.fromEntries(fs.list().map(p => [p, parseJson(fs.read(p)).value]))
  return { files, project: loadProject(memoryFs(formatFiles(files))) }
}
const MARTA = 'dialogue/inn/marta_greeting.conv.json'

describe('ports', () => {
  it('names ports by row identity and sets them', () => {
    const { project } = load()
    const conv = project.index.conversationByAddress.get('inn/marta_greeting')!.file
    const hub = conv.nodes.find((n): n is ChoiceNode => n.type === 'choice')!
    const ports = portsOf(hub)
    expect(ports.map(p => p.id)).toEqual([...hub.options.filter(o => !('include' in o)).map(o => `option:${o.uid}`), 'otherwise'])
    const opt = ports[0]
    const cleared = setPort(hub, opt.id, undefined) as ChoiceNode
    expect(portsOf(cleared)[0].target).toBeUndefined()
    expect(portsOf(setPort(cleared, opt.id, 'n_0000000000'))[0].target).toBe('n_0000000000')
    const sel = conv.nodes.find((n): n is SelectNode => n.type === 'select')!
    expect(portsOf(sel).map(p => p.id)).toEqual(sel.cases.map(c => `case:${c.uid}`))
  })

  it('gives a Check a port per model outcome, open until routed', () => {
    const check: CheckNode = { uid: 'n_aaaaaaaaaa', type: 'check', model: 'd20_crit', input: '1', difficulty: '2', outcomes: { success: 'n_bbbbbbbbbb' } }
    const ports = portsOf(check, ['critical', 'success', 'failure', 'fumble'])
    expect(ports.map(p => [p.label, p.target])).toEqual([['critical', undefined], ['success', 'n_bbbbbbbbbb'], ['failure', undefined], ['fumble', undefined]])
    expect(firstOpenPort(check, ['critical', 'success', 'failure', 'fumble'])?.id).toBe('outcome:critical')
    expect((setPort(check, 'outcome:success', undefined) as CheckNode).outcomes).toBeUndefined()
  })
})

describe('new nodes', () => {
  it('every type is structurally sound and only reports what is still to fill in', () => {
    const { files, project } = load()
    const conv = files[MARTA] as ConversationFile
    const gen = uidGenerator(seededRandom(2), new Set([...project.index.nodeByUid.keys(), ...project.index.lineByUid.keys(), ...project.index.rowByUid.keys()]))
    const nodes: Node[] = NODE_TYPES.map(t => newNode(t, project, conv, gen))
    const line = nodes[0]
    expect(line.type === 'line' && line.speaker).toBe('partner')
    const next = { ...files, [MARTA]: { ...conv, nodes: [...conv.nodes, ...nodes] } }
    const diags = validateProject(loadProject(memoryFs(formatFiles(next)))).filter(d => d.file === MARTA)
    // nothing is dropped by the loader: no structural problems at all
    expect(diags.filter(d => d.code.startsWith('struct.'))).toEqual([])
    const codes = new Set(diags.map(d => d.code))
    expect([...codes].sort()).toEqual(['check.outcomes_mismatch', 'flow.empty_do', 'flow.empty_when', 'flow.missing_next', 'flow.unreachable', 'ref.unknown_conversation'])
  })

  it('makes actions typed from the schema and moves rows', () => {
    const { project } = load()
    const set = newAction('set', project)
    expect(set.set && set.to).toBeTruthy()
    const cmd = newAction('cmd', project, 'play_anim')
    expect(cmd).toEqual({ cmd: 'play_anim', args: { actor: 'pc', clip: "''" } })
    expect(moveRow(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a'])
    expect(moveRow(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b'])
  })
})

describe('fields', () => {
  it('derives the expected type of every kind of site', () => {
    const { project } = load()
    const c = project.index.conversationByAddress.get('inn/marta_greeting')!.file
    const at = (type: string, pred: (n: Node) => boolean = () => true) => c.nodes.findIndex(n => n.type === type && pred(n))
    expect(expectedAt(project, c, `nodes[${at('line')}].when`)).toEqual({ k: 'bool' })
    expect(expectedAt(project, c, `nodes[${at('check')}].input`)).toEqual({ k: 'number' })
    const call = at('call', n => n.type === 'call' && n.target === 'shared/barter')
    expect(expectedAt(project, c, `nodes[${call}].args.discount`)).toEqual({ k: 'type', ty: { k: 'int' } })
    expect(expectedAt(project, c, `nodes[${call}].args.merchant`)).toEqual({ k: 'type', ty: { k: 'ref', entityType: 'Character' } })
    const doIdx = c.nodes.findIndex(n => n.do?.some(a => a.set !== undefined))
    const ai = c.nodes[doIdx].do!.findIndex(a => a.set !== undefined)
    expect(expectedAt(project, c, `nodes[${doIdx}].do[${ai}].to`).k).toBe('type')
  })

  it('checks a field against its expected type with spans, and says when it parses', () => {
    const { project } = load()
    const c = project.index.conversationByAddress.get('inn/marta_greeting')!.file
    const scope = fieldScope(project, c, 'nodes[0].when')
    expect(checkExprField('marta.rep >= Rep.friend', scope, { k: 'bool' }).diagnostics).toEqual([])
    const bad = checkExprField('marta.rep', scope, { k: 'bool' })
    expect(bad.parses).toBe(true)
    expect(bad.diagnostics.map(d => d.code)).toEqual(['type.not_bool'])
    const unknown = checkExprField('marta.repp > 1', scope, { k: 'bool' })
    expect(unknown.diagnostics[0]).toMatchObject({ code: 'name.unknown', span: { start: 0, end: 10 } })
    expect(checkExprField('marta.rep >', scope, { k: 'bool' }).parses).toBe(false)
    expect(checkTextField('Hello {pc.name', scope).parses).toBe(false)
    expect(checkTextField('Hello {pc.nam}', scope)).toMatchObject({ parses: true, diagnostics: [{ code: 'name.unknown' }] })
  })
})

describe('completions', () => {
  const setup = () => {
    const { project } = load()
    const c = project.index.conversationByAddress.get('inn/marta_greeting')!.file
    return { project, scope: fieldScope(project, c, 'nodes[0].when') }
  }
  it('offers enum members after Enum., per-entity variables and fields after an entity head', () => {
    const { scope } = setup()
    expect(completeExpr('marta.rep >= Rep.', 17, scope).items.map(i => i.insert)).toEqual(['Rep.hostile', 'Rep.wary', 'Rep.neutral', 'Rep.friend', 'Rep.ally'].sort((a, b) => (a < b ? -1 : 1)))
    const ent = completeExpr('partner.', 8, scope)
    expect(ent.items.map(i => i.label)).toEqual(expect.arrayContaining(['rep', 'name']))
    expect(ent.items.find(i => i.label === 'rep')?.detail).toContain('Rep')
    expect(ent).toMatchObject({ from: 0, to: 8 })
  })
  it('ranks project names before builtins and filters by prefix', () => {
    const { scope } = setup()
    const r = completeExpr('ma', 2, scope)
    expect(r.items[0].label).toBe('marta')
    const all = completeExpr('', 0, scope).items
    expect(all.findIndex(i => i.kind === 'keyword')).toBeGreaterThan(all.findIndex(i => i.kind === 'variable'))
    expect(all.some(i => i.label === 'partner')).toBe(true)
    expect(all.some(i => i.label === 'result')).toBe(false)
    expect(completeExpr("'ma", 3, scope).items).toEqual([])
    expect(completeExpr('price_', 6, scope).items[0]).toMatchObject({ insert: 'price_of()', kind: 'function' })
  })
  it('searches lines by their text inside seen()', () => {
    const { project, scope } = setup()
    const r = completeExpr('not seen(rain', 13, scope, project, 'inn/marta_greeting')
    expect(r.items[0].kind).toBe('uid')
    expect(r.items[0].label.toLowerCase()).toContain('rain')
    expect(r.items[0].insert).toMatch(/^l_/)
  })
  it('completes inside text placeholders only', () => {
    const { scope } = setup()
    expect(placeholderAt('Hi {pc.na', 9)).toEqual({ start: 4, end: 9 })
    expect(placeholderAt('Hi there', 4)).toBeNull()
    expect(placeholderAt('{n, plural, one {# coin} other {# coins}}', 18)).toBeNull()
    expect(completeText('Hi {pc.na', 9, scope).items.map(i => i.label)).toContain('name')
    expect(completeText('Hi pc.na', 8, scope).items).toEqual([])
  })
})

describe('quick fixes', () => {
  const gen = uidGenerator(seededRandom(11))
  it('ends an open port, adds an otherwise and a default case, removes unknown members', () => {
    const { files } = load()
    const conv = structuredClone(files[MARTA]) as ConversationFile
    const li = conv.nodes.findIndex(n => n.type === 'line')
    delete (conv.nodes[li] as { next?: string }).next
    ;(conv.nodes[li] as unknown as Record<string, unknown>).nxt = 'x'
    const next = { ...files, [MARTA]: conv }
    const p2 = loadProject(memoryFs(formatFiles(next)))
    const diags = validateProject(p2)
    const fixed = { ...next }
    for (const d of diags) {
      const [fix] = quickFixes(p2, fixed, d, { gen })
      if (fix) Object.assign(fixed, fix.changes)
    }
    const after = validateProject(loadProject(memoryFs(formatFiles(fixed))))
    expect(after.filter(d => d.severity === 'error')).toEqual([])
    expect(diags.map(d => d.code)).toEqual(expect.arrayContaining(['flow.missing_next', 'struct.unknown_member']))
  })
  it('generates a missing case uid on the raw file', () => {
    const { files } = load()
    const conv = structuredClone(files[MARTA]) as ConversationFile
    const si = conv.nodes.findIndex(n => n.type === 'select')
    delete (conv.nodes[si] as SelectNode).cases[0].uid
    const next = { ...files, [MARTA]: conv }
    const p2 = loadProject(memoryFs(formatFiles(next)))
    const d = validateProject(p2).find(x => x.code === 'struct.missing_member')!
    const [fix] = quickFixes(p2, next, d, { gen })
    expect(fix.label).toBe('Generate the missing uid')
    expect(withoutExampleLocaleInfo(validateProject(loadProject(memoryFs(formatFiles({ ...next, ...fix.changes })))))).toEqual([])
  })
})

describe('canonical call keys', () => {
  it('keys a function call from the project schema exactly as the mock host does', () => {
    const { project } = load()
    const built = buildPack(project)
    if (!built.ok) throw new Error('build')
    const host = new MockHost(new Program(memorySource(built.pack)))
    for (const [fn, args] of [['has_item', ['ledger']], ['price_of', ['ale']]] as const) {
      expect(functionCallKey(project.schema, project.entities, fn, args)).toBe(host.callKey(fn, [...args]))
    }
    expect(functionCallKey(project.schema, project.entities, 'has_item', ['nobody'])).toBeUndefined()
  })
})

describe('text preview', () => {
  it('renders placeholders from static knowledge or given values', async () => {
    const { previewText } = await import('../preview')
    const { project } = load()
    const c = project.index.conversationByAddress.get('inn/marta_greeting')!.file
    const scope = fieldScope(project, c, 'nodes[0].variants[0].text')
    expect(previewText('Hello, {pc.name}.', scope)).toMatch(/^Hello, [A-Z]/)
    expect(previewText('{coins, plural, one {# coin} other {# coins}}', scope, n => (n === 'coins' ? 1 : undefined))).toBe('1 coin')
    expect(previewText('{coins, plural, one {# coin} other {# coins}}', scope, () => undefined)).toMatch(/coins$/)
    expect(previewText('Price {price_of(ale)}', scope)).toBe('Price ‹price_of(ale)›')
  })
})

describe('an empty Do (spec §16 #103)', () => {
  it('builds and passes flow on', () => {
    const program = testProgram({ convs: { main: { nodes: [line('a', 'Before.', { next: n('d') }), { uid: n('d'), type: 'do', do: [], next: n('b') }, line('b', 'After.', { next: n('end') }), end('end')] } } })
    const out = play(program, 'main', [0, 0])
    expect(out.join('\n')).toMatch(/Before\.[\s\S]*After\.[\s\S]*END/)
  })
})
