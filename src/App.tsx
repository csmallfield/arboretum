import { useEffect } from 'react'
import { useProjectStore } from '@/store/projectStore'
import { useGraphStore } from '@/store/graphStore'
import { useProjectFiles } from '@/hooks/useProjectFiles'
import { key } from '@/types/model'
import { Toolbar } from '@/components/Toolbar/Toolbar'
import { LeftPanel } from '@/components/LeftPanel/LeftPanel'
import { Canvas } from '@/components/Canvas/Canvas'
import { Inspector } from '@/components/Inspector/Inspector'
import { ProblemsPanel } from '@/components/ProblemsPanel/ProblemsPanel'
import { AtomStrip } from '@/components/AtomStrip/AtomStrip'
import { ToastStack } from '@/components/Toast/Toast'
import { PlayPanel } from '@/components/PlayPanel/PlayPanel'
import { usePlayStore } from '@/store/playStore'
import styles from './App.module.css'

/*
 * App — the shell. useProjectFiles() loads the bundled example on first mount;
 * once a model exists we steer the canvas to a sensible opening conversation
 * (the first one in the first content module). Layout is the conventional
 * editor cross: toolbar on top, library left, canvas centre with the atom strip
 * and problems dock beneath it, inspector right.
 */

export function App() {
  const { importProject, saveBundle, saveBundleAs, exportForEngine, newProject, resetToExample } = useProjectFiles()

  const model = useProjectStore(s => s.model)
  const loaded = useProjectStore(s => s.loaded)
  const undo = useProjectStore(s => s.undo)
  const redo = useProjectStore(s => s.redo)
  const leftPanelOpen = useGraphStore(s => s.leftPanelOpen)
  const activeConversation = useGraphStore(s => s.activeConversation)
  const setActiveConversation = useGraphStore(s => s.setActiveConversation)
  const playOpen = usePlayStore(s => s.open)

  // Pick an opening conversation once the model is in place — and again when
  // a newly loaded project doesn't contain the one that was open.
  useEffect(() => {
    if (!model || (activeConversation && model.conversations[activeConversation])) return
    const firstContent = model.contentOrder[0]
    const convs = Object.values(model.conversations)
    const pick = convs
      .filter(c => !firstContent || c.module === firstContent)
      .sort((a, b) => a.id - b.id)[0] ?? convs.sort((a, b) => a.id - b.id)[0]
    if (pick) setActiveConversation(key(pick.module, pick.id))
  }, [model, activeConversation, setActiveConversation])

  // Global undo / redo.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey
      if (mod && e.key === 's') { e.preventDefault(); saveBundle(); return }   // bundle, not the web page
      const target = e.target as HTMLElement
      const typing = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable
      if (typing) return
      if (!mod) return
      if (e.key === 'z' && !e.shiftKey) { e.preventDefault(); undo() }
      else if ((e.key === 'z' && e.shiftKey) || e.key === 'y') { e.preventDefault(); redo() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [undo, redo, saveBundle])

  return (
    <div className={styles.app}>
      <Toolbar
        onImport={importProject}
        onSave={saveBundle}
        onSaveAs={saveBundleAs}
        onExport={exportForEngine}
        onNewProject={() => { if (confirm('Start a blank project? Your current project will be replaced (it autosaves, but save a bundle first if unsure).')) newProject() }}
        onResetExample={() => { if (confirm('Load the example project? This replaces your current project.')) resetToExample() }}
      />
      <div className={styles.body}>
        {leftPanelOpen && <LeftPanel />}
        {leftPanelOpen && (
          <div className={styles.leftResize} title="Drag to resize"
            onPointerDown={e => {
              e.preventDefault()
              const startX = e.clientX
              const startW = useGraphStore.getState().leftPanelWidth
              const setW = useGraphStore.getState().setLeftPanelWidth
              const onMove = (ev: PointerEvent) => setW(startW + (ev.clientX - startX))
              const onUp = () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp) }
              window.addEventListener('pointermove', onMove)
              window.addEventListener('pointerup', onUp)
            }} />
        )}
        <div className={styles.center}>
          <div className={styles.canvasWrap}>
            {loaded ? <Canvas /> : <div className={styles.booting}>Loading project…</div>}
          </div>
          <AtomStrip />
          <ProblemsPanel />
        </div>
        <Inspector />
        {playOpen && <PlayPanel />}
      </div>
      <ToastStack />
    </div>
  )
}
