import { useState } from 'react'
import { createPortal } from 'react-dom'
import { useProjectStore } from '@/store/projectStore'
import { resolveNodeKinds } from '@/lib/nodeKinds'
import {
  BUILTIN_PRESETS, loadCustomPresets, addCustomPreset, deleteCustomPreset,
  presetSummary, type TemplatePreset,
} from '@/lib/templatePresets'
import { toast } from '@/store/toastStore'
import styles from './TemplatePicker.module.css'

/* The template picker: a small library of named workflow presets. Applying one
 * swaps the node-type palette and adds (never removes) its variable / check /
 * asset types. Custom presets are saved from the current project. */
export function TemplatePicker({ onClose }: { onClose: () => void }) {
  const model = useProjectStore(s => s.model)
  const apply = useProjectStore(s => s.applyTemplatePreset)
  const [customs, setCustoms] = useState<TemplatePreset[]>(() => loadCustomPresets())

  const saveCurrent = () => {
    if (!model) return
    const name = window.prompt('Name this template')?.trim()
    if (!name) return
    const preset: TemplatePreset = {
      id: `custom_${Date.now()}`,
      name,
      description: 'Saved from this project.',
      node_kinds: resolveNodeKinds(model),
      variable_types: { ...model.template.variable_types },
      ...(model.template.check_presets ? { check_presets: { ...model.template.check_presets } } : {}),
      asset_types: Object.keys(model.template.asset_types ?? {}),
    }
    setCustoms(addCustomPreset(preset))
    toast.success(`Saved template: ${name}`)
  }

  const card = (p: TemplatePreset) => (
    <div key={p.id} className={styles.card}>
      <div className={styles.cardHead}>
        <span className={styles.name}>{p.name}</span>
        {p.builtin && <span className={styles.badge}>built-in</span>}
      </div>
      <div className={styles.desc}>{p.description}</div>
      <div className={styles.summary}>{presetSummary(p)}</div>
      <div className={styles.cardActions}>
        <button className={styles.apply} onClick={() => { apply(p); onClose() }}>Apply</button>
        {!p.builtin && <button className={styles.del} onClick={() => setCustoms(deleteCustomPreset(p.id))}>Delete</button>}
      </div>
    </div>
  )

  return createPortal(
    <div className={styles.backdrop} onClick={onClose}>
      <div className={styles.dialog} onClick={e => e.stopPropagation()} role="dialog" aria-label="Templates">
        <div className={styles.header}>
          <span className={styles.title}>Templates</span>
          <button className={styles.close} onClick={onClose} aria-label="Close">×</button>
        </div>
        <div className={styles.body}>
          <p className={styles.note}>
            Applying a template swaps the node-type palette and adds its variable, check, and asset types.
            It never removes types, so your existing variables and assets stay intact.
          </p>
          <div className={styles.grid}>
            {BUILTIN_PRESETS.map(card)}
            {customs.map(card)}
          </div>
        </div>
        <div className={styles.footer}>
          <button className={styles.saveCurrent} onClick={saveCurrent} disabled={!model}>Save current as template…</button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
