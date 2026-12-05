/*
 * negative.test.ts — every diagnostic code is produced by a fixture, and
 * every fixture produces exactly its listed codes.
 *
 * The fixtures are read from examples/negative/ on disk (through nodeFs), so
 * the test exercises exactly what a third party would load. They are defined
 * in negative-cases.ts; set BDF4_WRITE_FIXTURES=1 to rewrite the folders.
 */

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DIAGNOSTIC_CODES, type DiagnosticCode } from '../diagnostics'
import { nodeFs } from '../fs-node'
import { loadProject } from '../load'
import { validateProject } from '../validate'
import { buildCase, casesDocument, NEGATIVE_CASES } from './negative-cases'

const ROOT = join(__dirname, '../../../examples/negative')

if (process.env.BDF4_WRITE_FIXTURES) {
  rmSync(ROOT, { recursive: true, force: true })
  for (const c of NEGATIVE_CASES) {
    for (const [path, text] of Object.entries(buildCase(c))) {
      const full = join(ROOT, c.folder, path)
      mkdirSync(dirname(full), { recursive: true })
      writeFileSync(full, text)
    }
  }
  writeFileSync(join(ROOT, 'CASES.json'), casesDocument())
}

interface CaseEntry { folder: string; codes: DiagnosticCode[]; description: string }
const CASES: CaseEntry[] = JSON.parse(readFileSync(join(ROOT, 'CASES.json'), 'utf8'))

describe('negative fixtures', () => {
  it('CASES.json and the folders match their definitions', () => {
    expect(readFileSync(join(ROOT, 'CASES.json'), 'utf8')).toBe(casesDocument())
    for (const c of NEGATIVE_CASES) {
      const dir = join(ROOT, c.folder)
      expect(existsSync(dir), c.folder).toBe(true)
      const expected = buildCase(c)
      expect(nodeFs(dir).list(), c.folder).toEqual(Object.keys(expected).sort())
      for (const [path, text] of Object.entries(expected)) expect(readFileSync(join(dir, path), 'utf8'), `${c.folder}/${path}`).toBe(text)
    }
  })

  it.each(CASES.map(c => [c.folder, c] as const))('%s produces exactly its codes', (_, c) => {
    const project = loadProject(nodeFs(join(ROOT, c.folder)))
    const got = [...new Set(validateProject(project).map(d => d.code))].sort()
    expect(got).toEqual([...c.codes].sort())
  })

  it('every catalog code has a fixture, and fixtures only list catalog codes', () => {
    const listed = new Set(CASES.flatMap(c => c.codes))
    expect(DIAGNOSTIC_CODES.filter(code => !listed.has(code))).toEqual([])
    expect([...listed].filter(code => !(DIAGNOSTIC_CODES as string[]).includes(code))).toEqual([])
  })
})
