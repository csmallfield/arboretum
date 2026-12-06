/*
 * components/Inspector/Inspector.tsx — the right panel: whatever the author
 * is looking at (viewStore.inspector). A node, a scenario, a backdrop or note
 * and the open conversation (when nothing is selected) are editors built
 * from the typed field components (components/Fields); a schema item,
 * entity or rule picked in the project tree is shown read-only (their
 * editors are phase 3).
 */

import { useProject } from '@/hooks/useProject'
import { useViewStore } from '@/store/viewStore'
import { BoardInspector } from './BoardInspector'
import { ConversationEditor } from './ConversationEditor'
import { NodeInspector } from './NodeInspector'
import { EntityInspector, RuleInspector, SchemaInspector } from './OtherInspectors'
import { ScenarioEditor } from './ScenarioEditor'
import styles from './Inspector.module.css'

export function Inspector() {
  const project = useProject()
  const target = useViewStore(s => s.inspector)
  const address = useViewStore(s => s.address)
  if (!project) return <aside className={styles.panel} />
  const t = target ?? (address ? { kind: 'conversation' as const, address } : null)
  let body: React.ReactNode = <><p className={styles.empty}>Nothing selected</p><p className={styles.emptyHint}>Open a conversation from the project tree, or select a node.</p></>
  if (t) {
    switch (t.kind) {
      case 'conversation': case 'node': case 'scenario': case 'board': {
        const conv = project.index.conversationByAddress.get(t.address)
        if (!conv) break
        const whole = <ConversationEditor key={conv.address} conv={conv} project={project} />
        if (t.kind === 'conversation') body = whole
        else if (t.kind === 'node') {
          const node = conv.file.nodes.find(n => n.uid === t.uid)
          body = node ? <NodeInspector key={node.uid} conv={conv} node={node} /> : whole
        } else if (t.kind === 'scenario') {
          const s = conv.layout?.scenarios?.find(x => x.uid === t.uid)
          body = s ? <ScenarioEditor key={s.uid} conv={conv} scenario={s} /> : whole
        } else {
          const item = conv.layout?.backdrops?.find(b => b.uid === t.uid) ?? conv.layout?.notes?.find(n => n.uid === t.uid)
          body = item ? <BoardInspector key={item.uid} address={conv.address} item={item} /> : whole
        }
        break
      }
      case 'schema': body = <SchemaInspector project={project} section={t.section} name={t.name} />; break
      case 'entity': body = <EntityInspector project={project} id={t.id} />; break
      case 'rule': body = <RuleInspector project={project} name={t.name} />; break
      case 'file': break
    }
  }
  return <aside className={styles.panel} aria-label="Inspector" data-no-wheel="">{body}</aside>
}
