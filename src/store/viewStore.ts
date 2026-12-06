/*
 * store/viewStore.ts — what the author is looking at (never part of the
 * project, never undone): the open conversation and the navigation history,
 * the selection, what the inspector shows, which panels are open, and
 * requests to the canvas (focus a node).
 *
 * Documents: everything that is not a conversation graph (schema
 * sections, entities, rules, project settings, the line sheet) opens as a
 * tab in the centre in place of the canvas (openDoc); open() of a
 * conversation brings the canvas back. Inspecting a declaration opens its
 * document with it selected.
 *
 * Navigation: open() pushes the current place onto the back stack (when it
 * changes conversation or focus), back()/forward() walk it (toolbar buttons,
 * Alt+←/→). Cross-conversation targets (Call, Jump, include, a usage in the
 * inspector, a problem, a transcript line) all navigate through open().
 * Run-driven moves (Playtest following the run) pass `{ history: false }`
 * so following a playthrough never floods back/forward.
 *
 * Editing state that is view state, not project state: the selected wire
 * and port (auto-connect wires a new node from a selected port), the node
 * field being edited in place on the canvas, the add-node menu, and a
 * request for the inspector to open a Call's or Jump's target picker; which
 * conversations draw their return wires in full (remembered in localStorage)
 * and which return stub is hovered.
 */

import { create } from 'zustand'

/** What the inspector shows. */
export type InspectorTarget =
  | { kind: 'conversation'; address: string }
  | { kind: 'node'; address: string; uid: string }
  | { kind: 'scenario'; address: string; uid: string }
  | { kind: 'board'; address: string; uid: string }
  | { kind: 'schema'; section: SchemaSection; name: string }
  | { kind: 'entity'; id: string }
  | { kind: 'rule'; name: string }
  | { kind: 'file'; path: string }

export type SchemaSection = 'variables' | 'enums' | 'functions' | 'commands' | 'checkModels' | 'tags' | 'types'

/** A document opened in the centre instead of the canvas: every editor of what is not a conversation graph. */
export type DocKind = SchemaSection | 'entities' | 'rules' | 'project' | 'lines'

export const DOC_TITLES: Record<DocKind, string> = {
  variables: 'Variables', enums: 'Enums', functions: 'Functions', commands: 'Commands', checkModels: 'Check models', tags: 'Tags', types: 'Entity types',
  entities: 'Entities', rules: 'Rules', project: 'Project settings', lines: 'Line sheet',
}

export interface Place { address: string; focus?: string }

/** A port of a node: the output a new node is wired from, and a row for Alt+↑/↓. */
export interface PortRef { uid: string; port: string }

/** A field edited in place on the canvas: a Line variant's text, an option's text, a node's or row's condition. */
export type InPlace =
  | { uid: string; kind: 'variant'; index: number }
  | { uid: string; kind: 'option'; row: string }
  | { uid: string; kind: 'when' }
  | { uid: string; kind: 'case'; row: string }
  | { uid: string; kind: 'board' }

/** The add-node menu: where it opened (screen), where a node goes (world), and what it wires from. */
export interface AddMenu { x: number; y: number; world: { x: number; y: number }; connect?: PortRef }

interface ViewState {
  /** the conversation on the canvas */
  address: string | null
  back: Place[]
  forward: Place[]
  /** selected canvas items: node uids, scenario uids, `backdrop:<i>` */
  selected: ReadonlySet<string>
  inspector: InspectorTarget | null
  /** a node to bring into view and flash (canvas consumes it); `reveal`: only pan as far as needed, no flash (a node just created) */
  focusRequest: { uid: string; seq: number; reveal?: boolean } | null
  leftOpen: boolean
  problemsOpen: boolean
  playOpen: boolean
  /** the selected wire (`${from}>${portId}`) */
  wire: string | null
  /** the selected port (row) */
  port: PortRef | null
  inPlace: InPlace | null
  addMenu: AddMenu | null
  /** a node whose target picker the inspector should open (a Call or Jump just created) */
  pickTarget: string | null
  /** a Call or Jump waiting for its target: created only once one is picked (never committed with an empty target) */
  pendingTarget: { type: 'call' | 'jump'; at: { x: number; y: number } | null; from?: PortRef } | null
  /** conversations whose return wires are drawn in full instead of as stubs (the toolbar toggle) */
  fullWires: ReadonlySet<string>
  /** the canvas minimap: shown automatically for conversations that are not small, or as the author chose (remembered) */
  minimap: 'auto' | 'show' | 'hide'
  setMinimap: (m: 'auto' | 'show' | 'hide') => void
  /** a return stub or a node's "returns" badge under the pointer: its full wires are drawn while hovered */
  hoverReturn: { wire?: string; target?: string } | null
  /** the project search panel (Ctrl/Cmd+Shift+F) */
  searchOpen: boolean
  /** usages shown in the search panel (Find usages), with what they are of */
  usages: { title: string; places: { file: string; path: string; conversation?: string; rule?: string; uid?: string; src?: string }[] } | null
  /** documents open as tabs in the centre, in the order opened */
  docs: DocKind[]
  /** the document shown in the centre, or null for the canvas */
  center: DocKind | null
  /** the item selected in each document (a variable, an entity id, a rule …) */
  docItem: Partial<Record<DocKind, string>>

  open: (address: string, focus?: string, opts?: { history?: boolean }) => void
  goBack: () => void
  goForward: () => void
  select: (ids: Iterable<string>, inspector?: InspectorTarget | null) => void
  toggleSelected: (id: string) => void
  clearSelection: () => void
  inspect: (t: InspectorTarget | null) => void
  focus: (uid: string) => void
  /** pan just enough to show a node (a node created off-screen) */
  reveal: (uid: string) => void
  setPanel: (panel: 'leftOpen' | 'problemsOpen' | 'playOpen' | 'searchOpen', open: boolean) => void
  showUsages: (u: ViewState['usages']) => void
  selectWire: (id: string | null) => void
  selectPort: (p: PortRef | null) => void
  editInPlace: (e: InPlace | null) => void
  openAddMenu: (m: AddMenu | null) => void
  setPickTarget: (uid: string | null) => void
  setPendingTarget: (p: ViewState['pendingTarget']) => void
  toggleFullWires: (address: string) => void
  setHoverReturn: (h: { wire?: string; target?: string } | null) => void
  /** open (or bring forward) a document in the centre, optionally selecting an item in it */
  openDoc: (kind: DocKind, item?: string) => void
  closeDoc: (kind: DocKind) => void
  /** show the canvas (the open conversation) in the centre */
  showCanvas: () => void
  selectDocItem: (kind: DocKind, item: string | undefined) => void
}

/** The document an inspector target of a declaration opens. */
function docFor(t: InspectorTarget): { kind: DocKind; item: string } | null {
  if (t.kind === 'schema') return { kind: t.section, item: t.name }
  if (t.kind === 'entity') return { kind: 'entities', item: t.id }
  if (t.kind === 'rule') return { kind: 'rules', item: t.name }
  return null
}

const FULL_WIRES_KEY = 'arboretum.fullWires'
const loadFullWires = (): Set<string> => {
  try { return new Set(JSON.parse(localStorage.getItem(FULL_WIRES_KEY) ?? '[]') as string[]) } catch { return new Set() }
}

const MINIMAP_KEY = 'arboretum.minimap'
const loadMinimap = (): 'auto' | 'show' | 'hide' => {
  try { const v = localStorage.getItem(MINIMAP_KEY); return v === 'show' || v === 'hide' ? v : 'auto' } catch { return 'auto' }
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
  wire: null,
  port: null,
  inPlace: null,
  addMenu: null,
  pickTarget: null,
  pendingTarget: null,
  fullWires: typeof localStorage !== 'undefined' ? loadFullWires() : new Set(),
  hoverReturn: null,
  minimap: typeof localStorage !== 'undefined' ? loadMinimap() : 'auto',
  setMinimap: m => {
    try { if (m === 'auto') localStorage.removeItem(MINIMAP_KEY); else localStorage.setItem(MINIMAP_KEY, m) } catch { /* private mode: not remembered */ }
    set({ minimap: m })
  },
  searchOpen: false,
  usages: null,
  docs: [],
  center: null,
  docItem: {},

  open: (address, focus, opts = {}) => {
    const s = get()
    const here: Place | null = s.address ? { address: s.address, ...(s.inspector?.kind === 'node' && s.inspector.address === s.address ? { focus: s.inspector.uid } : {}) } : null
    const moved = s.address !== address || (focus !== undefined && here?.focus !== focus)
    set({
      address,
      center: null,
      ...(s.address !== address ? { wire: null, port: null, inPlace: null } : {}),
      ...(moved && here && opts.history !== false ? { back: [...s.back, here].slice(-50), forward: [] } : {}),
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

  select: (ids, inspector) => set(s => ({ selected: new Set(ids), wire: null, ...(inspector !== undefined ? { inspector } : { inspector: s.inspector }) })),
  toggleSelected: id => set(s => {
    const next = new Set(s.selected)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return { selected: next }
  }),
  clearSelection: () => set(s => ({ selected: new Set(), wire: null, port: null, inspector: s.address ? { kind: 'conversation', address: s.address } : null })),
  inspect: t => {
    const d = t && docFor(t)
    if (d) { get().openDoc(d.kind, d.item); return }
    set({ inspector: t })
  },
  focus: uid => set({ focusRequest: { uid, seq: ++seq } }),
  reveal: uid => set({ focusRequest: { uid, seq: ++seq, reveal: true } }),
  setPanel: (panel, open) => set({ [panel]: open } as Pick<ViewState, typeof panel>),
  showUsages: u => set({ usages: u, searchOpen: true }),
  selectWire: id => set({ wire: id, ...(id ? { selected: new Set<string>(), port: null } : {}) }),
  selectPort: p => set({ port: p }),
  editInPlace: e => set({ inPlace: e }),
  openAddMenu: m => set({ addMenu: m }),
  setPickTarget: uid => set({ pickTarget: uid }),
  setPendingTarget: p => set({ pendingTarget: p }),
  toggleFullWires: address => set(s => {
    const next = new Set(s.fullWires)
    if (next.has(address)) next.delete(address)
    else next.add(address)
    try { localStorage.setItem(FULL_WIRES_KEY, JSON.stringify([...next])) } catch { /* private mode: not remembered */ }
    return { fullWires: next }
  }),
  setHoverReturn: h => set({ hoverReturn: h }),
  openDoc: (kind, item) => set(s => ({
    docs: s.docs.includes(kind) ? s.docs : [...s.docs, kind],
    center: kind,
    ...(item !== undefined ? { docItem: { ...s.docItem, [kind]: item } } : {}),
  })),
  closeDoc: kind => set(s => {
    const docs = s.docs.filter(d => d !== kind)
    const i = s.docs.indexOf(kind)
    return { docs, center: s.center === kind ? docs[Math.min(i, docs.length - 1)] ?? null : s.center }
  }),
  showCanvas: () => set({ center: null }),
  selectDocItem: (kind, item) => set(s => ({ docItem: { ...s.docItem, [kind]: item } })),
}))
