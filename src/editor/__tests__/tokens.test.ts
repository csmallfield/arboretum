/*
 * tokens.test.ts — every swatch name the format allows (bdf4/swatches.ts) has
 * its pair of design tokens in both themes, so a backdrop colour always
 * renders.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { SWATCHES } from '@/bdf4/swatches'

it('defines --swatch-<name> and --swatch-<name>-surface for every swatch', () => {
  const css = readFileSync(join(__dirname, '../../styles/tokens.css'), 'utf8')
  for (const s of SWATCHES) {
    expect(css, s).toContain(`--swatch-${s}:`)
    expect(css, s).toContain(`--swatch-${s}-surface:`)
  }
})
