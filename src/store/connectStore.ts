import { create } from 'zustand'
import type { Pt } from '@/lib/viewportMath'

/*
 * connectStore — transient state for an in-progress edge draw.
 *
 * When the user presses a node's output port, the Node starts a connection
 * gesture and writes the pending edge here (origin node/port + live endpoint in
 * world coords). EdgeLayer subscribes and renders the rubber-band path. On
 * pointerup the Node hit-tests for a target input port and calls
 * projectStore.createLink, then clears. Kept out of the undo model — it's pure
 * UI gesture state, like selection.
 */

export interface PendingConnection {
  fromNodeId: string
  fromPort: string
  from: Pt
  to: Pt
  /** set when dragging an existing link off its input; on drop we delete this
   *  link (empty space = disconnect) or delete-then-recreate (new input = move) */
  reconnectLinkId?: number
}

interface ConnectStore {
  pending: PendingConnection | null
  begin: (c: PendingConnection) => void
  moveTo: (to: Pt) => void
  clear: () => void
}

export const useConnectStore = create<ConnectStore>((set) => ({
  pending: null,
  begin: (c) => set({ pending: c }),
  moveTo: (to) => set(s => (s.pending ? { pending: { ...s.pending, to } } : s)),
  clear: () => set({ pending: null }),
}))
