/*
 * revert.test.ts — File ▸ Revert by where the project lives: a project kept
 * only in browser storage gets no revert (it used to offer "Reset example",
 * which replaced the project with Wayside).
 */

import { describe, expect, it } from 'vitest'
import { revertAction } from '../persistence/revert'

describe('revertAction', () => {
  it('reverts a folder to disk and resets the example', () => {
    expect(revertAction({ kind: 'folder', name: 'x' })?.kind).toBe('disk')
    expect(revertAction({ kind: 'example', name: 'Wayside Inn' })?.kind).toBe('example')
  })
  it('offers nothing for a project in browser storage', () => {
    expect(revertAction({ kind: 'browser', name: 'Lantern Ferry' })).toBeNull()
    expect(revertAction(null)).toBeNull()
  })
})
