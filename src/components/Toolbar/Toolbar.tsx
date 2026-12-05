import { useRef, useState } from 'react'
import { useProjectStore } from '@/store/projectStore'
import { useViewerStore } from '@/store/viewerStore'
import { useHistoryStore } from '@/store/historyStore'
import { useThemeStore } from '@/store/themeStore'
import { useGraphStore } from '@/store/graphStore'
import { useValidationStore } from '@/store/validationStore'
import { useTooltipStore } from '@/store/tooltipStore'
import { ContextMenu } from '@/components/ContextMenu/ContextMenu'
import type { ContextMenuItem } from '@/components/ContextMenu/ContextMenu'
import { TemplatePicker } from '@/components/TemplatePicker/TemplatePicker'
import { usePlayStore } from '@/store/playStore'
import { measureNodeHeights } from '@/lib/nodeMetrics'
import styles from './Toolbar.module.css'

/*
 * Toolbar — the top chrome. Left: wordmark + project title + panel toggles.
 * Center: undo/redo, zoom HUD, frame-all, auto-layout, theme. Right: the file lifecycle
 * (Import / Save bundle / Export for engine) and the Problems toggle with a
 * live error/warning badge.
 *
 * File model (deviation, flagged in MANIFEST): there is no browser filesystem,
 * so Save downloads a decomposed bundle that round-trips back through Import,
 * and Export downloads the same with the x-editor namespace stripped. Per-
 * module split + .bdfdb is Phase 5 proper.
 */

interface ToolbarProps {
  onImport: () => void
  onSave: () => void
  onSaveAs: () => void
  onExport: () => void
  onNewProject: () => void
  onResetExample: () => void
}

export function Toolbar({ onImport, onSave, onSaveAs, onExport, onNewProject, onResetExample }: ToolbarProps) {
  const projectName = useProjectStore(s => s.model?.manifest.project ?? 'Untitled project')
  const undo = useProjectStore(s => s.undo)
  const redo = useProjectStore(s => s.redo)
  const canUndo = useHistoryStore(s => s.canUndo())
  const canRedo = useHistoryStore(s => s.canRedo())

  const zoom = useViewerStore(s => s.viewport.zoom)
  const requestZoom = useViewerStore(s => s.requestZoom)
  const requestFrame = useViewerStore(s => s.requestFrame)
  const autoLayout = useProjectStore(s => s.autoLayout)
  const activeConversation = useGraphStore(s => s.activeConversation)

  const theme = useThemeStore(s => s.theme)
  const toggleTheme = useThemeStore(s => s.toggle)

  const toggleLeftPanel = useGraphStore(s => s.toggleLeftPanel)
  const leftPanelOpen = useGraphStore(s => s.leftPanelOpen)
  const toggleProblems = useGraphStore(s => s.toggleProblems)
  const togglePlay = usePlayStore(s => s.toggle)
  const playOpen = usePlayStore(s => s.open)

  const errorCount = useValidationStore(s => s.problems.filter(p => p.severity === 'error').length)
  const warnCount = useValidationStore(s => s.problems.filter(p => p.severity === 'warning').length)

  const tooltipsOn = useTooltipStore(s => s.enabled)
  const toggleTooltips = useTooltipStore(s => s.toggle)

  const fileBtnRef = useRef<HTMLButtonElement>(null)
  const [fileMenu, setFileMenu] = useState<{ x: number; y: number } | null>(null)
  const [templatesOpen, setTemplatesOpen] = useState(false)

  const zoomPct = Math.round(zoom * 100)

  const openFileMenu = () => {
    const r = fileBtnRef.current?.getBoundingClientRect()
    setFileMenu(r ? { x: r.left, y: r.bottom + 4 } : { x: 0, y: 48 })
  }
  const fileItems: ContextMenuItem[] = [
    { label: 'New project', onClick: onNewProject },
    { label: 'Import project…', divider: true, onClick: onImport },
    { label: 'Save', onClick: onSave },
    { label: 'Save as…', onClick: onSaveAs },
    { label: 'Export for engine', onClick: onExport },
    { label: 'Templates…', divider: true, onClick: () => setTemplatesOpen(true) },
    { label: 'Load example project', divider: true, onClick: onResetExample },
    { label: tooltipsOn ? 'Tooltips: On' : 'Tooltips: Off', divider: true, onClick: toggleTooltips },
  ]

  return (
    <header className={styles.toolbar}>
      <div className={styles.left}>
        <span className={`${styles.wordmark} text-display`}>
          <LeafIcon />
          <span>Arboretum</span>
        </span>
        <span className={styles.divider} aria-hidden="true" />
        <button className={styles.panelToggle} onClick={toggleLeftPanel}
          title="Toggle library panel" aria-pressed={leftPanelOpen}>
          <PanelIcon />
        </button>
        <span className={styles.projectName} title="Project">{projectName}</span>
      </div>

      <div className={styles.center}>
        <div className={styles.group}>
          <button className={styles.iconBtn} onClick={undo} disabled={!canUndo} title="Undo (Ctrl+Z)" aria-label="Undo">↩</button>
          <button className={styles.iconBtn} onClick={redo} disabled={!canRedo} title="Redo (Ctrl+Y)" aria-label="Redo">↪</button>
        </div>
        <div className={styles.zoomHud}>
          <button className={styles.zoomBtn} onClick={() => requestZoom({ type: 'out' })} title="Zoom out">−</button>
          <button className={styles.zoomPct} onClick={() => requestZoom({ type: 'reset' })} title="Reset zoom">{zoomPct}%</button>
          <button className={styles.zoomBtn} onClick={() => requestZoom({ type: 'in' })} title="Zoom in">+</button>
        </div>
        <button className={styles.iconBtn} onClick={requestFrame} title="Frame all (F)" aria-label="Frame all"><FrameIcon /></button>
        {/* re-lay-out the open conversation (one undo step), then frame it */}
        <button className={styles.iconBtn} disabled={!activeConversation} title="Auto-layout this conversation" aria-label="Auto-layout"
          onClick={() => { if (!activeConversation) return; autoLayout(activeConversation, measureNodeHeights()); requestFrame() }}>
          <LayoutIcon />
        </button>
        <button className={styles.iconBtn} onClick={toggleTheme}
          title={theme === 'dark' ? 'Light mode' : 'Dark mode'} aria-label="Toggle theme">
          {theme === 'dark' ? <SunIcon /> : <MoonIcon />}
        </button>
      </div>

      <div className={styles.right}>
        <button className={styles.problemsBtn} onClick={togglePlay} aria-pressed={playOpen}
          title="Playtest the open conversation">
          ▶ Play
        </button>
        <button className={styles.problemsBtn} onClick={toggleProblems} title="Toggle problems panel">
          Problems
          {errorCount > 0 && <span className={`${styles.badge} ${styles.badgeErr}`}>{errorCount}</span>}
          {warnCount > 0 && <span className={`${styles.badge} ${styles.badgeWarn}`}>{warnCount}</span>}
        </button>
        <button ref={fileBtnRef} className={styles.action} onClick={openFileMenu} aria-haspopup="menu">File ▾</button>
      </div>

      {fileMenu && (
        <ContextMenu x={fileMenu.x} y={fileMenu.y} items={fileItems} onClose={() => setFileMenu(null)} />
      )}
      {templatesOpen && <TemplatePicker onClose={() => setTemplatesOpen(false)} />}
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
