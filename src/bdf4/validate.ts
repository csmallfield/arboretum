/*
 * bdf4/validate.ts — static validation of a loaded project (§12.3).
 *
 * validateProject() returns every diagnostic for the project: those found
 * while loading (JSON, files, structure, duplicate declarations, canonical
 * form) followed by the semantic checks, grouped by file in path order and
 * otherwise in the order found. It never throws.
 *
 * The checks themselves live in small modules:
 *   validate-schema.ts         declarations, entities, project-wide name clashes
 *   validate-conversation.ts   names, expressions, text, calls, checks, actions
 *   validate-flow.ts           routing, soft-locks, reachability, cycles
 *   validate-layout.ts         layout files and scenarios
 *   validate-rules.ts          rules: names, params, types, recursion
 *   locales.ts                 translations: orphans, staleness, missing lines, text
 */

import { diag, type Diagnostic } from './diagnostics'
import type { Project } from './model'
import { validateConversation } from './validate-conversation'
import { validateFlow } from './validate-flow'
import { validateLayout } from './validate-layout'
import { validateLocales, validateOrphanStrings } from './locales'
import { validateRules } from './validate-rules'
import { validateSchema } from './validate-schema'

export function validateProject(project: Project): Diagnostic[] {
  const out: Diagnostic[] = [...project.diagnostics, ...validateSchema(project), ...validateRules(project)]

  for (const d of project.index.duplicates) {
    out.push(diag('uid.duplicate', `uid ${d.uid} is already used in ${d.first.file} at ${d.first.path}`, { file: d.again.file, path: d.again.path, uid: d.uid }))
  }

  for (const conv of project.conversations) {
    out.push(...validateConversation(project, conv), ...validateFlow(conv), ...validateLayout(project, conv), ...validateLocales(project, conv))
  }
  out.push(...validateOrphanStrings(project))

  // group by file, keeping the order found within a file
  return out
    .map((d, i) => [d, i] as const)
    .sort(([a, i], [b, j]) => (a.file < b.file ? -1 : a.file > b.file ? 1 : i - j))
    .map(([d]) => d)
}
