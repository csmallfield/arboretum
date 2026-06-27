/*
 * store/snapshot.ts — the undo unit.
 *
 * Design §12 separates projectStore (model) from editorStore (overlay) as
 * *concerns*. For undo coherence they're captured together: one snapshot ==
 * model + overlay, so a single Ctrl+Z reverts a node move, a field edit, or a
 * backdrop tweak as one step (matching Scriptyard's snapshot-on-focus
 * discipline). We therefore keep the overlay slices inside projectStore and
 * snapshot all of them at once. (Deviation from a strict two-store split,
 * made for undo correctness — see the design notes.)
 */

import type { ComposedModel } from '@/types/model'
import type { BackdropData } from '@/types/bdf'

export interface ProjectSnapshot {
  model: ComposedModel
  positions: Record<string, { x: number; y: number }>
  backdrops: Record<string, BackdropData[]>
  idCounters: Record<string, number>
  entryMeta: Record<string, { multiInput?: boolean; kind?: string }>
}
