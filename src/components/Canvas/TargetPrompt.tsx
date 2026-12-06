/*
 * components/Canvas/TargetPrompt.tsx — a new Call or Jump asks for its
 * target first: a searchable list of conversations (and, for a Jump, the
 * nodes of this conversation as #uid). Nothing is written until one is
 * picked; Escape or a click away cancels (store/editActions createWithTarget).
 * Targets the new node could not call or jump to cleanly are dimmed, with
 * the reason (bdf4/choices.ts).
 */

import { linesOf, retargetNode, type Node } from '@/bdf4'
import { nodeProblems } from '@/components/Inspector/choiceChecks'
import { Picker, type PickItem } from '@/components/Fields/Fields'
import { useProject } from '@/hooks/useProject'
import { createWithTarget } from '@/store/editActions'
import { useViewStore } from '@/store/viewStore'
import styles from './Canvas.module.css'

export function TargetPrompt() {
  const pending = useViewStore(s => s.pendingTarget)
  const address = useViewStore(s => s.address)
  const project = useProject()
  if (!pending || !project || !address) return null
  const items: PickItem[] = project.conversations
    .filter(c => (pending.type === 'call' || c.address !== address) && (c.file.kind ?? 'scene') !== 'bark')
    .map(c => ({ key: c.address, label: c.address, detail: `${c.file.kind ?? 'scene'}${c.file.title ? ` · ${c.file.title}` : ''}` }))
  if (pending.type === 'jump') {
    const conv = project.index.conversationByAddress.get(address)
    const text = new Map<string, string>()
    if (conv) for (const { line, node } of linesOf(conv.file)) if (!text.has(node.uid)) text.set(node.uid, line.text)
    for (const n of conv?.file.nodes ?? []) items.push({ key: `#${n.uid}`, label: `#${n.uid}`, detail: `${n.type} in this conversation${text.get(n.uid) ? ` · ${text.get(n.uid)}` : ''}` })
  }
  return (
    <div className={styles.targetPrompt} role="dialog" aria-label={`Choose the ${pending.type}'s target`} data-testid="target-prompt">
      <span className={styles.targetPromptLabel}>{pending.type === 'call' ? 'Call which conversation?' : 'Jump where?'}</span>
      <Picker items={items} onPick={i => createWithTarget(i.key)} placeholder="choose a target" open testId="new-target"
        problems={keys => { const tmpl = { uid: 'n_newtarget0', type: pending.type, target: '' } as Node; return nodeProblems(project, address, tmpl, 'target', k => retargetNode(project, tmpl, k))(keys.filter(k => !k.startsWith('#'))) }}
        onClose={() => { if (useViewStore.getState().pendingTarget) useViewStore.getState().setPendingTarget(null) }} label="target" />
    </div>
  )
}
