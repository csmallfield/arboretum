import { create } from 'zustand'

/*
 * viewerStore — viewport state + a command bus for imperative viewer ops.
 *
 * In Scriptyard the viewport lived in boardStore.viewport (persisted +
 * undoable). Arboretum deliberately keeps the viewport OUT of the undo model:
 * panning/zooming is transient view state, not a document edit, so it lives
 * here in a non-undo store. Canvas reads/writes it directly (and via
 * .getState() inside pointer handlers to avoid stale closures), exactly the
 * imperative pattern the harvested code relied on.
 *
 * The command bus (zoomCommand / frameCommand) lets the Toolbar drive zoom and
 * frame-all without owning the canvas ref:
 *  - zoomCommand: one-shot, carries a parameter, cleared after execution.
 *  - frameCommand: incrementing counter; Canvas reacts via useEffect, so
 *    tapping twice frames twice (idempotent re-trigger).
 */

export interface Viewport { x: number; y: number; zoom: number }

export type ZoomCommand =
  | { type: 'in' }
  | { type: 'out' }
  | { type: 'reset' }

interface ViewerStore {
  viewport:         Viewport
  setViewport:      (vp: Viewport) => void

  zoomCommand:      ZoomCommand | null
  requestZoom:      (cmd: ZoomCommand) => void
  clearZoomCommand: () => void
  frameCommand:     number
  requestFrame:     () => void
}

export const useViewerStore = create<ViewerStore>((set) => ({
  viewport:         { x: 0, y: 0, zoom: 1 },
  setViewport:      (vp) => set({ viewport: vp }),

  zoomCommand:      null,
  requestZoom:      (cmd) => set({ zoomCommand: cmd }),
  clearZoomCommand: ()    => set({ zoomCommand: null }),
  frameCommand:     0,
  requestFrame:     ()    => set(s => ({ frameCommand: s.frameCommand + 1 })),
}))
