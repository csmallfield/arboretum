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
 * Every item other than a conversation opens its editor as a document in
 * the centre (a section header's ⧉ opens the section). The filter matches
 * names, titles and addresses. Items are buttons, so the tree is reachable
 * with Tab, and ↑/↓ move between them, ←/→ fold and unfold.
 *
 * Conversations are managed here: "+" in the Dialogue section, and the
 * context menu of a conversation (open, move/rename, duplicate, delete, new
 * conversation beside it) or of a folder (new conversation, new folder —
 * folders exist through the conversations in them).
 */

import { memo, useCallback, useMemo, useRef, useState } from 'react'
import type { ConversationKind, LoadedConversation, Project } from '@/bdf4'
import { ContextMenu, type ContextMenuItem } from '@/components/ContextMenu/ContextMenu'
import { KIND_META } from '@/components/Node/meta'
import { worst } from '@/editor/graph/diagnosticIndex'
import { useDiagnosticIndex, useDoc, useProject } from '@/hooks/useProject'
import { edits } from '@/store/editActions'
import { ask, confirmDialog } from '@/store/dialogStore'
import { canRename, renameDialog, showUsages, type NameTarget } from '@/store/usageActions'
import { useProjectStore } from '@/store/projectStore'
import { toast } from '@/store/toastStore'
import { useViewStore, type DocKind, type InspectorTarget } from '@/store/viewStore'
import { ConversationDialog, type DialogMode } from './ConversationDialog'
import styles from './ProjectTree.module.css'

type SectionId = 'dialogue' | 'entities' | 'schema' | 'rules'

export function ProjectTree() {
  const project = useProject()
  const [filter, setFilter] = useState('')
  const [closed, setClosed] = useState<Set<string>>(() => new Set())
  const [dialog, setDialog] = useState<DialogMode | null>(null)
  const toggle = (id: string) => setClosed(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const q = filter.trim().toLowerCase()
  if (!project) return <aside className={styles.panel} />
  const open = (id: string) => q !== '' || !closed.has(id)
  const section = (id: SectionId, title: string, count: number, tint: string, body: React.ReactNode, add?: () => void, docKind?: DocKind) => (
    <section className={styles.section} style={{ '--lp-tint': `var(--swatch-${tint})` } as React.CSSProperties}>
      <div className={styles.sectionHeadRow}>
        <button className={styles.sectionHead} onClick={() => toggle(id)} aria-expanded={open(id)}>
          <span className={styles.caret}>{open(id) ? '▾' : '▸'}</span>
          <span className={styles.sectionTitle}>{title}</span>
          <span className={styles.count}>{count}</span>
        </button>
        {docKind && <button className={styles.addConv} onClick={() => useViewStore.getState().openDoc(docKind)} title={`Open ${title}`} aria-label={`Open ${title}`} data-testid={`open-doc-${docKind}`}>⧉</button>}
        {add && <button className={styles.addConv} onClick={add} title="New conversation" aria-label="New conversation" data-testid="new-conversation">+</button>}
      </div>
      {open(id) && body}
    </section>
  )
  return (
    <aside className={styles.panel} aria-label="Project">
      <div className={styles.filterRow}>
        <input className={styles.filter} placeholder="Filter…" value={filter} onChange={e => setFilter(e.target.value)} aria-label="Filter the project tree" spellCheck={false} />
      </div>
      <div className={styles.scroll} onKeyDown={e => {
        // ↑/↓ move between items, → opens a folder, ← closes it
        const buttons = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('button')]
        const i = buttons.indexOf(document.activeElement as HTMLButtonElement)
        if (i < 0) return
        const b = buttons[i]
        if (e.key.startsWith('Arrow')) e.stopPropagation()
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); buttons[Math.max(0, Math.min(buttons.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus() }
        else if ((e.key === 'ArrowRight' && b.getAttribute('aria-expanded') === 'false') || (e.key === 'ArrowLeft' && b.getAttribute('aria-expanded') === 'true')) { e.preventDefault(); b.click() }
      }}>
        {section('dialogue', 'Dialogue', project.conversations.length, 'sky', <DialogueTree project={project} q={q} open={open} toggle={toggle} onDialog={setDialog} openKey={`${q}\u0000${[...closed].sort().join(',')}`} />, () => setDialog({ kind: 'new', folder: useViewStore.getState().address?.split('/').slice(0, -1).join('/') ?? '' }))}
        {section('entities', 'Entities', project.entities.entries.size, 'amber', <Entities project={project} q={q} open={open} toggle={toggle} />, undefined, 'entities')}
        {section('schema', 'Schema', project.schema.variables.size, 'violet', <Schema project={project} q={q} open={open} toggle={toggle} />, undefined, 'variables')}
        {section('rules', 'Rules', project.schema.rules.size, 'sage', <Items q={q} items={[...project.schema.rules.keys()].sort().map(n => ({ id: n, label: n, meta: project.schema.rules.get(n)!.decl.returns, target: { kind: 'rule', name: n } as InspectorTarget, glyph: 'ƒ' }))} />, undefined, 'rules')}
        <button className={styles.folder} style={{ paddingLeft: 12, marginTop: 8 }} onClick={() => useViewStore.getState().openDoc('lines')} data-testid="open-line-sheet">☰ Line sheet</button>
        <button className={styles.folder} style={{ paddingLeft: 12 }} onClick={() => useViewStore.getState().openDoc('project')} data-testid="open-project-settings">⚙ Project settings</button>
      </div>
      {dialog && <ConversationDialog mode={dialog} onClose={() => setDialog(null)} />}
    </aside>
  )
}

interface TreeProps { project: Project; q: string; open: (id: string) => boolean; toggle: (id: string) => void }

interface Folder { name: string; path: string; folders: Map<string, Folder>; convs: LoadedConversation[] }

function DialogueTree({ project, q, open, toggle, onDialog, openKey }: TreeProps & { onDialog: (m: DialogMode) => void; openKey: string }) {
  const address = useViewStore(s => s.address)
  const diag = useDiagnosticIndex()
  const doc = useDoc()
  const [menu, setMenu] = useState<{ x: number; y: number; items: ContextMenuItem[] } | null>(null)
  const convMenu = (c: LoadedConversation): ContextMenuItem[] => {
    const folder = c.address.split('/').slice(0, -1).join('/')
    return [
      { label: 'Open', onClick: () => useViewStore.getState().open(c.address) },
      { label: 'Find usages', onClick: () => showUsages({ kind: 'conversation', address: c.address }) },
      { label: 'Move or rename…', divider: true, onClick: () => onDialog({ kind: 'move', address: c.address }) },
      { label: 'Duplicate…', onClick: () => onDialog({ kind: 'duplicate', address: c.address }) },
      { label: 'New conversation here…', onClick: () => onDialog({ kind: 'new', folder }) },
      { label: 'Delete', danger: true, divider: true, onClick: () => {
        if (!doc) return
        const r = edits.removeConversation(doc, c.address)
        if (!r.ok) {
          if (r.report?.length) void confirmDialog({ title: `Delete ${c.address}?`, message: 'It is referenced; deleting it leaves these references dangling.', details: r.report, confirm: 'Delete anyway', danger: true }).then(yes => {
            if (!yes) return
            const f = edits.removeConversation(doc, c.address, true)
            if (f.ok) toast.action(`Deleted ${c.address}`, { label: 'Undo', run: () => doc.undo() }, f.report)
          })
          return
        }
        toast.action(`Deleted ${c.address}`, { label: 'Undo', run: () => doc.undo() })
      } },
    ]
  }
  const folderMenu = (path: string): ContextMenuItem[] => [
    { label: 'New conversation here…', onClick: () => onDialog({ kind: 'new', folder: path }) },
    { label: 'New folder…', onClick: () => { void ask({ title: 'New folder', message: 'A folder exists once a conversation is in it: name the folder, then the first conversation.', confirm: 'Continue', fields: [{ key: 'name', label: 'folder name', validate: v => (/^[A-Za-z0-9_][A-Za-z0-9_-]*$/.test(v) ? null : 'letters, digits, _ and -') }] }).then(r => { if (r) onDialog({ kind: 'new', folder: `${path}/${r.name}` }) }) } },
  ]
  // one stable callback for every row: a row re-renders only when its own props change (2,000 conversations)
  const menuRef = useRef(convMenu)
  menuRef.current = convMenu
  const onConvMenu = useCallback((address: string, x: number, y: number) => {
    const c = useProjectStore.getState().doc?.project.index.conversationByAddress.get(address)
    if (c) setMenu({ x, y, items: menuRef.current(c) })
  }, [])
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
          <button className={styles.folder} style={{ paddingLeft: 12 + depth * 12 }} onClick={() => toggle(`dir:${sub.path}`)} aria-expanded={open(`dir:${sub.path}`)}
            onContextMenu={e => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, items: folderMenu(sub.path) }) }} data-folder={sub.path}>
            <span className={styles.caret}>{open(`dir:${sub.path}`) ? '▾' : '▸'}</span>{sub.name}
          </button>
          {open(`dir:${sub.path}`) && render(sub, depth + 1)}
        </div>
      ))}
      {f.convs.filter(matches).map(c => (
        <ConvItem key={c.address} address={c.address} title={c.file.title} kind={c.file.kind ?? 'scene'} depth={depth} active={address === c.address}
          sev={worst(diag?.index.byConversation.get(c.address)?.filter(d => d.severity !== 'info'))} onMenu={onConvMenu} />
      ))}
    </>
  )
  // the rows rendered again only when what they show changed — not on every edit of a 2,000-conversation project
  const sevKey = [...(diag?.index.byConversation ?? [])].map(([a, ds]) => `${a}:${worst(ds.filter(d => d.severity !== 'info'))}`).join('|')
  const labelKey = project.conversations.map(c => `${c.file.kind ?? ''}${c.file.title ?? ''}`).join('|')
  const renderRef = useRef(render)
  renderRef.current = render
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the keys stand for what the rows read (open folders, filter, problems, labels)
  const rows = useMemo(() => renderRef.current(root, 0), [root, openKey, address, sevKey, labelKey])
  return (
    <div className={styles.list}>
      {rows}
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
    </div>
  )
}

/** One conversation in the tree; memoized, so a change elsewhere in the project does not re-render it. */
const ConvItem = memo(function ConvItem({ address, title, kind, depth, active, sev, onMenu }: {
  address: string; title: string | undefined; kind: ConversationKind; depth: number; active: boolean; sev: 'error' | 'warning' | 'info' | null
  onMenu: (address: string, x: number, y: number) => void
}) {
  const meta = KIND_META[kind]
  return (
    <button className={`${styles.item} ${active ? styles.itemActive : ''}`} style={{ paddingLeft: 12 + depth * 12 }}
      onClick={() => useViewStore.getState().open(address)} title={`${address}${title ? ` — ${title}` : ''} (${meta.label})`} data-conversation={address}
      onContextMenu={e => { e.preventDefault(); onMenu(address, e.clientX, e.clientY) }}>
      <span className={styles.glyph} data-swatch={meta.swatch} title={meta.label}>{meta.glyph}</span>
      <span className={styles.label}>{address.split('/').pop()}</span>
      {sev && <span className={styles.dot} data-severity={sev} />}
    </button>
  )
})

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
  const docs: [DocKind, string][] = [['variables', 'Variables'], ['enums', 'Enums'], ['functions', 'Functions'], ['commands', 'Commands'], ['checkModels', 'Check models'], ['tags', 'Tags'], ['types', 'Entity types']]
  return (
    <div className={styles.list}>
      <div className={styles.docLinks}>{docs.map(([k, label]) => <button key={k} className={styles.docLink} onClick={() => useViewStore.getState().openDoc(k)} data-testid={`tree-doc-${k}`}>{label}</button>)}</div>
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

/** The name an inspector target of a declaration stands for (Find usages, Rename). */
function nameTarget(t: InspectorTarget): NameTarget | null {
  if (t.kind === 'entity') return { kind: 'entity', id: t.id }
  if (t.kind === 'rule') return { kind: 'rule', name: t.name }
  if (t.kind !== 'schema') return null
  const kinds = { variables: 'variable', enums: 'enum', functions: 'function', commands: 'command', checkModels: 'checkModel', types: 'entityType' } as const
  const k = (kinds as Record<string, NameTarget['kind']>)[t.section]
  return k ? ({ kind: k, name: t.name } as NameTarget) : null
}

function Items({ items, q, depth = 0 }: { items: Item[]; q: string; depth?: number }) {
  const inspector = useViewStore(s => s.inspector)
  const [menu, setMenu] = useState<{ x: number; y: number; items: ContextMenuItem[] } | null>(null)
  const menuFor = (t: InspectorTarget): ContextMenuItem[] => {
    const n = nameTarget(t)
    return [
      { label: 'Open', onClick: () => useViewStore.getState().inspect(t) },
      ...(n ? [{ label: 'Find usages', onClick: () => showUsages(n) }] : []),
      ...(n && canRename(n) ? [{ label: 'Rename…', onClick: () => void renameDialog(n) }] : []),
    ]
  }
  const active = (t: InspectorTarget) => JSON.stringify(t) === JSON.stringify(inspector)
  const shown = items.filter(i => !q || i.label.toLowerCase().includes(q) || i.id.toLowerCase().includes(q))
  if (!shown.length) return <div className={styles.muted} style={{ paddingLeft: 12 + depth * 12 }}>none</div>
  return (
    <>
      {shown.map(i => (
        <button key={i.id} className={`${styles.item} ${active(i.target) ? styles.itemActive : ''}`} style={{ paddingLeft: 12 + depth * 12 }}
          onClick={() => useViewStore.getState().inspect(i.target)} title={i.id}
          onContextMenu={e => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, items: menuFor(i.target) }) }}>
          <span className={styles.glyph}>{i.glyph}</span>
          <span className={styles.label}>{i.label}</span>
          {i.meta && <span className={styles.meta}>{i.meta}</span>}
        </button>
      ))}
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
    </>
  )
}
