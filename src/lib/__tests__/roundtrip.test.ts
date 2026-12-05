import { describe, it, expect } from 'vitest'
import { compose } from '@/lib/compose'
import { decompose, stripForExport } from '@/lib/decompose'
import { validate } from '@/lib/validate'
import { checkProjectShape } from '@/lib/projectGuard'
import { blankProject } from '@/hooks/useProjectFiles'
import { demoFiles, exampleFiles, NO_OVERLAY } from './fixtures'

const cases = [['example', exampleFiles], ['demo_001', demoFiles], ['blank', blankProject]] as const

describe('compose / decompose round-trip', () => {
  for (const [name, load] of cases) {
    it(`${name}: composes without load notes`, () => {
      expect(compose(load()).errors).toEqual([])
    })
    it(`${name}: model survives decompose → compose`, () => {
      const a = compose(load()).model
      const b = compose(decompose(a, NO_OVERLAY)).model
      for (const k of ['entries', 'links', 'variables', 'computed', 'assets', 'conversations', 'resolution_models'] as const) {
        expect(b[k], k).toEqual(a[k])
      }
    })
    it(`${name}: decompose is idempotent`, () => {
      const d1 = decompose(compose(load()).model, NO_OVERLAY)
      const d2 = decompose(compose(d1).model, NO_OVERLAY)
      expect(d2).toEqual(d1)
    })
    it(`${name}: only expected validation errors`, () => {
      // demo_001 and a blank project legitimately contain speakerless lines
      const errors = validate(compose(load()).model).filter(p => p.severity === 'error')
      expect(errors.filter(p => !p.message.endsWith('has no speaker assigned'))).toEqual([])
      if (name === 'example') expect(errors).toEqual([])
    })
    it(`${name}: passes the shape guard`, () => {
      expect(checkProjectShape(load())).toBeNull()
    })
  }

  it('overlay (positions, backdrops, entryMeta) round-trips through x-editor', () => {
    const m = compose(demoFiles()).model
    const k = Object.keys(m.entries)[0]
    const files = decompose(m, {
      positions: { [k]: { x: 12, y: 34 } },
      backdrops: { 'main:100': [{ id: 'b1', title: 't', note: '', color: 'sky', position: { x: 0, y: 0 }, size: { width: 10, height: 10 } }] },
      idCounters: { main: 5 },
      entryMeta: { [k]: { kind: 'say' } },
    })
    const again = compose(files).model
    expect(again.entries[k].canvas).toEqual({ x: 12, y: 34 })
    expect(again.manifest['x-editor']?.backdrops?.['main:100']?.[0].id).toBe('b1')
    expect(again.manifest['x-editor']?.entryMeta?.[k]).toEqual({ kind: 'say' })
  })

  it('a resolution model\'s description round-trips', () => {
    const m = compose(exampleFiles()).model
    const name = Object.keys(m.resolution_models)[0]
    expect(name).toBeDefined()
    m.resolution_models[name].description = 'Roll 2d6 + skill vs difficulty.\nA 12 always succeeds.'
    const again = compose(decompose(m, NO_OVERLAY)).model
    expect(again.resolution_models[name].description).toBe('Roll 2d6 + skill vs difficulty.\nA 12 always succeeds.')
  })

  it('engine export strips editor data', () => {
    const files = decompose(compose(demoFiles()).model, { ...NO_OVERLAY, positions: { 'x:1': { x: 1, y: 1 } } })
    const out = JSON.stringify(stripForExport(files))
    expect(out).not.toContain('x-editor')
    expect(out).not.toContain('"canvas"')
  })

  it('duplicate entry ids are reported, not swallowed', () => {
    const f = demoFiles()
    const conv = f.contents[0].doc.conversations![0]
    conv.entries!.push(structuredClone(conv.entries![0]))
    expect(compose(f).errors.some(e => e.includes('duplicate entry id'))).toBe(true)
  })
})

describe('projectGuard', () => {
  it('rejects junk with a reason instead of throwing', () => {
    for (const junk of [null, 42, {}, { manifest: {} }, { manifest: { content: [] }, template: {} },
      { manifest: { content: [] }, template: { doc: { module: 't' } }, contents: [{ doc: { module: 'm', conversations: [{ id: 1, entries: [{ id: 'x' }] }] } }] }]) {
      expect(typeof checkProjectShape(junk)).toBe('string')
    }
  })
})
