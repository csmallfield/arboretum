/*
 * hooks/useDraft.ts — a field's value as edited, committed when editing pauses.
 *
 * The one draft / commit-on-pause mechanism every editor field outside the
 * graph uses (text, numbers, selects, toggles): what the writer types or
 * picks shows at once as the draft; the commit — an edit of the document,
 * which may re-check many conversations — happens when the burst pauses
 * (`delay` ms after the last change), on blur (flush), when the field goes
 * away, and before undo, save, the working-copy flush and Playtest
 * (lib/pendingEdits). A new value from outside (undo, another editor)
 * replaces the draft unless it is only the echo of our own commit.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { registerPendingEdit } from '@/lib/pendingEdits'

/** How long typing must pause before a field commits (ms). */
export const TYPING_PAUSE_MS = 250
/** How long a burst of picks (arrow keys through a select, clicks on a toggle) must pause (ms). */
export const PICK_PAUSE_MS = 200

export interface Draft<T> {
  draft: T
  /** show `v` now; commit it when the burst pauses (unless `commit` is false: shown only, e.g. not a number yet) */
  change: (v: T, commit?: boolean) => void
  /** commit a pending change now */
  flush: () => void
}

export function useDraft<T>(value: T, onCommit: (v: T) => void, delay = TYPING_PAUSE_MS, same: (a: T, b: T) => boolean = Object.is): Draft<T> {
  const [draft, setDraft] = useState(value)
  const last = useRef(value)
  const pending = useRef<{ v: T; timer: ReturnType<typeof setTimeout>; unregister: () => void } | null>(null)
  const commitRef = useRef(onCommit)
  commitRef.current = onCommit
  const flush = useCallback(() => {
    const q = pending.current
    if (!q) return
    pending.current = null
    clearTimeout(q.timer)
    q.unregister()
    last.current = q.v
    commitRef.current(q.v)
  }, [])
  useEffect(() => flush, [flush])
  useEffect(() => {
    if (same(value, last.current)) return
    const q = pending.current
    if (q) { pending.current = null; clearTimeout(q.timer); q.unregister() }
    last.current = value
    setDraft(value)
  }, [value, same])
  const change = useCallback((v: T, commit = true) => {
    setDraft(v)
    const q = pending.current
    if (!commit) {
      if (q) { pending.current = null; clearTimeout(q.timer); q.unregister() }
      return
    }
    if (q) { clearTimeout(q.timer); q.v = v; q.timer = setTimeout(flush, delay); return }
    pending.current = { v, timer: setTimeout(flush, delay), unregister: registerPendingEdit(flush) }
  }, [delay, flush])
  return { draft, change, flush }
}
