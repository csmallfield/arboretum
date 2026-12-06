/*
 * buildErrors.test.ts — Playtest's "cannot be built" notice follows the
 * project: after a fix it no longer reports the errors found when Play was
 * pressed (a stale notice was shown until Play was pressed again).
 */

import { describe, expect, it } from 'vitest'
import type { Diagnostic } from '@/bdf4'
import { currentBuildErrors } from '../play/buildErrors'

const err = (code: string): Diagnostic => ({ code, severity: 'error', file: 'dialogue/start.conv.json', message: code } as Diagnostic)

describe('currentBuildErrors', () => {
  it('shows the errors found at Play while the project is unchanged', () => {
    expect(currentBuildErrors({ errors: [err('flow.missing_next')], revision: 4 }, { revision: 4, diagnostics: [] })).toHaveLength(1)
  })
  it('shows nothing once the project changed and has no errors (fixed by a quick fix)', () => {
    expect(currentBuildErrors({ errors: [err('flow.missing_next')], revision: 4 }, { revision: 5, diagnostics: [] })).toEqual([])
  })
  it('shows the current errors once the project changed and still has some', () => {
    const now = [err('ref.unknown_node'), { ...err('x'), severity: 'warning' } as Diagnostic]
    expect(currentBuildErrors({ errors: [err('flow.missing_next')], revision: 4 }, { revision: 6, diagnostics: now }).map(d => d.code)).toEqual(['ref.unknown_node'])
  })
  it('shows nothing when Play built fine', () => {
    expect(currentBuildErrors({ errors: [], revision: -1 }, { revision: 6, diagnostics: [err('a')] })).toEqual([])
  })
})
