import { create } from 'zustand'

/*
 * selectionStore — ported verbatim from Scriptyard (design §12). Transient UI
 * state, kept out of the composed model. Holds opaque string ids; Arboretum
 * uses entry keys ("module:id") for nodes, "edge:<linkId>" for edges, asset
 * keys for library items, and backdrop ids.
 */
interface SelectionStore {
  selectedIds: ReadonlySet<string>
  select: (id: string) => void
  addToSelection:      (id: string) => void
  removeFromSelection: (id: string) => void
  selectMany: (ids: string[]) => void
  clearSelection: () => void
  isSelected:     (id: string) => boolean
}

export const useSelectionStore = create<SelectionStore>((set, get) => ({
  selectedIds: new Set<string>(),
  select: (id) => set({ selectedIds: new Set([id]) }),
  addToSelection: (id) => set(s => ({ selectedIds: new Set([...s.selectedIds, id]) })),
  removeFromSelection: (id) => set(s => {
    const next = new Set(s.selectedIds); next.delete(id); return { selectedIds: next }
  }),
  selectMany: (ids) => set({ selectedIds: new Set(ids) }),
  clearSelection: () => set({ selectedIds: new Set<string>() }),
  isSelected: (id) => get().selectedIds.has(id),
}))
