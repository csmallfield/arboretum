import { useState } from 'react'
import { useProjectStore, assetDisplayName } from '@/store/projectStore'
import { Tooltip } from '@/components/Tooltip/Tooltip'
import { useGraphStore } from '@/store/graphStore'
import { useSelectionStore } from '@/store/selectionStore'
import { key } from '@/types/model'
import type { Key } from '@/types/model'
import type { AssetTypeDef } from '@/types/bdf'
import styles from './LeftPanel.module.css'

/*
 * LeftPanel — the Library + Graphs navigator (design §7). The Library is a
 * tree/inspector, NOT canvas nodes: assets (speakers, items, locations) are
 * reference targets, so they live here and are pointed at from entries. Graphs
 * lists conversations; selecting one opens it on the canvas (one graph = one
 * conversation, §6).
 */

export function LeftPanel() {
  const model = useProjectStore(s => s.model)
  const createConversation = useProjectStore(s => s.createConversation)
  const createAsset = useProjectStore(s => s.createAsset)
  const activeConversation = useGraphStore(s => s.activeConversation)
  const setActiveConversation = useGraphStore(s => s.setActiveConversation)
  const setInspectorTarget = useGraphStore(s => s.setInspectorTarget)
  const inspectorTarget = useGraphStore(s => s.inspectorTarget)

  const [newConvOpen, setNewConvOpen] = useState(false)
  const [newConvTitle, setNewConvTitle] = useState('')

  if (!model) return <aside className={styles.panel}><div className={styles.empty}>No project loaded</div></aside>

  const conversations = Object.values(model.conversations).sort((a, b) => (a.title ?? '').localeCompare(b.title ?? ''))
  const assetTypes = (model.template.asset_types ?? {}) as Record<string, AssetTypeDef>
  const assetsByType = new Map<string, typeof model.assets[Key][]>()
  for (const a of Object.values(model.assets)) {
    if (!assetsByType.has(a.type)) assetsByType.set(a.type, [])
    assetsByType.get(a.type)!.push(a)
  }
  const knownTypes = new Set([...Object.keys(assetTypes), ...assetsByType.keys()])

  const firstContentModule = model.contentOrder[0]
  const firstLibraryModule = model.libraryOrder[0]

  const assetName = (a: typeof model.assets[Key]) => assetDisplayName(a)

  return (
    <aside className={styles.panel}>
      <section className={styles.section}>
        <header className={styles.sectionHead}>
          <Tooltip text="Conversations in this project. Each graph is exactly one conversation; cross-conversation links appear as portals." placement="bottom">
            <span className={styles.sectionTitle}>Graphs</span>
          </Tooltip>
          <button className={styles.addBtn} title="New conversation"
            disabled={!firstContentModule}
            onClick={() => setNewConvOpen(v => !v)}>+</button>
        </header>
        {newConvOpen && (
          <div className={styles.newRow}>
            <input className={styles.newInput} placeholder="Conversation title" value={newConvTitle}
              autoFocus
              onChange={e => setNewConvTitle(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter' && firstContentModule) {
                  const ck = createConversation(firstContentModule, newConvTitle || 'Untitled')
                  setNewConvTitle(''); setNewConvOpen(false)
                  if (ck) setActiveConversation(ck)
                } else if (e.key === 'Escape') { setNewConvOpen(false); setNewConvTitle('') }
              }} />
          </div>
        )}
        <ul className={styles.list}>
          {conversations.map(c => {
            const ck = key(c.module, c.id)
            return (
              <li key={ck}
                className={`${styles.item} ${activeConversation === ck ? styles.itemActive : ''}`}
                onClick={() => setActiveConversation(ck)}>
                <span className={styles.itemGlyph}>◇</span>
                <span className={styles.itemLabel}>{c.title ?? `Conversation ${c.id}`}</span>
                <span className={styles.itemMeta}>{c.module}</span>
              </li>
            )
          })}
          {conversations.length === 0 && <li className={styles.muted}>No conversations</li>}
        </ul>
      </section>

      <section className={styles.section}>
        <header className={styles.sectionHead}>
          <Tooltip text="Reusable assets — characters, items, locations — referenced by nodes (e.g. a line\u2019s speaker). Assets are references, not graph nodes." placement="bottom">
            <span className={styles.sectionTitle}>Library</span>
          </Tooltip>
        </header>
        {[...knownTypes].sort().map(type => {
          const items = (assetsByType.get(type) ?? []).sort((a, b) => a.id - b.id)
          return (
            <div key={type} className={styles.group}>
              <div className={styles.groupHead}>
                <Tooltip text={`Assets of type \u201c${assetTypes[type]?.label ?? type}\u201d. Use + to add one; nodes reference these (e.g. as a speaker).`} placement="right">
                  <span className={styles.groupTitle}>{assetTypes[type]?.label ?? type}</span>
                </Tooltip>
                <button className={styles.addBtnSm} title={`New ${type}`}
                  disabled={!firstLibraryModule}
                  onClick={() => {
                    if (!firstLibraryModule) return
                    const ak = createAsset(firstLibraryModule, type)
                    if (ak) { useSelectionStore.getState().select(ak); setInspectorTarget({ kind: 'asset', key: ak }) }
                  }}>+</button>
              </div>
              <ul className={styles.list}>
                {items.map(a => {
                  const ak = key(a.module, a.id)
                  const active = inspectorTarget?.kind === 'asset' && inspectorTarget.key === ak
                  return (
                    <li key={ak} className={`${styles.item} ${active ? styles.itemActive : ''}`}
                      onClick={() => { useSelectionStore.getState().select(ak); setInspectorTarget({ kind: 'asset', key: ak }) }}>
                      <span className={styles.itemGlyph}>•</span>
                      <span className={styles.itemLabel}>{assetName(a)}</span>
                      {a.external_id && <span className={styles.itemMeta}>{a.external_id}</span>}
                    </li>
                  )
                })}
                {items.length === 0 && <li className={styles.muted}>—</li>}
              </ul>
            </div>
          )
        })}
        {knownTypes.size === 0 && <div className={styles.muted}>No asset types declared</div>}
      </section>
    </aside>
  )
}
