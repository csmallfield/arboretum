/*
 * minimap.test.ts — the minimap's geometry: bounds, the fit (aspect kept,
 * centred), both directions of the transform, panning to a point, and when
 * it shows by default.
 */

import { describe, expect, it } from 'vitest'
import { centreAt, fitTransform, MINIMAP_MIN_NODES, minimapShown, toMini, toWorld, worldBounds } from '../graph/minimap'

describe('minimap geometry', () => {
  it('bounds every box with a margin; none without boxes', () => {
    expect(worldBounds([])).toBeNull()
    expect(worldBounds([{ x: 0, y: 0, w: 100, h: 50 }, { x: 300, y: -20, w: 10, h: 10 }], 10)).toEqual({ x: -10, y: -30, w: 330, h: 90 })
  })

  it('fits the bounds into the box, keeping the aspect ratio, centred', () => {
    const b = { x: 100, y: 100, w: 1000, h: 250 }
    const t = fitTransform(b, 200, 100)
    expect(t.scale).toBeCloseTo(0.2)
    const r = toMini(t, b)
    expect(r.x).toBeCloseTo(0); expect(r.w).toBeCloseTo(200)
    expect(r.y).toBeCloseTo((100 - 50) / 2); expect(r.h).toBeCloseTo(50)
    // round trip
    const w = toWorld(t, r.x + r.w / 2, r.y + r.h / 2)
    expect(w.x).toBeCloseTo(600); expect(w.y).toBeCloseTo(225)
  })

  it('a click centres the view on that point', () => {
    const t = fitTransform({ x: 0, y: 0, w: 2000, h: 1000 }, 200, 100)
    expect(centreAt(t, 100, 50, 400, 300)).toEqual({ x: 800, y: 350 })
  })

  it('shows automatically from MINIMAP_MIN_NODES nodes, or as chosen', () => {
    expect(minimapShown('auto', MINIMAP_MIN_NODES - 1)).toBe(false)
    expect(minimapShown('auto', MINIMAP_MIN_NODES)).toBe(true)
    expect(minimapShown('show', 1)).toBe(true)
    expect(minimapShown('hide', 500)).toBe(false)
  })
})
