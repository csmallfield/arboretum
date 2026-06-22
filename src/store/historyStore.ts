import { create } from 'zustand'
import type { ProjectSnapshot } from '@/store/snapshot'

/*
 * historyStore — undo/redo via project snapshots (ported from Scriptyard,
 * design §5; retyped Board -> ProjectSnapshot). Limit: 50 entries.
 */
const MAX_HISTORY = 50

interface HistoryStore {
  past:   ProjectSnapshot[]
  future: ProjectSnapshot[]
  push:   (snap: ProjectSnapshot) => void
  undo:   (current: ProjectSnapshot) => ProjectSnapshot | null
  redo:   (current: ProjectSnapshot) => ProjectSnapshot | null
  reset:  () => void
  canUndo: () => boolean
  canRedo: () => boolean
}

export const useHistoryStore = create<HistoryStore>((set, get) => ({
  past:   [],
  future: [],

  push: (snap) => set(s => ({
    past:   [...s.past.slice(-(MAX_HISTORY - 1)), snap],
    future: [],
  })),

  undo: (current) => {
    const { past } = get()
    if (past.length === 0) return null
    const prev = past[past.length - 1]
    set(s => ({
      past:   s.past.slice(0, -1),
      future: [current, ...s.future.slice(0, MAX_HISTORY - 1)],
    }))
    return prev
  },

  redo: (current) => {
    const { future } = get()
    if (future.length === 0) return null
    const next = future[0]
    set(s => ({
      past:   [...s.past.slice(-(MAX_HISTORY - 1)), current],
      future: s.future.slice(1),
    }))
    return next
  },

  reset: () => set({ past: [], future: [] }),

  canUndo: () => get().past.length > 0,
  canRedo: () => get().future.length > 0,
}))
