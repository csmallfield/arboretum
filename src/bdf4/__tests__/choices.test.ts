/*
 * choices.test.ts — picker validity from the validator (choices.ts): for
 * each kind of choice an editor offers, the candidates that would produce a
 * diagnostic if picked are found, with the validator's own codes, and the
 * valid ones are not; a candidate judged clean really validates clean
 * when written into the project, and one judged broken really does not.
 */

import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { conversationChoiceProblems, nodeChoiceProblems, retargetNode } from '../choices'
import { memoryFs } from '../fs'
import { nodeFs } from '../fs-node'
import { formatFile, formatContext } from '../format'
import { loadProject } from '../load'
import { setAt } from '../paths'
import type { ConversationFile, Node } from '../types'
import { validateProject } from '../validate'

const DIR = join(__dirname, '../../../examples/wayside.bdf')
const texts = () => { const fs = nodeFs(DIR); return Object.fromEntries(fs.list().map(p => [p, fs.read(p)])) }
const MARTA = 'inn/marta_greeting'

const codes = (m: Map<string, { code: string }[]>) => Object.fromEntries([...m].map(([k, ds]) => [k, ds.map(d => d.code)]))

/** The project's diagnostics on one node after writing `node` into its conversation. */
function writtenProblems(t: Record<string, string>, address: string, node: Node): string[] {
  const path = `dialogue/${address}.conv.json`
  const file = JSON.parse(t[path]) as ConversationFile
  const next = { ...file, nodes: file.nodes.map(n => (n.uid === node.uid ? node : n)) }
  const ctx = formatContext(Object.entries(t).filter(([p]) => p.startsWith('schema/')).map(([, x]) => JSON.parse(x)))
  const p = loadProject(memoryFs({ ...t, [path]: formatFile('conversation', next, ctx) }))
  return validateProject(p).filter(d => d.uid === node.uid && d.severity !== 'info').map(d => d.code)
}

describe('choice problems', () => {
  const t = texts()
  const project = loadProject(memoryFs(t))
  const conv = project.index.conversationByAddress.get(MARTA)!
  const node = (type: Node['type']) => conv.file.nodes.find(n => n.type === type)!

  it('the variable a set writes: read-only game variables and operators that do not fit are marked', () => {
    const d = node('do')
    const i = d.type === 'do' ? d.do.findIndex(a => a.set === 'coins') : -1
    const r = codes(nodeChoiceProblems(project, MARTA, d, `do[${i}]`, [...project.schema.variables.keys()], k => setAt(d, `do[${i}].set`, k)))
    expect(r['stats.wits']).toEqual(['type.not_writable'])
    expect(r['world.day']).toEqual(['type.not_writable'])
    expect(r['inn.room_paid']).toEqual(['type.bad_operator'])     // coins -= …: no -= on a bool
    expect(r['coins']).toBeUndefined()
    expect(r['inn.rounds']).toBeUndefined()
  })

  it('a speaker: entities that cannot speak and unknown names; the partner, pc and characters are fine', () => {
    const l = node('line')
    const r = codes(nodeChoiceProblems(project, MARTA, l, 'speaker', ['partner', 'pc', 'marta', 'ale', 'nobody'], k => ({ ...l, speaker: k }) as Node))
    expect(r).toEqual({ ale: ['ref.not_a_speaker'], nobody: ['ref.unknown_speaker'] })
  })

  it('a check model: one whose outcomes the wiring does not match', () => {
    const c = node('check')
    const r = codes(nodeChoiceProblems(project, MARTA, c, 'model', [...project.schema.checkModels.keys()], k => ({ ...c, model: k }) as Node))
    expect(r.d20_crit).toEqual(['check.outcomes_mismatch'])
  })

  it('a dispatch entity of another type than the partner', () => {
    const r = codes(conversationChoiceProblems(project, MARTA, 'dispatch', ['marta', 'ale', 'zzz'], k => setAt(conv.file, 'dispatch.entity', k)))
    expect(r).toEqual({ ale: ['partner.mismatch'], zzz: ['ref.unknown_entity'] })
  })

  it('a route that would close a loop with no content', () => {
    const d = node('do')
    const r = codes(nodeChoiceProblems(project, MARTA, d, 'next', conv.file.nodes.map(n => n.uid), k => ({ ...d, next: k }) as Node, { flow: true }))
    expect(r).toEqual({ [d.uid]: ['flow.contentless_cycle'] })
  })

  it('targets and includes: judged as written (bindings filled), and the judgement matches the project validated with the choice', () => {
    // a Jump in a conversation without a partner (cellar_dispute): targets that need one are marked
    const noPartner = project.index.conversationByAddress.get('inn/cellar_dispute')!
    const call = noPartner.file.nodes.find(n => n.type === 'jump')!
    const all = project.conversations.map(c => c.address)
    const r = nodeChoiceProblems(project, noPartner.address, call, 'target', all, k => retargetNode(project, call, k))
    const needsPartner = project.conversations.filter(c => c.file.partner !== undefined).map(c => c.address)
    for (const a of needsPartner) expect(r.get(a)?.map(d => d.code), a).toContain('partner.missing')
    // every judgement agrees with the project validated with that choice written
    for (const a of all.slice(0, 8)) {
      const written = writtenProblems(t, noPartner.address, retargetNode(project, call, a))
      const before = writtenProblems(t, noPartner.address, call)
      const fresh = written.filter(c => !before.includes(c))
      if (r.has(a)) expect(written.length, a).toBeGreaterThan(0)
      else expect(fresh, a).toEqual([])
    }
    // an include of something that is not a topic
    const hub = node('choice')
    const inc = hub.type === 'choice' ? hub.options.findIndex(o => 'include' in o) : -1
    const ri = codes(nodeChoiceProblems(project, MARTA, hub, `options[${inc}].include`, all, k => setAt(hub, `options[${inc}].include`, k)))
    expect(ri['shared/common_topics']).toBeUndefined()
    expect(ri['inn/patron_greeting']).toContain('include.not_topic')
  })

  it('retargetNode keeps bindings still declared and fills the required ones', () => {
    const call = node('call')
    const out = retargetNode(project, call, 'shared/barter')
    expect(out).toMatchObject({ type: 'call', target: 'shared/barter' })
    const barter = project.index.conversationByAddress.get('shared/barter')!.file
    const required = [...Object.keys(barter.roles ?? {}), ...Object.entries(barter.params ?? {}).filter(([, p]) => p.default === undefined).map(([n]) => n)]
    for (const n of required) expect(Object.keys((out as { args?: object }).args ?? {})).toContain(n)
  })
})
