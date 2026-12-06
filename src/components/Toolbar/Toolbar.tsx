/*
 * components/Toolbar/Toolbar.tsx — the top chrome (the original editor's,
 * re-pointed at BDF 0.4).
 *
 * Left: wordmark, panel toggle, project name with its unsaved-changes state
 * and where it lives. Centre: back / forward, undo / redo, zoom, frame all,
 * auto-layout of the open conversation, "Show return wires" (full wires
 * instead of return stubs, per conversation), theme. Right: the problems count
 * (toggles the panel), ▶ Play, and the File menu (open folder, save, save
 * all, revert, open example). A storage limitation is stated plainly.
 */

import { useRef, useState } from 'react'
import { ContextMenu, type ContextMenuItem } from '@/components/ContextMenu/ContextMenu'
import { useDiagnosticIndex, useDoc } from '@/hooks/useProject'
import { ask } from '@/store/dialogStore'
import { canOpenFolders } from '@/editor/persistence/fsAccess'
import { revertAction } from '@/editor/persistence/revert'
import { autoLayoutConversation } from '@/store/canvasActions'
import { usePlayStore } from '@/store/playStore'
import { useProjectStore } from '@/store/projectStore'
import { minimapShown } from '@/editor/graph/minimap'
import { useThemeStore } from '@/store/themeStore'
import { useViewerStore } from '@/store/viewerStore'
import { useViewStore } from '@/store/viewStore'
import styles from './Toolbar.module.css'

export function Toolbar() {
  const doc = useDoc()
  const source = useProjectStore(s => s.source)
  const lastFolder = useProjectStore(s => s.lastFolder)
  const storageNote = useProjectStore(s => s.storageNote)
  const project = useProjectStore.getState()
  const diag = useDiagnosticIndex()
  const view = useViewStore()
  const zoom = useViewerStore(s => s.viewport.zoom)
  const requestZoom = useViewerStore(s => s.requestZoom)
  const requestFrame = useViewerStore(s => s.requestFrame)
  const theme = useThemeStore(s => s.theme)
  const toggleTheme = useThemeStore(s => s.toggle)
  const fileBtn = useRef<HTMLButtonElement>(null)
  const [fileMenu, setFileMenu] = useState<{ x: number; y: number } | null>(null)

  const name = doc?.project.config?.name ?? source?.name ?? 'Arboretum'
  const dirty = doc?.dirtyPaths() ?? []
  const checking = useProjectStore(s => s.checking)
  const openNodes = (view.address && doc?.project.index.conversationByAddress.get(view.address)?.file.nodes.length) || 0
  const minimapOn = !!view.address && minimapShown(view.minimap, openNodes)
  const errors = diag?.diagnostics.filter(d => d.severity === 'error').length ?? 0
  const warnings = diag?.diagnostics.filter(d => d.severity === 'warning').length ?? 0
  const where = source?.kind === 'folder' ? `folder ${source.name}` : source?.kind === 'example' ? 'built-in example (browser copy)' : 'browser storage'

  const play = () => {
    view.setPanel('playOpen', !view.playOpen)
    if (!view.playOpen && view.address && !usePlayStore.getState().controller) {
      const kind = doc?.project.index.conversationByAddress.get(view.address)?.file.kind ?? 'scene'
      if (kind === 'scene' || kind === 'bark') usePlayStore.getState().play({ kind: 'entry', conversation: view.address, entry: 'start' })
    }
  }

  const newProject = async () => {
    const r = await ask({
      title: 'New project', confirm: 'Create', testId: 'new-project-dialog',
      fields: [
        { key: 'name', label: 'name', value: 'My game', mono: false, validate: v => (v.trim() ? null : 'a name is needed') },
        { key: 'template', label: 'start from', options: [{ value: 'empty', label: 'Empty (a character type, the player, one check model, one scene)' }, { value: 'wayside', label: 'Wayside (a copy of the example)' }] },
        { key: 'where', label: 'where', options: [{ value: 'memory', label: 'In browser storage (save into a folder later)' }, ...(canOpenFolders() ? [{ value: 'folder', label: 'Straight into a folder…' }] : [])] },
      ],
    })
    if (r) await project.newProject(r.template as 'empty' | 'wayside', r.name.trim(), r.where === 'folder' ? 'pick' : undefined)
  }

  const fileItems: ContextMenuItem[] = [
    { label: 'New project…', onClick: () => void newProject() },
    { label: 'Open folder…', shortcut: '', disabled: !canOpenFolders(), onClick: () => void project.openFolder() },
    ...(lastFolder && !(source?.kind === 'folder' && source.name === lastFolder) ? [{ label: `Reopen ${lastFolder}`, onClick: () => void project.reopenFolder() }] : []),
    { label: 'Save', shortcut: 'Ctrl+S', divider: true, onClick: () => void project.save() },
    { label: 'Save all (rewrite every file canonically)', disabled: source?.kind !== 'folder', onClick: () => void project.save(true) },
    ...(revertAction(source) ? [{ label: revertAction(source)!.label, danger: true, onClick: () => void project.revert() }] : []),
    { label: 'Open example (Wayside)', divider: true, onClick: () => void project.openExample() },
    { label: 'Project settings', divider: true, onClick: () => view.openDoc('project') },
    { label: 'Line sheet', onClick: () => view.openDoc('lines') },
  ]

  return (
    <header className={styles.toolbar}>
      <div className={styles.left}>
        <span className={`${styles.wordmark} text-display`}><LeafIcon /><span>Arboretum</span></span>
        <span className={styles.divider} aria-hidden="true" />
        <button className={styles.panelToggle} onClick={() => view.setPanel('leftOpen', !view.leftOpen)} title="Toggle project panel" aria-pressed={view.leftOpen}><PanelIcon /></button>
        <span className={styles.projectName} title={`${name} — ${where}`}>{name}</span>
        <span className={styles.saveState} data-dirty={dirty.length > 0 || undefined} title={dirty.length ? `Unsaved: ${dirty.join(', ')}` : `Saved (${where})`}>
          {dirty.length ? `● ${dirty.length} unsaved` : 'saved'}
        </span>
        {storageNote && <span className={styles.note} title={storageNote}>browser storage only</span>}
      </div>

      <div className={styles.center}>
        <div className={styles.group}>
          <button className={styles.iconBtn} onClick={view.goBack} disabled={!view.back.length} title="Back (Alt+←)" aria-label="Back">←</button>
          <button className={styles.iconBtn} onClick={view.goForward} disabled={!view.forward.length} title="Forward (Alt+→)" aria-label="Forward">→</button>
        </div>
        <div className={styles.group}>
          <button className={styles.iconBtn} onClick={project.undo} disabled={!doc?.canUndo} title={doc?.undoLabel ? `Undo ${doc.undoLabel} (Ctrl+Z)` : 'Undo (Ctrl+Z)'} aria-label="Undo">↩</button>
          <button className={styles.iconBtn} onClick={project.redo} disabled={!doc?.canRedo} title={doc?.redoLabel ? `Redo ${doc.redoLabel} (Ctrl+Shift+Z)` : 'Redo (Ctrl+Shift+Z)'} aria-label="Redo">↪</button>
        </div>
        <div className={styles.zoomHud}>
          <button className={styles.zoomBtn} onClick={() => requestZoom({ type: 'out' })} title="Zoom out" aria-label="Zoom out">−</button>
          <button className={styles.zoomPct} onClick={() => requestZoom({ type: 'reset' })} title="Reset zoom">{Math.round(zoom * 100)}%</button>
          <button className={styles.zoomBtn} onClick={() => requestZoom({ type: 'in' })} title="Zoom in" aria-label="Zoom in">+</button>
        </div>
        <button className={styles.iconBtn} onClick={requestFrame} title="Frame all (F)" aria-label="Frame all"><FrameIcon /></button>
        <button className={styles.iconBtn} disabled={!view.address} title="Auto-layout this conversation (one undo step)" aria-label="Auto-layout"
          onClick={() => { if (view.address) { autoLayoutConversation(view.address); requestAnimationFrame(requestFrame) } }}><LayoutIcon /></button>
        <button className={styles.iconBtn} disabled={!view.address} aria-pressed={!!view.address && view.fullWires.has(view.address)} data-testid="toggle-return-wires"
          title={view.address && view.fullWires.has(view.address) ? 'Show return wires as stubs (this conversation)' : 'Show return wires in full (this conversation)'}
          aria-label="Show return wires" onClick={() => { if (view.address) view.toggleFullWires(view.address) }}><ReturnIcon /></button>
        <button className={styles.iconBtn} disabled={!view.address} aria-pressed={minimapOn} data-testid="toggle-minimap"
          title={minimapOn ? 'Hide the minimap' : 'Show the minimap'} aria-label="Minimap" onClick={() => view.setMinimap(minimapOn ? 'hide' : 'show')}><MinimapIcon /></button>
        <button className={styles.iconBtn} onClick={toggleTheme} title={theme === 'dark' ? 'Light theme' : 'Dark theme'} aria-label="Toggle theme">{theme === 'dark' ? <SunIcon /> : <MoonIcon />}</button>
      </div>

      <div className={styles.right}>
        <button className={styles.problemsBtn} onClick={() => view.setPanel('problemsOpen', !view.problemsOpen)} aria-pressed={view.problemsOpen} title={checking ? 'Toggle the problems panel (counts are being re-checked)' : 'Toggle the problems panel'} data-stale={checking || undefined}>
          Problems
          {errors > 0 && <span className={`${styles.badge} ${styles.badgeErr}`}>{errors}</span>}
          {warnings > 0 && <span className={`${styles.badge} ${styles.badgeWarn}`}>{warnings}</span>}
          {errors + warnings === 0 && <span className={`${styles.badge} ${styles.badgeOk}`}>0</span>}
        </button>
        <button className={styles.playBtn} onClick={play} aria-pressed={view.playOpen} title="Playtest (the open conversation)">▶ Play</button>
        <button ref={fileBtn} className={styles.action} aria-haspopup="menu"
          onClick={() => { const r = fileBtn.current?.getBoundingClientRect(); setFileMenu(r ? { x: r.right - 260, y: r.bottom + 4 } : { x: 0, y: 48 }) }}>File ▾</button>
      </div>
      {fileMenu && <ContextMenu x={fileMenu.x} y={fileMenu.y} items={fileItems} onClose={() => setFileMenu(null)} />}
    </header>
  )
}

/* ── icons ──────────────────────────────────────────────────────────────── */

function LeafIcon() {
  return (
    <svg className={styles.wordmarkIcon} width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path d="M9 16C9 10 5 7 3 4c5-1 11 1 12 7 0 2-1 4-3 5-1-1-2-3-3-5" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" fill="none"/>
      <path d="M9 16C9 12 7 9 4.5 6.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/>
    </svg>
  )
}
function PanelIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
      <rect x="2" y="2" width="10" height="10" rx="1.5" stroke="currentColor" strokeWidth="1.4"/>
      <line x1="5.5" y1="2" x2="5.5" y2="12" stroke="currentColor" strokeWidth="1.4"/>
    </svg>
  )
}
function FrameIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
      <rect x="2" y="2" width="10" height="10" rx="1.5" stroke="currentColor" strokeWidth="1.4" fill="none"/>
    </svg>
  )
}
function LayoutIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
      <rect x="1.5" y="5" width="3.5" height="4" rx="0.8" stroke="currentColor" strokeWidth="1.3"/>
      <rect x="9" y="1.5" width="3.5" height="4" rx="0.8" stroke="currentColor" strokeWidth="1.3"/>
      <rect x="9" y="8.5" width="3.5" height="4" rx="0.8" stroke="currentColor" strokeWidth="1.3"/>
      <path d="M5 7h2M7 3.5v7M7 3.5h2M7 10.5h2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"/>
    </svg>
  )
}
function MinimapIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 15 15" fill="none" aria-hidden="true">
      <rect x="1.5" y="2.5" width="12" height="10" rx="1.5" stroke="currentColor" strokeWidth="1.3"/>
      <rect x="7.5" y="7" width="4.5" height="3.8" rx="0.6" fill="currentColor"/>
    </svg>
  )
}

function ReturnIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 15 15" fill="none" aria-hidden="true">
      <path d="M2.5 4.5h7a3 3 0 0 1 0 6H5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"/>
      <path d="M5 1.8 2.3 4.5 5 7.2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"/>
    </svg>
  )
}
function SunIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 15 15" fill="none" aria-hidden="true">
      <circle cx="7.5" cy="7.5" r="3" stroke="currentColor" strokeWidth="1.4"/>
      <line x1="7.5" y1="1" x2="7.5" y2="2.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"/>
      <line x1="7.5" y1="12.5" x2="7.5" y2="14" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"/>
      <line x1="1" y1="7.5" x2="2.5" y2="7.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"/>
      <line x1="12.5" y1="7.5" x2="14" y2="7.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"/>
    </svg>
  )
}
function MoonIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
      <path d="M12.5 8.5A6 6 0 0 1 5.5 1.5a5.5 5.5 0 1 0 7 7z" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"/>
    </svg>
  )
}
