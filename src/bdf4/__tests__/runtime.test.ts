/*
 * runtime.test.ts — one focused test per runtime rule (spec §5–§8, §10),
 * on small in-memory projects (helpers.ts).
 */

import { describe, expect, it } from 'vitest'
import { MockHost, playtest } from '../mock-host'
import { memorySource } from '../pack'
import { Program } from '../program'
import { Rng } from '../rng'
import { Runtime } from '../runtime'
import { argsOf, end, l, line, n, opt, play, playRuns, said, testPack, testProgram } from './helpers'

/** An independent LCG for checking draws. */
function lcgValues(seed: number, count: number): number[] {
  let s = seed >>> 0
  return Array.from({ length: count }, () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296 })
}

describe('random source', () => {
  it('is the 0.3 LCG, and permutation is Fisher–Yates from the top', () => {
    const r = new Rng(7)
    const v = lcgValues(7, 3)
    expect([r.next(), r.next(), r.next()]).toEqual(v)
    const p = new Rng(7).permutation(4)
    const a = [0, 1, 2, 3]
    const draws = lcgValues(7, 3)
    for (let i = 3, k = 0; i >= 1; i--, k++) { const j = Math.floor(draws[k] * (i + 1)); [a[i], a[j]] = [a[j], a[i]] }
    expect(p).toEqual(a)
    expect(new Rng(1).permutation(4)).toEqual([3, 2, 1, 0])
  })
})

describe('line variants and pick modes', () => {
  const program = (pick: string, extra: object = {}) => testProgram({
    convs: { main: { nodes: [line('a', ['A', 'B', 'C'], { pick, next: n('end'), ...extra }), end('end')] } },
  })
  const times = (p: Program, k: number) => said(playRuns(p, Array.from({ length: k }, () => ({ start: { conversation: 'main' } }))))

  it('first, sequence and cycle', () => {
    expect(times(program('first'), 3)).toEqual(['A', 'A', 'A'])
    expect(times(program('sequence'), 5)).toEqual(['A', 'B', 'C', 'C', 'C'])
    expect(times(program('cycle'), 5)).toEqual(['A', 'B', 'C', 'A', 'B'])
  })

  it('random draws once per pick: P[floor(value * |P|)]', () => {
    const v = lcgValues(1, 4)
    expect(times(program('random'), 4)).toEqual(v.map(x => ['A', 'B', 'C'][Math.floor(x * 3)]))
  })

  it('shuffle deals every variant once per bag, in Fisher–Yates order for the seed', () => {
    const r = new Rng(1)
    const bag1 = r.permutation(3)
    const bag2 = r.permutation(3)
    expect(times(program('shuffle'), 6)).toEqual([...bag1, ...bag2].map(i => ['A', 'B', 'C'][i]))
  })

  it('picks only among passing variants; a Line with none is skipped with its actions', () => {
    const p = testProgram({
      schema: { variables: { 'f.x': { type: 'bool', default: false }, 'f.n': { type: 'int', default: 0 } } },
      convs: { main: { nodes: [
        line('a', [{ text: 'never', when: 'f.x' }], { next: n('b'), do: [{ set: 'f.n', op: '+=', to: '1' }] }),
        line('b', [{ text: 'X', when: 'f.x' }, 'Y'], { pick: 'sequence', next: n('end') }),
        end('end'),
      ] } },
    })
    const t = playRuns(p, [{ start: { conversation: 'main' } }], undefined, true)
    expect(said(t)).toEqual(['Y'])
    // the skipped Line's action did not run: f.n is unchanged, so the final dump leaves it out
    expect(t.some(x => x.startsWith('var f.n='))).toBe(false)
    expect(t).not.toContain(`seen ${n('a')}=1`)
    expect(t).toContain(`seen ${n('b')}=1`)
  })

  it('chooses variants before the node\'s actions run, renders text after them', () => {
    const p = testProgram({
      schema: { variables: { met: { type: 'bool', default: false }, k: { type: 'int', default: 1 } } },
      convs: { main: { nodes: [
        line('a', [{ text: 'First time, k={k}.', when: 'not met' }, 'Again.'], { do: [{ set: 'met', to: 'true' }, { set: 'k', to: '5' }], next: n('end') }),
        end('end'),
      ] } },
    })
    expect(said(play(p, 'main'))).toEqual(['First time, k=5.'])
  })
})

describe('gate rule', () => {
  it('skips a node with a false when through its default route', () => {
    const p = testProgram({
      schema: { variables: { f: { type: 'bool', default: false } } },
      convs: { main: { nodes: [
        line('a', 'skipped', { when: 'f', next: n('ch') }),
        { uid: n('ch'), type: 'choice', when: 'f', options: [opt('o', 'Never', 'end')], otherwise: n('sel') },
        { uid: n('sel'), type: 'select', when: 'f', cases: [{ when: 'true', next: n('end') }, { next: n('b') }] },
        line('b', 'shown', { next: n('end') }),
        end('end'),
      ] } },
    })
    expect(said(play(p, 'main'))).toEqual(['shown'])
  })
})

describe('choices', () => {
  const p = testProgram({
    schema: { variables: { f: { type: 'bool', default: false } } },
    convs: { main: { nodes: [
      { uid: n('hub'), type: 'choice', options: [
        opt('once', 'Once only', 'back', { once: true }),
        opt('locked', 'Locked', 'back', { when: 'f', if_unavailable: 'lock' }),
        opt('hidden', 'Hidden', 'back', { when: 'f' }),
        opt('flip', 'Unlock', 'back', { do: [{ set: 'f', to: 'true' }] }),
      ], otherwise: n('end') },
      line('back', 'Back.', { next: n('hub') }),
      end('end'),
    ] } },
  })

  it('hides once options after a pick, shows locked ones, opens them when the gate passes', () => {
    const t = play(p, 'main', [0])
    expect(t.filter(x => x.startsWith('?'))).toEqual([
      `? 0 ${l('once')} Once only`, `? 1 ${l('locked')} (locked) Locked`, `? 2 ${l('flip')} Unlock`,
      `? 0 ${l('locked')} (locked) Locked`, `? 1 ${l('flip')} Unlock`,
    ])
    const u = play(p, 'main', [2])
    expect(u.filter(x => x.startsWith('?')).slice(3)).toEqual([`? 0 ${l('once')} Once only`, `? 1 ${l('locked')} Locked`, `? 2 ${l('hidden')} Hidden`, `? 3 ${l('flip')} Unlock`])
  })

  it('refuses a locked or missing option and keeps waiting', () => {
    const t = play(p, 'main', [1, 9, 2])
    expect(t).toContain(`# input.invalid ${n('hub')}`)
    expect(t.filter(x => x.startsWith('* '))).toEqual([`* 1 ${l('locked')}`, `* 9 ?`, `* 2 ${l('flip')}`])
  })

  it('takes otherwise when no option is open', () => {
    const q = testProgram({
      schema: { variables: { f: { type: 'bool', default: false } } },
      convs: { main: { nodes: [
        { uid: n('hub'), type: 'choice', options: [opt('a', 'A', 'end', { when: 'f', if_unavailable: 'lock' })], otherwise: n('o') },
        line('o', 'Otherwise.', { next: n('end') }), end('end'),
      ] } },
    })
    expect(said(play(q, 'main'))).toEqual(['Otherwise.'])
  })

  it('counts a picked option\'s line as seen and runs its actions', () => {
    const t = playRuns(p, [{ start: { conversation: 'main' }, inputs: [2, 3] }], undefined, true)
    expect(t).toContain(`seen ${l('flip')}=2`)
    expect(t).toContain('var f=true')
  })
})

describe('includes', () => {
  const p = testProgram({
    schema: { variables: { asked: { type: 'int', default: 0 } } },
    convs: {
      main: { partner: 'ref:Person', dispatch: { entity: 'ann', tags: ['talk'] }, nodes: [
        { uid: n('hub'), type: 'choice', do: [{ set: 'asked', op: '+=', to: '1' }], options: [{ include: 'topics' }, opt('bye', 'Bye.', 'end')] },
        end('end', { result: 'left' }),
      ] },
      topics: { kind: 'topic', partner: 'ref:Person', params: { mood: { type: 'string', default: 'fine' } }, nodes: [
        { uid: n('t.menu'), type: 'choice', options: [opt('t.how', 'How are you, {partner.name}?', 't.ans', { when: "mood == 'fine'", do: [{ set: 'partner.rep', to: 'Rep.high' }] })], otherwise: n('t.end') },
        line('t.ans', 'I am {mood}.', { speaker: 'partner', next: n('t.end') }),
        end('t.end', { result: 'ignored' }),
      ] },
    },
  })

  it('runs the included conversation and returns to the including Choice, entered again', () => {
    const t = playRuns(p, [{ start: { conversation: 'main', partner: 'bob' }, inputs: [0, 1] }], undefined, true)
    expect(t.filter(x => !x.startsWith('var') && !x.startsWith('seen') && x !== 'errors=0')).toEqual([
      '@ start main partner=bob',
      `? 0 ${l('t.how')} How are you, Bob?`, `? 1 ${l('bye')} Bye.`, `* 0 ${l('t.how')}`,
      '+ include topics',
      `> bob ${l('t.ans.0')}: I am fine.`,
      '- return ignored',
      `? 0 ${l('t.how')} How are you, Bob?`, `? 1 ${l('bye')} Bye.`, `* 1 ${l('bye')}`,
      '= END left',
    ])
    expect(t).toContain('var asked=2')
    expect(t).toContain('var bob.rep=high')
  })
})

describe('partner and topics', () => {
  const p = testProgram({
    convs: {
      main: { partner: 'ref:Person', nodes: [
        line('a', 'With {partner.name}.', { speaker: 'partner', next: n('c1') }),
        { uid: n('c1'), type: 'call', target: 'chat', next: n('c2') },
        { uid: n('c2'), type: 'call', target: 'chat', partner: 'bob', next: n('c3') },
        { uid: n('c3'), type: 'call', target: 'quiet', next: n('r') },
        line('r', 'quiet returned [{result}]', { next: n('e') }),
        end('e'),
      ] },
      chat: { kind: 'topic', partner: 'ref:Person', nodes: [line('ch', 'Chat with {partner.name}.', { speaker: 'partner', next: n('ch.e') }), end('ch.e')] },
      // a topic menu that has run out of options returns to its caller with an empty result
      quiet: { kind: 'topic', nodes: [
        { uid: n('q.menu'), type: 'choice', options: [opt('q.once', 'Once.', 'q.menu', { once: true })] },
      ] },
    },
  })

  it('passes the partner on through a call, or hands over another; a topic menu with nothing open returns ""', () => {
    expect(play(p, 'main', [0], { partner: 'ann' })).toEqual([
      '@ start main partner=ann',
      `> ann ${l('a.0')}: With Ann.`,
      '+ call chat start', `> ann ${l('ch.0')}: Chat with Ann.`, '- return',
      '+ call chat start', `> bob ${l('ch.0')}: Chat with Bob.`, '- return',
      '+ call quiet start', `? 0 ${l('q.once')} Once.`, `* 0 ${l('q.once')}`, '- return',
      `> ann ${l('r.0')}: quiet returned []`,
      '= END',
    ])
  })

  it('refuses to start a topic, or a partnered conversation without a partner of its type', () => {
    const { rt } = playtest(p)
    expect(rt.start('chat', { partner: 'ann' })).toEqual({ kind: 'end' })
    expect(rt.start('main')).toEqual({ kind: 'end' })
    expect(rt.start('main', { partner: 'key' })).toEqual({ kind: 'end' })
    expect(rt.errors.map(e => e.code)).toEqual(['start.refused', 'start.refused', 'start.refused'])
    expect(rt.start('main', { partner: 'bob' }).kind).toBe('line')
  })
})

describe('per-partner memory', () => {
  const P = {
    schema: { check_models: { flip: { compare: 'input >= difficulty', outcomes: ['heads', 'tails'] } } },
    convs: {
      main: { partner: 'ref:Person', nodes: [
        line('m', [{ text: 'You asked me already.', when: `seen(${l('t.once')})` }, 'Hello.'], { speaker: 'partner', next: n('hub') }),
        { uid: n('hub'), type: 'choice', options: [{ include: 'topics' }, opt('bye', 'Bye.', 'e')] },
        end('e'),
      ] },
      topics: { kind: 'topic', partner: 'ref:Person', memory: 'per_partner', nodes: [
        { uid: n('t.menu'), type: 'choice', options: [opt('t.once', 'Once per person.', 't.end', { once: true }), opt('t.try', 'Try your luck.', 't.chk')] },
        { uid: n('t.chk'), type: 'check', model: 'flip', input: '1', difficulty: '1', retry: 'never', outcomes: { heads: n('t.line'), tails: n('t.line') } },
        line('t.line', ['One.', 'Two.'], { pick: 'cycle', speaker: 'partner', next: n('t.end') }),
        end('t.end'),
      ] },
    },
  }
  const p = testProgram(P)

  it('keeps counts, once, check results and pick state per partner; seen() reads them for the current partner', () => {
    const t = playRuns(p, [
      { start: { conversation: 'main', partner: 'ann' }, inputs: [0, 0, 'tails', 1] },
      { start: { conversation: 'main', partner: 'bob' }, inputs: [1, 'roll', 2] },
      { start: { conversation: 'main', partner: 'ann' }, inputs: [0, 'roll', 1] },
    ], undefined, true)
    // ann's once option is gone for ann only; bob is offered it and is greeted as new
    expect(t.filter(x => x.startsWith('? 0') || x.startsWith('> '))).toEqual([
      `> ann ${l('m.1')}: Hello.`, `? 0 ${l('t.once')} Once per person.`,
      `? 0 ${l('t.try')} Try your luck.`, `> ann ${l('t.line.0')}: One.`, `? 0 ${l('t.try')} Try your luck.`,
      `> bob ${l('m.1')}: Hello.`, `? 0 ${l('t.once')} Once per person.`, `> bob ${l('t.line.0')}: One.`, `? 0 ${l('t.once')} Once per person.`,
      `> ann ${l('m.0')}: You asked me already.`, `? 0 ${l('t.try')} Try your luck.`, `> ann ${l('t.line.1')}: Two.`, `? 0 ${l('t.try')} Try your luck.`,
    ])
    // ann's tails is remembered for ann, not proposed to bob
    expect(t.filter(x => x.startsWith('% check'))).toEqual([
      `% check ${n('t.chk')} flip input=1 difficulty=1 -> heads`,
      `% check ${n('t.chk')} flip input=1 difficulty=1 -> heads`,
      `% check ${n('t.chk')} flip input=1 difficulty=1 remembered -> tails`,
    ])
    // the final state shows each partner's entries under its own key; main remembers globally
    expect(t).toEqual(expect.arrayContaining([
      `seen ${l('t.once')}@ann=1`, `seen ${l('t.line.0')}@ann=1`, `seen ${l('t.line.0')}@bob=1`, `seen ${l('t.line.1')}@ann=1`,
      `check ${n('t.chk')}@ann=tails`, `check ${n('t.chk')}@bob=heads`, `seen ${n('hub')}=7`, `seen ${l('m.1')}=2`,
    ]))
    expect(t.filter(x => x.startsWith(`seen ${l('t.once')}`))).toEqual([`seen ${l('t.once')}@ann=1`])
  })

  it('falls back to the global key with an error when there is no partner (a stale pack)', () => {
    const pack = testPack(P)
    for (const ch of Object.values(pack.chunks)) delete ch.partner
    const q = new Program(memorySource(pack))
    const rt = new Runtime(q, { host: new MockHost(q) })
    rt.start('main')
    rt.advance()
    rt.choose(0)
    expect(rt.errors.map(e => e.code)).toContain('memory.no_partner')
    expect(rt.seen.get(l('t.once'))).toBe(1)
  })
})

describe('actions', () => {
  const p = testProgram({
    schema: { variables: {
      i: { type: 'int', default: 7 }, f: { type: 'float', default: 3 }, s: { type: 'string', default: 'a' },
      ro: { type: 'int', owner: 'game', mock: 1 },
    } },
    convs: {
      main: { roles: { who: 'ref:Person' }, nodes: [
        { uid: n('d'), type: 'do', do: [
          { set: 'i', op: '/=', to: '2' }, { set: 'i', op: '*=', to: '-3' }, { set: 'i', op: '-=', to: '1' },
          { set: 'f', op: '/=', to: '2' }, { set: 'f', op: '+=', to: 'i' },
          { set: 's', op: '+=', to: "'b'" }, { set: 's', to: "s + '!'" },
          { set: 'who.rep', to: 'Rep.low' }, { set: 'coins', op: '-=', to: '4' },
          { cmd: 'ping', args: { n: '1' } }, { cmd: 'wave', args: { who: 'who' } }, { cmd: 'ping', args: { n: '2' }, at: 'end' },
          { cmd: 'wave', args: { who: 'pc' }, wait: false }, { cmd: 'ping', args: { n: '3' } },
        ], next: n('a') },
        line('a', 'Done.', { next: n('end') }),
        end('end'),
      ] },
    },
  })

  it('applies every set operator with int truncation, float widening and string concatenation', () => {
    const t = playRuns(p, [{ start: { conversation: 'main', roles: { who: 'bob' } } }], undefined, true)
    expect(t).toEqual(expect.arrayContaining(['var i=-10', 'var f=-8.5', 'var s=ab!', 'var bob.rep=low', 'write coins=6']))
  })

  it('orders non-blocking, blocking and deferred commands', () => {
    const t = play(p, 'main', [], { roles: { who: 'bob' } })
    expect(t.filter(x => /^(!|>|=)/.test(x))).toEqual([
      '! ping n=1', '!! wave who=bob', '! wave who=hero', '! ping n=3', `> ann ${l('a.0')}: Done.`, '!> ping n=2', '= END',
    ])
  })

  it('rests on a blocking command until commandDone, and refuses other calls meanwhile', () => {
    const { rt, host } = playtest(p)
    let s = rt.start('main', { roles: { who: 'bob' } })
    expect(s.kind).toBe('command')
    expect(host.commands.map(x => x.cmd)).toEqual(['ping', 'wave'])
    expect(rt.advance()).toBe(s)
    expect(rt.errors.map(e => e.code)).toEqual(['input.invalid'])
    s = rt.commandDone()
    expect(s.kind).toBe('line')
  })
})

describe('checks', () => {
  const p = testProgram({
    schema: {
      variables: { n: { type: 'int', default: 0 } },
      check_models: {
        d6: { roll: '1d6+1', compare: 'roll + input >= difficulty', outcomes: ['crit', 'pass', 'miss', 'fumble'], pass: 'pass', fail: 'miss', auto: { crit: 'roll == 7', fumble: 'roll == 2' } },
      },
    },
    convs: { main: { nodes: [
      { uid: n('hub'), type: 'choice', options: [
        opt('never', 'Never', 'c.never'), opt('always', 'Always', 'c.always'), opt('change', 'Change', 'c.change'), opt('bump', 'Bump', 'bump'), opt('bye', 'Bye', 'end'),
      ] },
      { uid: n('c.never'), type: 'check', model: 'd6', input: 'n', difficulty: '5', retry: 'never', outcomes: { crit: n('hub'), pass: n('hub'), miss: n('hub'), fumble: n('hub') } },
      { uid: n('c.always'), type: 'check', model: 'flip', input: 'n', difficulty: '1', retry: 'always', outcomes: { heads: n('hub'), tails: n('hub') } },
      { uid: n('c.change'), type: 'check', model: 'flip', input: 'n', difficulty: '1', retry: 'after_change', outcomes: { heads: n('hub'), tails: n('hub') } },
      { uid: n('bump'), type: 'do', do: [{ set: 'n', op: '+=', to: '1' }], next: n('hub') },
      end('end'),
    ] } },
  })
  const checks = (inputs: (number | string)[], seed = 1) => play(p, 'main', inputs, {}, { seed }).filter(x => x.startsWith('%'))

  it('rolls dice (NdM+K), tries auto in outcome order, then compare', () => {
    const v = lcgValues(1, 1)[0]
    const roll = 1 + Math.floor(v * 6) + 1
    const outcome = roll === 7 ? 'crit' : roll === 2 ? 'fumble' : roll >= 5 ? 'pass' : 'miss'
    expect(checks([0, 'roll', 4])[0]).toBe(`% check ${n('c.never')} d6 input=0 difficulty=5 roll=${roll} dice=${roll - 1} -> ${outcome}`)
  })

  it('retry never remembers the first result for good', () => {
    const t = checks([0, 'fumble', 0, 'roll', 4])
    expect(t[2]).toBe(`% check ${n('c.never')} d6 input=0 difficulty=5 remembered -> fumble`)
  })

  it('retry always resolves afresh; after_change only when input or difficulty changed', () => {
    expect(checks([1, 'tails', 1, 'roll', 4])[2]).toBe(`% check ${n('c.always')} flip input=0 difficulty=1 -> tails`)
    const t = checks([2, 'heads', 2, 'roll', 3, 2, 'roll', 4])
    expect(t[2]).toBe(`% check ${n('c.change')} flip input=0 difficulty=1 remembered -> heads`)
    expect(t[4]).toBe(`% check ${n('c.change')} flip input=1 difficulty=1 -> heads`)
  })

  it('lets the host resolve a check, and refuses outcomes the model does not have', () => {
    const { rt, host } = playtest(p)
    host.checks.set(n('c.always'), 'heads')
    rt.start('main')
    const s = rt.choose(1)
    expect(s).toMatchObject({ kind: 'check', outcome: 'heads', remembered: false })
    expect(s.kind === 'check' && s.roll).toBe(undefined)
    expect(rt.checkDone('edge')).toBe(s)
    expect(rt.errors.map(e => e.code)).toEqual(['check.bad_outcome'])
    expect(rt.checkDone().kind).toBe('options')
  })
})

describe('calls, jumps and ends', () => {
  const p = testProgram({
    convs: {
      main: { nodes: [
        { uid: n('call'), type: 'call', target: 'shop', entry: 'deal', args: { seller: 'bob', price: '2 + 3' }, next: n('after') },
        line('after', [{ text: 'Bought.', when: "result == 'yes'" }, 'Not bought ({result}).'], { next: n('j') }),
        { uid: n('j'), type: 'jump', target: '#' + n('last') },
        line('skipped', 'never', { next: n('last') }),
        { uid: n('last'), type: 'jump', target: 'other', entry: 'alt', args: { k: '9' } },
      ] },
      shop: { kind: 'topic', roles: { seller: 'ref:Person' }, params: { price: { type: 'int' } }, entries: { start: n('s.a'), deal: n('s.b') }, nodes: [
        line('s.a', 'never', { next: n('s.b') }),
        line('s.b', '{seller.name} wants {price}.', { speaker: 'seller', next: n('s.call') }),
        { uid: n('s.call'), type: 'call', target: 'inner', next: n('s.end') },
        end('s.end', { result: 'yes' }),
      ] },
      inner: { kind: 'topic', nodes: [line('i.a', 'Deep inside.', { speaker: 'pc', next: n('i.end') }), end('i.end', { result: 'deep' })] },
      other: { params: { k: { type: 'int', default: 0 } }, entries: { start: n('o.a'), alt: n('o.b') }, nodes: [
        line('o.a', 'never', { next: n('o.end') }),
        line('o.b', 'Other {k}.', { next: n('o.end') }),
        end('o.end', { result: 'over' }),
      ] },
    },
  })

  it('binds params and roles, nests calls, returns results, jumps by #uid and to an entry of another file', () => {
    expect(play(p, 'main')).toEqual([
      '@ start main',
      '+ call shop deal',
      `> bob ${l('s.b.0')}: Bob wants 5.`,
      '+ call inner start',
      `> hero ${l('i.a.0')}: Deep inside.`,
      '- return deep',
      '- return yes',
      `> ann ${l('after.0')}: Bought.`,
      '~ jump other alt',
      `> ann ${l('o.b.0')}: Other 9.`,
      '= END over',
    ])
  })

  it('a jump inside a call returns to the original caller', () => {
    const q = testProgram({
      convs: {
        main: { nodes: [{ uid: n('c'), type: 'call', target: 'a', next: n('x') }, line('x', 'Back with {result}.', { next: n('e') }), end('e')] },
        a: { kind: 'topic', nodes: [{ uid: n('a.j'), type: 'jump', target: 'b' }] },
        b: { kind: 'topic', nodes: [end('b.e', { result: 'b' })] },
      },
    })
    expect(said(play(q, 'main'))).toEqual(['Back with b.'])
  })
})

describe('scopes', () => {
  const p = testProgram({
    schema: { variables: {
      sv: { type: 'int', default: 0 }, rv: { type: 'int', scope: 'run', default: 0 },
    } },
    convs: {
      main: { nodes: [
        line('a', 'sv={sv} rv={rv}', { do: [{ set: 'sv', op: '+=', to: '1' }, { set: 'rv', op: '+=', to: '1' }], next: n('c') }),
        { uid: n('c'), type: 'call', target: 'sub', next: n('j') },
        { uid: n('j'), type: 'jump', target: 'tail' },
      ] },
      sub: { kind: 'topic', nodes: [line('s', 'in a call rv={rv}', { do: [{ set: 'rv', op: '+=', to: '1' }], next: n('s.e') }), end('s.e')] },
      tail: { nodes: [line('t', 'after a jump rv={rv}', { next: n('t.e') }), end('t.e')] },
      bark: { kind: 'bark', dispatch: { entity: 'ann', tags: ['bark'] }, nodes: [line('b', 'bark rv={rv}', { do: [{ set: 'rv', op: '+=', to: '10' }], next: n('b.e') }), end('b.e')] },
    },
  })

  it('save persists; one run spans calls and jumps and resets at the next top-level start and at the end', () => {
    const t = playRuns(p, [{ start: { conversation: 'main' } }, { start: { conversation: 'main' } }], undefined, true)
    expect(said(t)).toEqual(['sv=1 rv=1', 'in a call rv=2', 'after a jump rv=2', 'sv=2 rv=1', 'in a call rv=2', 'after a jump rv=2'])
    // rv is back at its starting value (unchanged, so not printed)
    expect(t).toContain('var sv=2')
    expect(t.some(x => x.startsWith('var rv='))).toBe(false)
  })

  it('a bark gets a fresh private run scope and leaves a running dialogue\'s run variables untouched', () => {
    const { rt } = playtest(p)
    const first = rt.start('main')
    expect(first.kind === 'line' && first.text).toBe('sv=1 rv=1')
    const b = rt.bark('ann', 'bark')
    expect(b?.lines.map(x => x.text)).toEqual(['bark rv=10'])
    const next = rt.advance()
    expect(next.kind === 'line' && next.text).toBe('in a call rv=2')
    // and outside any dialogue: the bark's write is discarded
    expect(rt.bark('ann', 'bark')?.lines.map(x => x.text)).toEqual(['bark rv=10'])
  })
})

describe('closing a dialogue', () => {
  const p = testProgram({
    schema: { variables: { rv: { type: 'int', scope: 'run', default: 0 } } },
    convs: {
      main: { nodes: [
        { uid: n('d'), type: 'do', do: [{ cmd: 'ping', args: { n: '1' }, at: 'end' }, { cmd: 'wave', args: { who: 'ann' }, at: 'end' }, { set: 'rv', to: '5' }], next: n('hub') },
        { uid: n('hub'), type: 'choice', options: [opt('end', 'End.', 'e')] },
        end('e', { result: 'done' }),
      ] },
      other: { nodes: [line('o', 'Other, rv={rv}.', { next: n('o.e') }), end('o.e')] },
    },
  })
  const run = () => {
    const { rt, host } = playtest(p)
    rt.start('main')
    return { rt, host }
  }

  it('on its End: deferred commands in order, a blocking one awaited as a command step; then run scope reset, the host told the result', () => {
    const { rt, host } = run()
    const s = rt.choose(0)
    expect(s).toEqual({ kind: 'command', command: { cmd: 'wave', args: [{ name: 'who', value: 'ann' }], wait: true, deferred: true, node: n('d') } })
    expect(rt.running).toBe(true)
    expect(host.closes).toEqual([])
    expect(rt.vars.values.get('rv')?.v).toBe(5)
    expect(rt.commandDone()).toEqual({ kind: 'end', result: 'done' })
    expect(host.commands.map(c => `${c.cmd} deferred=${c.deferred} wait=${c.wait}`)).toEqual(['ping deferred=true wait=false', 'wave deferred=true wait=true'])
    expect(host.closes).toEqual([{ kind: 'end', result: 'done' }])
    expect(rt.vars.values.has('rv')).toBe(false)
  })

  it('a save can rest on the awaited deferred command; stop() or start() there cuts the wait short and closes with the result', () => {
    const { rt } = run()
    rt.choose(0)
    const blob = JSON.parse(JSON.stringify(rt.save()))
    expect(blob.closing).toEqual({ result: 'done', waiting: { cmd: 'wave', args: [{ name: 'who', value: 'ann' }], node: n('d') } })
    const b = playtest(p)
    expect(b.rt.restore(blob).step).toEqual(rt.step)
    expect(b.host.commands).toEqual([])
    expect(b.rt.commandDone()).toEqual({ kind: 'end', result: 'done' })
    expect(b.host.closes).toEqual([{ kind: 'end', result: 'done' }])
    // a later queue entry is delivered without waiting when the host leaves
    const c = playtest(p)
    blob.deferred = [{ cmd: 'wave', args: [{ name: 'who', value: 'bob' }], wait: true, node: n('d') }]
    c.rt.restore(blob)
    expect(c.rt.stop()).toEqual({ kind: 'end', result: 'done' })
    expect(c.host.commands.map(x => `${x.cmd} ${argsOf(x).who} ${x.wait}`)).toEqual(['wave bob false'])
    expect(playRuns(p, [{ start: { conversation: 'main' }, inputs: [0] }])).toEqual([
      '@ start main', `? 0 ${l('end')} End.`, `* 0 ${l('end')}`, '!> ping n=1', '!!> wave who=ann', '= END done',
    ])
  })

  it('stop() abandons it the same way, with the abandoned marker; stop() with nothing running does nothing', () => {
    const { rt, host } = run()
    expect(rt.stop()).toEqual({ kind: 'end', abandoned: true })
    expect(host.commands.map(c => c.cmd)).toEqual(['ping', 'wave'])
    expect(host.closes).toEqual([{ kind: 'end', abandoned: true }])
    expect(rt.vars.values.has('rv')).toBe(false)
    expect(rt.stop()).toEqual({ kind: 'end', abandoned: true })
    expect(host.closes.length).toBe(1)
  })

  it('start() over a running dialogue closes it first (its deferred commands delivered), then starts the new one', () => {
    const { rt, host } = run()
    const s = rt.start('other')
    expect(s.kind === 'line' && s.text).toBe('Other, rv=0.')
    expect(host.commands.map(c => c.cmd)).toEqual(['ping', 'wave'])
    expect(host.closes).toEqual([{ kind: 'end', abandoned: true }])
    expect(rt.advance()).toEqual({ kind: 'end' })
    expect(host.closes).toEqual([{ kind: 'end', abandoned: true }, { kind: 'end' }])
  })

  it('transcripts show the abandonment and its deferred commands (stop and leave inputs)', () => {
    expect(playRuns(p, [{ start: { conversation: 'main' }, inputs: ['stop'] }])).toEqual([
      '@ start main', `? 0 ${l('end')} End.`, '@ stop', '!> ping n=1', '!> wave who=ann', '= ABANDONED',
    ])
    expect(playRuns(p, [{ start: { conversation: 'main' }, inputs: ['leave'] }, { start: { conversation: 'other' } }])).toEqual([
      '@ start main', `? 0 ${l('end')} End.`, '@ leave', '@ start other', '!> ping n=1', '!> wave who=ann', '= ABANDONED',
      `> ann ${l('o.0')}: Other, rv=0.`, '= END',
    ])
  })
})

describe('barks', () => {
  const bark = (nodes: object[]) => testProgram({ convs: { b: { kind: 'bark', dispatch: { entity: 'ann', tags: ['bark'] }, nodes } } })
  const lines = (p: Program) => { const { rt, host } = playtest(p); const r = rt.bark('ann', 'bark'); return { r, rt, host } }

  it('plays lines and non-blocking commands; a Check is resolved without a step; deferred commands are delivered at its end', () => {
    const { r, rt, host } = lines(bark([
      line('a', 'Hm.', { do: [{ cmd: 'ping', args: { n: '1' } }, { cmd: 'ping', args: { n: '2' }, at: 'end' }], next: n('c') }),
      { uid: n('c'), type: 'check', model: 'flip', input: '2', difficulty: '1', outcomes: { heads: n('h'), tails: n('t') } },
      line('h', 'Heads.', { next: n('e') }), line('t', 'Tails.', { next: n('e') }), end('e'),
    ]))
    expect(r?.lines.map(x => x.text)).toEqual(['Hm.', 'Heads.'])
    expect(host.commands.map(c => `${c.cmd} ${argsOf(c).n}`)).toEqual(['ping 1', 'ping 2'])
    expect(rt.checks.get(n('c'))?.outcome).toBe('heads')
    expect(rt.errors).toEqual([])
    expect(host.closes).toEqual([])
  })

  it('ends at the first blocking command (not delivered) or Choice, with bark.stopped', () => {
    const blocked = lines(bark([
      line('a', 'One.', { next: n('d') }),
      { uid: n('d'), type: 'do', do: [{ cmd: 'ping', args: { n: '1' } }, { cmd: 'wave', args: { who: 'ann' } }, { cmd: 'ping', args: { n: '2' } }], next: n('b') },
      line('b', 'Never.', { next: n('e') }), end('e'),
    ]))
    expect(blocked.r?.lines.map(x => x.text)).toEqual(['One.'])
    expect(blocked.host.commands.map(c => c.cmd)).toEqual(['ping'])
    expect(blocked.rt.errors.map(e => e.code)).toEqual(['bark.stopped'])
    const waitFalse = lines(bark([
      { uid: n('d'), type: 'do', do: [{ cmd: 'wave', args: { who: 'ann' }, wait: false }], next: n('b') }, line('b', 'Fine.', { next: n('e') }), end('e'),
    ]))
    expect(waitFalse.r?.lines.map(x => x.text)).toEqual(['Fine.'])
    const choice = lines(bark([
      line('a', 'One.', { next: n('ch') }), { uid: n('ch'), type: 'choice', options: [opt('o', 'Never.', 'e')] }, end('e'),
    ]))
    expect(choice.r?.lines.map(x => x.text)).toEqual(['One.'])
    expect(choice.rt.errors.map(e => e.code)).toEqual(['bark.stopped'])
  })

  it('prints the checks it resolves as non-resting check lines, and reports its End\'s result', () => {
    const p = bark([
      { uid: n('c'), type: 'check', model: 'flip', input: '2', difficulty: '1', outcomes: { heads: n('h'), tails: n('t') } },
      line('h', 'Heads.', { next: n('e') }), line('t', 'Tails.', { next: n('e') }), end('e', { result: 'flipped' }),
    ])
    expect(playRuns(p, [{ bark: { entity: 'ann', tag: 'bark' } }, { bark: { entity: 'ann', tag: 'bark' } }])).toEqual([
      '@ bark ann bark -> b', `% auto ${n('c')} flip input=2 difficulty=1 -> heads`, `> ann ${l('h.0')}: Heads.`, '= END flipped',
      '@ bark ann bark -> b', `% auto ${n('c')} flip input=2 difficulty=1 remembered -> heads`, `> ann ${l('h.0')}: Heads.`, '= END flipped',
    ])
  })
})

describe('logic graphs', () => {
  const P = testProgram({
    schema: { variables: { 'rv': { type: 'int', scope: 'run', default: 0 }, 'decided': { type: 'int', default: 0 } } },
    convs: {
      decide: { kind: 'logic', partner: 'ref:Person', params: { bar: { type: 'int', default: 1 } }, nodes: [
        { uid: n('d.sel'), type: 'select', cases: [{ when: 'partner.rep >= Rep.high', next: n('d.yes') }, { next: n('d.chk') }] },
        { uid: n('d.chk'), type: 'check', model: 'flip', input: 'stat', difficulty: 'bar', retry: 'always', outcomes: { heads: n('d.yes'), tails: n('d.no') } },
        { uid: n('d.yes'), type: 'do', do: [{ set: 'rv', op: '+=', to: '1' }, { set: 'decided', op: '+=', to: '1' }, { cmd: 'ping', args: { n: 'rv' } }, { cmd: 'ping', args: { n: '99' }, at: 'end' }, { cmd: 'wave', args: { who: 'partner' }, wait: false }], next: n('d.y') },
        end('d.y', { result: 'yes' }),
        end('d.no', { result: 'no' }),
      ] },
      scene: { partner: 'ref:Person', nodes: [
        { uid: n('s.call'), type: 'call', target: 'decide', args: { bar: '9' }, next: n('s.say') },
        line('s.say', 'It was {result}; rv={rv}.', { next: n('s.e') }), end('s.e'),
      ] },
    },
  })

  it('run() plays one to its End synchronously: checks resolved, commands returned (deferred last) and not delivered, a private run scope', () => {
    const { rt, host } = playtest(P)
    rt.start('scene', { partner: 'ann' })
    expect(rt.step.kind).toBe('check')
    const r = rt.run('decide', { partner: 'bob' })
    expect(r.result).toBe('yes')
    expect(r.errors).toEqual([])
    expect(r.commands.map(c => `${c.cmd}${c.deferred ? '>' : ''} ${JSON.stringify(argsOf(c))}`)).toEqual(['ping {"n":1}', 'wave {"who":"bob"}', 'ping> {"n":99}'])
    expect(host.commands).toEqual([])
    // the dialogue it ran beside is undisturbed: still at its check, its run scope untouched
    expect(rt.step.kind).toBe('check')
    expect(rt.vars.values.get('rv')).toBeUndefined()
    expect(rt.vars.values.get('decided')).toEqual({ t: 'int', v: 1 })
    expect(rt.checks.get(n('d.chk'))?.outcome).toBe('heads')
    rt.setVariable('bob.rep', 'high')
    expect(rt.run('decide', { partner: 'bob' }).result).toBe('yes')
    expect(rt.seen.get(n('d.sel'))).toBe(3)
  })

  it('a scene calls one and reads its result; inside a dialogue its Check is a step like any other', () => {
    expect(play(P, 'scene', ['tails'], { partner: 'ann' })).toEqual([
      '@ start scene partner=ann', '+ call decide start', `% check ${n('d.chk')} flip input=3 difficulty=9 -> tails`, '% tails', '- return no',
      `> ann ${l('s.say.0')}: It was no; rv=0.`, '= END',
    ])
  })

  it('start() refuses one; run() refuses anything else, and a missing partner; the transcript shows a run', () => {
    const { rt } = playtest(P)
    rt.start('decide', { partner: 'ann' })
    rt.run('scene', { partner: 'ann' })
    rt.run('decide')
    expect(rt.errors.map(e => e.code)).toEqual(['start.refused', 'run.refused', 'run.refused'])
    expect(playRuns(P, [{ run: { conversation: 'decide', partner: 'ann', args: { bar: 4 } } }])).toEqual([
      '@ run decide partner=ann arg.bar=4', `% auto ${n('d.chk')} flip input=3 difficulty=4 -> tails`, '= END no',
    ])
  })
})

describe('dispatch', () => {
  const conv = (entity: string | undefined, priority: number, when?: string) => ({
    partner: 'ref:Person',
    dispatch: { ...(entity ? { entity } : {}), tags: ['talk'], priority, ...(when ? { when } : {}) },
    nodes: [end('e')],
  })
  it('orders by priority, then entity id over entity type over any entity, then address; when gates', () => {
    const mk = (convs: Record<string, ReturnType<typeof conv>>) => {
      const fixed = Object.fromEntries(Object.entries(convs).map(([a, cv]) => [a, { ...cv, nodes: [end(`${a}.e`)] }]))
      const { rt } = playtest(testProgram({ schema: { variables: { f: { type: 'bool', default: false } } }, convs: fixed }))
      return rt
    }
    expect(mk({ b_any: conv(undefined, 0), a_type: conv('Person', 0), c_cast: conv('ann', 0) }).find('ann', 'talk')?.conversation).toBe('c_cast')
    expect(mk({ b_any: conv(undefined, 0), a_type: conv('Person', 0) }).find('ann', 'talk')?.conversation).toBe('a_type')
    expect(mk({ b_any: conv(undefined, 1), a_cast: conv('ann', 0) }).find('ann', 'talk')?.conversation).toBe('b_any')
    expect(mk({ z: conv('ann', 0), y: conv('ann', 0) }).find('ann', 'talk')?.conversation).toBe('y')
    expect(mk({ a: conv('ann', 5, 'f'), b: conv('ann', 0, 'partner.rep == Rep.mid') }).find('ann', 'talk')?.conversation).toBe('b')
    expect(mk({ a: conv('ann', 5) }).find('bob', 'talk')).toBe(null)
    expect(mk({ a: conv('ann', 5) }).find('ann', 'bark')).toBe(null)
  })
})

describe('host-owned state', () => {
  const p = testProgram({
    schema: { variables: { 'w.temp': { type: 'float', owner: 'game', mock: 1.5 } }, functions: { greet: { args: [{ name: 'who', type: 'ref:Person' }, { name: 'loud', type: 'bool' }], returns: 'string', mock: "'hi'" } } },
    convs: { main: { nodes: [line('a', '{coins} {stat} {w.temp} ', { next: n('b'), do: [{ set: 'coins', op: '+=', to: 'stat' }] }), line('b', [{ text: 'loud', when: "greet(bob, true) == 'HEY'" }, 'quiet'], { next: n('e') }), end('e')] } },
  })

  it('reads through the host with mocks, setup values and exact function calls; writes are recorded', () => {
    const t = playRuns(p, [{ start: { conversation: 'main' } }], { variables: { stat: 4 }, functions: { 'greet(bob, true)': 'HEY' } }, true)
    expect(said(t)).toEqual(['14 4 1.5 ', 'loud'])
    // the host interaction log: reads per name, calls per canonical key, writes in order
    expect(t.filter(x => /^(read|call|write) /.test(x))).toEqual(['read coins', 'read stat', 'read w.temp', 'call greet(bob, true)', 'write coins=14'])
  })

  it('routes by the compiled node kind, so a runtime that routes by name prints a different transcript; caching host reads does not', () => {
    // a stale pack whose node says dialogue-owned for a game-owned variable fails instead of guessing
    const pack = testPack({ convs: { main: { nodes: [line('a', '{coins}', { next: n('e') }), end('e')] } } })
    const chunk = Object.values(pack.chunks)[0]
    const text = pack.strings.en[chunk.uid][l('a.0')]
    expect(text.parts).toEqual([{ k: 'value', e: { k: 'game', name: 'coins' } }])
    text.parts = [{ k: 'value', e: { k: 'var', name: 'coins' } }]
    const stale = playtest(new Program(memorySource(pack))).rt
    stale.start('main')
    expect(stale.errors.map(e => e.code)).toEqual(['eval.unresolved'])
    // a port may cache host reads within one stretch of evaluation (§17): the log records which
    // values were read, not how often, so a caching host prints the same
    class Caching extends MockHost {
      private cache = new Map<string, unknown>()
      getVariable(name: string) { if (!this.cache.has(name)) this.cache.set(name, super.getVariable(name)); return this.cache.get(name) as ReturnType<MockHost['getVariable']> }
    }
    const reference = new MockHost(p)
    new Runtime(p, { host: reference }).start('main')
    const cached = new Caching(p)
    new Runtime(p, { host: cached }).start('main')
    expect([...cached.reads].sort()).toEqual([...reference.reads].sort())
    expect(reference.reads.has('coins')).toBe(true)
  })

  it('treats a host value of the wrong type as a failure with a fallback', () => {
    const host = new MockHost(p)
    host.values.set('stat', 'lots')
    const rt = new Runtime(p, { host })
    const s = rt.start('main')
    expect(s.kind === 'line' && s.text).toBe('10  1.5 ')
    expect(rt.errors.map(e => e.code)).toEqual(['host.bad_value', 'host.bad_value'])
  })
})

describe('runtime failures', () => {
  const p = testProgram({
    schema: { variables: { z: { type: 'int', default: 0 }, i: { type: 'int', default: 1 } } },
    convs: { main: { roles: { who: 'ref:Person' }, nodes: [
      line('a', [{ text: 'never', when: '1 / z > 0' }, 'Value: [{z}]'], { next: n('b'), do: [{ set: 'i', to: '5 % z' }, { set: 'i', op: '+=', to: 'random(3, 1)' }] }),
      line('b', [{ text: 'short-circuit', when: 'false and 1 / z > 0' }, 'fine'], { speaker: 'who', next: n('e') }),
      end('e'),
    ] } },
  })

  it('a failed when is false, a failed set is skipped, an unbound speaker is null; nothing throws', () => {
    const t = playRuns(p, [{ start: { conversation: 'main' } }], undefined, true)
    expect(said(t)).toEqual(['Value: [0]', 'fine'])
    expect(t.filter(x => x.startsWith('#'))).toEqual([
      '# input.invalid',
      `# eval.division_by_zero ${n('a')}`, `# eval.division_by_zero ${n('a')}`, `# eval.bad_range ${n('a')}`, `# state.unbound ${n('b')}`,
    ])
    expect(t).toContain(`> ? ${l('b.1')}: fine`)
    // both sets of i were skipped: it keeps its default, and the final dump prints only changed variables
    expect(t.some(x => x.startsWith('var i='))).toBe(false)
  })

  it('a failed placeholder renders as the empty string', () => {
    const q = testProgram({ convs: { main: { roles: { who: 'ref:Person' }, nodes: [line('a', 'Hello, {who.name}!', { next: n('e') }), end('e')] } } })
    expect(said(play(q, 'main'))).toEqual(['Hello, !'])
  })

  it('ends a run that loops without presenting anything (a hand-edited pack)', () => {
    const pack = testPack({ convs: { main: { nodes: [{ uid: n('d1'), type: 'do', do: [{ cmd: 'ping', args: { n: '1' } }], next: n('l') }, line('l', 'x', { next: n('e') }), end('e')] } } })
    const chunk = Object.values(pack.chunks)[0]
    ;(chunk.nodes[0] as { next?: string }).next = n('d1')
    const rt = new Runtime(new Program(memorySource(pack)), { host: new MockHost(new Program(memorySource(pack))), loopLimit: 50 })
    expect(rt.start('main')).toEqual({ kind: 'end' })
    expect(rt.errors.map(e => e.code)).toEqual(['flow.loop_guard'])
  })

  it('survives stale references in a pack', () => {
    const pack = testPack({ convs: { main: { nodes: [line('a', 'x', { next: n('e') }), end('e')] } } })
    const chunk = Object.values(pack.chunks)[0]
    ;(chunk.nodes[0] as { next?: string }).next = n('gone')
    ;(chunk.nodes[0] as { do?: object[] }).do = [{ cmd: 'nope' }, { set: 'nothing', to: '1' }]
    const program = new Program(memorySource(pack))
    const rt = new Runtime(program, { host: new MockHost(program) })
    expect(rt.start('main').kind).toBe('line')
    expect(rt.advance()).toEqual({ kind: 'end' })
    expect(rt.errors.map(e => e.code)).toEqual(['command.unknown', 'state.not_writable', 'flow.missing_node'])
    expect(rt.start('nowhere')).toEqual({ kind: 'end' })
  })
})

describe('rules', () => {
  const P = testProgram({
    schema: { functions: { price: { args: [{ name: 'item', type: 'ref:Item' }], returns: 'int', mock: '5' } } },
    rules: {
      'shop.price': { params: [{ name: 'item', type: 'ref:Item' }, { name: 'seller', type: 'ref:Person' }], returns: 'int', expr: 'price(item) - (seller.rep >= Rep.high ? 2 : 0)' },
      'shop.cheap': { params: [{ name: 'item', type: 'ref:Item' }], returns: 'bool', expr: 'shop.price(item, ann) <= 3' },
      'half': { params: [{ name: 'n', type: 'int' }], returns: 'float', expr: '10 / n' },
      'broke': { returns: 'bool', expr: 'coins / (coins - coins) > 0' },
    },
    convs: { main: { partner: 'ref:Person', nodes: [
      line('a', [
        { when: 'broke() or true', text: 'Never: a failing rule fails the whole gate.' },
        { when: 'shop.cheap(key)', text: 'Cheap at {shop.price(key, partner)}.' },
        { text: 'Dear at {shop.price(key, partner)}; half is {half(4)}.' },
      ], { next: n('e') }),
      end('e'),
    ] } },
  })

  it('are called from expressions with positional arguments; a failure fails the calling expression', () => {
    const { rt } = playtest(P)
    const s = rt.start('main', { partner: 'bob' })
    expect(s.kind === 'line' && s.text).toBe('Dear at 5; half is 2.')
    expect(rt.errors.map(e => e.code)).toEqual(['eval.division_by_zero'])
    rt.setVariable('ann.rep', 'high')
    const t = rt.start('main', { partner: 'ann' })
    expect(t.kind === 'line' && t.text).toBe('Cheap at 3.')
    expect(rt.errors.map(e => e.code)).toEqual(['eval.division_by_zero', 'eval.division_by_zero'])
  })

  it('evaluate() checks the host\'s arguments, works with or without a dialogue, and returns failures', () => {
    const { rt } = playtest(P)
    expect(rt.evaluate('shop.price', { item: 'key', seller: 'ann' })).toEqual({ ok: true, value: 5 })
    expect(rt.evaluate('half', { n: 5 })).toEqual({ ok: true, value: 2 })
    rt.start('main', { partner: 'bob' })
    expect(rt.running).toBe(true)
    expect(rt.evaluate('shop.cheap', { item: 'key' })).toEqual({ ok: true, value: false })
    expect(rt.running).toBe(true)
    const refused = [
      rt.evaluate('nope'), rt.evaluate('half', {}), rt.evaluate('half', { n: 'two' }),
      rt.evaluate('half', { n: 2, m: 1 }), rt.evaluate('shop.price', { item: 'ann', seller: 'ann' }),
    ]
    expect(refused.map(r => !r.ok && r.error.code)).toEqual(['rule.refused', 'rule.refused', 'rule.refused', 'rule.refused', 'rule.refused'])
    const failed = rt.evaluate('broke')
    expect(!failed.ok && failed.error.code).toBe('eval.division_by_zero')
  })

  it('compile to the rule node, and the conformance runner evaluates them', () => {
    const pack = testPack({ rules: { 'two': { returns: 'int', expr: '1 + 1' } }, convs: { main: { nodes: [line('a', '{two()}', { next: n('e') }), end('e')] } } })
    expect(pack.index.rules).toEqual({ two: { returns: 'int', expr: { k: 'add', type: 'int', a: { k: 'int', v: 1 }, b: { k: 'int', v: 1 } } } })
    const chunk = Object.values(pack.chunks)[0]
    expect(pack.strings.en[chunk.uid][l('a.0')].parts).toEqual([{ k: 'value', e: { k: 'rule', name: 'two', args: [] } }])
    expect(playRuns(P, [{ evaluate: { rule: 'shop.price', args: { item: 'key', seller: 'bob' } } }, { evaluate: { rule: 'half', args: { n: 0 } } }]))
      .toEqual(['@ evaluate shop.price item=key seller=bob', '= VALUE 5', '@ evaluate half n=0', '# eval.division_by_zero', '= ERROR eval.division_by_zero'])
  })
})

describe('runtime entities', () => {
  const P = testProgram({
    schema: {
      functions: { greet: { args: [{ name: 'who', type: 'ref:Person' }], returns: 'string', mock: "'hi'" } },
      variables: { 'last.met': { type: 'ref:Person' } },
      types: { Person: { speaks: true, fields: { name: 'string' }, variables: { rep: { type: 'Rep', default: 'mid' }, mood: { type: 'Mood', owner: 'game', mock: 'calm' } } } },
    },
    rules: { 'liked': { params: [{ name: 'who', type: 'ref:Person' }], returns: 'bool', expr: 'who.rep == Rep.high' } },
    convs: {
      talk: { partner: 'ref:Person', memory: 'per_partner', dispatch: { entity: 'Person', tags: ['talk'] }, nodes: [
        line('t.hi', '{partner.name} ({partner.mood}): {greet(partner)}, liked={liked(partner)}, seen={seen(n(\'t.hi\'))}'.replace("n('t.hi')", n('t.hi')), { speaker: 'partner', do: [{ set: 'partner.rep', to: 'Rep.high' }, { set: 'last.met', to: 'partner' }, { cmd: 'wave', args: { who: 'partner' }, at: 'end' }], next: n('t.call') }),
        { uid: n('t.call'), type: 'call', target: 'aside', args: { buddy: 'partner' }, next: n('t.e') },
        end('t.e'),
      ] },
      aside: { kind: 'topic', roles: { buddy: 'ref:Person' }, nodes: [line('a.say', '{buddy.name} again.', { speaker: 'buddy', next: n('a.e') }), end('a.e')] },
    },
  })
  const fields = { name: 'Vendor 7' }

  it('refuses a bad registration and changes nothing', () => {
    const { rt } = playtest(P)
    const results = [
      rt.register('vendor7', 'Person', fields), rt.register('gen:ann', 'Nope', fields), rt.register('ann', 'Person', fields),
      rt.register('gen:v', 'Person', {}), rt.register('gen:v', 'Person', { name: 3 }), rt.register('gen:v', 'Person', { ...fields, age: 3 }),
      rt.register('gen:v', 'Person', fields, { mood: 'cross' }), rt.register('gen:v', 'Person', fields, { rep: 'giddy' }),
    ]
    expect(results.every(r => !r.ok)).toBe(true)
    expect(rt.errors.map(e => e.code)).toEqual(Array(8).fill('register.refused'))
    expect(rt.entities.registered.size).toBe(0)
    expect(rt.register('gen:v', 'Person', fields, { rep: 'low' })).toEqual({ ok: true })
    expect(rt.register('gen:v', 'Person', fields).ok).toBe(false)
  })

  it('is a partner (by dispatch), a role, a speaker, a ref argument and a memory key like an authored entity', () => {
    const { rt, host } = playtest(P)
    rt.register('gen:v7', 'Person', fields, { rep: 'low' })
    host.values.set('gen:v7.mood', 'cross')
    expect(rt.find('gen:v7', 'talk')?.conversation).toBe('talk')
    const s = rt.start('talk', { partner: 'gen:v7' })
    expect(s.kind === 'line' && `${s.speaker}: ${s.text}`).toBe('gen:v7: Vendor 7 (cross): hi, liked=true, seen=true')
    const t = rt.advance()
    expect(t.kind === 'line' && `${t.speaker}: ${t.text}`).toBe('gen:v7: Vendor 7 again.')
    rt.advance()
    expect(host.commands.map(c => `${c.cmd} ${argsOf(c).who}`)).toEqual(['wave gen:v7'])
    expect(rt.vars.values.get('gen:v7.rep')).toEqual({ t: 'enum', e: 'Rep', v: 'high' })
    expect(rt.seen.get(`${n('t.hi')}@gen:v7`)).toBe(1)
    expect(rt.evaluate('liked', { who: 'gen:v7' })).toEqual({ ok: true, value: true })
    expect(rt.errors).toEqual([])
  })

  it('persistent ones are saved with their state; ephemeral ones and everything keyed to them are not', () => {
    const { rt } = playtest(P)
    rt.register('gen:keep', 'Person', { name: 'Keep' })
    rt.register('gen:temp', 'Person', { name: 'Temp' }, {}, { ephemeral: true })
    for (const who of ['gen:keep', 'gen:temp']) { rt.start('talk', { partner: who }); rt.advance(); rt.advance(); rt.commandDone() }
    const blob = JSON.parse(JSON.stringify(rt.save()))
    expect(blob.entities).toEqual([{ id: 'gen:keep', type: 'Person', fields: { name: 'Keep' } }])
    expect(Object.keys(blob.variables)).toEqual(['gen:keep.rep', 'last.met'])
    expect(blob.variables['last.met']).toBe('gen:temp')
    expect(Object.keys(blob.seen).filter(k => k.includes('@')).every(k => k.endsWith('@gen:keep'))).toBe(true)
    expect(Object.keys(blob.seen)).toContain(`${n('t.hi')}@gen:keep`)
    // into a fresh runtime where the game has re-registered its ephemeral entity: it starts fresh; the persistent one is back
    const b = playtest(P).rt
    b.register('gen:temp', 'Person', { name: 'Temp again' }, {}, { ephemeral: true })
    expect(b.restore(blob).errors).toEqual([])
    expect(b.entities.persistent().map(([id]) => id)).toEqual(['gen:keep'])
    expect(b.vars.values.get('gen:keep.rep')?.v).toBe('high')
    expect(b.vars.values.has('gen:temp.rep')).toBe(false)
    expect(b.vars.values.get('last.met')?.v).toBe('gen:temp')
    // without the ephemeral entity, a value naming it is dropped
    const c = playtest(P).rt
    expect(c.restore(blob).errors.map(e => e.code)).toEqual(['save.bad_value'])
  })

  it('unregister drops what is keyed to it and stored values naming it; refused while in use or for an authored id', () => {
    const { rt } = playtest(P)
    rt.register('gen:x', 'Person', fields)
    rt.start('talk', { partner: 'gen:x' })
    expect(rt.unregister('gen:x').ok).toBe(false)
    expect(rt.unregister('ann').ok).toBe(false)
    expect(rt.unregister('gen:nobody').ok).toBe(false)
    rt.advance(); rt.advance()
    expect(rt.unregister('gen:x').ok).toBe(false)
    rt.commandDone()
    expect(rt.unregister('gen:x')).toEqual({ ok: true })
    expect([...rt.seen.keys()].some(k => k.endsWith('@gen:x'))).toBe(false)
    expect([...rt.vars.values.keys()]).toEqual([])
    expect(rt.errors.map(e => e.code)).toEqual(['unregister.refused', 'unregister.refused', 'unregister.refused', 'unregister.refused'])
    expect(rt.start('talk', { partner: 'gen:x' }).kind).toBe('end')
  })
})

describe('interruptions', () => {
  const P = testProgram({
    schema: { variables: { rv: { type: 'int', scope: 'run', default: 0 }, open: { type: 'bool', default: true } } },
    convs: {
      talk: { interrupt: 'suspend', on_resume: 'again', partner: 'ref:Person', entries: { start: n('t.a'), again: n('t.r') }, nodes: [
        line('t.a', 'Hello, rv={rv}.', { do: [{ set: 'rv', to: '7' }, { cmd: 'ping', args: { n: '1' }, at: 'end' }], next: n('t.ch') }),
        { uid: n('t.ch'), type: 'choice', options: [opt('t.o1', 'Open.', 't.w', { when: 'open' }), opt('t.o2', 'Bye.', 't.e')] },
        { uid: n('t.w'), type: 'do', do: [{ cmd: 'wave', args: { who: 'partner' } }], next: n('t.e') },
        end('t.e', { result: 'done' }),
        line('t.r', 'Where were we, {partner.name}? rv={rv}.', { next: n('t.re') }), end('t.re'),
      ] },
      plain: { nodes: [line('p.a', 'Plain, rv={rv}.', { next: n('p.ch') }), { uid: n('p.ch'), type: 'choice', options: [opt('p.o', 'Ok.', 'p.e')] }, end('p.e')] },
      fixed: { interrupt: 'never', nodes: [line('f.a', 'Fixed.', { next: n('f.e') }), end('f.e')] },
      via: { nodes: [{ uid: n('v.j'), type: 'jump', target: 'fixed' }] },
    },
  })

  it('suspend parks the dialogue; another runs meanwhile; resume plays on_resume as a call, then presents its resting step again', () => {
    const { rt, host } = playtest(P)
    rt.start('talk', { partner: 'ann' })
    rt.advance()
    expect(rt.interrupt()).toEqual({ kind: 'suspended' })
    expect(rt.running).toBe(false)
    expect(rt.parked).toBeDefined()
    expect(host.commands).toEqual([])
    const s = rt.start('plain')
    expect(s.kind === 'line' && s.text).toBe('Plain, rv=0.')
    expect(rt.resume()).toBe(s)
    expect(rt.errors.map(e => e.code)).toEqual(['resume.refused'])
    rt.advance(); rt.choose(0)
    rt.setVariable('open', false)
    const r = rt.resume()
    expect(r.kind === 'line' && r.text).toBe('Where were we, Ann? rv=7.')
    const back = rt.advance()
    // the menu is evaluated again: the first option has closed meanwhile
    expect(back.kind === 'options' && back.options.map(o => o.uid)).toEqual([l('t.o2')])
    expect(rt.choose(0)).toEqual({ kind: 'end', result: 'done' })
    expect(host.commands.map(c => c.cmd)).toEqual(['ping'])
    expect(host.closes).toEqual([{ kind: 'end' }, { kind: 'end', result: 'done' }])
  })

  it('a waited-for command is not delivered again; abandon and never; one parked dialogue at most; stop(parked)', () => {
    const { rt, host } = playtest(P)
    rt.start('talk', { partner: 'ann' })
    rt.advance()
    expect(rt.choose(0).kind).toBe('command')
    rt.interrupt()
    rt.start('talk', { partner: 'bob' })
    expect(rt.interrupt().kind).toBe('line')
    rt.stop()
    expect(rt.resume().kind).toBe('line')
    rt.advance()
    expect(rt.step.kind).toBe('command')
    expect(host.commands.map(c => c.cmd)).toEqual(['wave', 'ping'])
    rt.stop()
    rt.start('plain')
    expect(rt.interrupt()).toEqual({ kind: 'end', abandoned: true })
    rt.start('fixed')
    expect(rt.interrupt().kind).toBe('line')
    expect(rt.start('plain').kind).toBe('line')
    expect(rt.step.kind === 'line' && rt.step.text).toBe('Fixed.')
    rt.advance()
    // never applies to the outermost conversation, which a top-level jump can change
    rt.start('via')
    expect(rt.interrupt().kind).toBe('line')
    rt.advance()
    expect(rt.errors.map(e => e.code)).toEqual(['interrupt.refused', 'interrupt.refused', 'start.refused', 'interrupt.refused'])
    rt.start('talk', { partner: 'ann' })
    rt.interrupt()
    expect(rt.stop('parked')).toEqual({ kind: 'end', abandoned: true })
    expect(rt.parked).toBeUndefined()
    expect(host.commands.map(c => `${c.cmd} ${c.wait}`).slice(-1)).toEqual(['ping false'])
  })

  it('a parked dialogue is part of save state; transcripts show interrupt, resume and stop parked', () => {
    const { rt } = playtest(P)
    rt.start('talk', { partner: 'ann' })
    rt.advance()
    rt.interrupt()
    rt.start('plain')
    const blob = JSON.parse(JSON.stringify(rt.save()))
    expect(blob.parked).toMatchObject({ stack: [{ node: n('t.ch'), rest: { kind: 'options' } }], deferred: [{ cmd: 'ping' }], variables: { rv: 7 } })
    const b = playtest(P).rt
    expect(b.restore(blob).step).toEqual(rt.step)
    b.advance(); b.choose(0)
    expect(b.resume().kind).toBe('line')
    expect(playRuns(P, [
      { start: { conversation: 'talk', partner: 'ann' }, inputs: ['interrupt'] },
      { start: { conversation: 'plain' }, inputs: [0] },
      { resume: {}, inputs: [1] },
      { start: { conversation: 'talk', partner: 'bob' }, inputs: ['interrupt'] },
      { stop: 'parked' },
    ])).toEqual([
      '@ start talk partner=ann', `> ann ${l('t.a.0')}: Hello, rv=7.`, `? 0 ${l('t.o1')} Open.`, `? 1 ${l('t.o2')} Bye.`, '@ interrupt', '= SUSPENDED',
      '@ start plain', `> ann ${l('p.a.0')}: Plain, rv=0.`, `? 0 ${l('p.o')} Ok.`, `* 0 ${l('p.o')}`, '= END',
      '@ resume', '+ call talk again', `> ann ${l('t.r.0')}: Where were we, Ann? rv=7.`, '- return', `? 0 ${l('t.o1')} Open.`, `? 1 ${l('t.o2')} Bye.`, `* 1 ${l('t.o2')}`, '!> ping n=1', '= END done',
      '@ start talk partner=bob', `> ann ${l('t.a.0')}: Hello, rv=7.`, `? 0 ${l('t.o1')} Open.`, `? 1 ${l('t.o2')} Bye.`, '@ interrupt', '= SUSPENDED',
      '@ stop parked', '!> ping n=1', '= ABANDONED',
    ])
  })
})

describe('the final var lines (spec §17)', () => {
  const P = testProgram({
    schema: { variables: { a: { type: 'int', default: 0 }, b: { type: 'int', default: 0 }, back: { type: 'int', default: 0 }, who: { type: 'ref:Person' } } },
    convs: {
      main: { partner: 'ref:Person', nodes: [
        { uid: n('d'), type: 'do', do: [{ set: 'a', op: '+=', to: '1' }, { set: 'back', to: '5' }, { set: 'back', to: '0' }, { set: 'partner.rep', to: 'Rep.high' }], next: n('e') },
        end('e'),
      ] },
    },
  })

  it('list only variables whose value differs from the start of the case (after the setup; a registered entity from its starting value)', () => {
    const t = playRuns(P, [
      { register: { id: 'gen:x', type: 'Person', fields: { name: 'X' }, variables: { rep: 'low' } } },
      { register: { id: 'gen:y', type: 'Person', fields: { name: 'Y' } } },
      { start: { conversation: 'main', partner: 'gen:x' } },
    ], { variables: { b: 3, 'bob.rep': 'high' } }, true)
    const vars = t.filter(x => x.startsWith('var '))
    // a changed; b and bob.rep were set by the setup and kept; back returned to its default; who has no value
    // before or after; gen:x.rep changed from its override (low); gen:y.rep kept its default
    expect(vars).toEqual(['var a=1', 'var gen:x.rep=high'])
  })
})
