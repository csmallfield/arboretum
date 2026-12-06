/*
 * save.test.ts — save state and restore (spec §10.4).
 *
 * The property that matters: at ANY step, restoring a save into a fresh
 * runtime and giving it the same inputs produces the same remaining
 * transcript. It is checked at every step of every Wayside conformance case.
 */

import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildPack } from '../build'
import { Runner } from '../conformance'
import { nodeFs } from '../fs-node'
import { loadProject } from '../load'
import { MockHost, playtest } from '../mock-host'
import { memorySource } from '../pack'
import { Program } from '../program'
import { Runtime } from '../runtime'
import { end, l, line, n, opt, testPack, testProgram, type TestProject } from './helpers'
import { waysideCases } from './wayside-cases'
import { AFTER_CHANGE_CHECK, AFTER_CHANGE_PROJECT } from './after-change-case'

describe('the save/restore property', () => {
  const project = loadProject(nodeFs(join(__dirname, '../../../examples/wayside.bdf')))
  const built = buildPack(project)
  if (!built.ok) throw new Error('Wayside must build')
  const program = new Program(memorySource(built.pack))
  const cases = waysideCases(project, program)

  it('restoring at every step of every Wayside case continues with the same transcript', () => {
    let restores = 0
    const inOptionDo = new Set<string>()
    const states = new Set<string>()
    for (const c of cases) {
      const r = new Runner(program, c)
      // a save after the dialogue ended restores to an end step without its result (the host
      // already had it), so the property is checked at every other step
      const snapshots = []
      do if (r.resting !== 'end') snapshots.push(r.snapshot())
      while (r.tick())
      expect(r.out, c.name).toEqual(c.transcript)
      for (const s of snapshots) {
        const resumed = new Runner(program, c, s)
        while (resumed.tick()) { /* continue */ }
        // restoring presents the resting step again, rendering its text now, which may read the host
        // again; transcripts record which host values were read, not how often (§17), so nothing differs
        expect(resumed.out, `${c.name} restored after ${s.out.length} lines`).toEqual(c.transcript)
        restores++
        // where the save rested: a blocking command inside an option's do, in an included or a called conversation
        const blob = s.blob as { parked?: unknown; closing?: { waiting?: unknown }; entities: unknown[]; stack: unknown[] }
        if (blob.parked) states.add(blob.stack.length ? 'parked beside a running dialogue' : 'parked')
        if (blob.closing?.waiting) states.add('waiting on a deferred blocking command')
        if (blob.entities.length) states.add('registered entities')
        const stack = (s.blob as { stack: { conversation: string; node: string; rest?: { kind: string; in?: string } }[] }).stack
        const top = stack[stack.length - 1]
        if (top?.rest?.kind === 'command' && top.rest.in === 'option' && stack.length > 1) {
          // the caller waits; its node says on what: a Call (a call) or a Choice (an include)
          const below = stack[stack.length - 2]
          inOptionDo.add(program.conversation(below.conversation)?.nodes.get(below.node)?.type === 'call' ? 'call' : 'include')
        }
      }
    }
    expect(restores).toBeGreaterThan(cases.length * 3)
    expect([...inOptionDo].sort()).toEqual(['call', 'include'])
    expect([...states].sort()).toEqual(['parked', 'parked beside a running dialogue', 'registered entities', 'waiting on a deferred blocking command'])
  })
})

describe('save blobs', () => {
  const P: TestProject = {
    schema: { variables: { 'f.n': { type: 'int', default: 0 } } },
    convs: {
      main: { nodes: [
        line('a', ['One', 'Two'], { pick: 'shuffle', next: n('call'), do: [{ set: 'f.n', op: '+=', to: '1' }, { cmd: 'ping', args: { n: '7' }, at: 'end' }] }),
        { uid: n('call'), type: 'call', target: 'sub', args: { k: '4' }, next: n('after') },
        line('after', 'After ({result}).', { next: n('e') }),
        end('e'),
      ] },
      sub: { kind: 'topic', params: { k: { type: 'int', default: 0 } }, nodes: [
        { uid: n('s.menu'), type: 'choice', options: [opt('s.go', 'Go {k}', 's.end')] },
        end('s.end', { result: 'went' }),
      ] },
    },
  }

  it('holds only dialogue-owned state, with sorted keys, and survives JSON', () => {
    const { rt } = playtest(testProgram(P))
    rt.start('main')
    rt.advance()
    const blob = rt.save()
    expect(blob).toMatchObject({
      format: 'bdf-save', version: 4, variables: { 'f.n': 1 },
      deferred: [{ cmd: 'ping', args: [{ name: 'n', value: 7 }] }],
      stack: [{ node: n('call') }, { node: n('s.menu'), params: { k: 4 }, rest: { kind: 'options', options: [{ uid: l('s.go'), locked: false }] } }],
    })
    expect(Object.keys(blob.seen)).toEqual([...Object.keys(blob.seen)].sort())
    expect(JSON.parse(JSON.stringify(blob))).toEqual(blob)
    expect(rt.save()).toEqual(blob)
  })

  it('restores mid-call and continues, delivering deferred commands at the end', () => {
    const program = testProgram(P)
    const a = playtest(program)
    a.rt.start('main')
    const atMenu = a.rt.advance()
    const blob = JSON.parse(JSON.stringify(a.rt.save()))
    const host = new MockHost(program)
    const b = new Runtime(program, { host })
    const report = b.restore(blob)
    expect(report).toMatchObject({ ok: true, contentChanged: false, errors: [] })
    expect(report.step).toEqual(atMenu)
    const s = b.choose(0)
    expect(s.kind === 'line' && s.text).toBe('After (went).')
    expect(b.advance()).toEqual({ kind: 'end' })
    expect(host.commands.map(x => `${x.cmd} ${x.deferred}`)).toEqual(['ping true'])
  })

  it('tolerates stale content: drops unknown entries and unwinds a frame whose node is gone', () => {
    const v1 = testProgram(P)
    const a = playtest(v1)
    a.rt.start('main')
    a.rt.advance()
    const blob = JSON.parse(JSON.stringify(a.rt.save()))
    blob.variables['gone.var'] = 3
    blob.variables['f.n'] = 'not a number'
    blob.seen['l_0000000000'] = 2
    blob.deferred.push({ cmd: 'retired_command', args: [], node: n('a') })

    // v2: the sub-conversation's menu got a new uid (a different node)
    const pack2 = testPack(P)
    const sub = Object.values(pack2.chunks).find(ch => ch.address === 'sub')!
    sub.nodes[0].uid = n('s.menu2')
    sub.entries.start = n('s.menu2')
    pack2.index.uids = Object.fromEntries(Object.entries(pack2.index.uids).filter(([u]) => u !== n('s.menu')).concat([[n('s.menu2'), sub.uid]]))
    const v2 = new Program(memorySource(pack2))
    const b = new Runtime(v2, { host: new MockHost(v2) })
    const report = b.restore(blob)
    expect(report.contentChanged).toBe(true)
    expect(report.errors.map(e => e.code)).toEqual(['save.bad_value', 'save.unknown_variable', 'save.unknown_uid', 'save.unknown_uid', 'save.unknown_command', 'save.stale_frame'])
    // the caller resumes as if the call had ended without a result
    expect(report.step.kind === 'line' && report.step.text).toBe('After ().')
    expect(b.deferred.map(d => d.cmd)).toEqual(['ping'])
  })

  it('is refused unless the runtime rests: from inside a host callback save() returns null (save.refused)', () => {
    const program = testProgram(P)
    const host = new MockHost(program)
    const rt = new Runtime(program, { host })
    const inside: unknown[] = []
    host.onCommand = () => inside.push(rt.save())
    rt.start('main')
    rt.advance()
    rt.choose(0)
    rt.advance()
    expect(inside.length).toBeGreaterThan(0)
    expect(inside.every(b => b === null)).toBe(true)
    expect(rt.errors.some(e => e.code === 'save.refused')).toBe(true)
    // between steps it works
    expect(rt.save()).not.toBeNull()
  })

  it('a resting command that no longer matches its action (a stale pack) unwinds that frame', () => {
    const program = testProgram({
      schema: {},
      convs: { main: { nodes: [
        line('a', 'Hi.', { next: n('e'), do: [{ cmd: 'wave', args: { who: 'ann' } }] }),
        end('e'),
      ] } },
    })
    const a = playtest(program)
    expect(a.rt.start('main').kind).toBe('command')
    const blob = JSON.parse(JSON.stringify(a.rt.save()))
    expect(blob.stack[0].rest).toEqual({ kind: 'command', in: 'node', index: 0, variant: l('a.0'), cmd: 'wave', args: [{ name: 'who', value: 'ann' }] })
    blob.stack[0].rest.index = 1
    const b = playtest(program)
    expect(b.rt.restore(blob).errors.map(e => e.code)).toEqual(['save.stale_frame'])
  })

  it('ends the dialogue when no saved frame is still valid, and refuses blobs that are not saves', () => {
    const program = testProgram(P)
    const a = playtest(program)
    a.rt.start('main')
    const blob = JSON.parse(JSON.stringify(a.rt.save()))
    blob.stack[0].conversation = 'c_0000000000'
    const host = new MockHost(program)
    const b = new Runtime(program, { host })
    expect(b.restore(blob).step).toEqual({ kind: 'end' })
    expect(host.commands.map(x => x.cmd)).toEqual(['ping'])
    expect(b.restore({ format: 'bdf-save', version: 1 })).toMatchObject({ ok: false, errors: [{ code: 'save.bad_format' }] })
    expect(b.restore(null).ok).toBe(false)
  })

  it('restores while resting on a blocking command inside an option\'s do, in an included and in a called conversation', () => {
    const Q: TestProject = {
      schema: { variables: { 'f.n': { type: 'int', default: 0 } } },
      convs: {
        main: { partner: 'ref:Person', nodes: [
          { uid: n('hub'), type: 'choice', options: [{ include: 'inc' }, opt('go', 'Call it.', 'call'), opt('bye', 'Bye.', 'e')] },
          { uid: n('call'), type: 'call', target: 'sub', next: n('hub') },
          end('e'),
        ] },
        inc: { kind: 'topic', partner: 'ref:Person', memory: 'per_partner', nodes: [
          { uid: n('i.menu'), type: 'choice', options: [opt('i.wave', 'Wave.', 'i.end', { once: true, do: [{ cmd: 'wave', args: { who: 'partner' } }, { set: 'f.n', op: '+=', to: '1' }] })] },
          end('i.end'),
        ] },
        sub: { kind: 'topic', nodes: [
          { uid: n('s.menu'), type: 'choice', options: [opt('s.wave', 'Wave back.', 's.end', { do: [{ cmd: 'wave', args: { who: 'pc' } }, { set: 'f.n', op: '+=', to: '10' }] })] },
          end('s.end'),
        ] },
      },
    }
    const program = testProgram(Q)
    for (const [first, second] of [[0, -1], [1, 0]] as const) {
      const a = playtest(program)
      a.rt.start('main', { partner: 'ann' })
      let s = a.rt.choose(first)
      if (second >= 0) s = a.rt.choose(second)
      expect(s.kind).toBe('command')
      const blob = JSON.parse(JSON.stringify(a.rt.save()))
      // the caller waits (no descriptor; its node says how); the callee rests on the command, in its option's do list
      expect(blob.stack.map((f: { rest?: { kind: string } }) => f.rest?.kind ?? 'waiting')).toEqual(['waiting', 'command'])
      expect(blob.stack[1].rest).toMatchObject({ in: 'option', option: first === 0 ? l('i.wave') : l('s.wave'), index: 0, cmd: 'wave' })
      const b = new Runtime(program, { host: new MockHost(program) })
      expect(b.restore(blob).step).toEqual(s)
      // the rest of the option's actions run after the command, then its next; the menu comes back
      expect(b.commandDone().kind).toBe('options')
      expect(b.vars.values.get('f.n')).toEqual({ t: 'int', v: first === 0 ? 1 : 10 })
      if (first === 0) expect(b.seen.get(`${l('i.wave')}@ann`)).toBe(1)
    }
  })

  it('keys per-partner memory as uid@castId and drops stale keys on restore', () => {
    const Q: TestProject = {
      convs: {
        main: { partner: 'ref:Person', nodes: [{ uid: n('hub'), type: 'choice', options: [{ include: 'inc' }, opt('bye', 'Bye.', 'e')] }, end('e')] },
        inc: { kind: 'topic', partner: 'ref:Person', memory: 'per_partner', nodes: [
          { uid: n('i.menu'), type: 'choice', options: [opt('i.ask', 'Ask.', 'i.end', { once: true })] }, end('i.end'),
        ] },
      },
    }
    const program = testProgram(Q)
    const a = playtest(program)
    a.rt.start('main', { partner: 'ann' })
    a.rt.choose(0)
    const blob = JSON.parse(JSON.stringify(a.rt.save()))
    expect(blob.seen).toMatchObject({ [`${l('i.ask')}@ann`]: 1, [`${n('i.end')}@ann`]: 1, [n('hub')]: 2 })
    blob.seen[`${l('i.ask')}@nobody`] = 1
    blob.seen[l('i.ask')] = 1
    blob.seen[`${n('hub')}@ann`] = 1
    const b = new Runtime(program, { host: new MockHost(program) })
    const report = b.restore(blob)
    expect(report.errors.map(e => e.code)).toEqual(['save.bad_key', 'save.bad_key', 'save.bad_key'])
    expect(b.seen.get(`${l('i.ask')}@ann`)).toBe(1)
  })

  it('keeps the random state, so a reload cannot re-roll', () => {
    const p = testProgram({ convs: { main: { nodes: [line('a', ['A', 'B', 'C', 'D', 'E'], { pick: 'random', next: n('b') }), line('b', ['A', 'B', 'C', 'D', 'E'], { pick: 'random', next: n('e') }), end('e')] } } })
    const a = playtest(p, { seed: 99 })
    a.rt.start('main')
    const blob = a.rt.save()
    const first = a.rt.advance()
    const b = new Runtime(p, { host: new MockHost(p), seed: 1 })
    b.restore(blob)
    expect(b.advance()).toEqual(first)
    expect(first.kind === 'line' && first.uid.startsWith(l('b.0').slice(0, 2))).toBe(true)
  })

  it('a retry: after_change check with a non-terminating float input is not re-rolled after a save/restore (values compare as printed)', () => {
    // input = 1/3, a float that no decimal text holds exactly; an engine whose JSON round trip
    // brings it back an ulp away must still find it unchanged (spec §5.6: unchanged = prints identically)
    const p = testProgram(AFTER_CHANGE_PROJECT)
    const a = playtest(p)
    const first = a.rt.start('main')
    expect(first).toMatchObject({ kind: 'check', outcome: 'heads', remembered: false })
    a.rt.checkDone('tails')                                    // impose: remembered as tails
    const blob = JSON.parse(JSON.stringify(a.rt.save()))
    expect(blob.checks[AFTER_CHANGE_CHECK]).toEqual({ outcome: 'tails', input: '0.3333', difficulty: '0.25' })
    // the restoring engine's float for grit / 3 comes back an ulp away
    const host = new MockHost(p)
    const b = new Runtime(p, { host })
    host.entities = b.entities
    expect(b.restore(blob)).toMatchObject({ ok: true, errors: [] })
    const third = 1 / 3
    const ulp = new Float64Array(new BigInt64Array([new BigInt64Array(new Float64Array([third]).buffer)[0] + 1n]).buffer)[0]
    expect(ulp).not.toBe(third)
    host.values.set('grit', ulp * 3)                           // grit / 3 now differs from 1/3 in the last bits
    expect(b.choose(0)).toMatchObject({ kind: 'check', outcome: 'tails', remembered: true, input: ulp * 3 / 3 })
    // a value that prints differently is a change: the check is resolved afresh
    host.values.set('grit', 2)
    b.checkDone()
    expect(b.choose(0)).toMatchObject({ kind: 'check', remembered: false })
  })
})
