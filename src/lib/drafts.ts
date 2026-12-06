/*
 * lib/drafts.ts — what is being typed into a line's text before it reaches
 * the document, keyed by the line's uid. The inspector's text field
 * publishes its draft on every keystroke and clears it when it commits (or
 * is left); the canvas node shows the draft at once. The document commit
 * stays debounced (pendingEdits), so the writer sees the node follow their
 * typing with no validation per keystroke.
 */

import { useSyncExternalStore } from 'react'

const drafts = new Map<string, string>()
const listeners = new Map<string, Set<() => void>>()

function notify(key: string): void { for (const f of listeners.get(key) ?? []) f() }

export function setDraft(key: string, text: string | undefined): void {
  if (text === undefined) { if (!drafts.delete(key)) return } else { if (drafts.get(key) === text) return; drafts.set(key, text) }
  notify(key)
}

/** The draft of a line's text, or undefined when nothing is being typed into it. */
export function useDraft(key: string): string | undefined {
  return useSyncExternalStore(
    f => { let s = listeners.get(key); if (!s) { s = new Set(); listeners.set(key, s) } s.add(f); return () => { s.delete(f) } },
    () => drafts.get(key),
  )
}
