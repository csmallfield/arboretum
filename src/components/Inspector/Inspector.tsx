/*
 * components/Inspector/Inspector.tsx — the right panel: shows, read-only,
 * whatever the author is looking at (viewStore.inspector): a node, a
 * scenario, the open conversation (when nothing is selected), or a schema
 * item, entity or rule picked in the project tree. The views are built from
 * small per-member components (members.tsx) that phase 2 turns into editors.
 */

import { useProject } from '@/hooks/useProject'
import { useViewStore } from '@/store/viewStore'
import { NodeInspector } from './NodeInspector'
import { ConversationInspector, EntityInspector, RuleInspector, ScenarioInspector, SchemaInspector } from './OtherInspectors'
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
      case 'conversation': case 'node': case 'scenario': {
        const conv = project.index.conversationByAddress.get(t.address)
        if (!conv) break
        if (t.kind === 'conversation') body = <ConversationInspector conv={conv} project={project} />
        else if (t.kind === 'node') {
          const node = conv.file.nodes.find(n => n.uid === t.uid)
          body = node ? <NodeInspector conv={conv} node={node} /> : <ConversationInspector conv={conv} project={project} />
        } else {
          const s = conv.layout?.scenarios?.find(x => x.uid === t.uid)
          body = s ? <ScenarioInspector conv={conv} scenario={s} /> : <ConversationInspector conv={conv} project={project} />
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
