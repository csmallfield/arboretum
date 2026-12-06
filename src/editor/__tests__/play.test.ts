/*
 * play.test.ts — the Playtest controller, driven directly (no DOM): start
 * points (entry, node, scenario, talk-to with dispatch explanations), the
 * transcript, step back by replay (deterministic), scenario application,
 * keep-state, entity registration, the tools, save/restore, and "save state
 * as scenario" round-tripping through the project document.
 */

import { describe, expect, it } from 'vitest'
import { uidGenerator, type LayoutFile } from '@/bdf4'
import { ProjectDoc } from '../doc/ProjectDoc'
import { addScenario, layoutPathOf } from '../doc/ops'
import { PlayController, type Item } from '../play/PlayController'
import { waysideTexts } from './helpers'

function controller(doc = ProjectDoc.fromTexts(waysideTexts())): PlayController {
  const r = PlayController.build(doc.project, doc.revision)
  if (!r.ok) throw new Error(r.errors.map(e => e.message).join('\n'))
  return r.controller
}

/** Play on: advance lines, finish commands, accept checks, and pick options by `picks` in order; stop at the end or when picks run out. */
function playOn(c: PlayController, picks: number[] = [], limit = 200): void {
  for (let n = 0; n < limit; n++) {
    const s = c.step
    if (s.kind === 'line') c.input({ k: 'advance' })
    else if (s.kind === 'command') c.input({ k: 'command' })
    else if (s.kind === 'check') c.input({ k: 'check' })
    else if (s.kind === 'options') { if (!picks.length) return; c.input({ k: 'choose', index: picks.shift()! }) }
    else return
  }
}

const texts = (items: Item[]) => items.map(i => (i.k === 'line' ? `> ${i.speakerName}: ${i.text}` : i.k === 'pick' ? `* ${i.text}` : i.k === 'end' ? `= end${i.result ? ` ${i.result}` : ''}${i.abandoned ? ' abandoned' : ''}` : i.k)).filter(Boolean)

describe('PlayController', () => {
  it('plays a conversation from its start entry: lines, a menu, a blocking command, an include, a call and its return', () => {
    const c = controller()
    c.start({ kind: 'entry', conversation: 'inn/marta_greeting', entry: 'start' }, { seed: 7, partner: 'marta' })
    expect(c.items[0]).toMatchObject({ k: 'start' })
    expect(c.step.kind).toBe('line')
    expect(c.items.find(i => i.k === 'line')).toMatchObject({ speakerName: 'Marta Vell', at: { conversation: 'inn/marta_greeting', node: 'n_g096tvs85b' } })
    c.input({ k: 'advance' })
    expect(c.step.kind).toBe('options')
    const menu = c.step.kind === 'options' ? c.step.options.map(o => o.text) : []
    expect(menu).toContain('Pour me an ale.')
    // "Pour me an ale." runs a Do with a blocking play_anim
    c.input({ k: 'choose', index: menu.indexOf('Pour me an ale.') })
    playOn(c, [], 1)
    expect(c.items.some(i => i.k === 'command' && i.cmd === 'play_anim' && i.wait)).toBe(true)
    playOn(c)
    // an included topic option and a called conversation
    const s = c.step
    expect(s.kind).toBe('options')
    const opts = s.kind === 'options' ? s.options.map(o => o.text) : []
    const included = c.rt.step.kind === 'options' ? c.rt.step.options.findIndex(o => c.program.index.uids[o.uid] !== c.program.conversationUid('inn/marta_greeting')) : -1
    expect(included).toBeGreaterThanOrEqual(0)
    c.input({ k: 'choose', index: included })
    playOn(c)
    expect(c.items.some(i => i.k === 'include')).toBe(true)
    expect(c.items.some(i => i.k === 'return')).toBe(true)
    c.input({ k: 'choose', index: opts.indexOf('I need a room for the night.') })
    playOn(c, [0, 0, 0])
    expect(c.items.some(i => i.k === 'call' && i.conversation === 'inn/room_for_night')).toBe(true)
    expect(c.current).not.toBeNull()
  })

  it('step back replays to the previous decision with the same seed: the transcript is identical', () => {
    const c = controller()
    c.start({ kind: 'entry', conversation: 'inn/marta_greeting', entry: 'start' }, { seed: 3, partner: 'marta' })
    playOn(c, [1])
    const atSecondMenu = texts(c.items)
    const inputs = c.inputs.length
    playOn(c, [2, 0])
    expect(c.items.length).toBeGreaterThan(atSecondMenu.length)
    expect(c.stepBack()).toBe(true)
    expect(c.stepBack()).toBe(true)
    expect(texts(c.items)).toEqual(atSecondMenu)
    expect(c.inputs.length).toBe(inputs)
    expect(c.step.kind).toBe('options')
    // and forward again gives what it gave before
    playOn(c, [2, 0])
    const again = texts(c.items)
    c.stepBack(); c.stepBack()
    playOn(c, [2, 0])
    expect(texts(c.items)).toEqual(again)
  })

  it('a check proposes an outcome; any named outcome can be imposed; the transcript keeps both', () => {
    const c = controller()
    c.start({ kind: 'entry', conversation: 'inn/cellar_dispute', entry: 'start' }, { seed: 5, partner: 'oskar', roles: { brawler: 'dov' } })
    for (let n = 0; n < 50 && c.step.kind !== 'check'; n++) {
      const s = c.step
      if (s.kind === 'options') c.input({ k: 'choose', index: s.options.findIndex(o => !o.locked) })
      else if (s.kind === 'end') break
      else playOn(c, [], 1)
    }
    expect(c.step.kind).toBe('check')
    const s = c.step
    if (s.kind !== 'check') return
    const other = s.outcomes.find(o => o !== s.outcome)!
    c.input({ k: 'check', outcome: other })
    expect(c.items.find(i => i.k === 'check')).toMatchObject({ proposed: s.outcome, outcome: other })
  })

  it('starts from any node, and from a scenario with its state applied', () => {
    const c = controller()
    c.start({ kind: 'node', conversation: 'inn/marta_greeting', node: 'n_j5scyvzeqb' }, { seed: 1, partner: 'marta' })
    expect(c.step.kind).toBe('options')
    c.start({ kind: 'scenario', conversation: 'inn/marta_greeting', scenario: 's_032c7w0rrz' }, { seed: 1, partner: 'marta' })
    // the scenario: room paid, marta a friend, wits 5, stormy, ledger in hand, seed 7
    expect(c.variables().find(v => v.key === 'inn.room_paid')?.value).toBe(true)
    expect(c.gameVariables().find(v => v.key === 'stats.wits')?.value).toBe(5)
    expect(c.memory().seen.map(([k]) => k)).toContain('l_pcg5trpnv1')
    expect(c.step.kind).toBe('options')
    const menu = c.step.kind === 'options' ? c.step.options : []
    expect(menu.map(o => o.text)).not.toContain('I need a room for the night.')     // hidden: the room is paid
    expect(menu.find(o => o.text.startsWith('[Wits]'))?.locked).toBe(false)        // wits 5 unlocks it
  })

  it('talk to: dispatch chooses, and says why the others lost; a registered entity can be talked to', () => {
    const c = controller()
    c.start({ kind: 'talk', entity: 'marta', tag: 'talk' }, { seed: 1 })
    const d = c.items.find(i => i.k === 'dispatch')
    expect(d?.k === 'dispatch' && d.candidates.find(x => x.verdict === 'chosen')?.conversation).toBe('inn/marta_greeting')
    expect(d?.k === 'dispatch' && d.candidates.some(x => x.verdict === 'entity' || x.verdict === 'shadowed' || x.verdict === 'when')).toBe(true)

    c.input({ k: 'register', spec: { id: 'gen:pedlar_wren', type: 'Character', fields: { name: 'Wren', voice: 'f1' }, variables: { sells: true }, ephemeral: true } })
    const next = controller()
    next.start({ kind: 'talk', entity: 'gen:pedlar_wren', tag: 'talk' }, { seed: 1 }, c)      // keep state: Wren is still registered
    const d2 = next.items.find(i => i.k === 'dispatch')
    expect(d2?.k === 'dispatch' && d2.candidates.find(x => x.verdict === 'chosen')?.conversation).toBe('road/wandering_pedlar')
    expect(next.items.find(i => i.k === 'line')).toMatchObject({ speakerName: expect.any(String) })
  })

  it('state edits and tools are recorded, so a replay keeps them; save and restore return to the same step', () => {
    const c = controller()
    c.start({ kind: 'entry', conversation: 'inn/marta_greeting', entry: 'start' }, { seed: 2, partner: 'marta' })
    c.input({ k: 'setGame', key: 'stats.wits', value: 9 })
    c.input({ k: 'setVar', key: 'marta.rep', value: 'friend' })
    expect(c.variables().find(v => v.key === 'marta.rep')).toMatchObject({ text: 'friend', changed: true })
    playOn(c)
    const blob = c.save()!
    const at = c.step
    c.input({ k: 'evaluate', rule: 'haggle_bonus', args: { seller: 'marta' } })
    expect(c.tools.evaluate).toMatchObject({ k: 'evaluate', ok: true })
    c.input({ k: 'run', conversation: 'inn/raid_reaction', partner: 'marta' })
    expect(c.tools.run?.path.length).toBeGreaterThan(0)
    c.input({ k: 'bark', entity: 'marta', tag: 'bark' })
    expect(c.tools.bark?.lines.length).toBeGreaterThan(0)
    c.input({ k: 'choose', index: 0 })
    c.input({ k: 'restore', blob: JSON.parse(JSON.stringify(blob)) })
    expect(c.step).toEqual(at)
    c.restart()
    expect(c.gameVariables().find(v => v.key === 'stats.wits')?.value).not.toBe(9)    // restart: back to the baseline
  })

  it('save state as scenario: written to the layout file through the doc (one undo step), and playing it gives the same state', () => {
    const doc = ProjectDoc.fromTexts(waysideTexts())
    const c = controller(doc)
    c.start({ kind: 'node', conversation: 'inn/marta_greeting', node: 'n_j5scyvzeqb' }, { seed: 4, partner: 'marta' })
    c.input({ k: 'setGame', key: 'stats.wits', value: 6 })
    c.input({ k: 'setVar', key: 'inn.room_paid', value: true })
    const gen = uidGenerator(undefined, new Set(doc.project.index.scenarioByUid.keys()))
    const made = c.asScenario(gen('s'), 'Saved from Playtest')!
    expect(made.conversation).toBe('inn/marta_greeting')
    const path = layoutPathOf('dialogue/inn/marta_greeting.conv.json')
    doc.apply([{ path, value: addScenario(doc.value<LayoutFile>(path), made.scenario) }], 'Save state as scenario')
    expect(doc.diagnostics.filter(d => d.file === path)).toEqual([])
    const c2 = controller(doc)
    c2.start({ kind: 'scenario', conversation: 'inn/marta_greeting', scenario: made.scenario.uid }, { seed: 1 })
    expect(made.scenario.partner).toBe('marta')
    expect(c2.gameVariables().find(v => v.key === 'stats.wits')?.value).toBe(6)
    expect(c2.variables().find(v => v.key === 'inn.room_paid')?.value).toBe(true)
    expect(c2.step.kind).toBe('options')
    doc.undo()
    expect(doc.project.index.scenarioByUid.has(made.scenario.uid)).toBe(false)
  })

  it('a scenario saved while talking to a registered entity registers it too, and plays as the run did', () => {
    const doc = ProjectDoc.fromTexts(waysideTexts())
    const c = controller(doc)
    c.start({ kind: 'entry', conversation: 'road/bryn_farewell', entry: 'start' }, { seed: 1, partner: 'bryn' })
    c.input({ k: 'register', spec: { id: 'gen:wren', type: 'Character', fields: { name: 'Wren', voice: 'f' }, variables: { sells: true }, ephemeral: true } })
    const c2 = controller(doc)
    c2.start({ kind: 'talk', entity: 'gen:wren', tag: 'talk' }, { seed: 1 }, c)
    playOn(c2, [0])
    const made = c2.asScenario('s_aaaaaaaaaa', 'with Wren')!
    expect(made.scenario.partner).toBe('gen:wren')
    expect(made.dropped).toEqual([])
    expect(made.scenario.entities).toEqual([{ id: 'gen:wren', type: 'Character', fields: { name: 'Wren', voice: 'f' }, variables: { sells: true }, ephemeral: true }])
    const path = layoutPathOf(`dialogue/${made.conversation}.conv.json`)
    doc.apply([{ path, value: addScenario(doc.value<LayoutFile>(path), made.scenario) }], 'Save')
    expect(doc.diagnostics.filter(d => d.file === path)).toEqual([])
    const c3 = controller(doc)
    c3.start({ kind: 'scenario', conversation: made.conversation, scenario: made.scenario.uid }, { seed: 1 })
    expect(c3.step.kind).not.toBe('end')
    expect(c3.items.some(i => i.k === 'error')).toBe(false)
  })

  it('refuses to build a project with errors, naming them', () => {
    const t = waysideTexts()
    const p = 'dialogue/inn/patron_greeting.conv.json'
    const conv = JSON.parse(t[p])
    conv.nodes[0].speaker = 'nobody'
    const doc = ProjectDoc.fromTexts({ ...t, [p]: JSON.stringify(conv) })
    const r = PlayController.build(doc.project, doc.revision)
    expect(r.ok).toBe(false)
    expect(!r.ok && r.errors.map(e => e.code)).toContain('ref.unknown_speaker')
  })
})
