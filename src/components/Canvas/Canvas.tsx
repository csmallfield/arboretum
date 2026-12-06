/*
 * components/Canvas/Canvas.tsx — one conversation as a graph: pan, zoom,
 * box-select, drag (nodes, scenarios, backdrops, notes), frame, focus.
 *
 * Salvaged from the original editor (itself from Scriptyard): the world is
 * a transformed div (translate + scale, never real scrolling — see
 * Canvas.module.css), wheel zooms about the pointer, middle-drag or
 * Space+drag pans, two fingers pinch. What is new:
 *
 *   - the viewport is applied to the DOM imperatively (a store subscription
 *     writes the world transform and the grid's background), so panning
 *     never re-renders React; the set of items in view is recomputed then
 *     and only a change of that set renders — a 300-node conversation draws
 *     only what is on screen (plus a margin) and pans at frame rate;
 *   - box selection is our own (drag on empty canvas), no dependency;
 *   - the graph comes from editor/graph/graph.ts (positions from the layout
 *     file, the rest placed by the library), and the canvas publishes its
 *     geometry for gestures (lib/canvasRegistry.ts).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { BackdropView } from '@/components/Backdrop/Backdrop'
import { ConversationHeader } from '@/components/ConversationHeader/ConversationHeader'
import { EdgeLayer } from '@/components/EdgeLayer/EdgeLayer'
import { NodeView } from '@/components/Node/NodeView'
import { NoteCard } from '@/components/Scenario/NoteCard'
import { ScenarioCard } from '@/components/Scenario/ScenarioCard'
import { buildGraph, SCENARIO_H, SCENARIO_W, type ConversationGraph } from '@/editor/graph/graph'
import { measuredHeight } from '@/editor/graph/heights'
import { SHAPE_CSS_VARS, WIRE_TO, wireFrom } from '@/editor/graph/shapes'
import { useConversation, useDiagnosticIndex } from '@/hooks/useProject'
import { publishCanvas, type WireGeo } from '@/lib/canvasRegistry'
import { registerShell, screenToWorld } from '@/lib/viewportMath'
import { usePlayStore } from '@/store/playStore'
import { useViewStore } from '@/store/viewStore'
import { useViewerStore, type Viewport } from '@/store/viewerStore'
import styles from './Canvas.module.css'

const MIN_ZOOM = 0.1
const MAX_ZOOM = 3
const CULL_MARGIN = 400
const HEADER_SPACE = 96   // screen px the conversation strip covers

type Gesture =
  | { kind: 'pan'; pointerId: number; sx: number; sy: number; vp: Viewport }
  | { kind: 'pinch'; a: number; b: number; dist: number; mid: { x: number; y: number }; zoom: number }
  | { kind: 'box'; pointerId: number; sx: number; sy: number; add: boolean }
  | null

interface Rect { x: number; y: number; w: number; h: number }

/** Every item of the graph with its box (measured height when known). */
function itemBoxes(g: ConversationGraph): Map<string, Rect> {
  const m = new Map<string, Rect>()
  for (const n of g.nodes) m.set(n.uid, { x: n.x, y: n.y, w: n.shape.w, h: n.collapsed ? n.shape.fixedH : measuredHeight(n.uid) ?? n.estH })
  for (const s of g.scenarios) m.set(s.scenario.uid, { x: s.x, y: s.y, w: SCENARIO_W, h: SCENARIO_H })
  return m
}

function viewRect(vp: Viewport, el: HTMLElement | null): Rect {
  const w = el?.clientWidth ?? 1200, h = el?.clientHeight ?? 800
  return { x: vp.x, y: vp.y, w: w / vp.zoom, h: h / vp.zoom }
}

const intersects = (a: Rect, b: Rect, m = 0) => a.x < b.x + b.w + m && b.x < a.x + a.w + m && a.y < b.y + b.h + m && b.y < a.y + a.h + m

export function Canvas() {
  const address = useViewStore(s => s.address)
  const conv = useConversation(address)
  const diag = useDiagnosticIndex()
  const selected = useViewStore(s => s.selected)
  const focusRequest = useViewStore(s => s.focusRequest)
  const playCurrent = usePlayStore(s => s.controller?.current ?? null)
  usePlayStore(s => s.version)
  const follow = usePlayStore(s => s.follow)

  const shellRef = useRef<HTMLDivElement>(null)
  const worldRef = useRef<HTMLDivElement>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  const gesture = useRef<Gesture>(null)
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const spaceDown = useRef(false)
  const suppressClick = useRef(false)

  // the loaded conversation object is updated in place by the workspace: depend on its file values
  const file = conv?.file, layout = conv?.layout
  const graph = useMemo(() => (file ? buildGraph(file, layout) : null), [file, layout])
  const boxes = useMemo(() => (graph ? itemBoxes(graph) : new Map<string, Rect>()), [graph])

  const wires = useMemo<WireGeo[]>(() => {
    if (!graph) return []
    const out: WireGeo[] = graph.edges.map(e => ({ id: e.id, from: e.from, to: e.to, fromOffset: wireFrom(graph.byUid.get(e.from)!.shape.w, e.portY), toOffset: WIRE_TO }))
    for (const s of graph.scenarios) if (s.start) out.push({ id: `${s.scenario.uid}>start`, from: s.scenario.uid, to: s.start, fromOffset: { x: SCENARIO_W, y: SCENARIO_H / 2 }, toOffset: WIRE_TO, scenario: true })
    return out
  }, [graph])

  useEffect(() => { publishCanvas(boxes, wires) }, [boxes, wires])
  const at = useMemo(() => new Map([...boxes].map(([k, r]) => [k, { x: r.x, y: r.y }])), [boxes])

  // ── which items are in view (recomputed on viewport changes; renders only when the set changes) ──
  const computeVisible = useCallback((): Set<string> => {
    const r = viewRect(useViewerStore.getState().viewport, shellRef.current)
    const out = new Set<string>()
    for (const [id, b] of boxes) if (intersects(b, r, CULL_MARGIN)) out.add(id)
    for (const id of useViewStore.getState().selected) if (boxes.has(id)) out.add(id)
    return out
  }, [boxes])
  const [visible, setVisible] = useState<Set<string>>(() => new Set())
  const visibleKey = useRef('')
  const refreshVisible = useCallback(() => {
    const v = computeVisible()
    const key = [...v].sort().join(',')
    if (key !== visibleKey.current) { visibleKey.current = key; setVisible(v) }
  }, [computeVisible])

  // ── the viewport, applied imperatively ──
  const applyViewport = useCallback((vp: Viewport) => {
    const w = worldRef.current, s = shellRef.current
    if (w) w.style.transform = `translate3d(${-vp.x * vp.zoom}px, ${-vp.y * vp.zoom}px, 0) scale(${vp.zoom})`
    if (s) {
      // the dot grid: 24 world units, coarser when zoomed far out so it stays a grid, not a haze
      const size = (vp.zoom < 0.35 ? 96 : 24) * vp.zoom
      s.style.backgroundSize = `${size}px ${size}px`
      s.style.backgroundPosition = `${-vp.x * vp.zoom}px ${-vp.y * vp.zoom}px`
    }
  }, [])
  useEffect(() => {
    applyViewport(useViewerStore.getState().viewport)
    let raf = 0
    const unsub = useViewerStore.subscribe(s => {
      applyViewport(s.viewport)
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(refreshVisible)
    })
    refreshVisible()
    return () => { unsub(); cancelAnimationFrame(raf) }
  }, [applyViewport, refreshVisible])

  useEffect(() => {
    registerShell(shellRef.current)
    const onResize = () => refreshVisible()
    window.addEventListener('resize', onResize)
    return () => { registerShell(null); window.removeEventListener('resize', onResize) }
  }, [refreshVisible])

  const setViewport = useViewerStore(s => s.setViewport)

  // ── framing ──
  const frame = useCallback((rects: Rect[], maxZoom = 1) => {
    const shell = shellRef.current
    if (!shell || rects.length === 0) return
    const PAD = 60
    const minX = Math.min(...rects.map(r => r.x)) - PAD, minY = Math.min(...rects.map(r => r.y)) - PAD
    const maxX = Math.max(...rects.map(r => r.x + r.w)) + PAD, maxY = Math.max(...rects.map(r => r.y + r.h)) + PAD
    const w = shell.clientWidth, h = shell.clientHeight - HEADER_SPACE
    const zoom = Math.max(MIN_ZOOM, Math.min(w / (maxX - minX), h / (maxY - minY), maxZoom))
    setViewport({ x: (minX + maxX) / 2 - w / (2 * zoom), y: (minY + maxY) / 2 - (h / 2 + HEADER_SPACE) / zoom, zoom })
  }, [setViewport])

  const frameAll = useCallback(() => {
    const rects = [...boxes.values()]
    for (const b of conv?.layout?.backdrops ?? []) rects.push({ x: b.x, y: b.y, w: b.w, h: b.h })
    frame(rects)
  }, [boxes, conv, frame])

  const centerOn = useCallback((uid: string, onlyIfHidden = false) => {
    const b = boxes.get(uid), shell = shellRef.current
    if (!b || !shell) return
    const vp = useViewerStore.getState().viewport
    const r = viewRect(vp, shell)
    const inner = { x: r.x + 40 / vp.zoom, y: r.y + (HEADER_SPACE + 20) / vp.zoom, w: r.w - 80 / vp.zoom, h: r.h - (HEADER_SPACE + 40) / vp.zoom }
    if (onlyIfHidden && b.x >= inner.x && b.y >= inner.y && b.x + b.w <= inner.x + inner.w && b.y + Math.min(b.h, 200) <= inner.y + inner.h) return
    const zoom = Math.max(vp.zoom, 0.6)
    setViewport({ x: b.x + b.w / 2 - shell.clientWidth / (2 * zoom), y: b.y + Math.min(b.h, 200) / 2 - (shell.clientHeight + HEADER_SPACE) / (2 * zoom), zoom })
  }, [boxes, setViewport])

  const frameCommand = useViewerStore(s => s.frameCommand)
  const frameRef = useRef(frameAll)
  frameRef.current = frameAll
  useEffect(() => { if (frameCommand > 0) frameRef.current() }, [frameCommand])

  // frame when the conversation changes — unless it was opened to focus a node (open(address, uid)):
  // the focus effect below centres on that node. `handled` is the last focus request acted on.
  const handled = useRef<number>(-1)
  useEffect(() => {
    const fr = useViewStore.getState().focusRequest
    if (fr && fr.seq !== handled.current) return
    const id = requestAnimationFrame(() => frameRef.current())
    return () => cancelAnimationFrame(id)
  }, [address])

  useEffect(() => {
    if (!focusRequest || focusRequest.seq === handled.current || !boxes.has(focusRequest.uid)) return
    handled.current = focusRequest.seq
    centerOn(focusRequest.uid)
    const el = document.querySelector<HTMLElement>(`[data-item-id="${CSS.escape(focusRequest.uid)}"]`)
    if (el) { el.dataset.flash = ''; setTimeout(() => { delete el.dataset.flash }, 900) }
  }, [focusRequest, boxes, centerOn])

  // follow the playtest on the canvas: open the conversation the run is in, keep its node in view
  const current = playCurrent && playCurrent.conversation === address ? playCurrent.node : null
  const runIn = playCurrent?.conversation
  useEffect(() => {
    if (follow && runIn && runIn !== useViewStore.getState().address) useViewStore.getState().open(runIn)
  }, [follow, runIn])
  useEffect(() => { if (follow && current) centerOn(current, true) }, [follow, current, centerOn])

  // ── zoom commands from the toolbar ──
  const zoomCommand = useViewerStore(s => s.zoomCommand)
  useEffect(() => {
    if (!zoomCommand) return
    const shell = shellRef.current
    if (!shell) return
    const vp = useViewerStore.getState().viewport
    const cx = shell.clientWidth / 2, cy = shell.clientHeight / 2
    const zoom = zoomCommand.type === 'in' ? Math.min(MAX_ZOOM, vp.zoom * 1.25) : zoomCommand.type === 'out' ? Math.max(MIN_ZOOM, vp.zoom / 1.25) : 1
    setViewport({ x: cx / vp.zoom + vp.x - cx / zoom, y: cy / vp.zoom + vp.y - cy / zoom, zoom })
    useViewerStore.getState().clearZoomCommand()
  }, [zoomCommand, setViewport])

  // ── keyboard ──
  useEffect(() => {
    const typing = (t: EventTarget | null) => t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement
    const down = (e: KeyboardEvent) => {
      if (typing(e.target)) return
      if (e.code === 'Space') spaceDown.current = true
      if ((e.key === 'f' || e.key === 'F') && !e.ctrlKey && !e.metaKey) { e.preventDefault(); frameRef.current() }
      if (e.key === 'Escape') useViewStore.getState().clearSelection()
    }
    const up = (e: KeyboardEvent) => { if (e.code === 'Space') spaceDown.current = false }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up) }
  }, [])

  // ── wheel zoom about the pointer ──
  useEffect(() => {
    const el = shellRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if ((e.target as HTMLElement).closest('[data-no-wheel]')) return
      e.preventDefault()
      const delta = e.deltaMode === 1 ? e.deltaY * 24 : e.deltaY
      const vp = useViewerStore.getState().viewport
      const zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, vp.zoom * Math.exp(-delta / 500)))
      const rect = el.getBoundingClientRect()
      const sx = e.clientX - rect.left, sy = e.clientY - rect.top
      setViewport({ x: sx / vp.zoom + vp.x - sx / zoom, y: sy / vp.zoom + vp.y - sy / zoom, zoom })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [setViewport])

  // ── pointer: pan, pinch, box-select on empty canvas ──
  const isEmpty = (t: EventTarget) => t === shellRef.current || t === worldRef.current || (t as HTMLElement).dataset?.layer !== undefined
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isEmpty(e.target)) return
    const el = e.currentTarget
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const g = gesture.current
    if (e.pointerType === 'touch' && g?.kind === 'pan' && pointers.current.size === 2) {
      const [a, b] = [...pointers.current.entries()]
      const rect = el.getBoundingClientRect()
      const vp = useViewerStore.getState().viewport
      const mid = { x: (a[1].x + b[1].x) / 2 - rect.left, y: (a[1].y + b[1].y) / 2 - rect.top }
      gesture.current = { kind: 'pinch', a: a[0], b: b[0], dist: Math.hypot(a[1].x - b[1].x, a[1].y - b[1].y), mid: { x: mid.x / vp.zoom + vp.x, y: mid.y / vp.zoom + vp.y }, zoom: vp.zoom }
      return
    }
    el.setPointerCapture(e.pointerId)
    const pan = e.pointerType === 'touch' || e.button === 1 || (e.button === 0 && spaceDown.current)
    if (pan) { gesture.current = { kind: 'pan', pointerId: e.pointerId, sx: e.clientX, sy: e.clientY, vp: { ...useViewerStore.getState().viewport } }; el.style.cursor = 'grabbing'; return }
    if (e.button === 0) gesture.current = { kind: 'box', pointerId: e.pointerId, sx: e.clientX, sy: e.clientY, add: e.shiftKey }
  }

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(e.pointerId)) return
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const g = gesture.current
    if (!g) return
    if (g.kind === 'pan' && g.pointerId === e.pointerId) {
      setViewport({ x: g.vp.x - (e.clientX - g.sx) / g.vp.zoom, y: g.vp.y - (e.clientY - g.sy) / g.vp.zoom, zoom: g.vp.zoom })
    } else if (g.kind === 'pinch') {
      const a = pointers.current.get(g.a), b = pointers.current.get(g.b)
      if (!a || !b) return
      const rect = e.currentTarget.getBoundingClientRect()
      const zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, g.zoom * (Math.hypot(a.x - b.x, a.y - b.y) / g.dist)))
      const mx = (a.x + b.x) / 2 - rect.left, my = (a.y + b.y) / 2 - rect.top
      setViewport({ x: g.mid.x - mx / zoom, y: g.mid.y - my / zoom, zoom })
    } else if (g.kind === 'box' && g.pointerId === e.pointerId && boxRef.current) {
      const rect = e.currentTarget.getBoundingClientRect()
      const x = Math.min(g.sx, e.clientX) - rect.left, y = Math.min(g.sy, e.clientY) - rect.top
      Object.assign(boxRef.current.style, { display: 'block', left: `${x}px`, top: `${y}px`, width: `${Math.abs(e.clientX - g.sx)}px`, height: `${Math.abs(e.clientY - g.sy)}px` })
    }
  }

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId)
    const g = gesture.current
    e.currentTarget.style.cursor = ''
    if (g?.kind === 'box' && g.pointerId === e.pointerId) {
      if (boxRef.current) boxRef.current.style.display = 'none'
      if (Math.hypot(e.clientX - g.sx, e.clientY - g.sy) > 4) {
        const toWorld = screenToWorld
        const a = toWorld(Math.min(g.sx, e.clientX), Math.min(g.sy, e.clientY)), b = toWorld(Math.max(g.sx, e.clientX), Math.max(g.sy, e.clientY))
        const sel = { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y }
        const hit = [...boxes].filter(([, r]) => intersects(r, sel)).map(([id]) => id)
        const view = useViewStore.getState()
        view.select(g.add ? [...view.selected, ...hit] : hit, hit.length === 1 && graph?.byUid.has(hit[0]) && address ? { kind: 'node', address, uid: hit[0] } : undefined)
        suppressClick.current = true
      }
    }
    if (g && (g.kind !== 'pinch' || !pointers.current.has(g.a) || !pointers.current.has(g.b))) gesture.current = null
  }

  const onClick = (e: React.MouseEvent) => {
    if (!isEmpty(e.target)) return
    if (suppressClick.current) { suppressClick.current = false; return }
    useViewStore.getState().clearSelection()
  }

  const nodeDiags = diag?.index.byNode
  const scenarioDiags = diag?.index.byScenario
  const convProblems = address ? diag?.index.byConversation.get(address)?.filter(d => d.severity !== 'info').length ?? 0 : 0

  return (
    <div
      ref={shellRef}
      className={`${styles.shell} canvas-grid`}
      style={SHAPE_CSS_VARS as React.CSSProperties}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onClick={onClick}
      onAuxClick={e => e.preventDefault()}
      onContextMenu={e => { if (isEmpty(e.target)) e.preventDefault() }}
      data-testid="canvas"
    >
      <div ref={worldRef} className={styles.world}>
        <div className={styles.layer} data-layer="">
          {conv?.layout?.backdrops?.map((b, i) => <BackdropView key={i} b={b} index={i} address={address!} />)}
        </div>
        <EdgeLayer wires={wires} at={at} visible={visible} selected={selected} current={current} />
        <div className={`${styles.layer} ${styles.items}`} data-layer="">
          {conv?.layout?.notes?.map((n, i) => <NoteCard key={i} note={n} index={i} address={address!} />)}
          {graph?.scenarios.map(s => visible.has(s.scenario.uid) && (
            <ScenarioCard key={s.scenario.uid} s={s} address={address!} selected={selected.has(s.scenario.uid)} diagnostics={scenarioDiags?.get(s.scenario.uid)} />
          ))}
          {graph?.nodes.map(n => visible.has(n.uid) && (
            <NodeView key={n.uid} g={n} address={address!} selected={selected.has(n.uid)} current={current === n.uid} diagnostics={nodeDiags?.get(n.uid)} entries={graph.entriesAt.get(n.uid)} />
          ))}
        </div>
      </div>
      <div ref={boxRef} className={styles.box} />
      {conv && <ConversationHeader conv={conv} problems={convProblems} />}
      {!conv && (
        <div className={styles.empty}>
          <p className={styles.emptyPrimary}>No conversation open</p>
          <p className={styles.emptySecondary}>Pick one in the project tree, or press Tab to search</p>
        </div>
      )}
    </div>
  )
}
