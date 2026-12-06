/*
 * editor/play/buildErrors.ts — what Playtest's "cannot be built" notice
 * shows. The errors are captured when Play is pressed on a project that
 * does not build; once the project has changed since (a quick fix, an
 * edit), those are stale: the notice shows the project's current errors
 * instead, and disappears when there are none, rather than still claiming
 * an error that is already fixed.
 */

import type { Diagnostic } from '@/bdf4'

export interface BuildFailure { errors: readonly Diagnostic[]; revision: number }

export function currentBuildErrors(failure: BuildFailure, doc: { revision: number; diagnostics: readonly Diagnostic[] } | null | undefined): readonly Diagnostic[] {
  if (!failure.errors.length || !doc) return []
  if (doc.revision === failure.revision) return failure.errors
  return doc.diagnostics.filter(d => d.severity === 'error')
}
