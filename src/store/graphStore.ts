import { create } from 'zustand'
import type { Key } from '@/types/model'

/*
 * graphStore — non-undo UI state for which graph (conversation) is open and
 * left-panel chrome. One editor graph == one conversation (design §6/§8a).
 */
interface GraphStore {
  activeConversation: Key | null
  setActiveConversation: (k: Key | null) => void

  leftPanelOpen: boolean
  toggleLeftPanel: () => void
  leftPanelWidth: number
  setLeftPanelWidth: (w: number) => void

  problemsOpen: boolean
  toggleProblems: () => void
  setProblemsOpen: (v: boolean) => void

  inspectorTarget:
    | { kind: 'entry'; key: Key }
    | { kind: 'asset'; key: Key }
    | { kind: 'link'; id: number }
    | { kind: 'conversation'; key: Key }
    | { kind: 'variable'; name: string }
    | { kind: 'assetType'; name: string }
    | { kind: 'module'; id: string }
    | { kind: 'resolution'; name: string }
    | { kind: 'nodeKind'; id: string }
    | null
  setInspectorTarget: (t: GraphStore['inspectorTarget']) => void
}

const LS_WIDTH = 'arboretum_left_width'
function readWidth(): number {
  try { const v = Number(localStorage.getItem(LS_WIDTH)); if (v >= 180 && v <= 480) return v } catch { /* */ }
  return 248
}

export const useGraphStore = create<GraphStore>((set) => ({
  activeConversation: null,
  setActiveConversation: (k) => set({ activeConversation: k, inspectorTarget: null }),

  leftPanelOpen: true,
  toggleLeftPanel: () => set(s => ({ leftPanelOpen: !s.leftPanelOpen })),
  leftPanelWidth: readWidth(),
  setLeftPanelWidth: (w) => {
    const c = Math.max(180, Math.min(480, Math.round(w)))
    try { localStorage.setItem(LS_WIDTH, String(c)) } catch { /* */ }
    set({ leftPanelWidth: c })
  },

  problemsOpen: false,
  toggleProblems: () => set(s => ({ problemsOpen: !s.problemsOpen })),
  setProblemsOpen: (v) => set({ problemsOpen: v }),

  inspectorTarget: null,
  setInspectorTarget: (t) => set({ inspectorTarget: t }),
}))
