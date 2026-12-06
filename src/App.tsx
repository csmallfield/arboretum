/*
 * App.tsx — the shell: toolbar on top; project tree left; the canvas in the
 * centre with the problems panel beneath it; the inspector right; Playtest
 * docked at the far right. The original editor's layout. Documents (schema,
 * entities, rules, settings, the line sheet) open as tabs in the centre in
 * place of the canvas; the inspector is hidden while one is shown.
 *
 * Global keys: Ctrl/Cmd+Z undo, Ctrl/Cmd+Shift+Z (or Ctrl+Y) redo,
 * Ctrl/Cmd+S save, Alt+←/→ back/forward, Ctrl/Cmd+Shift+F project search,
 * Ctrl/Cmd+K quick open (Tab on the
 * canvas adds a node; the canvas owns its own editing keys).
 * Leaving with unsaved changes to a project folder asks first; the working
 * copy is flushed on pagehide and when the tab is hidden, so a reload never
 * loses the last edit. Returning to the window checks the folder for files
 * changed on disk.
 *
 * window.__arboretum exposes the stores and openHandle() so browser tests
 * can drive the real code paths (an OPFS directory handle stands in for the
 * native folder picker, which headless browsers cannot show).
 */

import { useEffect, useState } from 'react'
import { Canvas } from '@/components/Canvas/Canvas'
import { DialogHost } from '@/components/Dialog/Dialog'
import { DocTabs, DocView } from '@/components/Docs/DocView'
import { Inspector } from '@/components/Inspector/Inspector'
import { PlayPanel } from '@/components/PlayPanel/PlayPanel'
import { ProblemsPanel } from '@/components/ProblemsPanel/ProblemsPanel'
import { ProjectTree } from '@/components/ProjectTree/ProjectTree'
import { SearchPanel } from '@/components/SearchPanel/SearchPanel'
import { QuickOpen } from '@/components/QuickOpen/QuickOpen'
import { ToastStack } from '@/components/Toast/Toast'
import { StatusLine } from '@/components/StatusLine/StatusLine'
import { Toolbar } from '@/components/Toolbar/Toolbar'
import { usePlayStore } from '@/store/playStore'
import { flushWorkingCopy, useProjectStore } from '@/store/projectStore'
import { useViewStore } from '@/store/viewStore'
import { useViewerStore } from '@/store/viewerStore'
import { buildGraph } from '@/editor/graph/graph'
import { measuredHeight } from '@/editor/graph/heights'
import styles from './App.module.css'

declare global {
  interface Window { __arboretum?: Record<string, unknown> }
}

const typing = (t: EventTarget | null) => t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement

export function App() {
  const status = useProjectStore(s => s.status)
  const doc = useProjectStore(s => s.doc)
  const address = useViewStore(s => s.address)
  const leftOpen = useViewStore(s => s.leftOpen)
  const playOpen = useViewStore(s => s.playOpen)
  const center = useViewStore(s => s.center)
  const [search, setSearch] = useState(false)

  useEffect(() => {
    void useProjectStore.getState().init()
    window.__arboretum = {
      project: useProjectStore, view: useViewStore, play: usePlayStore, viewer: useViewerStore,
      openHandle: (h: FileSystemDirectoryHandle) => useProjectStore.getState().openHandle(h),
      saveInto: (h: FileSystemDirectoryHandle) => useProjectStore.getState().saveInto(h),
      /** estimated vs rendered height of the open conversation's nodes (tuning shapes.ts estimates) */
      heights: () => {
        const conv = useProjectStore.getState().doc?.project.index.conversationByAddress.get(useViewStore.getState().address ?? '')
        if (!conv) return []
        return buildGraph(conv.file, conv.layout).nodes.map(n => ({ uid: n.uid, type: n.node.type, est: n.estH, measured: measuredHeight(n.uid) ?? null }))
      },
    }
  }, [])

  // open a conversation when a project arrives (or the open one is gone)
  useEffect(() => {
    if (!doc) return
    const convs = doc.project.conversations
    if (address && doc.project.index.conversationByAddress.has(address)) return
    const pick = convs.find(c => c.address === 'inn/marta_greeting') ?? convs.find(c => (c.file.kind ?? 'scene') === 'scene') ?? convs[0]
    if (pick) useViewStore.getState().open(pick.address)
  }, [doc, address])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey
      const project = useProjectStore.getState()
      if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); void project.save(); return }
      if (mod && e.shiftKey && e.key.toLowerCase() === 'f') { e.preventDefault(); useViewStore.getState().setPanel('searchOpen', true); return }
      if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); setSearch(true); return }
      if (e.altKey && e.key === 'ArrowLeft') { e.preventDefault(); useViewStore.getState().goBack(); return }
      if (e.altKey && e.key === 'ArrowRight') { e.preventDefault(); useViewStore.getState().goForward(); return }
      if (typing(e.target)) return
      if (!mod) return
      if (e.key.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); project.undo() }
      else if ((e.key.toLowerCase() === 'z' && e.shiftKey) || e.key.toLowerCase() === 'y') { e.preventDefault(); project.redo() }
    }
    const onUnload = (e: BeforeUnloadEvent) => {
      const { doc: d, source } = useProjectStore.getState()
      if (d?.dirty && source?.kind === 'folder') { e.preventDefault(); e.returnValue = '' }
    }
    const onHide = () => { if (document.visibilityState === 'hidden') flushWorkingCopy() }
    const onFocus = () => { void useProjectStore.getState().checkDisk() }
    window.addEventListener('keydown', onKey)
    window.addEventListener('beforeunload', onUnload)
    window.addEventListener('pagehide', flushWorkingCopy)
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('focus', onFocus)
    return () => {
      window.removeEventListener('keydown', onKey); window.removeEventListener('beforeunload', onUnload)
      window.removeEventListener('pagehide', flushWorkingCopy); document.removeEventListener('visibilitychange', onHide); window.removeEventListener('focus', onFocus)
    }
  }, [])

  return (
    <div className={styles.app}>
      <Toolbar />
      <div className={styles.body}>
        {leftOpen && <ProjectTree />}
        <div className={styles.center}>
          <DocTabs />
          <div className={styles.canvasWrap}>
            {status !== 'ready' ? <div className={styles.booting}>Loading project…</div> : center ? <DocView kind={center} /> : <Canvas />}
          </div>
          <ProblemsPanel />
          <SearchPanel />
          <StatusLine />
        </div>
        {!center && <Inspector />}
        {playOpen && <PlayPanel />}
      </div>
      {search && <QuickOpen onClose={() => setSearch(false)} />}
      <ToastStack />
      <DialogHost />
    </div>
  )
}
