/*
 * store/usageActions.ts — "Find usages" and "Rename…" wherever a name
 * appears (tree items, nodes, conversations): usages come from the library
 * (findUsages over the walker, the index's callers and uid references) and
 * open in the search panel; a rename asks for the new name in the app's
 * dialog and applies the library's refactoring as one undo step.
 */

import {
  findUsages, renameCheckModel, renameCommand, renameEntity, renameEntityType, renameEnum, renameFunction, renameRule, renameVariable,
  type Place, type UsageTarget,
} from '@/bdf4'
import { filesOf, refactor } from '@/editor/doc/declEdits'
import { ask } from './dialogStore'
import { useProjectStore } from './projectStore'
import { toast } from './toastStore'
import { useViewStore } from './viewStore'

export type NameTarget = UsageTarget | { kind: 'conversation'; address: string } | { kind: 'uid'; uid: string } | { kind: 'entry'; address: string; entry: string }

const label = (t: NameTarget): string => {
  switch (t.kind) {
    case 'conversation': return t.address
    case 'uid': return t.uid
    case 'entry': return `${t.address} entry ${t.entry}`
    case 'entity': return t.id
    case 'enumMember': return `${t.enum}.${t.member}`
    case 'entityVariable': case 'field': return `${t.type}.${t.name}`
    case 'outcome': return `${t.model} outcome ${t.name}`
    case 'tag': return `${t.namespace}:${t.name}`
    default: return t.name
  }
}

/** Every place a name is used. */
export function usagesOf(t: NameTarget): Place[] {
  const doc = useProjectStore.getState().doc
  if (!doc) return []
  const ix = doc.project.index
  if (t.kind === 'conversation') return (ix.callers.get(t.address) ?? []).map(r => ({ ...r }))
  if (t.kind === 'entry') {
    return (ix.callers.get(t.address) ?? []).filter(r => {
      if (r.kind === 'include') return false
      const n = ix.nodeByUid.get(r.uid ?? '')?.node as { entry?: string } | undefined
      return (n?.entry ?? 'start') === t.entry
    }).map(r => ({ ...r }))
  }
  if (t.kind === 'uid') return (ix.uidRefs.get(t.uid) ?? []).map(r => ({ ...r }))
  return findUsages(doc.project, filesOf(doc), t)
}

export function showUsages(t: NameTarget): void {
  const places = usagesOf(t)
  useViewStore.getState().showUsages({ title: `${places.length} usage${places.length === 1 ? '' : 's'} of ${label(t)}`, places })
}


/** Whether a rename refactoring exists for this kind of name (from a menu). */
export function canRename(t: NameTarget): boolean {
  return ['variable', 'enum', 'function', 'command', 'rule', 'entity', 'entityType', 'checkModel'].includes(t.kind)
}

/** Ask for a new name and rename (one undo step); the report is a toast. */
export async function renameDialog(t: NameTarget): Promise<void> {
  const doc = useProjectStore.getState().doc
  if (!doc || !canRename(t)) return
  const from = t.kind === 'entity' ? t.id : (t as { name: string }).name
  const r = await ask({ title: `Rename ${from}`, message: 'Every use is rewritten.', confirm: 'Rename', testId: 'rename-dialog', fields: [{ key: 'to', label: 'new name', value: from }] })
  if (!r || r.to === from) return
  const files = filesOf(doc)
  const p = doc.project
  const res = t.kind === 'variable' ? renameVariable(p, files, from, r.to) : t.kind === 'enum' ? renameEnum(p, files, from, r.to)
    : t.kind === 'function' ? renameFunction(p, files, from, r.to) : t.kind === 'command' ? renameCommand(p, files, from, r.to)
      : t.kind === 'rule' ? renameRule(p, files, from, r.to) : t.kind === 'entity' ? renameEntity(p, files, from, r.to)
        : t.kind === 'entityType' ? renameEntityType(p, files, from, r.to) : renameCheckModel(p, files, from, r.to)
  const e = refactor(doc, res, `Rename ${from} → ${r.to}`)
  if (!e.ok) toast.warning(e.message ?? 'Refused', e.report)
  else toast.action(`Renamed ${from} → ${r.to}`, { label: 'Undo', run: () => doc.undo() }, e.report)
}
