/*
 * components/Inspector/fieldNav.ts — small helpers the editors share: a
 * node's one-line summary, nodes as picker items, and "go to field" (focus
 * the field of a member path; fields carry data-path).
 */

import type { ConversationFile, Node } from '@/bdf4'
import type { PickItem } from '@/components/Fields/Fields'
import { NODE_META } from '@/components/Node/meta'

export function summary(n: Node): string {
  switch (n.type) {
    case 'line': { const t = n.variants[0]?.text || 'Line'; return t.length > 64 ? `${t.slice(0, 62)}…` : t }
    case 'choice': return `${n.options.length} option${n.options.length === 1 ? '' : 's'}`
    case 'select': return `${n.cases.length} case${n.cases.length === 1 ? '' : 's'}`
    case 'check': return `${n.model} check`
    case 'call': return n.target ? `call ${n.target}` : 'call — choose a target'
    case 'jump': return n.target ? `jump ${n.target}` : 'jump — choose a target'
    case 'do': return `${n.do.length} action${n.do.length === 1 ? '' : 's'}`
    case 'end': return n.result !== undefined ? `end · ${n.result}` : 'end'
  }
}


export function nodeItems(file: ConversationFile): PickItem[] {
  return file.nodes.map(n => ({ key: n.uid, label: `${NODE_META[n.type].label}: ${summary(n)}`, detail: n.uid }))
}


/** Bring a field (by its member path) into view and focus it. */
export function goToField(path: string) {
  const el = document.querySelector<HTMLElement>(`[data-path="${CSS.escape(path)}"]`) ?? [...document.querySelectorAll<HTMLElement>('[data-path]')].filter(e => path.startsWith(e.dataset.path!)).sort((x, y) => y.dataset.path!.length - x.dataset.path!.length)[0]
  if (!el) return
  el.scrollIntoView({ block: 'center' })
  el.querySelector<HTMLElement>('textarea, input, select, button')?.focus()
  el.dataset.flash = ''
  setTimeout(() => { delete el.dataset.flash }, 900)
}

