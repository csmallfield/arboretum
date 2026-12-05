import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { ProjectFiles } from '@/types/bdf'
import { EXAMPLE_PROJECT } from '@/lib/exampleProject'
import { compose } from '@/lib/compose'

export const demoFiles = (): ProjectFiles => JSON.parse(readFileSync(
  fileURLToPath(new URL('../../../test_files/demo_001.bundle.bdf.json', import.meta.url)), 'utf8'))
export const exampleFiles = (): ProjectFiles => structuredClone(EXAMPLE_PROJECT)
export const demoModel = () => compose(demoFiles()).model
export const exampleModel = () => compose(exampleFiles()).model
export const NO_OVERLAY = { positions: {}, backdrops: {}, idCounters: {}, entryMeta: {} }
