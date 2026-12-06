/*
 * editor/play/tryRule.ts — "try it" for a rule: evaluate it with given
 * arguments against the current Playtest state (the running controller's
 * runtime, when it was built from the current revision), or else against
 * a fresh runtime over the project as it is, with every value at its
 * default and the schema's mocks — the same evaluate() path Playtest's
 * Tools tab uses.
 */

import { buildPack, memorySource, MockHost, Program, Runtime, type JsonScalar, type Project } from '@/bdf4'
import { formatScalar, type PlayController } from './PlayController'

export interface TryResult { ok: boolean; text: string; against: 'playtest' | 'defaults' }

export function tryRule(project: Project, revision: number, rule: string, args: Record<string, JsonScalar>, controller: PlayController | null): TryResult {
  if (controller && controller.revision === revision) {
    const r = controller.rt.evaluate(rule, args)
    const returns = controller.program.schema.rules.get(rule)?.decl.returns
    return { ok: r.ok, text: r.ok ? formatScalar(controller.program, returns, r.value) : `${r.error.code}: ${r.error.message}`, against: 'playtest' }
  }
  const built = buildPack(project, { debug: true })
  if (!built.ok) return { ok: false, text: `the project has ${built.diagnostics.filter(d => d.severity === 'error').length} error(s); fix them to evaluate`, against: 'defaults' }
  const program = new Program(memorySource(built.pack))
  const rt = new Runtime(program, { host: new MockHost(program), seed: 1 })
  const r = rt.evaluate(rule, args)
  const returns = program.schema.rules.get(rule)?.decl.returns
  return { ok: r.ok, text: r.ok ? formatScalar(program, returns, r.value) : `${r.error.code}: ${r.error.message}`, against: 'defaults' }
}
