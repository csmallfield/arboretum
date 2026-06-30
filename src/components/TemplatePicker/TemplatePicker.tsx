import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useProjectStore } from '@/store/projectStore'
import { resolveNodeKinds } from '@/lib/nodeKinds'
import { blankProject } from '@/hooks/useProjectFiles'
import {
  BUILTIN_PRESETS, loadCustomPresets, addCustomPreset, deleteCustomPreset,
  presetSummary, presetToJson, coercePreset, type TemplatePreset,
} from '@/lib/templatePresets'
import { toast } from '@/store/toastStore'
import styles from './TemplatePicker.module.css'

/* The template picker: a small library of named workflow presets. Applying one
 * swaps the node-type palette and adds (never removes) its variable / check /
 * asset types. Custom presets are saved from the current project. */
export function TemplatePicker({ onClose }: { onClose: () => void }) {
  const model = useProjectStore(s => s.model)
  const apply = useProjectStore(s => s.applyTemplatePreset)
  const loadProject = useProjectStore(s => s.loadProject)
  const [customs, setCustoms] = useState<TemplatePreset[]>(() => loadCustomPresets())
  const [mode, setMode] = useState<'apply' | 'new'>('apply')
  const fileRef = useRef<HTMLInputElement>(null)

  // Apply to the current project (additive) or spin up a fresh project seeded
  // from the template — load blank, then apply, so the new project arrives with
  // the template's node types, categories, variable types, modules and resolvers.
  const use = (p: TemplatePreset) => {
    if (mode === 'new') {
      if (!confirm(`Start a new project from "${p.name}"? Your current project will be replaced (it autosaves, but save a bundle first if unsure).`)) return
      loadProject(blankProject())
      apply(p)
      toast.success(`New project from "${p.name}"`)
    } else {
      apply(p)
    }
    onClose()
  }

  const exportPreset = (p: TemplatePreset) => {
    const blob = new Blob([presetToJson(p)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${p.id}.template.bdf.json`
    a.click()
    URL.revokeObjectURL(url)
  }

  const onImportFile = async (file: File | undefined) => {
    if (!file) return
    try {
      const preset = coercePreset(JSON.parse(await file.text()))
      if (!preset) { toast.error('Not a valid template file'); return }
      setCustoms(addCustomPreset(preset))
      toast.success(`Imported template: ${preset.name}`)
    } catch {
      toast.error('Could not read that file')
    }
  }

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
      asset_types: structuredClone(model.template.asset_types ?? {}),
      modules: [...model.contentOrder],
      ...(Object.keys(model.resolution_models).length
        ? { resolutions: Object.fromEntries(Object.values(model.resolution_models).map(r =>
            [r.name, { roll_fn: r.roll_fn, label: r.label, auto_success: r.auto_success, auto_fail: r.auto_fail }])) }
        : {}),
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
        <button className={styles.apply} onClick={() => use(p)}>{mode === 'new' ? 'Create' : 'Apply'}</button>
        <button className={styles.ghost} onClick={() => exportPreset(p)}>Export</button>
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
          <div className={styles.modeRow}>
            <button className={`${styles.modeBtn} ${mode === 'apply' ? styles.modeActive : ''}`} onClick={() => setMode('apply')}>Apply to current</button>
            <button className={`${styles.modeBtn} ${mode === 'new' ? styles.modeActive : ''}`} onClick={() => setMode('new')}>Create new project</button>
          </div>
          <p className={styles.note}>
            {mode === 'new'
              ? 'Creates a fresh project seeded from the template — its node types, categories (with field schemas), variable types, modules, and resolvers. Replaces the current project.'
              : 'Applies to the current project: swaps the node-type palette and adds the template\u2019s variable, check, asset, module, and resolver definitions. It never removes anything, so existing work stays intact.'}
          </p>
          <div className={styles.grid}>
            {BUILTIN_PRESETS.map(card)}
            {customs.map(card)}
          </div>
        </div>
        <div className={styles.footer}>
          <input ref={fileRef} type="file" accept="application/json,.json" style={{ display: 'none' }}
            onChange={e => { onImportFile(e.target.files?.[0]); e.target.value = '' }} />
          <button className={styles.ghost} onClick={() => fileRef.current?.click()}>Import template…</button>
          <button className={styles.saveCurrent} onClick={saveCurrent} disabled={!model}>Save current as template…</button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
