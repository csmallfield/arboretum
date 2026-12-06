/*
 * lib/pendingEdits.ts — field drafts that have not reached the document yet.
 *
 * An inspector field commits what the writer types when typing pauses
 * (CodeField's live mode), not on every keystroke: a commit re-validates the
 * conversation and re-renders the canvas, which in a 300-node conversation
 * costs more than a frame. Anything that reads or replaces the document
 * wholesale (undo, redo, save, the working-copy flush, playtest) calls
 * flushPendingEdits() first, so a pending draft is never lost or applied
 * on top of the wrong state.
 */

const pending = new Set<() => void>()

/** Register a draft's flush; returns the function that unregisters it. */
export function registerPendingEdit(flush: () => void): () => void {
  pending.add(flush)
  return () => { pending.delete(flush) }
}

/** Commit every pending draft now. */
export function flushPendingEdits(): void {
  for (const f of [...pending]) f()
}
