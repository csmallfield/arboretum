import React, { useRef, useEffect, useCallback, useState, useMemo } from 'react'
import Selecto from 'react-selecto'
import { useProjectStore, NODE_W, NODE_H, hasClipboard, autoConnectOrigin } from '@/store/projectStore'
import { useGraphStore } from '@/store/graphStore'
import { useSelectionStore } from '@/store/selectionStore'
import { useViewerStore } from '@/store/viewerStore'
import type { Viewport } from '@/store/viewerStore'
import { NodeComponent } from '@/components/Node/Node'
import { PortalNodeComponent } from '@/components/Node/PortalNode'
import { EdgeLayer } from '@/components/EdgeLayer/EdgeLayer'
import { BackdropComponent } from '@/components/Backdrop/Backdrop'
import { ContextMenu } from '@/components/ContextMenu/ContextMenu'
import type { ContextMenuItem } from '@/components/ContextMenu/ContextMenu'
import { TabMenu } from '@/components/TabMenu/TabMenu'
import { useLongPress } from '@/hooks/useLongPress'
import { buildViewGraph } from '@/lib/viewGraph'
import { registerShell } from '@/lib/viewportMath'
import { WORLD_SIZE, WORLD_CENTER } from '@/lib/world'
import { resolveNodeKinds } from '@/lib/nodeKinds'
import { measureNodeHeights } from '@/lib/nodeMetrics'
import type { Role } from '@/types/model'
import styles from './Canvas.module.css'

/*
 * Canvas — harvested from Scriptyard, re-pointed at the composed model. Pan /
 * pinch / wheel-zoom / long-press / frame-all / rubber-band are unchanged; what
 * differs is the content: instead of free cards it renders the active
 * conversation's nodes, cross-conversation portals, the SVG edge layer, and
 * editor-only backdrops. Double-click / double-tap / Tab create dialogue
 * entries (default: line), not cards.
 */

const MIN_ZOOM = 0.1
const MAX_ZOOM = 4
const TAP_MAX_DIST_PX = 12
const TAP_MAX_DURATION = 500
const DOUBLE_TAP_INTERVAL_MS = 300
const DOUBLE_TAP_DIST_PX = 24

type GestureState =
  | { kind: 'pan'; pointerId: number; startScreen: { x: number; y: number }; startViewport: Viewport }
  | { kind: 'pinch'; p1Id: number; p2Id: number; startDist: number; startWorldAtMid: { x: number; y: number }; startZoom: number }
  | null

export function Canvas() {
  const worldRef = useRef<HTMLDivElement>(null)
  const canvasShellRef = useRef<HTMLDivElement>(null)
  const isSpaceDownRef = useRef(false)
  const suppressNextClickRef = useRef(false)
  const lastMouseWorldRef = useRef({ x: WORLD_CENTER, y: WORLD_CENTER })
  const lastMouseScreenRef = useRef({ x: window.innerWidth / 2, y: window.innerHeight / 2 })
  const pointersRef = useRef<Map<number, { x: number; y: number; type: string }>>(new Map())
  const gestureRef = useRef<GestureState>(null)
  const tapDownRef = useRef<{ pointerId: number; x: number; y: number; time: number } | null>(null)
  const lastTapRef = useRef<{ x: number; y: number; time: number } | null>(null)

  const [shellEl, setShellEl] = useState<HTMLDivElement | null>(null)
  const [tabMenu, setTabMenu] = useState<{ worldX: number; worldY: number; screenX: number; screenY: number } | null>(null)
  const [canvasMenu, setCanvasMenu] = useState<{ x: number; y: number; wx: number; wy: number } | null>(null)

  const viewport = useViewerStore(s => s.viewport)
  const convKey = useGraphStore(s => s.activeConversation)
  const model = useProjectStore(s => s.model)
  const nodeKinds = model ? resolveNodeKinds(model) : []
  const positions = useProjectStore(s => s.positions)
  const backdrops = useProjectStore(s => s.backdrops)
  const links = useProjectStore(s => s.model?.links ?? [])

  const createEntry = useProjectStore(s => s.createEntry)
  const createBackdrop = useProjectStore(s => s.createBackdrop)
  const deleteEntries = useProjectStore(s => s.deleteEntries)
  const copyEntries = useProjectStore(s => s.copyEntries)
  const pasteEntries = useProjectStore(s => s.pasteEntries)
  const duplicateEntries = useProjectStore(s => s.duplicateEntries)
  const reconnectLink = useProjectStore(s => s.reconnectLink)
  const undo = useProjectStore(s => s.undo)
  const redo = useProjectStore(s => s.redo)
  const { clearSelection, selectMany } = useSelectionStore()

  const setViewport = useViewerStore(s => s.setViewport)

  const vg = useMemo(() => (model && convKey ? buildViewGraph(model, convKey) : null), [model, convKey, links, positions])
  const convBackdrops = convKey ? (backdrops[convKey] ?? []) : []

  const getViewport = useCallback(() => useViewerStore.getState().viewport, [])
  const getViewerZoom = useCallback(() => getViewport().zoom, [getViewport])

  const screenToWorld = useCallback((clientX: number, clientY: number) => {
    const shell = canvasShellRef.current
    if (!shell) return { x: 0, y: 0 }
    const rect = shell.getBoundingClientRect()
    const vp = getViewport()
    return { x: (clientX - rect.left) / vp.zoom + vp.x, y: (clientY - rect.top) / vp.zoom + vp.y }
  }, [getViewport])

  const screenMidRelativeToShell = useCallback((p1: { x: number; y: number }, p2: { x: number; y: number }) => {
    const shell = canvasShellRef.current
    if (!shell) return { x: 0, y: 0 }
    const rect = shell.getBoundingClientRect()
    return { x: (p1.x + p2.x) / 2 - rect.left, y: (p1.y + p2.y) / 2 - rect.top }
  }, [])

  // Every canvas create path (double-click / double-tap / Tab menu / context
  // menu) lands here: the node goes where the author pointed, and if exactly
  // one wireable node is selected it's auto-connected to it (one undo step).
  const newEntry = useCallback((role: Role, wx: number, wy: number, kindId?: string) => {
    if (!convKey) return
    createEntry(convKey, role, { x: wx - NODE_W / 2, y: wy - NODE_H / 2 }, kindId, autoConnectOrigin(convKey))
  }, [convKey, createEntry])

  const startPan = useCallback((pointerId: number, screenX: number, screenY: number, worldEl: HTMLElement) => {
    gestureRef.current = { kind: 'pan', pointerId, startScreen: { x: screenX, y: screenY }, startViewport: { ...getViewport() } }
    worldEl.style.cursor = 'grabbing'
  }, [getViewport])

  const startPinch = useCallback((p1Id: number, p2Id: number) => {
    const p1 = pointersRef.current.get(p1Id)
    const p2 = pointersRef.current.get(p2Id)
    if (!p1 || !p2) return
    const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y)
    if (dist < 1) return
    const mid = screenMidRelativeToShell(p1, p2)
    const vp = getViewport()
    gestureRef.current = { kind: 'pinch', p1Id, p2Id, startDist: dist, startWorldAtMid: { x: mid.x / vp.zoom + vp.x, y: mid.y / vp.zoom + vp.y }, startZoom: vp.zoom }
  }, [screenMidRelativeToShell, getViewport])

  const canvasLongPress = useLongPress((payload) => {
    gestureRef.current = null
    pointersRef.current.delete(payload.pointerId)
    tapDownRef.current = null
    const w = worldRef.current
    if (w) {
      if (w.hasPointerCapture(payload.pointerId)) { try { w.releasePointerCapture(payload.pointerId) } catch { /* */ } }
      w.style.cursor = ''
    }
    const { x, y } = screenToWorld(payload.clientX, payload.clientY)
    setCanvasMenu({ x: payload.clientX, y: payload.clientY, wx: x, wy: y })
  })

  // register shell for shared screenToWorld; center on the world only when
  // there's no conversation to frame yet (otherwise frame-on-switch wins).
  useEffect(() => {
    const shell = canvasShellRef.current
    if (!shell) return
    registerShell(shell)
    if (!useGraphStore.getState().activeConversation) {
      const rect = shell.getBoundingClientRect()
      setViewport({ x: WORLD_CENTER - rect.width / 2, y: WORLD_CENTER - rect.height / 2, zoom: 1 })
    }
    return () => registerShell(null)
  }, [setViewport])

  // space tracking
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return
      const a = document.activeElement
      if (!(a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement)) { e.preventDefault(); isSpaceDownRef.current = true }
    }
    const onKeyUp = (e: KeyboardEvent) => { if (e.code === 'Space') isSpaceDownRef.current = false }
    window.addEventListener('keydown', onKeyDown, { passive: false })
    window.addEventListener('keyup', onKeyUp)
    return () => { window.removeEventListener('keydown', onKeyDown); window.removeEventListener('keyup', onKeyUp) }
  }, [])

  // Tab → TabMenu; Escape → clear
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
      if (e.key === 'Tab') {
        e.preventDefault()
        if (tabMenu) { setTabMenu(null); return }
        setTabMenu({ worldX: lastMouseWorldRef.current.x, worldY: lastMouseWorldRef.current.y, screenX: lastMouseScreenRef.current.x, screenY: lastMouseScreenRef.current.y })
        return
      }
      if (e.key === 'Escape') { if (tabMenu) setTabMenu(null); else clearSelection() }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [tabMenu, clearSelection])

  // middle-mouse block
  useEffect(() => {
    const el = canvasShellRef.current
    if (!el) return
    const block = (e: MouseEvent) => { if (e.button === 1) e.preventDefault() }
    el.addEventListener('mousedown', block, { passive: false })
    return () => el.removeEventListener('mousedown', block)
  }, [])

  // wheel zoom
  useEffect(() => {
    const el = canvasShellRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const rawDelta = e.deltaMode === 1 ? e.deltaY * 24 : e.deltaY
      const vp = getViewport()
      const oldZoom = vp.zoom
      const newZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, oldZoom * Math.exp(-rawDelta / 500)))
      const rect = el.getBoundingClientRect()
      const sx = e.clientX - rect.left, sy = e.clientY - rect.top
      const worldX = sx / oldZoom + vp.x, worldY = sy / oldZoom + vp.y
      setViewport({ x: worldX - sx / newZoom, y: worldY - sy / newZoom, zoom: newZoom })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [getViewport, setViewport])

  // toolbar zoom commands
  const zoomCommand = useViewerStore(s => s.zoomCommand)
  const clearZoomCommand = useViewerStore(s => s.clearZoomCommand)
  useEffect(() => {
    if (!zoomCommand) return
    const el = canvasShellRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const vpCx = rect.width / 2, vpCy = rect.height / 2
    const vp = getViewport()
    const oldZoom = vp.zoom
    let newZoom = oldZoom
    if (zoomCommand.type === 'in') newZoom = Math.min(MAX_ZOOM, oldZoom * 1.25)
    if (zoomCommand.type === 'out') newZoom = Math.max(MIN_ZOOM, oldZoom / 1.25)
    if (zoomCommand.type === 'reset') newZoom = 1
    const worldX = vpCx / oldZoom + vp.x, worldY = vpCy / oldZoom + vp.y
    setViewport({ x: worldX - vpCx / newZoom, y: worldY - vpCy / newZoom, zoom: newZoom })
    clearZoomCommand()
  }, [zoomCommand, clearZoomCommand, getViewport, setViewport])

  // frame all
  const frameAll = useCallback(() => {
    const shell = canvasShellRef.current
    if (!shell || !model || !convKey) return
    const g = buildViewGraph(model, convKey)
    const pts: { x: number; y: number; w: number; h: number }[] = []
    const heights = measureNodeHeights()   // nodes grow with their text
    for (const n of g.nodes) { const p = positions[n.id]; if (p) pts.push({ x: p.x, y: p.y, w: NODE_W, h: heights[n.id] ?? NODE_H }) }
    for (const b of (backdrops[convKey] ?? [])) pts.push({ x: b.position.x, y: b.position.y, w: b.size.width, h: b.size.height })
    if (pts.length === 0) return
    const PAD = 80
    const minX = Math.min(...pts.map(p => p.x)) - PAD
    const minY = Math.min(...pts.map(p => p.y)) - PAD
    const maxX = Math.max(...pts.map(p => p.x + p.w)) + PAD
    const maxY = Math.max(...pts.map(p => p.y + p.h)) + PAD
    const rect = shell.getBoundingClientRect()
    const newZoom = Math.max(MIN_ZOOM, Math.min(rect.width / (maxX - minX), rect.height / (maxY - minY), 1))
    setViewport({ x: (minX + maxX) / 2 - rect.width / (2 * newZoom), y: (minY + maxY) / 2 - rect.height / (2 * newZoom), zoom: newZoom })
  }, [model, convKey, positions, backdrops, setViewport])

  const frameCommand = useViewerStore(s => s.frameCommand)
  useEffect(() => { if (frameCommand > 0) frameAll() // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frameCommand])

  // frame on conversation switch (rAF so it runs after layout commits and
  // after any StrictMode double-mount, rather than racing the mount effect)
  useEffect(() => {
    const id = requestAnimationFrame(() => frameAll())
    return () => cancelAnimationFrame(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [convKey])

  // shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
      const sel = useSelectionStore.getState()
      const mod = e.ctrlKey || e.metaKey
      if (mod && e.key === 'z') { e.preventDefault(); undo(); return }
      if (mod && (e.key === 'y' || (e.shiftKey && e.key === 'z'))) { e.preventDefault(); redo(); return }
      if (mod && e.key === 'v') { e.preventDefault(); if (convKey) pasteEntries(convKey); return }  // paste needs no selection
      if (e.key === 'f' || e.key === 'F') { e.preventDefault(); frameAll(); return }
      if (sel.selectedIds.size === 0) return
      const ids = [...sel.selectedIds]
      const entryKeys = ids.filter(id => !id.startsWith('edge:') && !id.startsWith('portal:'))
      if (mod && e.key === 'c') { e.preventDefault(); if (entryKeys.length) copyEntries(entryKeys); return }
      if (mod && e.key === 'd') { e.preventDefault(); if (entryKeys.length) duplicateEntries(entryKeys); return }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault()
        const linkIds = ids.filter(id => id.startsWith('edge:')).map(id => Number(id.slice(5)))
        if (entryKeys.length) deleteEntries(entryKeys)
        // disconnect, not destroy: a switch case is detached (condition kept,
        // flagged in Problems) rather than deleted; other wires are removed.
        for (const lid of linkIds) reconnectLink(lid, null)
        clearSelection()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [undo, redo, frameAll, deleteEntries, reconnectLink, clearSelection, copyEntries, pasteEntries, duplicateEntries, convKey])

  // pointer handlers
  const onWorldPointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return
    if (e.pointerType === 'mouse') {
      const isPanIntent = e.button === 1 || (e.button === 0 && isSpaceDownRef.current)
      if (!isPanIntent) return
    }
    e.currentTarget.setPointerCapture(e.pointerId)
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType })
    if (e.pointerType === 'touch') tapDownRef.current = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, time: Date.now() }
    canvasLongPress.onPointerDown(e)
    const g = gestureRef.current
    if (!g) startPan(e.pointerId, e.clientX, e.clientY, e.currentTarget)
    else if (g.kind === 'pan' && e.pointerType === 'touch' && pointersRef.current.get(g.pointerId)?.type === 'touch') {
      canvasLongPress.cancel()
      startPinch(g.pointerId, e.pointerId)
    }
  }, [canvasLongPress, startPan, startPinch])

  const onWorldPointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const shell = canvasShellRef.current
    if (shell) {
      const vp = getViewport()
      const rect = shell.getBoundingClientRect()
      lastMouseWorldRef.current = { x: (e.clientX - rect.left) / vp.zoom + vp.x, y: (e.clientY - rect.top) / vp.zoom + vp.y }
    }
    lastMouseScreenRef.current = { x: e.clientX, y: e.clientY }
    if (!pointersRef.current.has(e.pointerId)) return
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType })
    const g = gestureRef.current
    if (!g) return
    if (g.kind === 'pan' && e.pointerId === g.pointerId) {
      const dx = e.clientX - g.startScreen.x, dy = e.clientY - g.startScreen.y
      setViewport({ x: g.startViewport.x - dx / g.startViewport.zoom, y: g.startViewport.y - dy / g.startViewport.zoom, zoom: g.startViewport.zoom })
    } else if (g.kind === 'pinch') {
      const p1 = pointersRef.current.get(g.p1Id), p2 = pointersRef.current.get(g.p2Id)
      if (!p1 || !p2) return
      const newDist = Math.hypot(p2.x - p1.x, p2.y - p1.y)
      if (newDist < 1 || g.startDist < 1) return
      let newZoom = g.startZoom * (newDist / g.startDist)
      newZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, newZoom))
      const mid = screenMidRelativeToShell(p1, p2)
      setViewport({ x: g.startWorldAtMid.x - mid.x / newZoom, y: g.startWorldAtMid.y - mid.y / newZoom, zoom: newZoom })
    }
  }, [getViewport, setViewport, screenMidRelativeToShell])

  const onWorldPointerUp = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    let isTap = false
    if (e.pointerType === 'touch' && tapDownRef.current?.pointerId === e.pointerId) {
      const td = tapDownRef.current
      isTap = Math.hypot(e.clientX - td.x, e.clientY - td.y) < TAP_MAX_DIST_PX && (Date.now() - td.time) < TAP_MAX_DURATION
      tapDownRef.current = null
    }
    pointersRef.current.delete(e.pointerId)
    const g = gestureRef.current
    if (g?.kind === 'pan' && e.pointerId === g.pointerId) { gestureRef.current = null; e.currentTarget.style.cursor = '' }
    else if (g?.kind === 'pinch' && (e.pointerId === g.p1Id || e.pointerId === g.p2Id)) {
      const remainingId = e.pointerId === g.p1Id ? g.p2Id : g.p1Id
      const remaining = pointersRef.current.get(remainingId)
      if (remaining) startPan(remainingId, remaining.x, remaining.y, e.currentTarget)
      else { gestureRef.current = null; e.currentTarget.style.cursor = '' }
    }
    if (isTap && e.pointerType === 'touch') {
      const now = Date.now(), last = lastTapRef.current
      if (last && now - last.time < DOUBLE_TAP_INTERVAL_MS && Math.hypot(e.clientX - last.x, e.clientY - last.y) < DOUBLE_TAP_DIST_PX) {
        const { x, y } = screenToWorld(e.clientX, e.clientY)
        newEntry('say', x, y)
        lastTapRef.current = null
        suppressNextClickRef.current = true
      } else lastTapRef.current = { x: e.clientX, y: e.clientY, time: now }
    }
  }, [screenToWorld, newEntry, startPan])

  const onWorldPointerCancel = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(e.pointerId)
    tapDownRef.current = null
    const g = gestureRef.current
    if (g?.kind === 'pinch' && (e.pointerId === g.p1Id || e.pointerId === g.p2Id)) {
      const remainingId = e.pointerId === g.p1Id ? g.p2Id : g.p1Id
      const remaining = pointersRef.current.get(remainingId)
      if (remaining) { startPan(remainingId, remaining.x, remaining.y, e.currentTarget); return }
    }
    gestureRef.current = null
    e.currentTarget.style.cursor = ''
  }, [startPan])

  const handleWorldContextMenu = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return
    e.preventDefault()
    const { x, y } = screenToWorld(e.clientX, e.clientY)
    setCanvasMenu({ x: e.clientX, y: e.clientY, wx: x, wy: y })
  }, [screenToWorld])

  const handleWorldDoubleClick = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return
    const { x, y } = screenToWorld(e.clientX, e.clientY)
    newEntry('say', x, y)
  }, [newEntry, screenToWorld])

  const handleWorldClick = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return
    if (suppressNextClickRef.current) { suppressNextClickRef.current = false; return }
    clearSelection()
  }, [clearSelection])

  const canvasMenuItems: ContextMenuItem[] = canvasMenu ? [
    ...(hasClipboard() ? [{
      label: 'Paste here',
      onClick: () => { if (convKey) pasteEntries(convKey, { x: canvasMenu.wx, y: canvasMenu.wy }) },
    }] : []),
    ...nodeKinds.filter(k => !k.advanced).map((k, i) => ({
      label: `New ${k.label}`,
      divider: i === 0,
      onClick: () => newEntry(k.role, canvasMenu.wx, canvasMenu.wy, k.id),
    })),
    { label: 'Draw group backdrop', divider: true, onClick: () => convKey && createBackdrop(convKey, { x: canvasMenu.wx - 150, y: canvasMenu.wy - 100 }, { width: 300, height: 200 }) },
  ] : []

  const worldTransform = `translate3d(${-viewport.x * viewport.zoom}px, ${-viewport.y * viewport.zoom}px, 0) scale(${viewport.zoom})`

  return (
    <div ref={el => { canvasShellRef.current = el; setShellEl(el) }} className={styles.canvasShell}>
      <div
        ref={worldRef}
        className={`${styles.world} canvas-grid`}
        style={{ width: WORLD_SIZE, height: WORLD_SIZE, transform: worldTransform }}
        onPointerDown={onWorldPointerDown}
        onPointerMove={onWorldPointerMove}
        onPointerUp={onWorldPointerUp}
        onPointerCancel={onWorldPointerCancel}
        onDoubleClick={handleWorldDoubleClick}
        onClick={handleWorldClick}
        onContextMenu={handleWorldContextMenu}
      >
        <div className={styles.backdropLayer}>
          {convKey && convBackdrops.map(b => (
            <BackdropComponent key={b.id} convKey={convKey} backdrop={b} getViewerZoom={getViewerZoom} worldRef={worldRef} />
          ))}
        </div>

        <EdgeLayer />

        <div className={styles.cardLayer}>
          {vg?.nodes.map(n => <NodeComponent key={n.id} entryKey={n.id} getViewerZoom={getViewerZoom} />)}
          {vg?.portals.map(p => <PortalNodeComponent key={p.id} portal={p} getViewerZoom={getViewerZoom} />)}
        </div>
      </div>

      {shellEl && (
        <Selecto
          container={shellEl}
          rootContainer={shellEl}
          selectableTargets={['[data-node-root]']}
          hitRate={0}
          selectByClick={false}
          continueSelect={false}
          dragCondition={e => {
            const ie = e.inputEvent as PointerEvent
            if ('pointerType' in ie && ie.pointerType === 'touch') return false
            const target = ie.target as Element
            if (target.closest('[data-node-root]') || target.closest('[data-backdrop-id]') || target.closest('[data-port]')) return false
            if (isSpaceDownRef.current) return false
            return true
          }}
          onSelectEnd={({ selected }) => {
            suppressNextClickRef.current = true
            const ids = selected.map(el => (el as HTMLElement).dataset.nodeId!).filter(id => id && !id.startsWith('portal:'))
            if (ids.length > 0) selectMany(ids)
            else suppressNextClickRef.current = false
          }}
        />
      )}

      {!convKey && <div className={styles.emptyState}><p className={styles.emptyPrimary}>No conversation open</p><p className={styles.emptySecondary}>Pick or create a graph in the left panel</p></div>}
      {convKey && vg && vg.nodes.length === 0 && <div className={styles.emptyState}><p className={styles.emptyPrimary}>Empty conversation</p><p className={styles.emptySecondary}>Double-click or press Tab to add an entry</p></div>}

      {canvasMenu && <ContextMenu x={canvasMenu.x} y={canvasMenu.y} items={canvasMenuItems} onClose={() => setCanvasMenu(null)} />}
      {tabMenu && <TabMenu worldX={tabMenu.worldX} worldY={tabMenu.worldY} screenX={tabMenu.screenX} screenY={tabMenu.screenY} onClose={() => setTabMenu(null)} onPick={newEntry} onPickBackdrop={(wx, wy) => convKey && createBackdrop(convKey, { x: wx - 150, y: wy - 100 }, { width: 300, height: 200 })} />}
    </div>
  )
}
