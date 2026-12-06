/*
 * components/Canvas/Minimap.tsx — the canvas overview in the bottom-right corner.
 *
 * One <canvas> draws the backdrops and the nodes (one path per node type,
 * filled in its swatch colour); it is redrawn only when the graph, the
 * backdrops or the theme change, never while panning. The viewport
 * rectangle is a div moved by a viewer-store subscription (a style write
 * per pan step, no React render). Click or drag on it to pan there. The
 * geometry is editor/graph/minimap.ts; whether it shows is the Canvas's
 * call (minimapShown).
 */

import { useEffect, useMemo, useRef } from 'react'
import type { Backdrop, Node } from '@/bdf4'
import { NODE_META } from '@/components/Node/meta'
import { centreAt, fitTransform, toMini, worldBounds, type Box } from '@/editor/graph/minimap'
import { useThemeStore } from '@/store/themeStore'
import { useViewerStore } from '@/store/viewerStore'
import styles from './Canvas.module.css'

const W = 208
const H = 136

export function Minimap({ boxes, types, backdrops, shell }: {
  /** every item's world box (nodes and scenarios) */
  boxes: ReadonlyMap<string, Box>
  /** node uid → type (items without one, scenarios, are drawn neutral) */
  types: ReadonlyMap<string, Node['type']>
  backdrops: readonly Backdrop[]
  shell: React.RefObject<HTMLDivElement | null>
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const view = useRef<HTMLDivElement>(null)
  const theme = useThemeStore(s => s.theme)
  const t = useMemo(() => {
    const b = worldBounds([...boxes.values(), ...backdrops])
    return b ? fitTransform(b, W, H) : null
  }, [boxes, backdrops])

  // the overview: redrawn when the graph or the theme changes
  useEffect(() => {
    const c = canvas.current
    const ctx = c?.getContext('2d')
    if (!c || !ctx || !t) return
    const dpr = window.devicePixelRatio || 1
    c.width = W * dpr; c.height = H * dpr
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, W, H)
    const css = getComputedStyle(c)
    const swatch = (name: string) => css.getPropertyValue(`--swatch-${name}`).trim() || css.getPropertyValue('--color-text-muted').trim()
    ctx.globalAlpha = 0.22
    for (const b of backdrops) {
      const r = toMini(t, b)
      ctx.fillStyle = swatch(b.color ?? 'slate')
      ctx.fillRect(r.x, r.y, r.w, r.h)
    }
    ctx.globalAlpha = 0.9
    const paths = new Map<string, Path2D>()
    for (const [uid, b] of boxes) {
      const colour = swatch(NODE_META[types.get(uid) ?? 'end']?.swatch ?? 'fog')
      let p = paths.get(colour)
      if (!p) paths.set(colour, (p = new Path2D()))
      const r = toMini(t, b)
      p.rect(r.x, r.y, Math.max(r.w, 1.5), Math.max(r.h, 1.5))
    }
    for (const [colour, p] of paths) { ctx.fillStyle = colour; ctx.fill(p) }
  }, [t, boxes, types, backdrops, theme])

  // the viewport rectangle: written on every viewport change, outside React
  useEffect(() => {
    const el = shell.current
    if (!el || !t) return
    let size = { w: el.clientWidth, h: el.clientHeight }
    const apply = () => {
      const vp = useViewerStore.getState().viewport
      const r = toMini(t, { x: vp.x, y: vp.y, w: size.w / vp.zoom, h: size.h / vp.zoom })
      const v = view.current
      if (v) { v.style.transform = `translate(${r.x}px, ${r.y}px)`; v.style.width = `${r.w}px`; v.style.height = `${r.h}px` }
    }
    const ro = new ResizeObserver(() => { size = { w: el.clientWidth, h: el.clientHeight }; apply() })
    ro.observe(el)
    apply()
    const unsub = useViewerStore.subscribe(apply)
    return () => { unsub(); ro.disconnect() }
  }, [t, shell])

  const dragging = useRef(false)
  const panTo = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = shell.current
    if (!t || !el) return
    const rect = e.currentTarget.getBoundingClientRect()
    const vp = useViewerStore.getState().viewport
    const at = centreAt(t, e.clientX - rect.left, e.clientY - rect.top, el.clientWidth / vp.zoom, el.clientHeight / vp.zoom)
    useViewerStore.getState().setViewport({ ...at, zoom: vp.zoom })
  }
  if (!t) return null
  return (
    <div className={styles.minimap} style={{ width: W, height: H }} data-testid="minimap" aria-label="Minimap: click or drag to move the view" data-no-wheel=""
      onPointerDown={e => { e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId); dragging.current = true; panTo(e) }}
      onPointerMove={e => { if (dragging.current) panTo(e) }}
      onPointerUp={e => { dragging.current = false; e.currentTarget.releasePointerCapture(e.pointerId) }}
      onPointerCancel={() => { dragging.current = false }}
      onClick={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()} onContextMenu={e => e.stopPropagation()}>
      <canvas ref={canvas} style={{ width: W, height: H }} />
      <div ref={view} className={styles.minimapView} />
    </div>
  )
}
