/*
 * examples.test.ts — the Wayside pack and its expected transcripts are
 * generated files: examples/wayside.bdfpack/ (what a game loads) and
 * examples/wayside.expected.json (what any runtime must print playing it).
 *
 * `npm run examples:bdf4` rewrites them (and the Godot project's copies in
 * godot/data/); a normal test run fails when they are stale. The cases are
 * run from the written pack files, not from the source project, so what is
 * tested is what ships.
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildPack } from '../build'
import { Runner, runScript, type ConformanceCase } from '../conformance'
import { memoryFs } from '../fs'
import { nodeFs } from '../fs-node'
import { loadProject } from '../load'
import { canonicalCall, MockHost } from '../mock-host'
import { filesSource, writePack, type PackSource } from '../pack'
import { Program } from '../program'
import { isErrorPath, waysideCases } from './wayside-cases'
import { AFTER_CHANGE_PROJECT } from './after-change-case'
import { testPack } from './helpers'

const EXAMPLES = join(__dirname, '../../../examples')
const PACK_DIR = join(EXAMPLES, 'wayside.bdfpack')
const EXPECTED = join(EXAMPLES, 'wayside.expected.json')
const SAVES = join(EXAMPLES, 'wayside.saves.json')
/** the Godot port plays byte-identical copies inside its project (res://data/) */
const GODOT_DATA = join(__dirname, '../../../godot/data')
const GODOT_PACK_DIR = join(GODOT_DATA, 'wayside.bdfpack')
const GODOT_EXPECTED = join(GODOT_DATA, 'wayside.expected.json')
const GODOT_SAVES = join(GODOT_DATA, 'wayside.saves.json')
/** the pack of after-change-case.ts as path → text, for the same retry test in godot/tests/run_save_property.gd */
const GODOT_AFTER_CHANGE = join(GODOT_DATA, 'after_change.pack.json')
/** where godot/tests/run_save_property.gd writes the blobs the Godot port made at the fixture's points */
const FROM_GODOT = join(__dirname, '../../../godot/.godot/wayside.saves.godot.json')

const project = loadProject(nodeFs(join(EXAMPLES, 'wayside.bdf')))
const built = buildPack(project)
if (!built.ok) throw new Error(`Wayside does not build: ${JSON.stringify(built.diagnostics)}`)
const packFiles = writePack(built.pack)
const program = new Program(filesSource(packFiles) as PackSource)
const cases = waysideCases(project, program)
const expectedText = JSON.stringify({
  format: 'bdf-conformance',
  version: 6,
  bdf: '0.4',
  pack: 'wayside.bdfpack',
  content: program.contentHash,
  random: 'lcg32: s = (s * 1664525 + 1013904223) mod 2^32; value = s / 2^32',
  transcript: 'docs/bdf-0.4-spec.md §17',
  cases,
}, null, 2) + '\n'

/**
 * The cross-implementation save fixture (spec §10.4): a sample of restore points from the reference —
 * the first two of every kind of resting state (what the top frame rests on and where, a caller below
 * it, an on_resume call, parked, closing, registered entities) and every 25th point besides. Each is
 * (case index, step: ticks of the case's runner before the save, from: transcript lines printed by
 * then, the blob); the expected remaining transcript is the case's transcript from line `from`.
 */
interface SavePoint { case: number; name: string; step: number; from: number; blob: unknown }
function savePoints(): SavePoint[] {
  const points: SavePoint[] = []
  const kinds = new Map<string, number>()
  let n = 0
  cases.forEach((c, i) => {
    const r = new Runner(program, c)
    let step = 0
    do {
      if (r.resting !== 'end') {
        const s = r.snapshot()
        const blob = s.blob as { stack: { rest?: { kind: string; in?: string }; resume?: true }[]; parked?: unknown; closing?: unknown; entities: unknown[] }
        const top = blob.stack[blob.stack.length - 1]
        const kind = JSON.stringify([top?.rest ? `${top.rest.kind}${top.rest.in ? ` in ${top.rest.in}` : ''}` : 'none', blob.stack.length > 1,
          blob.stack.some(f => f.resume), !!blob.parked, !!blob.closing, blob.entities.length > 0])
        const seen = kinds.get(kind) ?? 0
        kinds.set(kind, seen + 1)
        if (seen < 2 || n % 25 === 0) points.push({ case: i, name: c.name, step, from: s.out.length, blob: s.blob })
        n++
      }
      step++
    } while (r.tick())
  })
  return points
}
const savesText = JSON.stringify({
  format: 'bdf-save-cases',
  version: 1,
  save: 'bdf-save version 4 (docs/bdf-0.4-spec.md §10.4)',
  content: program.contentHash,
  cases: 'wayside.expected.json',
  rule: 'run case `case` for `step` ticks, restore `blob` into a fresh runtime over that game state, finish: the transcript is the case\'s, and the lines from index `from` on are what the restored runtime printed',
  points: savePoints(),
}, null, 2) + '\n'

const afterChangeText = JSON.stringify(writePack(testPack(AFTER_CHANGE_PROJECT)), null, 2) + '\n'

function filesOnDisk(dir: string): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name)
      if (e.isDirectory()) walk(p)
      else out[relative(dir, p).split('\\').join('/')] = readFileSync(p, 'utf8')
    }
  }
  if (existsSync(dir)) walk(dir)
  return out
}

if (process.env.BDF4_UPDATE_EXAMPLES) {
  for (const [dir, expected] of [[PACK_DIR, EXPECTED], [GODOT_PACK_DIR, GODOT_EXPECTED]]) {
    rmSync(dir, { recursive: true, force: true })
    for (const [path, text] of Object.entries(packFiles)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true })
      writeFileSync(join(dir, path), text)
    }
    writeFileSync(expected, expectedText)
  }
  for (const saves of [SAVES, GODOT_SAVES]) writeFileSync(saves, savesText)
  writeFileSync(GODOT_AFTER_CHANGE, afterChangeText)
}

/** Continue a case from step `step` with `blob` restored in a fresh runtime; the whole transcript. */
function replayFrom(c: ConformanceCase, step: number, blob: unknown): { at: number; out: string[] } {
  const r = new Runner(program, c)
  for (let i = 0; i < step; i++) r.tick()
  const snap = r.snapshot()
  const resumed = new Runner(program, c, { ...snap, blob })
  while (resumed.tick()) { /* continue */ }
  return { at: snap.out.length, out: resumed.out }
}

describe('Wayside pack and conformance transcripts', () => {
  it('generated files are up to date (run `npm run examples:bdf4`)', () => {
    expect(filesOnDisk(PACK_DIR)).toEqual(packFiles)
    expect(existsSync(EXPECTED) && readFileSync(EXPECTED, 'utf8')).toBe(expectedText)
  })

  it('the Godot project carries byte-identical copies of the pack and the expected file (run `npm run examples:bdf4`)', () => {
    expect(filesOnDisk(GODOT_PACK_DIR)).toEqual(packFiles)
    expect(existsSync(GODOT_EXPECTED) && readFileSync(GODOT_EXPECTED, 'utf8')).toBe(expectedText)
    expect(existsSync(GODOT_AFTER_CHANGE) && readFileSync(GODOT_AFTER_CHANGE, 'utf8')).toBe(afterChangeText)
  })

  it('every scene and bark is started at top level, every topic is called or included, every logic graph is called and run()', () => {
    const all = cases.filter(c => !isErrorPath(c)).flatMap(c => c.transcript)
    const started = new Set(all.flatMap(l => {
      const m = /^@ (?:start (\S+)|(?:find|bark) \S+ \S+ -> (\S+))/.exec(l)
      return m ? [m[1] ?? m[2]] : []
    }))
    const entered = new Set(all.flatMap(l => { const m = /^[+~] (?:call|include|jump) (\S+)/.exec(l); return m ? [m[1]] : [] }))
    const ran = new Set(all.flatMap(l => { const m = /^@ run (\S+)/.exec(l); return m ? [m[1]] : [] }))
    for (const conv of project.conversations) {
      if (conv.file.kind === 'topic') expect(entered.has(conv.address), conv.address).toBe(true)
      else if (conv.file.kind === 'logic') expect(entered.has(conv.address) && ran.has(conv.address), conv.address).toBe(true)
      else expect(started.has(conv.address), conv.address).toBe(true)
    }
  })

  it('every case ends cleanly or at the depth cap, with no runtime errors unless it is a named error path', () => {
    for (const c of cases) {
      expect(c.transcript.some(l => l.startsWith('= END')), c.name).toBe(true)
      if (isErrorPath(c)) expect(c.transcript, c.name).not.toContain('errors=0')
      else expect(c.transcript, c.name).toContain('errors=0')
    }
  })

  it('reaches every runtime feature', () => {
    const all = cases.flatMap(c => c.transcript)
    const has = (re: RegExp) => all.some(l => re.test(l))
    const features: [string, RegExp][] = [
      ['locked option', /^\? \d+ \S+ \(locked\)/],
      ['blocking command', /^!! /],
      ['non-blocking command', /^! /],
      ['deferred command', /^!> start_combat/],
      ['call and return with a result', /^- return bought$/],
      ['call at a named entry', /^\+ call shared\/barter open$/],
      ['include', /^\+ include shared\/common_topics$/],
      ['jump to another file', /^~ jump road\/bryn_farewell start$/],
      ['jump to an entry', /^~ jump road\/bryn_farewell friendly$/],
      ['remembered check', / remembered -> /],
      ['rolled check', / roll=\d+ dice=/],
      ['computed check', /^% check \S+ threshold /],
      ['critical', /^% critical$/], ['fumble', /^% fumble$/],
      ['reload', /^@ reload$/],
      ['dispatch by type', /^@ find oskar talk -> inn\/patron_greeting$/],
      ['dispatch by entity id', /^@ find marta talk -> inn\/marta_greeting$/],
      ['own bark', /^@ bark marta bark -> barks\/marta_barks$/],
      ['game write', /^write coins=/],
      ['host read recorded', /^read coins$/],
      ['host call recorded', /^call price_of\(lantern\)$/],
      // Old Dov's override (rep: wary) is below neutral, so the cellar check is 3 harder
      ['per-entity override', /^% check n_9amz1agn7g d20_crit input=\d+ difficulty=15 /],
      ['per-partner count', /^seen l_\w+@bryn=1$/],
      ['per-partner check', /^check n_\w+@marta=failure$/],
      ['blocking command in an included option', /^!! play_anim actor=marta clip=point_east$/],
      ['blocking command in a called option', /^!! play_anim actor=\w+ clip=measure_rope$/],
      ['an expression placeholder', /The lantern, \d+ coins?\./],
      ['abandoned by start()', /^= ABANDONED$/],
      ['stop()', /^@ stop$/],
      ['leave', /^@ leave$/],
      // game integration
      ['a rule gates a topic (raid news)', /^\? \d+ \S+ They say raiders are on the east road\.$/],
      ['a game-owned per-entity variable read through the host', /^read raid\.stage$/],
      ['a logic graph called from dialogue', /^\+ call inn\/raid_reaction start$/],
      ['a logic graph run()', /^@ run inn\/raid_reaction /],
      ['a check resolved without a step', /^% auto /],
      ['evaluate() a rule', /^@ evaluate haggle_bonus seller=marta$/],
      ['register a persistent entity', /^@ register gen:pedlar_ansel Character$/],
      ['register an ephemeral entity', /^@ register gen:pedlar_wren Character ephemeral$/],
      ['a registered entity as partner, through shared/barter', /^> gen:pedlar_\w+ \S+: That's the price/],
      ['a registered entity\'s per-partner memory survives a reload', /^check n_xzm9sksdda@gen:pedlar_ansel=failure$/],
      ['unregister', /^@ unregister gen:pedlar_wren$/],
      ['interrupt suspends', /^= SUSPENDED$/],
      ['resume through on_resume', /^\+ call inn\/marta_greeting resumed$/],
      ['stop the parked dialogue', /^@ stop parked$/],
      ['interrupt: never refuses', /^# interrupt\.refused$/],
      ['a blocking deferred command awaited at a normal End', /^!!> fade seconds=2\.5$/],
      ['game time: a stored day compared with world.day', /Back already\? Same as before, then\.$/],
    ]
    for (const [name, re] of features) expect(has(re), name).toBe(true)
  })

  it('replaying every case reproduces its transcript', () => {
    const fresh = new Program(filesSource(packFiles) as PackSource)
    for (const c of cases) expect(runScript(fresh, c).transcript, c.name).toEqual(c.transcript)
  })

  it('every setup function key is already canonical, so a port stores keys as written and never parses', () => {
    const host = new MockHost(program)
    for (const c of cases) {
      for (const key of Object.keys(c.setup?.functions ?? {})) expect(canonicalCall(host, key), `${c.name}: ${key}`).toBe(key)
    }
  })

  it('order never comes from JSON key order: Wayside with every object\'s keys shuffled builds a byte-identical pack and plays identical transcripts', () => {
    // a seeded shuffle of every object's keys, recursively, then each source file re-serialized
    let seed = 20261206
    const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32 }
    const shuffle = (v: unknown): unknown => {
      if (Array.isArray(v)) return v.map(shuffle)
      if (typeof v !== 'object' || v === null) return v
      const keys = Object.keys(v)
      for (let i = keys.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [keys[i], keys[j]] = [keys[j], keys[i]] }
      return Object.fromEntries(keys.map(k => [k, shuffle((v as Record<string, unknown>)[k])]))
    }
    const fs = nodeFs(join(EXAMPLES, 'wayside.bdf'))
    const shuffled = Object.fromEntries(fs.list().map(p => [p, JSON.stringify(shuffle(JSON.parse(fs.read(p))), null, 2) + '\n']))
    expect(Object.entries(shuffled).filter(([p, t]) => t !== fs.read(p)).length).toBeGreaterThan(10)
    const rebuilt = buildPack(loadProject(memoryFs(shuffled)))
    if (!rebuilt.ok) throw new Error(JSON.stringify(rebuilt.diagnostics))
    expect(writePack(rebuilt.pack)).toEqual(packFiles)
    const again = new Program(filesSource(writePack(rebuilt.pack)) as PackSource)
    for (const c of cases) expect(runScript(again, c).transcript, c.name).toEqual(c.transcript)
  })

  it('the cross-implementation save fixture is up to date, and every blob in it continues its case (run `npm run examples:bdf4`)', () => {
    expect(existsSync(SAVES) && readFileSync(SAVES, 'utf8')).toBe(savesText)
    expect(existsSync(GODOT_SAVES) && readFileSync(GODOT_SAVES, 'utf8')).toBe(savesText)
    const { points } = JSON.parse(savesText) as { points: SavePoint[] }
    expect(points.length).toBeGreaterThan(40)
    for (const p of points) {
      const r = replayFrom(cases[p.case], p.step, p.blob)
      expect(r.at, p.name).toBe(p.from)
      expect(r.out, `${p.name} at step ${p.step}`).toEqual(cases[p.case].transcript)
    }
  })

  it.skipIf(!existsSync(FROM_GODOT))('blobs the Godot port wrote at the fixture\'s points restore here and continue their cases (godot/tests/run_save_property.gd writes them)', () => {
    const fromGodot = JSON.parse(readFileSync(FROM_GODOT, 'utf8')) as { content: string; points: SavePoint[] }
    expect(fromGodot.content).toBe(program.contentHash)
    expect(fromGodot.points.length).toBe((JSON.parse(savesText) as { points: unknown[] }).points.length)
    for (const p of fromGodot.points) {
      const r = replayFrom(cases[p.case], p.step, p.blob)
      expect(r.at, p.name).toBe(p.from)
      expect(r.out, `${p.name} at step ${p.step} (a Godot blob)`).toEqual(cases[p.case].transcript)
    }
  })

  it('the expected file parses back into cases', () => {
    const parsed = JSON.parse(expectedText) as { cases: ConformanceCase[] }
    expect(parsed.cases.length).toBe(cases.length)
  })
})
