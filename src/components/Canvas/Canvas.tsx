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
 *     geometry for gestures (lib/canvasRegistry.ts);
 *   - a minimap (Minimap.tsx) in the bottom-right corner for conversations
 *     that are not small (or as the toolbar toggle says);
 *   - return wires (a hub branch going back to its menu, or any very long
 *     backward wire: isReturn) are drawn as short stubs with a chip naming
 *     the target, which shows a "returns: N" badge; the toolbar's "Show
 *     return wires" draws them in full for this conversation.
 *
 * Editing: a double-click on empty canvas, Tab, or the context menu opens
 * the add-node menu where the author acted; the palette adds by click or
 * drag; keys — Delete/Backspace, Ctrl/Cmd+C/X/V/D/A, arrows walk the graph
 * from the selected node (→ flow, ← back, ↑/↓ siblings), Ctrl/Cmd+arrows
 * nudge (Shift: ×10), Alt+↑/↓ moves the selected row, Enter edits the
 * node's main text, Escape clears. The viewport never
 * moves for an edit: new nodes appear where the author acted.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { portsOf } from '@/bdf4'
import { BackdropView } from '@/components/Backdrop/Backdrop'
import { ContextMenu, type ContextMenuItem } from '@/components/ContextMenu/ContextMenu'
import { ConversationHeader } from '@/components/ConversationHeader/ConversationHeader'
import { EdgeLayer } from '@/components/EdgeLayer/EdgeLayer'
import { NodeView } from '@/components/Node/NodeView'
import { NoteCard } from '@/components/Scenario/NoteCard'
import { ScenarioCard } from '@/components/Scenario/ScenarioCard'
import { buildGraph, SCENARIO_H, SCENARIO_W, shortLabel, type ConversationGraph } from '@/editor/graph/graph'
import { measuredHeight } from '@/editor/graph/heights'
import { minimapShown } from '@/editor/graph/minimap'
import { geometryVersion, setCheckModels, SHAPE_CSS_VARS, WIRE_TO, wireFrom } from '@/editor/graph/shapes'
import { useConversation, useDiagnosticIndex, useProject } from '@/hooks/useProject'
import { publishCanvas, type WireGeo } from '@/lib/canvasRegistry'
import { registerShell, screenToWorld } from '@/lib/viewportMath'
import { copySelection, cutSelection, deleteSelection, duplicateSelection, moveSelectedRow, nudge, paste, selectAll } from '@/store/editActions'
import { usePlayStore } from '@/store/playStore'
import { useProjectStore } from '@/store/projectStore'
import { useViewStore } from '@/store/viewStore'
import { useViewerStore, type Viewport } from '@/store/viewerStore'
import { AddNodeMenu, Palette } from './AddNodeMenu'
import { createAt } from './create'
import { Minimap } from './Minimap'
import { TargetPrompt } from './TargetPrompt'
import styles from './Canvas.module.css'

const MIN_ZOOM = 0.1
const MAX_ZOOM = 3
const CULL_MARGIN = 400
const HEADER_SPACE = 96   // screen px the conversation strip covers
const PALETTE_SPACE = 110 // screen px the node palette covers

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

/** The empty-canvas context menu: add any node, a note, a backdrop or a scenario where it was opened; paste; select all. */
function canvasMenu(world: { x: number; y: number }): ContextMenuItem[] {
  const add = (k: Parameters<typeof createAt>[0], label: string, divider = false): ContextMenuItem => ({ label, divider, onClick: () => createAt(k, world, undefined, true) })
  return [
    add('line', 'Add Line'), add('choice', 'Add Choice'), add('do', 'Add Do'), add('select', 'Add Select'), add('check', 'Add Check'),
    add('call', 'Add Call'), add('jump', 'Add Jump'), add('end', 'Add End'),
    add('note', 'Add note', true), add('backdrop', 'Add backdrop'), add('scenario', 'Add scenario'),
    { label: 'Paste', shortcut: 'Ctrl+V', divider: true, onClick: () => { void paste(world) } },
    { label: 'Select all', shortcut: 'Ctrl+A', onClick: selectAll },
  ]
}

/** A backward wire longer than this (world units) is drawn as a return stub even when it is not a return to an ancestor. */
const LONG_BACK = 900

/**
 * Whether a wire is drawn as a return stub: a return to an ancestor Choice in flow order (a hub's
 * branch going back to its menu), or any wire running backwards further than LONG_BACK.
 */
function isReturn(back: boolean, targetType: string, from: { x: number; y: number }, to: { x: number; y: number }): boolean {
  if (back && targetType === 'choice') return true
  return to.x < from.x - 40 && Math.hypot(from.x - to.x, from.y - to.y) > LONG_BACK
}

/** The node keyboard navigation moves to from `uid`: → its first target, ← its first predecessor, ↑/↓ the previous / next target of that predecessor. */
function neighbour(uid: string, key: string): string | undefined {
  const doc = useProjectStore.getState().doc
  const home = doc?.project.index.nodeByUid.get(uid)
  if (!doc || !home) return undefined
  const nodes = home.conversation.file.nodes
  const local = new Set(nodes.map(n => n.uid))
  const targets = (n: (typeof nodes)[number]) => portsOf(n, n.type === 'check' ? doc.project.schema.checkModels.get(n.model)?.decl.outcomes : undefined).map(p => p.target).filter((t): t is string => !!t && local.has(t) && t !== n.uid)
  const node = home.node
  if (key === 'ArrowRight') return targets(node)[0]
  const pred = nodes.find(n => targets(n).includes(uid))
  if (key === 'ArrowLeft') return pred?.uid
  if (!pred) return undefined
  const sibs = [...new Set(targets(pred))]
  const i = sibs.indexOf(uid)
  return sibs[key === 'ArrowUp' ? i - 1 : i + 1]
}

const intersects = (a: Rect, b: Rect, m = 0) => a.x < b.x + b.w + m && b.x < a.x + a.w + m && a.y < b.y + b.h + m && b.y < a.y + a.h + m

export function Canvas() {
  const address = useViewStore(s => s.address)
  const conv = useConversation(address)
  const project = useProject()
  const wire = useViewStore(s => s.wire)
  const port = useViewStore(s => s.port)
  const inPlace = useViewStore(s => s.inPlace)
  const addMenu = useViewStore(s => s.addMenu)
  const [menu, setMenu] = useState<{ x: number; y: number; world: { x: number; y: number } } | null>(null)
  // a Check's ports follow its model's outcomes
  if (project) setCheckModels(new Map([...project.schema.checkModels].map(([n, m]) => [n, m.decl.outcomes])))
  const geometry = geometryVersion()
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
  /** where the pointer last was over the canvas (world, and screen): Tab and paste act there */
  const lastPointer = useRef<{ x: number; y: number; sx: number; sy: number } | null>(null)
  const spaceDown = useRef(false)
  const suppressClick = useRef(false)

  // the loaded conversation object is updated in place by the workspace: depend on its file values
  const file = conv?.file, layout = conv?.layout
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `geometry` changes what buildGraph computes (check models) without changing its arguments
  const graph = useMemo(() => (file ? buildGraph(file, layout) : null), [file, layout, geometry])
  const boxes = useMemo(() => (graph ? itemBoxes(graph) : new Map<string, Rect>()), [graph])

  const fullWires = useViewStore(s => (address ? s.fullWires.has(address) : false))
  const wires = useMemo<WireGeo[]>(() => {
    if (!graph) return []
    const out: WireGeo[] = graph.edges.map(e => {
      const a = graph.byUid.get(e.from)!, b = graph.byUid.get(e.to)!
      const fromOffset = wireFrom(a.shape.w, e.portY)
      const stub = !fullWires && isReturn(e.back, b.node.type, { x: a.x + fromOffset.x, y: a.y + fromOffset.y }, { x: b.x, y: b.y })
      return { id: e.id, from: e.from, to: e.to, fromOffset, toOffset: WIRE_TO, label: e.label, kind: e.kind, ...(stub ? { stub: shortLabel(b.node) } : {}) }
    })
    for (const s of graph.scenarios) if (s.start) out.push({ id: `${s.scenario.uid}>start`, from: s.scenario.uid, to: s.start, fromOffset: { x: SCENARIO_W, y: SCENARIO_H / 2 }, toOffset: WIRE_TO, scenario: true })
    return out
  }, [graph, fullWires])
  /** node uid → how many return stubs point at it (its "returns" badge) */
  const returnsInto = useMemo(() => {
    const m = new Map<string, number>()
    for (const w of wires) if (w.stub !== undefined) m.set(w.to, (m.get(w.to) ?? 0) + 1)
    return m
  }, [wires])

  useEffect(() => { publishCanvas(boxes, wires) }, [boxes, wires])
  const nodeTypes = useMemo(() => new Map(graph?.nodes.map(n => [n.uid, n.node.type]) ?? []), [graph])
  const backdrops = useMemo(() => layout?.backdrops ?? [], [layout])
  const minimapPref = useViewStore(s => s.minimap)
  const showMinimap = !!graph && minimapShown(minimapPref, graph.nodes.length)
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
    // the palette covers the left edge, the conversation strip the top
    const w = shell.clientWidth - PALETTE_SPACE, h = shell.clientHeight - HEADER_SPACE
    const zoom = Math.max(MIN_ZOOM, Math.min(w / (maxX - minX), h / (maxY - minY), maxZoom))
    setViewport({ x: (minX + maxX) / 2 - (w / 2 + PALETTE_SPACE) / zoom, y: (minY + maxY) / 2 - (h / 2 + HEADER_SPACE) / zoom, zoom })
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

  /** Pan the least distance that shows an item whole (with a margin); nothing moves when it is already in view. */
  const revealItem = useCallback((uid: string) => {
    const b = boxes.get(uid), shell = shellRef.current
    if (!b || !shell) return
    const vp = useViewerStore.getState().viewport
    const r = viewRect(vp, shell)
    const m = 40 / vp.zoom, top = (HEADER_SPACE + 10) / vp.zoom, left = (PALETTE_SPACE + 10) / vp.zoom
    const h = Math.min(b.h, r.h - top - 2 * m)
    let dx = 0, dy = 0
    if (b.x + b.w > r.x + r.w - m) dx = b.x + b.w - (r.x + r.w - m)
    if (b.x - dx < r.x + left) dx = b.x - (r.x + left)
    if (b.y + h > r.y + r.h - m) dy = b.y + h - (r.y + r.h - m)
    if (b.y - dy < r.y + top) dy = b.y - (r.y + top)
    if (dx || dy) setViewport({ x: vp.x + dx, y: vp.y + dy, zoom: vp.zoom })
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
    if (focusRequest.reveal) { revealItem(focusRequest.uid); return }
    centerOn(focusRequest.uid)
    const el = document.querySelector<HTMLElement>(`[data-item-id="${CSS.escape(focusRequest.uid)}"]`)
    if (el) { el.dataset.flash = ''; setTimeout(() => { delete el.dataset.flash }, 900) }
  }, [focusRequest, boxes, centerOn, revealItem])

  // follow the playtest on the canvas: open the conversation the run is in, keep its node in view
  const current = playCurrent && playCurrent.conversation === address ? playCurrent.node : null
  const runIn = playCurrent?.conversation
  useEffect(() => {
    // run-driven: no back/forward entry (one history entry per user navigation, none for the run)
    if (follow && runIn && runIn !== useViewStore.getState().address) useViewStore.getState().open(runIn, undefined, { history: false })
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
    const typing = (t: EventTarget | null) => t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || (t instanceof HTMLElement && t.isContentEditable)
    const down = (e: KeyboardEvent) => {
      if (typing(e.target)) return
      // keys belong to the canvas unless focus is in the inspector, Playtest or a dialog (the project tree hands them on)
      const inPanel = (e.target as HTMLElement)?.closest?.('aside[aria-label="Inspector"], aside[aria-label="Playtest"], [role="dialog"], [role="menu"]')
      if (inPanel) return
      const mod = e.ctrlKey || e.metaKey
      const v = useViewStore.getState()
      if (e.code === 'Space') spaceDown.current = true
      if ((e.key === 'f' || e.key === 'F') && !mod) { e.preventDefault(); frameRef.current() }
      if (e.key === 'Escape') { v.editInPlace(null); v.clearSelection() }
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSelection() }
      if (mod && e.key.toLowerCase() === 'c') { e.preventDefault(); copySelection() }
      if (mod && e.key.toLowerCase() === 'x') { e.preventDefault(); cutSelection() }
      if (mod && e.key.toLowerCase() === 'v') { e.preventDefault(); void paste(lastPointer.current ?? undefined) }
      if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); duplicateSelection() }
      if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); selectAll() }
      if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); moveSelectedRow(e.key === 'ArrowUp' ? -1 : 1); return }
      if (!mod && !e.altKey && !e.shiftKey && e.key.startsWith('Arrow') && v.selected.size === 1) {
        // walk the graph: → follows flow, ← goes back to a predecessor, ↑/↓ move between siblings
        const to = neighbour([...v.selected][0], e.key)
        if (to && v.address) { e.preventDefault(); v.select([to], { kind: 'node', address: v.address, uid: to }); v.reveal(to) }
        return
      }
      if (mod && !e.altKey && e.key.startsWith('Arrow') && v.selected.size) {
        e.preventDefault()
        const step = e.shiftKey ? 100 : 10
        nudge(e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0, e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0)
      }
      if (e.key === 'Enter' && v.selected.size === 1) {
        const uid = [...v.selected][0]
        const n = useProjectStore.getState().doc?.project.index.nodeByUid.get(uid)?.node
        if (n?.type === 'line') { e.preventDefault(); v.editInPlace({ uid, kind: 'variant', index: 0 }) }
        if (n?.type === 'choice') { const o = n.options.find(x => !('include' in x)); if (o) { e.preventDefault(); v.editInPlace({ uid, kind: 'option', row: o.uid }) } }
      }
      if (e.key === 'Tab' && !mod && !e.shiftKey) {
        e.preventDefault()
        const shell = shellRef.current?.getBoundingClientRect()
        const p = lastPointer.current
        const screen = p && shell ? { x: p.sx, y: p.sy } : { x: (shell?.left ?? 0) + (shell?.width ?? 800) / 2, y: (shell?.top ?? 0) + (shell?.height ?? 600) / 2 }
        v.openAddMenu({ ...screen, world: p ?? screenToWorld(screen.x, screen.y), ...(v.port ? { connect: v.port } : {}) })
      }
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
    const w = screenToWorld(e.clientX, e.clientY)
    lastPointer.current = { ...w, sx: e.clientX, sy: e.clientY }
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
      onDoubleClick={e => { if (isEmpty(e.target) && address) useViewStore.getState().openAddMenu({ x: e.clientX, y: e.clientY, world: screenToWorld(e.clientX, e.clientY) }) }}
      onContextMenu={e => { if (!isEmpty(e.target)) return; e.preventDefault(); if (address) setMenu({ x: e.clientX, y: e.clientY, world: screenToWorld(e.clientX, e.clientY) }) }}
      onDragOver={e => { if (e.dataTransfer.types.includes('application/x-bdf-node')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy' } }}
      onDrop={e => { const t = e.dataTransfer.getData('application/x-bdf-node'); if (!t) return; e.preventDefault(); createAt(t as Parameters<typeof createAt>[0], screenToWorld(e.clientX, e.clientY), undefined, true) }}
      data-testid="canvas"
    >
      <div ref={worldRef} className={styles.world}>
        <div className={styles.layer} data-layer="">
          {conv?.layout?.backdrops?.map(b => <BackdropView key={b.uid} b={b} address={address!} selected={selected.has(b.uid)} />)}
        </div>
        <EdgeLayer wires={wires} at={at} visible={visible} selected={selected} current={current} wire={wire} address={address} />
        <div className={`${styles.layer} ${styles.items}`} data-layer="">
          {conv?.layout?.notes?.map(n => <NoteCard key={n.uid} note={n} address={address!} selected={selected.has(n.uid)} />)}
          {graph?.scenarios.map(s => visible.has(s.scenario.uid) && (
            <ScenarioCard key={s.scenario.uid} s={s} address={address!} selected={selected.has(s.scenario.uid)} diagnostics={scenarioDiags?.get(s.scenario.uid)} />
          ))}
          {graph?.nodes.map((n, i) => visible.has(n.uid) && (
            <NodeView key={n.uid} g={n} address={address!} index={i} selected={selected.has(n.uid)} current={current === n.uid} diagnostics={nodeDiags?.get(n.uid)} entries={graph.entriesAt.get(n.uid)}
              editing={inPlace?.uid === n.uid ? inPlace : null} port={port?.uid === n.uid ? port.port : null} unreachable={!!nodeDiags?.get(n.uid)?.some(d => d.code === 'flow.unreachable')}
              returns={returnsInto.get(n.uid) ?? 0} />
          ))}
        </div>
      </div>
      <div ref={boxRef} className={styles.box} />
      {conv && <Palette />}
      {showMinimap && <Minimap boxes={boxes} types={nodeTypes} backdrops={backdrops} shell={shellRef} />}
      {addMenu && <AddNodeMenu menu={addMenu} />}
      <TargetPrompt />
      {menu && <ContextMenu x={menu.x} y={menu.y} items={canvasMenu(menu.world)} onClose={() => setMenu(null)} />}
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
