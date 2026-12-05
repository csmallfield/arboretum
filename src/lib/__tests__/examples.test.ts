import { describe, it, expect } from 'vitest'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildBranchingSampler, SAMPLER_SETUPS } from '@/examples/branchingSampler'
import { compose } from '@/lib/compose'
import { validate } from '@/lib/validate'
import { checkProjectShape } from '@/lib/projectGuard'
import { explore, runScript, type ConformanceCase } from '@/lib/conformance'

/*
 * The example project and its expected transcripts are generated files.
 * `npm run examples` rewrites them; a normal test run fails if they are stale,
 * so the Godot port is always checked against what the reference runtime does.
 */
const path = (name: string) => fileURLToPath(new URL(`../../../examples/${name}`, import.meta.url))
const BUNDLE = path('branching_sampler.bundle.bdf.json')
const EXPECTED = path('branching_sampler.expected.json')
/* the Godot port plays copies that live inside its project (res://data/) */
const godotPath = (name: string) => fileURLToPath(new URL(`../../../godot/data/${name}`, import.meta.url))
const GODOT_COPIES: [string, string][] = [
  [BUNDLE, godotPath('branching_sampler.bundle.bdf.json')],
  [EXPECTED, godotPath('branching_sampler.expected.json')],
]

const files = buildBranchingSampler()
const model = compose(files).model

function allCases(): ConformanceCase[] {
  const out: ConformanceCase[] = []
  for (const c of Object.values(model.conversations).sort((a, b) => a.id - b.id)) {
    const ck = `${c.module}:${c.id}`
    out.push(...explore(model, ck, { label: `${c.title}` }))
    for (const s of SAMPLER_SETUPS[c.id] ?? []) {
      out.push(...explore(model, ck, { label: `${c.title} (${s.label})`, variables: s.variables, inventory: s.inventory }))
    }
  }
  return out
}

const bundleText = JSON.stringify(files, null, 2) + '\n'
const expectedText = JSON.stringify({
  format: 'bdf-conformance', version: 1,
  project: 'branching_sampler.bundle.bdf.json',
  random: 'lcg32: s = (s * 1664525 + 1013904223) mod 2^32; value = s / 2^32',
  cases: allCases(),
}, null, 2) + '\n'

if (process.env.UPDATE_EXAMPLES) {
  writeFileSync(BUNDLE, bundleText)
  writeFileSync(EXPECTED, expectedText)
  for (const [, copy] of GODOT_COPIES) mkdirSync(dirname(copy), { recursive: true })
  writeFileSync(GODOT_COPIES[0][1], bundleText)
  writeFileSync(GODOT_COPIES[1][1], expectedText)
}

describe('branching sampler', () => {
  it('composes, passes the shape guard and validates with no problems at all', () => {
    expect(checkProjectShape(files)).toBeNull()
    expect(compose(files).errors).toEqual([])
    // one known warning class: ordered comparison on an enum (see runtime-semantics §6)
    expect(validate(model).filter(p => !p.message.includes('ordering of enum members'))).toEqual([])
  })

  it('generated files are up to date (run `npm run examples`)', () => {
    expect(existsSync(BUNDLE) && readFileSync(BUNDLE, 'utf8')).toBe(bundleText)
    expect(existsSync(EXPECTED) && readFileSync(EXPECTED, 'utf8')).toBe(expectedText)
  })

  it('the Godot project carries byte-identical copies (run `npm run examples`)', () => {
    for (const [original, copy] of GODOT_COPIES) {
      expect(existsSync(copy), copy).toBe(true)
      expect(readFileSync(copy).equals(readFileSync(original)), `${copy} differs from ${original}`).toBe(true)
    }
  })

  it('every conversation is covered, and every path ends cleanly or at the depth cap', () => {
    const cases = allCases()
    for (const c of Object.values(model.conversations)) {
      expect(cases.some(k => k.conversation === `${c.module}:${c.id}`), c.title).toBe(true)
    }
    for (const c of cases) {
      expect(c.transcript.some(l => l === '= END ends_conversation' || l === '= END cut'), c.name).toBe(true)
      expect(c.transcript, c.name).toContain('errors=0')
    }
  })

  it('replaying a case reproduces its transcript', () => {
    for (const c of allCases().slice(0, 40)) {
      expect(runScript(model, c).transcript, c.name).toEqual(c.transcript)
    }
  })
})
