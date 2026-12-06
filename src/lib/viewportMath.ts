/*
 * lib/viewportMath.ts — one shared screen<->world converter.
 *
 * Connection-drawing (ports) and node dragging both need to turn a pointer's
 * client coords into world coords, but they live in different components from
 * the Canvas that owns the shell rect. Rather than thread a screenToWorld
 * callback through every layer, Canvas registers its shell element here once;
 * anyone can then call screenToWorld(). Viewport comes from viewerStore.
 * (Box selection uses it now; phase 2's node creation and wiring will too.)
 */

import { useViewerStore } from '@/store/viewerStore'

let shellEl: HTMLElement | null = null

export function registerShell(el: HTMLElement | null) {
  shellEl = el
}

export interface Pt { x: number; y: number }

export function screenToWorld(clientX: number, clientY: number): Pt {
  const vp = useViewerStore.getState().viewport
  if (!shellEl) return { x: clientX / vp.zoom + vp.x, y: clientY / vp.zoom + vp.y }
  const rect = shellEl.getBoundingClientRect()
  return {
    x: (clientX - rect.left) / vp.zoom + vp.x,
    y: (clientY - rect.top) / vp.zoom + vp.y,
  }
}
