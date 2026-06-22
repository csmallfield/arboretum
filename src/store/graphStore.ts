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

  problemsOpen: boolean
  toggleProblems: () => void
  setProblemsOpen: (v: boolean) => void

  inspectorTarget:
    | { kind: 'entry'; key: Key }
    | { kind: 'asset'; key: Key }
    | { kind: 'link'; id: number }
    | null
  setInspectorTarget: (t: GraphStore['inspectorTarget']) => void
}

export const useGraphStore = create<GraphStore>((set) => ({
  activeConversation: null,
  setActiveConversation: (k) => set({ activeConversation: k, inspectorTarget: null }),

  leftPanelOpen: true,
  toggleLeftPanel: () => set(s => ({ leftPanelOpen: !s.leftPanelOpen })),

  problemsOpen: false,
  toggleProblems: () => set(s => ({ problemsOpen: !s.problemsOpen })),
  setProblemsOpen: (v) => set({ problemsOpen: v }),

  inspectorTarget: null,
  setInspectorTarget: (t) => set({ inspectorTarget: t }),
}))
