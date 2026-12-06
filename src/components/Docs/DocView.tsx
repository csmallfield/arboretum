/*
 * components/Docs/DocView.tsx — the centre's tab strip (the conversation
 * canvas plus every open document) and the document shown when one is
 * active. One consistent pattern for every editor that is not a graph.
 */

import { useConversation } from '@/hooks/useProject'
import { DOC_TITLES, useViewStore, type DocKind } from '@/store/viewStore'
import { CallablesDoc } from './CallablesDoc'
import { CheckModelsDoc } from './CheckModelsDoc'
import { EntitiesDoc } from './EntitiesDoc'
import { EnumsDoc } from './EnumsDoc'
import { LineSheet } from './LineSheet'
import { RulesDoc } from './RulesDoc'
import { SettingsDoc } from './SettingsDoc'
import { TagsDoc } from './TagsDoc'
import { TypesDoc } from './TypesDoc'
import { VariablesDoc } from './VariablesDoc'
import styles from './Docs.module.css'

export function DocTabs() {
  const docs = useViewStore(s => s.docs)
  const center = useViewStore(s => s.center)
  const address = useViewStore(s => s.address)
  const conv = useConversation(address)
  if (!docs.length) return null
  return (
    <div className={styles.tabs} role="tablist" aria-label="Open documents">
      <button role="tab" aria-selected={center === null} className={`${styles.tab} ${center === null ? styles.tabActive : ''}`} onClick={() => useViewStore.getState().showCanvas()} data-testid="tab-canvas">
        ◆ {conv?.file.title ?? address ?? 'Canvas'}
      </button>
      {docs.map(k => (
        <span key={k} role="tab" aria-selected={center === k} className={`${styles.tab} ${center === k ? styles.tabActive : ''}`}>
          <button onClick={() => useViewStore.getState().openDoc(k)} data-testid={`tab-${k}`}>{DOC_TITLES[k]}</button>
          <button className={styles.tabClose} onClick={() => useViewStore.getState().closeDoc(k)} aria-label={`Close ${DOC_TITLES[k]}`}>×</button>
        </span>
      ))}
    </div>
  )
}

export function DocView({ kind }: { kind: DocKind }) {
  switch (kind) {
    case 'variables': return <VariablesDoc />
    case 'enums': return <EnumsDoc />
    case 'functions': return <CallablesDoc key="f" kind="functions" />
    case 'commands': return <CallablesDoc key="c" kind="commands" />
    case 'checkModels': return <CheckModelsDoc />
    case 'tags': return <TagsDoc />
    case 'types': return <TypesDoc />
    case 'entities': return <EntitiesDoc />
    case 'rules': return <RulesDoc />
    case 'project': return <SettingsDoc />
    case 'lines': return <LineSheet />
  }
}
