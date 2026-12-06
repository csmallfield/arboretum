/*
 * components/ProjectTree/ProjectTree.tsx — the left panel: the whole
 * project, browsable and filterable.
 *
 *   Dialogue   conversations as a folder tree (from their addresses), each
 *              with its kind's glyph and a dot when it has problems; a click
 *              opens it on the canvas
 *   Entities   grouped by type
 *   Schema     variables (grouped by dotted prefix, with type and owner),
 *              entity types, enums, functions, commands, check models, tags
 *   Rules
 *
 * Every item other than a conversation opens read-only in the inspector,
 * with where it is used. The filter matches names, titles and addresses.
 * Items are buttons, so the tree is reachable with Tab.
 */

import { useMemo, useState } from 'react'
import type { LoadedConversation, Project } from '@/bdf4'
import { KIND_META } from '@/components/Node/meta'
import { worst } from '@/editor/graph/diagnosticIndex'
import { useDiagnosticIndex, useProject } from '@/hooks/useProject'
import { useViewStore, type InspectorTarget } from '@/store/viewStore'
import styles from './ProjectTree.module.css'

type SectionId = 'dialogue' | 'entities' | 'schema' | 'rules'

export function ProjectTree() {
  const project = useProject()
  const [filter, setFilter] = useState('')
  const [closed, setClosed] = useState<Set<string>>(() => new Set())
  const toggle = (id: string) => setClosed(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const q = filter.trim().toLowerCase()
  if (!project) return <aside className={styles.panel} />
  const open = (id: string) => q !== '' || !closed.has(id)
  const section = (id: SectionId, title: string, count: number, tint: string, body: React.ReactNode) => (
    <section className={styles.section} style={{ '--lp-tint': `var(--swatch-${tint})` } as React.CSSProperties}>
      <button className={styles.sectionHead} onClick={() => toggle(id)} aria-expanded={open(id)}>
        <span className={styles.caret}>{open(id) ? '▾' : '▸'}</span>
        <span className={styles.sectionTitle}>{title}</span>
        <span className={styles.count}>{count}</span>
      </button>
      {open(id) && body}
    </section>
  )
  return (
    <aside className={styles.panel} aria-label="Project">
      <div className={styles.filterRow}>
        <input className={styles.filter} placeholder="Filter…" value={filter} onChange={e => setFilter(e.target.value)} aria-label="Filter the project tree" spellCheck={false} />
      </div>
      <div className={styles.scroll}>
        {section('dialogue', 'Dialogue', project.conversations.length, 'sky', <DialogueTree project={project} q={q} open={open} toggle={toggle} />)}
        {section('entities', 'Entities', project.entities.entries.size, 'amber', <Entities project={project} q={q} open={open} toggle={toggle} />)}
        {section('schema', 'Schema', project.schema.variables.size, 'violet', <Schema project={project} q={q} open={open} toggle={toggle} />)}
        {section('rules', 'Rules', project.schema.rules.size, 'sage', <Items q={q} items={[...project.schema.rules.keys()].sort().map(n => ({ id: n, label: n, meta: project.schema.rules.get(n)!.decl.returns, target: { kind: 'rule', name: n } as InspectorTarget, glyph: 'ƒ' }))} />)}
      </div>
    </aside>
  )
}

interface TreeProps { project: Project; q: string; open: (id: string) => boolean; toggle: (id: string) => void }

interface Folder { name: string; path: string; folders: Map<string, Folder>; convs: LoadedConversation[] }

function DialogueTree({ project, q, open, toggle }: TreeProps) {
  const address = useViewStore(s => s.address)
  const diag = useDiagnosticIndex()
  const root = useMemo(() => {
    const r: Folder = { name: '', path: '', folders: new Map(), convs: [] }
    for (const c of project.conversations) {
      const parts = c.address.split('/')
      let f = r
      for (const p of parts.slice(0, -1)) {
        let next = f.folders.get(p)
        if (!next) { next = { name: p, path: f.path ? `${f.path}/${p}` : p, folders: new Map(), convs: [] }; f.folders.set(p, next) }
        f = next
      }
      f.convs.push(c)
    }
    return r
  }, [project.conversations])
  const matches = (c: LoadedConversation) => !q || c.address.toLowerCase().includes(q) || (c.file.title ?? '').toLowerCase().includes(q)
  const has = (f: Folder): boolean => f.convs.some(matches) || [...f.folders.values()].some(has)
  const render = (f: Folder, depth: number): React.ReactNode => (
    <>
      {[...f.folders.values()].sort((a, b) => (a.name < b.name ? -1 : 1)).filter(has).map(sub => (
        <div key={sub.path}>
          <button className={styles.folder} style={{ paddingLeft: 12 + depth * 12 }} onClick={() => toggle(`dir:${sub.path}`)} aria-expanded={open(`dir:${sub.path}`)}>
            <span className={styles.caret}>{open(`dir:${sub.path}`) ? '▾' : '▸'}</span>{sub.name}
          </button>
          {open(`dir:${sub.path}`) && render(sub, depth + 1)}
        </div>
      ))}
      {f.convs.filter(matches).map(c => {
        const kind = KIND_META[c.file.kind ?? 'scene']
        const sev = worst(diag?.index.byConversation.get(c.address)?.filter(d => d.severity !== 'info'))
        return (
          <button key={c.address} className={`${styles.item} ${address === c.address ? styles.itemActive : ''}`} style={{ paddingLeft: 12 + depth * 12 }}
            onClick={() => useViewStore.getState().open(c.address)} title={`${c.address}${c.file.title ? ` — ${c.file.title}` : ''} (${kind.label})`} data-conversation={c.address}>
            <span className={styles.glyph} data-swatch={kind.swatch} title={kind.label}>{kind.glyph}</span>
            <span className={styles.label}>{c.address.split('/').pop()}</span>
            {sev && <span className={styles.dot} data-severity={sev} />}
          </button>
        )
      })}
    </>
  )
  return <div className={styles.list}>{render(root, 0)}</div>
}

function Entities({ project, q, open, toggle }: TreeProps) {
  const byType = new Map<string, string[]>()
  for (const [id, e] of project.entities.entries) byType.set(e.decl.type, [...(byType.get(e.decl.type) ?? []), id])
  return (
    <div className={styles.list}>
      {[...byType.keys()].sort().map(type => {
        const ids = byType.get(type)!.sort().filter(id => !q || id.includes(q) || String(project.entities.entries.get(id)!.decl.fields?.name ?? '').toLowerCase().includes(q))
        if (!ids.length) return null
        return (
          <div key={type}>
            <button className={styles.folder} onClick={() => toggle(`type:${type}`)} aria-expanded={open(`type:${type}`)}><span className={styles.caret}>{open(`type:${type}`) ? '▾' : '▸'}</span>{type} <span className={styles.count}>{ids.length}</span></button>
            {open(`type:${type}`) && <Items q="" depth={1} items={ids.map(id => {
              const e = project.entities.entries.get(id)!.decl
              return { id, label: typeof e.fields?.name === 'string' ? e.fields.name : id, meta: e.player ? `${id} · pc` : id, target: { kind: 'entity', id } as InspectorTarget, glyph: '●' }
            })} />}
          </div>
        )
      })}
    </div>
  )
}

function Schema({ project, q, open, toggle }: TreeProps) {
  const s = project.schema
  const groups = new Map<string, string[]>()
  for (const name of [...s.variables.keys()].sort()) {
    const head = name.includes('.') ? name.slice(0, name.indexOf('.')) : '(top level)'
    groups.set(head, [...(groups.get(head) ?? []), name])
  }
  const sub = (id: string, title: string, count: number, body: React.ReactNode) => count === 0 ? null : (
    <div key={id}>
      <button className={styles.folder} onClick={() => toggle(id)} aria-expanded={open(id)}><span className={styles.caret}>{open(id) ? '▾' : '▸'}</span>{title} <span className={styles.count}>{count}</span></button>
      {open(id) && body}
    </div>
  )
  const list = (section: 'enums' | 'functions' | 'commands' | 'checkModels' | 'tags' | 'types', glyph: string, meta: (name: string) => string) =>
    <Items q={q} depth={1} items={[...s[section].keys()].sort().map(n => ({ id: n, label: n, meta: meta(n), target: { kind: 'schema', section, name: n } as InspectorTarget, glyph }))} />
  return (
    <div className={styles.list}>
      {sub('schema:variables', 'Variables', s.variables.size, (
        <div>
          {[...groups.keys()].map(head => {
            const names = groups.get(head)!.filter(n => !q || n.toLowerCase().includes(q))
            if (!names.length) return null
            return sub(`var:${head}`, head, names.length, <Items q="" depth={2} items={names.map(n => {
              const d = s.variables.get(n)!.decl
              return { id: n, label: n, meta: `${d.type}${d.owner === 'game' ? ' · game' : d.scope === 'run' ? ' · run' : ''}`, target: { kind: 'schema', section: 'variables', name: n } as InspectorTarget, glyph: d.owner === 'game' ? '◇' : '◆' }
            })} />)
          })}
        </div>
      ))}
      {sub('schema:types', 'Entity types', s.types.size, list('types', '▣', n => `${Object.keys(s.types.get(n)!.decl.variables ?? {}).length} vars`))}
      {sub('schema:enums', 'Enums', s.enums.size, list('enums', '≡', n => `${s.enums.get(n)!.decl.members.length}${s.enums.get(n)!.decl.ordered ? ' · ordered' : ''}`))}
      {sub('schema:functions', 'Functions', s.functions.size, list('functions', 'ƒ', n => s.functions.get(n)!.decl.returns))}
      {sub('schema:commands', 'Commands', s.commands.size, list('commands', '!', n => (s.commands.get(n)!.decl.blocking ? 'blocking' : '')))}
      {sub('schema:checkModels', 'Check models', s.checkModels.size, list('checkModels', '⚄', n => s.checkModels.get(n)!.decl.outcomes.join('/')))}
      {sub('schema:tags', 'Tags', s.tags.size, list('tags', '#', n => `${s.tags.get(n)!.decl.length}`))}
    </div>
  )
}

interface Item { id: string; label: string; meta?: string; target: InspectorTarget; glyph: string }

function Items({ items, q, depth = 0 }: { items: Item[]; q: string; depth?: number }) {
  const inspector = useViewStore(s => s.inspector)
  const active = (t: InspectorTarget) => JSON.stringify(t) === JSON.stringify(inspector)
  const shown = items.filter(i => !q || i.label.toLowerCase().includes(q) || i.id.toLowerCase().includes(q))
  if (!shown.length) return <div className={styles.muted} style={{ paddingLeft: 12 + depth * 12 }}>none</div>
  return (
    <>
      {shown.map(i => (
        <button key={i.id} className={`${styles.item} ${active(i.target) ? styles.itemActive : ''}`} style={{ paddingLeft: 12 + depth * 12 }}
          onClick={() => useViewStore.getState().inspect(i.target)} title={i.id}>
          <span className={styles.glyph}>{i.glyph}</span>
          <span className={styles.label}>{i.label}</span>
          {i.meta && <span className={styles.meta}>{i.meta}</span>}
        </button>
      ))}
    </>
  )
}
