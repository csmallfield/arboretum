/*
 * boundary.test.ts — the runtime never parses, resolves names or type-checks.
 *
 * A pack carries compiled expressions (spec §10.3.1), and the runtime must
 * evaluate only that form: it is what every engine port has to re-implement,
 * so it must not lean on the authoring side. This test reads the import
 * statements of the library's own files, follows them from the runtime's
 * entry points, and fails if any authoring module is reachable — type-only
 * imports included, so a port reading the runtime files never meets the
 * parser's or resolver's types either.
 */

import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const DIR = join(__dirname, '..')

/** What the runtime side starts from: the state machine, the pack and its loader, save/restore. */
const RUNTIME_ROOTS = ['runtime', 'program', 'save', 'pack', 'eval', 'render']

/** The authoring side: parser, name resolution, type checker, compiler, loader, validator, build, tooling. */
const AUTHORING = [
  'expr', 'typecheck', 'scope', 'text', 'names', 'compile', 'build', 'model', 'indexes', 'load', 'deps', 'choices', 'sites',
  'structure', 'shapes', 'format', 'files', 'fs', 'fs-node', 'json', 'values',
  'validate', 'validate-schema', 'validate-conversation', 'validate-flow', 'validate-layout', 'validate-rules',
  'mock-host', 'conformance',
]

const IMPORT_RE = /(?:^|\n)\s*(?:import|export)\s[^'";]*?from\s*'\.\/([^']+)'/g

function importsOf(module: string): string[] {
  const src = readFileSync(join(DIR, `${module}.ts`), 'utf8')
  return [...src.matchAll(IMPORT_RE)].map(m => m[1])
}

/** Every module reachable from `roots`, with the path that first reaches it. */
function closure(roots: string[]): Map<string, string[]> {
  const seen = new Map<string, string[]>()
  const stack: string[][] = roots.map(r => [r])
  while (stack.length) {
    const path = stack.pop()!
    const m = path[path.length - 1]
    if (seen.has(m)) continue
    seen.set(m, path)
    for (const dep of importsOf(m)) stack.push([...path, dep])
  }
  return seen
}

describe('the runtime / authoring boundary', () => {
  const modules = readdirSync(DIR).filter(f => f.endsWith('.ts')).map(f => f.slice(0, -3))

  it('lists only modules that exist', () => {
    for (const m of [...RUNTIME_ROOTS, ...AUTHORING]) expect(modules, m).toContain(m)
  })

  it('no runtime module reaches the parser, the name resolver, the type checker or any other authoring module', () => {
    const reached = closure(RUNTIME_ROOTS)
    const leaks = AUTHORING.filter(m => reached.has(m)).map(m => reached.get(m)!.join(' → '))
    expect(leaks).toEqual([])
  })

  it('would notice a leak (the build does reach the parser)', () => {
    expect(closure(['build']).has('expr')).toBe(true)
    expect(closure(['mock-host']).has('runtime')).toBe(true)
  })
})
