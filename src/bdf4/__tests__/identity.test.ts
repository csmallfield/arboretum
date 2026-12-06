/*
 * identity.test.ts — rows and board items have stable uids (k_ for Select
 * cases and include rows, b_ for layout backdrops and notes); backdrop
 * colours are swatch names; scenarios may register runtime entities.
 */

import { withoutExampleLocaleInfo } from './helpers'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildPack } from '../build'
import { renewNodes, renewUids } from '../clone'
import { formatFiles } from '../format'
import { memoryFs } from '../fs'
import { nodeFs } from '../fs-node'
import { parseJson } from '../json'
import { loadProject } from '../load'
import { playtest, scenarioStart } from '../mock-host'
import { memorySource } from '../pack'
import { Program } from '../program'
import type { ConversationFile, LayoutFile, SelectNode } from '../types'
import { isUid, seededRandom, uidGenerator } from '../uid'
import { validateProject } from '../validate'
import { Workspace } from '../workspace'

const WAYSIDE = join(__dirname, '../../../examples/wayside.bdf')
type Obj = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

function wayside(): Record<string, unknown> {
  const fs = nodeFs(WAYSIDE)
  return Object.fromEntries(fs.list().map(p => [p, parseJson(fs.read(p)).value]))
}
const MARTA = 'dialogue/inn/marta_greeting.conv.json'
const MARTA_LAYOUT = 'dialogue/inn/marta_greeting.layout.json'
const codes = (values: Record<string, unknown>) => withoutExampleLocaleInfo(validateProject(loadProject(memoryFs(formatFiles(values))))).map(d => `${d.code} @ ${d.file} ${d.path ?? ''}`)

describe('row and board uids', () => {
  it('Wayside gives every case, include row, backdrop and note a uid', () => {
    const p = loadProject(nodeFs(WAYSIDE))
    let rows = 0
    for (const c of p.conversations) {
      for (const n of c.file.nodes) {
        if (n.type === 'select') for (const cs of n.cases) { expect(isUid(cs.uid, 'k')).toBe(true); rows++ }
        if (n.type === 'choice') for (const o of n.options) if ('include' in o) { expect(isUid(o.uid, 'k')).toBe(true); rows++ }
      }
      for (const b of [...(c.layout?.backdrops ?? []), ...(c.layout?.notes ?? [])]) { expect(isUid(b.uid, 'b')).toBe(true); rows++ }
    }
    expect(rows).toBeGreaterThan(10)
    expect(p.index.rowByUid.size).toBe(rows)
  })

  it('reports a missing case uid as a missing member and a repeated one as a duplicate', () => {
    const v = wayside() as Record<string, Obj>
    const sel = (v[MARTA].nodes as Obj[]).find(n => n.type === 'select')!
    delete sel.cases[0].uid
    expect(codes(v)).toContain(`struct.missing_member @ ${MARTA} ${'nodes[' + (v[MARTA].nodes as Obj[]).indexOf(sel) + '].cases[0]'}`)
    const w = wayside() as Record<string, Obj>
    const sel2 = (w[MARTA].nodes as Obj[]).find(n => n.type === 'select')!
    sel2.cases[1].uid = sel2.cases[0].uid
    expect(codes(w).filter(c => c.startsWith('uid.duplicate'))).toHaveLength(1)
    const x = wayside() as Record<string, Obj>
    x[MARTA_LAYOUT].notes[0].uid = x[MARTA_LAYOUT].backdrops[0].uid
    expect(codes(x)).toEqual([`uid.duplicate @ ${MARTA_LAYOUT} notes[0].uid`])
  })

  it('keeps case uids out of the pack: the runtimes never see them', () => {
    const built = buildPack(loadProject(nodeFs(WAYSIDE)))
    expect(built.ok).toBe(true)
    if (built.ok) expect(JSON.stringify(built.pack)).not.toMatch(/"k_[0-9a-z]{10}"/)
  })

  it('incremental refresh reports a duplicate row uid like a full load, and withdraws it', () => {
    const v = wayside()
    const ws = new Workspace(Object.fromEntries(Object.entries(v).map(([p, x]) => [p, { value: x }])))
    const conv = structuredClone(v[MARTA]) as ConversationFile
    const sel = conv.nodes.find((n): n is SelectNode => n.type === 'select')!
    sel.cases[1] = { ...sel.cases[1], uid: sel.cases[0].uid }
    ws.set(MARTA, { value: conv })
    const full = validateProject(loadProject(memoryFs(formatFiles({ ...v, [MARTA]: conv }))))
    expect(ws.diagnostics).toEqual(full)
    ws.set(MARTA, { value: v[MARTA] })
    expect(withoutExampleLocaleInfo(ws.diagnostics)).toEqual([])
  })

  it('renewUids gives rows and board items fresh uids and rewrites seen() by span, not by text', () => {
    const p = loadProject(nodeFs(WAYSIDE))
    const c = p.index.conversationByAddress.get('inn/marta_greeting')!
    const line = c.file.nodes.find(n => n.type === 'line')!
    const lineUid = line.type === 'line' ? line.variants[0].uid : ''
    // a seen() of an own line, and the same uid inside a string literal that must not change
    const file: ConversationFile = { ...c.file, nodes: c.file.nodes.map(n => (n.uid === line.uid ? { ...n, when: `seen(${lineUid}) or '${lineUid}' == 'x'` } : n)) }
    const r = renewUids(file, c.layout, uidGenerator(seededRandom(3)))
    const copied = r.file.nodes.find(n => n.uid === r.uids.get(line.uid))!
    expect(copied.when).toBe(`seen(${r.uids.get(lineUid)}) or '${lineUid}' == 'x'`)
    const sel = r.file.nodes.find((n): n is SelectNode => n.type === 'select')!
    const old = c.file.nodes.find((n): n is SelectNode => n.type === 'select')!
    expect(sel.cases.map(x => x.uid)).toEqual(old.cases.map(x => r.uids.get(x.uid)))
    const layout = r.layout as LayoutFile
    expect(layout.backdrops![0].uid).toBe(r.uids.get(c.layout!.backdrops![0].uid))
    expect(layout.notes![0].uid).not.toBe(c.layout!.notes![0].uid)
  })

  it('renewNodes keeps routing inside the copied set and opens ports that left it', () => {
    const p = loadProject(nodeFs(WAYSIDE))
    const c = p.index.conversationByAddress.get('inn/marta_greeting')!
    const hub = c.file.nodes.find(n => n.type === 'choice')!
    const greeting = c.file.nodes.find(n => n.uid === c.file.entries.start)!
    const r = renewNodes([greeting, hub], uidGenerator(seededRandom(9)))
    const [g2, h2] = r.nodes
    expect(g2.type === 'line' && g2.next).toBe(h2.uid)                  // greeting → hub followed the copy
    if (h2.type === 'choice') {
      for (const o of h2.options) if (!('include' in o)) expect(o.next === undefined || o.next === h2.uid).toBe(true)
      expect(h2.options.find(o => 'include' in o)).toMatchObject({ include: 'shared/common_topics' })   // addresses stay
    }
  })
})

describe('backdrop colours', () => {
  it('accepts swatch names and rejects CSS colours', () => {
    const v = wayside() as Record<string, Obj>
    v[MARTA_LAYOUT].backdrops[0].color = '#3b5b7a'
    expect(codes(v)).toEqual([`layout.bad_color @ ${MARTA_LAYOUT} backdrops[0].color`])
  })
})

describe('scenario entities', () => {
  const withEntity = (patch: (s: Obj) => void) => {
    const v = wayside() as Record<string, Obj>
    const s = v[MARTA_LAYOUT].scenarios[0]
    s.entities = [{ id: 'gen:vendor_1', type: 'Character', fields: { name: 'Ansel', voice: 'm2' }, variables: { rep: 'friend' } }]
    patch(s)
    return v
  }

  it('lets a scenario register a runtime entity and name it as partner, in variables and in seen keys', () => {
    const v = withEntity(s => { s.partner = 'gen:vendor_1'; s.variables['gen:vendor_1.rep'] = 'ally' })
    expect(codes(v)).toEqual([])
  })

  it('checks the entity like an authored one', () => {
    expect(codes(withEntity(s => { s.entities[0].id = 'vendor_1' }))).toEqual([`entity.bad_id @ ${MARTA_LAYOUT} scenarios[0].entities[0].id`])
    expect(codes(withEntity(s => { s.entities[0].type = 'Robot' }))).toEqual([`ref.unknown_type @ ${MARTA_LAYOUT} scenarios[0].entities[0].type`])
    expect(codes(withEntity(s => { delete s.entities[0].fields.voice }))).toEqual([`binding.missing @ ${MARTA_LAYOUT} scenarios[0].entities[0]`])
    expect(codes(withEntity(s => { s.entities[0].variables = { mood: 'x' } }))).toEqual([`entity.unknown_variable @ ${MARTA_LAYOUT} scenarios[0].entities[0].variables.mood`])
    expect(codes(withEntity(s => { s.entities.push({ ...s.entities[0] }) }))).toEqual([`decl.duplicate @ ${MARTA_LAYOUT} scenarios[0].entities[1].id`])
    // an unregistered runtime id is still unknown
    expect(codes(withEntity(s => { s.partner = 'gen:nobody' }))).toEqual([`ref.unknown_entity @ ${MARTA_LAYOUT} scenarios[0].partner`])
  })

  it('warns when a partnered conversation\'s scenario names no partner', () => {
    expect(codes(withEntity(s => { delete s.partner }))).toEqual([`scenario.no_partner @ ${MARTA_LAYOUT} scenarios[0]`])
  })

  it('registers the entities before the scenario starts, through the same path as conformance', () => {
    const v = withEntity(s => { s.partner = 'gen:vendor_1'; s.entities[0].ephemeral = true })
    const project = loadProject(memoryFs(formatFiles(v)))
    const built = buildPack(project)
    expect(built.ok).toBe(true)
    if (!built.ok) return
    const s = project.index.conversationByAddress.get('inn/marta_greeting')!.layout!.scenarios![0]
    const { setup, start } = scenarioStart(s)
    const { rt, host, problems } = playtest(new Program(memorySource(built.pack)), setup)
    expect(problems).toEqual([])
    expect(rt.entities.registered.get('gen:vendor_1')).toEqual({ ephemeral: true })
    expect(host.ephemeral.has('gen:vendor_1')).toBe(true)
    const step = rt.start('inn/marta_greeting', start)
    expect(step.kind).not.toBe('end')
  })
})
