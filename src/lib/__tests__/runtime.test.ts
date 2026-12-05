import { describe, it, expect } from 'vitest'
import { DialogueRuntime, type Step } from '@/lib/runtime'
import { compose } from '@/lib/compose'
import type { ProjectFiles, DialogueEntry, BdfLink } from '@/types/bdf'
import { demoModel, exampleModel } from './fixtures'

/** deterministic RNG */
function lcg(seed = 1) { let s = seed; return () => (s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296 }

/** Build a one-module project from a compact entry list. */
function project(entries: (Partial<DialogueEntry> & { id: number; to?: (number | Partial<BdfLink> & { d: number })[] })[],
  variables: { name: string; type: 'bool' | 'int' | 'string' | 'enum'; default?: unknown; members?: string[]; scope?: 'global' | 'conversation' }[] = []) {
  let lid = 9000
  const files: ProjectFiles = {
    manifest: { kind: 'manifest', format: 'bdf', version: '0.3', template: 't', libraries: ['l'], content: [{ module_id: 'm', path: 'c' }] },
    template: { path: 't', doc: { kind: 'template', format: 'bdf', module: 'tpl', asset_types: {} } },
    libraries: [{ path: 'l', doc: { kind: 'library', format: 'bdf', module: 'lib', assets: [
      { id: 1, type: 'Character', is_pc: true, fields: [{ title: 'DisplayName', value: 'Hero', type: 'Text' }, { title: 'Title', value: 'Ser', type: 'Text' }] },
      { id: 2, type: 'Character', external_id: 'npc', fields: [{ title: 'DisplayName', value: 'Guard', type: 'Text' }] },
    ], variables } }],
    contents: [{ module_id: 'm', path: 'c', doc: { kind: 'content', format: 'bdf', module: 'm', conversations: [{
      id: 1, root_entry_id: entries[0].id,
      entries: entries.map(({ to, ...e }) => ({
        conversation_id: 1, role: 'say',
        ...(e.role === undefined || e.role === 'say' || e.role === 'hub' ? { speaker_module: 'lib', speaker_ref: 2 } : {}),
        ...e,
        fields: e.fields ?? [],
        outgoing_links: (to ?? []).map(t => {
          const { d, ...rest } = typeof t === 'number' ? { d: t } : t
          return { id: lid++, origin_conversation_id: 1, origin_entry_id: e.id, destination_conversation_id: 1, destination_entry_id: d, ...rest }
        }),
      } as DialogueEntry)),
    }] } }],
  }
  return compose(files).model
}
const text = (value: string) => [{ title: 'Text', value, type: 'Text' as const }]
const start = (rt: DialogueRuntime) => rt.start({ conversation: 'm:1' })
const line = (s: Step) => { expect(s.type).toBe('line'); return s.type === 'line' ? s.text : '' }
const menu = (s: Step) => { expect(s.type).toBe('menu'); return s.type === 'menu' ? s.options : [] }

describe('runtime: core flow', () => {
  it('walks say → say → end, rendering text before the effect', () => {
    const m = project([
      { id: 1, fields: text('{met: Back again. | Welcome, {pc.Title}!}'), effect: 'met = true', to: [2] },
      { id: 2, fields: text('Bye.'), ends_conversation: true },
    ], [{ name: 'met', type: 'bool' }])
    const rt = new DialogueRuntime(m)
    expect(line(start(rt))).toBe('Welcome, Ser!')
    expect(rt.vars.met).toBe(true)
    expect(line(rt.advance())).toBe('Bye.')
    expect(rt.advance()).toMatchObject({ type: 'end', reason: 'ends_conversation' })
    expect(line(start(rt))).toBe('Back again.')
  })

  it('offers choices as a menu; hidden vs locked follow visibility', () => {
    const m = project([
      { id: 1, fields: text('Halt.'), to: [2, 3, 4] },
      { id: 2, role: 'choice', fields: text('Pay'), condition: 'gold >= 30', visibility: 'locked', effect: 'gold -= 30', to: [5] },
      { id: 3, role: 'choice', fields: text('Sneak'), condition: 'false', to: [5] },
      { id: 4, role: 'choice', fields: text('Leave'), to: [5] },
      { id: 5, fields: text('Done.'), ends_conversation: true },
    ], [{ name: 'gold', type: 'int', default: 10 }])
    const rt = new DialogueRuntime(m)
    start(rt)
    let opts = menu(rt.advance())
    expect(opts.map(o => [o.text, o.locked])).toEqual([['Pay', true], ['Leave', false]])
    expect(rt.choose(0).type).toBe('menu')            // locked options cannot be chosen
    rt.setVar('gold', 50)
    start(rt)
    opts = menu(rt.advance())
    expect(opts[0].locked).toBe(false)
    expect(opts[0].speaker).toBe('Hero')              // speakerless choice falls back to the PC
    expect(line(rt.choose(0))).toBe('Done.')
    expect(rt.vars.gold).toBe(20)
  })

  it('link priority orders options; link conditions gate them', () => {
    const m = project([
      { id: 1, fields: text('?'), to: [{ d: 2, priority: 'Low' }, { d: 3, priority: 'High' }, { d: 4, condition: 'false' }] },
      { id: 2, role: 'choice', fields: text('low') }, { id: 3, role: 'choice', fields: text('high') }, { id: 4, role: 'choice', fields: text('never') },
    ])
    const rt = new DialogueRuntime(m)
    start(rt)
    expect(menu(rt.advance()).map(o => o.text)).toEqual(['high', 'low'])
  })

  it('Passthrough skips a failed node, Block removes it', () => {
    const m = project([
      { id: 1, fields: text('a'), to: [2] },
      { id: 2, fields: text('skipped'), condition: 'false', effect: 'x = 1', to: [3, 4] },
      { id: 3, fields: text('blocked'), condition: 'false', false_condition_action: 'Block' },
      { id: 4, fields: text('reached'), ends_conversation: true },
    ], [{ name: 'x', type: 'int' }])
    const rt = new DialogueRuntime(m)
    start(rt)
    expect(line(rt.advance())).toBe('reached')
    expect(rt.vars.x).toBe(0)                         // a skipped node's effect does not run
  })

  it('branch: first matching case wins, else default, else dead end', () => {
    const build = (def: boolean) => project([
      { id: 1, role: 'branch', to: [{ d: 2, condition: "mood == 'angry'" }, { d: 3, condition: 'mood == calm' }, ...(def ? [{ d: 4, branch: 'default' as const }] : [])] },
      { id: 2, fields: text('angry') }, { id: 3, fields: text('calm') }, { id: 4, fields: text('default') },
    ], [{ name: 'mood', type: 'enum', members: ['calm', 'angry', 'sad'], default: 'calm' }])
    const rt = new DialogueRuntime(build(true))
    expect(line(start(rt))).toBe('calm')
    rt.setVar('mood', 'angry'); expect(line(start(rt))).toBe('angry')
    rt.setVar('mood', 'sad'); expect(line(start(rt))).toBe('default')
    const rt2 = new DialogueRuntime(build(false), { variables: { mood: 'sad' } })
    expect(start(rt2)).toMatchObject({ type: 'end', reason: 'dead_end' })
  })

  it('silent nodes apply effects, emit events and are never shown', () => {
    const m = project([
      { id: 1, role: 'silent', effect: 'n += 2', to: [2] },
      { id: 2, role: 'silent', fields: text('open_gate'), to: [3] },
      { id: 3, fields: text('{n}'), ends_conversation: true },
    ], [{ name: 'n', type: 'int' }])
    const rt = new DialogueRuntime(m)
    expect(line(start(rt))).toBe('2')
    expect(rt.trace.filter(t => t.kind === 'event').map(t => t.message)).toEqual(['open_gate'])
  })

  it('hub variants: first visit, then the pool by mode', () => {
    const m = project([
      { id: 1, role: 'hub', fields: text('unused'), menu_variants: ['First', 'Again', 'Still here'], menu_mode: 'cycle', to: [2, 3] },
      { id: 2, role: 'choice', fields: text('loop'), to: [1] },
      { id: 3, role: 'choice', fields: text('bye'), ends_conversation: true },
    ])
    const rt = new DialogueRuntime(m)
    const seen = [line(start(rt))]
    for (let i = 0; i < 3; i++) { rt.advance(); seen.push(line(rt.choose(0))) }
    expect(seen).toEqual(['First', 'Again', 'Still here', 'Again'])
    rt.advance()
    expect(rt.choose(1)).toMatchObject({ type: 'end', reason: 'ends_conversation' })
  })

  it('checks route to success / failure and one-shot results stick', () => {
    const m = project([
      { id: 1, role: 'choice', fields: text('Persuade'), check: { input: 'skill', resolution: 'flat', difficulty: 'base + 2', persistence: 'one_shot', on_success: 9000, on_failure: 9001 }, to: [2, 3] },
      { id: 2, fields: text('yes'), to: [1] }, { id: 3, fields: text('no'), to: [1] },
    ], [{ name: 'skill', type: 'int', default: 5 }, { name: 'base', type: 'int', default: 2 }])
    const rt = new DialogueRuntime(m)
    start(rt)
    const s = rt.choose(0)
    expect(s).toMatchObject({ type: 'check', check: { inputValue: 5, difficulty: 4, rollFn: 'none' } })
    expect(rt.rollCheck().success).toBe(true)
    expect(line(rt.resolveCheck(false))).toBe('no')
    rt.advance()                                       // back to the choice
    expect(line(rt.choose(0))).toBe('no')              // remembered: no second roll
  })

  it('dice checks honour the resolution model', () => {
    const m = exampleModel()
    const rt = new DialogueRuntime(m, { random: lcg(3), inventory: { guild_seal: 1 } })
    rt.start({ conversation: 'region_north:100' })
    let s = rt.advance()
    while (s.type === 'menu') s = rt.choose(0)
    expect(s.type).toBe('check')
    const r = rt.rollCheck()
    expect(r.detail).toMatch(/^rolled \d \+ \d \+ \d+ = \d+ vs \d+/)
    expect(rt.resolveCheck(r.success).type).toBe('line')
  })

  it('conversation-scoped variables reset on start; globals persist', () => {
    const m = project([{ id: 1, fields: text('x'), effect: 'c = 1; g = 1', ends_conversation: true }],
      [{ name: 'c', type: 'int', scope: 'conversation' }, { name: 'g', type: 'int' }])
    const rt = new DialogueRuntime(m)
    start(rt); expect(rt.vars).toMatchObject({ c: 1, g: 1 })
    rt.start({ entry: 'm:1' }); expect(rt.vars.g).toBe(1)
    const rt2 = new DialogueRuntime(project([{ id: 1, fields: text('{c}'), ends_conversation: true }], [{ name: 'c', type: 'int', scope: 'conversation' }]), { variables: { c: 9 } })
    expect(line(start(rt2))).toBe('0')
  })

  it('builtins: visits, inventory, random range', () => {
    const m = project([
      { id: 1, fields: text("{visit_count(1)} {visited(2)} {has_item('key')} {item_count('coin')} {random(3, 3)}"), to: [2] },
      { id: 2, fields: text('{visited(1)}'), to: [1] },
    ])
    const rt = new DialogueRuntime(m, { inventory: { coin: 4 } })
    expect(line(start(rt))).toBe('1 false false 4 3')
    expect(line(rt.advance())).toBe('true')
    expect(line(rt.advance())).toBe('2 true false 4 3')
  })

  it('a silent loop ends with an error instead of hanging', () => {
    const m = project([{ id: 1, role: 'silent', to: [2] }, { id: 2, role: 'silent', to: [1] }])
    expect(start(new DialogueRuntime(m))).toMatchObject({ type: 'end', reason: 'error' })
  })

  it('broken expressions are logged, never thrown', () => {
    const m = project([{ id: 1, fields: text('hi {1 / 0}'), condition: 'a ==', false_condition_action: 'Passthrough', effect: 'x = = 1', to: [2] }, { id: 2, fields: text('ok') }])
    const rt = new DialogueRuntime(m)
    expect(() => start(rt)).not.toThrow()
    expect(rt.trace.some(t => t.kind === 'error')).toBe(true)
  })
})

describe('runtime: bundled projects', () => {
  /** random-walk every conversation; nothing may throw, hang or hit an error end */
  for (const [name, model] of [['example', exampleModel()], ['demo_001', demoModel()]] as const) {
    it(`${name}: 200 random walks per conversation finish cleanly`, () => {
      const rnd = lcg(42)
      const reasons = new Set<string>()
      for (const ck of Object.keys(model.conversations)) {
        for (let run = 0; run < 200; run++) {
          const rt = new DialogueRuntime(model, { random: rnd, inventory: run % 2 ? { guild_seal: 1 } : {} })
          let s = rt.start({ conversation: ck })
          let steps = 0
          while (s.type !== 'end' && steps++ < 300) {
            if (s.type === 'line') s = rt.advance()
            else if (s.type === 'menu') {
              const open = s.options.map((o, i) => (o.locked ? -1 : i)).filter(i => i >= 0)
              s = rt.choose(open[Math.floor(rnd() * open.length)])
            } else if (s.type === 'check') s = rt.resolveCheck(rt.rollCheck().success)
            else break
          }
          if (s.type === 'end') reasons.add(s.reason)
          expect(rt.trace.filter(t => t.kind === 'error'), `${ck} run ${run}`).toEqual([])
        }
      }
      // the example dead-ends by design when the player lacks the guild seal
      // (its only option is then locked) — the demo must always reach an ending
      expect([...reasons].sort()).toEqual(name === 'example' ? ['dead_end', 'ends_conversation'] : ['ends_conversation'])
    })
  }

  it('demo hub loops back and picks return prompts', () => {
    const rt = new DialogueRuntime(demoModel(), { random: lcg(5) })
    rt.start({ conversation: 'main:1012' })
    const lines: string[] = []
    let s = rt.step
    for (let i = 0; i < 12 && s.type !== 'end'; i++) {
      if (s.type === 'line') { lines.push(s.text); s = rt.advance() } else if (s.type === 'menu') s = rt.choose(0)
    }
    expect(lines[0]).toBe('Evening traveler.')
    expect(lines).toContain('What can I do for you?')
  })
})
