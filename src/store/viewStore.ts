/*
 * store/viewStore.ts — what the author is looking at (never part of the
 * project, never undone): the open conversation and the navigation history,
 * the selection, what the inspector shows, which panels are open, and
 * requests to the canvas (focus a node).
 *
 * Navigation: open() pushes the current place onto the back stack (when it
 * changes conversation or focus), back()/forward() walk it (toolbar buttons,
 * Alt+←/→). Cross-conversation targets (Call, Jump, include, a usage in the
 * inspector, a problem, a transcript line) all navigate through open().
 */

import { create } from 'zustand'

/** What the inspector shows (read-only in phase 1). */
export type InspectorTarget =
  | { kind: 'conversation'; address: string }
  | { kind: 'node'; address: string; uid: string }
  | { kind: 'scenario'; address: string; uid: string }
  | { kind: 'schema'; section: SchemaSection; name: string }
  | { kind: 'entity'; id: string }
  | { kind: 'rule'; name: string }
  | { kind: 'file'; path: string }

export type SchemaSection = 'variables' | 'enums' | 'functions' | 'commands' | 'checkModels' | 'tags' | 'types'

export interface Place { address: string; focus?: string }

interface ViewState {
  /** the conversation on the canvas */
  address: string | null
  back: Place[]
  forward: Place[]
  /** selected canvas items: node uids, scenario uids, `backdrop:<i>` */
  selected: ReadonlySet<string>
  inspector: InspectorTarget | null
  /** a node to bring into view and flash (canvas consumes it) */
  focusRequest: { uid: string; seq: number } | null
  leftOpen: boolean
  problemsOpen: boolean
  playOpen: boolean

  open: (address: string, focus?: string) => void
  goBack: () => void
  goForward: () => void
  select: (ids: Iterable<string>, inspector?: InspectorTarget | null) => void
  toggleSelected: (id: string) => void
  clearSelection: () => void
  inspect: (t: InspectorTarget | null) => void
  focus: (uid: string) => void
  setPanel: (panel: 'leftOpen' | 'problemsOpen' | 'playOpen', open: boolean) => void
}

let seq = 0

export const useViewStore = create<ViewState>((set, get) => ({
  address: null,
  back: [],
  forward: [],
  selected: new Set(),
  inspector: null,
  focusRequest: null,
  leftOpen: true,
  problemsOpen: false,
  playOpen: false,

  open: (address, focus) => {
    const s = get()
    const here: Place | null = s.address ? { address: s.address, ...(s.inspector?.kind === 'node' && s.inspector.address === s.address ? { focus: s.inspector.uid } : {}) } : null
    const moved = s.address !== address || (focus !== undefined && here?.focus !== focus)
    set({
      address,
      ...(moved && here ? { back: [...s.back, here].slice(-50), forward: [] } : {}),
      ...(s.address !== address ? { selected: new Set<string>() } : {}),
      inspector: focus ? { kind: 'node', address, uid: focus } : s.address !== address ? { kind: 'conversation', address } : s.inspector,
      ...(focus ? { selected: new Set([focus]), focusRequest: { uid: focus, seq: ++seq } } : {}),
    })
  },

  goBack: () => {
    const s = get()
    const to = s.back[s.back.length - 1]
    if (!to) return
    const here: Place | null = s.address ? { address: s.address } : null
    set({
      back: s.back.slice(0, -1), forward: here ? [...s.forward, here] : s.forward,
      address: to.address, selected: new Set(to.focus ? [to.focus] : []),
      inspector: to.focus ? { kind: 'node', address: to.address, uid: to.focus } : { kind: 'conversation', address: to.address },
      focusRequest: to.focus ? { uid: to.focus, seq: ++seq } : null,
    })
  },

  goForward: () => {
    const s = get()
    const to = s.forward[s.forward.length - 1]
    if (!to) return
    const here: Place | null = s.address ? { address: s.address } : null
    set({
      forward: s.forward.slice(0, -1), back: here ? [...s.back, here] : s.back,
      address: to.address, selected: new Set(to.focus ? [to.focus] : []),
      inspector: to.focus ? { kind: 'node', address: to.address, uid: to.focus } : { kind: 'conversation', address: to.address },
      focusRequest: to.focus ? { uid: to.focus, seq: ++seq } : null,
    })
  },

  select: (ids, inspector) => set(s => ({ selected: new Set(ids), ...(inspector !== undefined ? { inspector } : { inspector: s.inspector }) })),
  toggleSelected: id => set(s => {
    const next = new Set(s.selected)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return { selected: next }
  }),
  clearSelection: () => set(s => ({ selected: new Set(), inspector: s.address ? { kind: 'conversation', address: s.address } : null })),
  inspect: t => set({ inspector: t }),
  focus: uid => set({ focusRequest: { uid, seq: ++seq } }),
  setPanel: (panel, open) => set({ [panel]: open } as Pick<ViewState, typeof panel>),
}))
