import { create } from 'zustand'

/*
 * tooltipStore — global on/off for explanatory tooltips. On by default; the
 * eventual Settings menu just flips this. Persisted like the theme so a user
 * who turns them off stays off across reloads.
 */

const KEY = 'arboretum_tooltips'
const stored = (typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null)

interface TooltipStore {
  enabled: boolean
  toggle: () => void
  setEnabled: (v: boolean) => void
}

export const useTooltipStore = create<TooltipStore>((set, get) => ({
  enabled: stored === null ? true : stored === 'true',
  toggle: () => get().setEnabled(!get().enabled),
  setEnabled: (v) => {
    try { localStorage.setItem(KEY, String(v)) } catch { /* ignore */ }
    set({ enabled: v })
  },
}))
