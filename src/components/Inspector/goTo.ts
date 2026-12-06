/*
 * components/Inspector/goTo.ts — navigate to a project-index reference
 * ("used by" entries): a conversation's node or scenario opens on the
 * canvas, a rule opens in the inspector.
 */

import type { Reference } from '@/bdf4'
import { useViewStore } from '@/store/viewStore'

/** Navigate to a reference: a conversation's node (or scenario), or a rule. */
export function goTo(r: Reference): void {
  const view = useViewStore.getState()
  if (r.conversation) view.open(r.conversation, r.uid && !r.uid.startsWith('c_') ? r.uid : undefined)
  else if (r.rule) view.inspect({ kind: 'rule', name: r.rule })
}
