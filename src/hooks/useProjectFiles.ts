import { useEffect, useCallback, useRef } from 'react'
import { useProjectStore } from '@/store/projectStore'
import { decompose, stripForExport } from '@/lib/decompose'
import { EXAMPLE_PROJECT } from '@/lib/exampleProject'
import { toast } from '@/store/toastStore'
import { checkProjectShape } from '@/lib/projectGuard'
import type {
  ProjectFiles, ManifestFile, TemplateFile, LibraryFile, ContentFile,
} from '@/types/bdf'

/*
 * useProjectFiles — Arboretum's persistence seam (design §11/§16, Phase 5-lite).
 *
 * There is no browser filesystem here, so this is NOT Scriptyard's localStorage
 * autosave. Instead:
 *   - on first mount we load the embedded EXAMPLE_PROJECT so the editor is
 *     self-demonstrating with zero setup;
 *   - Import opens a MULTI-file picker (a BDF project is a set of files:
 *     manifest + template + libraries + content) and assembles ProjectFiles
 *     by reading each file's `kind`;
 *   - Save/Export decomposes the live composed model back to ProjectFiles and
 *     downloads them. "Save bundle" keeps the editor x-editor namespace (so a
 *     round-trip preserves canvas positions/backdrops); "Export for engine"
 *     runs stripForExport first.
 *
 * Proper per-module split onto disk + a SQLite .bdfdb via sql.js is Phase 5
 * proper; this milestone ships the JSON bundle path, which round-trips through
 * compose()/decompose() losslessly.
 */

const isLoadedRef = { current: false }

const AUTOSAVE_KEY = 'arboretum_autosave_v1'
let autosaveWarned = false

function readAutosave(): ProjectFiles | null {
  try {
    const t = localStorage.getItem(AUTOSAVE_KEY)
    if (!t) return null
    const d = JSON.parse(t) as unknown
    return isBundle(d) && checkProjectShape(d) === null ? d : null
  } catch { return null }
}

function writeAutosave(files: ProjectFiles) {
  try {
    localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(files))
  } catch {
    // quota exceeded or storage disabled — warn once, don't spam
    if (!autosaveWarned) {
      autosaveWarned = true
      toast.error('Autosave failed — project too large for browser storage. Save a bundle manually.')
    }
  }
}

/** A minimal, valid empty project: one module, one conversation, one root line. */
export function blankProject(): ProjectFiles {
  return {
    manifest: {
      kind: 'manifest', format: 'bdf', version: '0.3',
      project: 'Untitled Project',
      template: 'template/types.bdf.json',
      libraries: ['library/assets.bdf.json'],
      content: [{ module_id: 'main', path: 'content/main.bdf.json', load_mode: 'eager' }],
      collision_policy: 'error', locales: ['en'],
    } as ManifestFile,
    template: {
      path: 'template/types.bdf.json',
      doc: {
        kind: 'template', format: 'bdf', version: '0.3', module: 'core_template',
        asset_types: ['Character'], variable_types: {},
      } as unknown as TemplateFile,
    },
    libraries: [{
      path: 'library/assets.bdf.json',
      doc: { kind: 'library', format: 'bdf', version: '0.3', module: 'assets', assets: [] } as LibraryFile,
    }],
    contents: [{
      module_id: 'main',
      path: 'content/main.bdf.json',
      doc: {
        kind: 'content', format: 'bdf', version: '0.3', module: 'main', base_id: 1,
        conversations: [{
          id: 100, title: 'New Conversation', root_entry_id: 1000,
          entries: [{
            id: 1000, conversation_id: 100, role: 'say', is_root: true,
            fields: [{ title: 'Text', value: '', type: 'Text' }],
          }],
        }],
      } as ContentFile,
    }],
  }
}

function download(name: string, text: string) {
  const blob = new Blob([text], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  URL.revokeObjectURL(url)
}

/* ---- File System Access (Chromium): save in place instead of re-downloading.
   Where the API is missing (Firefox, Safari) every path below falls back to
   the download / <input type=file> behaviour, so nothing depends on it. ---- */
interface FileHandle {
  name: string
  getFile(): Promise<File>
  createWritable(): Promise<{ write(data: string): Promise<void>; close(): Promise<void> }>
}
interface PickerWindow {
  showSaveFilePicker?: (opts: { suggestedName?: string; types?: { description: string; accept: Record<string, string[]> }[] }) => Promise<FileHandle>
  showOpenFilePicker?: (opts: { multiple?: boolean; types?: { description: string; accept: Record<string, string[]> }[] }) => Promise<FileHandle[]>
}
const pickers = (): PickerWindow => window as unknown as PickerWindow
const BDF_TYPES = [{ description: 'BDF project', accept: { 'application/json': ['.json'] } }]
const isAbort = (e: unknown) => e instanceof DOMException && e.name === 'AbortError'

/** The file the open project was loaded from / last saved to, if any. */
let bundleHandle: FileHandle | null = null

/** A saved bundle is a ProjectFiles object (no top-level `kind`). */
function isBundle(doc: unknown): doc is ProjectFiles {
  return !!doc && typeof doc === 'object'
    && 'manifest' in doc && 'template' in doc && 'contents' in doc
    && !('kind' in doc)
}

/** Assemble a ProjectFiles from a set of loose parsed BDF docs (by `kind`). */
function assembleProject(docs: { name: string; doc: unknown }[]): ProjectFiles | string {
  let manifest: ManifestFile | null = null
  let template: { path: string; doc: TemplateFile } | null = null
  const libraries: { path: string; doc: LibraryFile }[] = []
  const contentsByModule: Record<string, { path: string; doc: ContentFile }> = {}

  for (const { name, doc } of docs) {
    const kind = (doc as { kind?: string }).kind
    if (kind === 'manifest') manifest = doc as ManifestFile
    else if (kind === 'template') template = { path: name, doc: doc as TemplateFile }
    else if (kind === 'library') libraries.push({ path: name, doc: doc as LibraryFile })
    else if (kind === 'content') {
      const c = doc as ContentFile
      contentsByModule[c.module] = { path: name, doc: c }
    } else return `"${name}" is not a recognized BDF file (missing/unknown kind).`
  }

  if (!manifest) return 'No manifest file found (need a file with "kind":"manifest").'
  if (!template) return 'No template file found (need a file with "kind":"template").'

  // Order content by the manifest so module identity + collision order match.
  const contents = manifest.content.map(ref => {
    const c = contentsByModule[ref.module_id]
    return c
      ? { module_id: ref.module_id, path: c.path, doc: c.doc }
      : { module_id: ref.module_id, path: ref.path, doc: { kind: 'content', format: 'bdf', module: ref.module_id, conversations: [] } as ContentFile }
  })

  return { manifest, template, libraries, contents }
}

export function useProjectFiles() {
  const loadProject = useProjectStore(s => s.loadProject)
  const mounted = useRef(false)

  useEffect(() => {
    if (mounted.current) return
    mounted.current = true
    if (!isLoadedRef.current) {
      const restored = readAutosave()
      loadProject(restored ?? EXAMPLE_PROJECT)
      if (restored) toast.success('Restored your last session')
      isLoadedRef.current = true
    }
  }, [loadProject])

  // Autosave: debounce-persist the decomposed project to localStorage on any
  // model/overlay change. This is what makes a stray browser refresh safe.
  useEffect(() => {
    let timer: number | undefined
    const unsub = useProjectStore.subscribe((s, prev) => {
      if (!s.loaded || !s.model) return
      if (s.model === prev.model && s.positions === prev.positions
        && s.backdrops === prev.backdrops && s.idCounters === prev.idCounters
        && s.entryMeta === prev.entryMeta) return
      if (timer) window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        const st = useProjectStore.getState()
        if (!st.model) return
        writeAutosave(decompose(st.model, { positions: st.positions, backdrops: st.backdrops, idCounters: st.idCounters, entryMeta: st.entryMeta }))
      }, 700)
    })
    return () => { if (timer) window.clearTimeout(timer); unsub() }
  }, [])

  const newProject = useCallback(() => {
    bundleHandle = null
    loadProject(blankProject())
    toast.success('Started a blank project')
  }, [loadProject])

  const resetToExample = useCallback(() => {
    bundleHandle = null
    loadProject(EXAMPLE_PROJECT)
    toast.success('Loaded the example project')
  }, [loadProject])

  /** Parse picked files and load them; returns true when a project was loaded. */
  const loadPicked = useCallback(async (files: File[]): Promise<boolean> => {
    if (files.length === 0) return false
    let docs: { name: string; doc: unknown }[]
    try {
      docs = await Promise.all(files.map(async f => ({
        name: f.name,
        doc: JSON.parse(await f.text()) as unknown,
      })))
    } catch {
      toast.error('Could not parse one of the selected files as JSON.')
      return false
    }
    // A single saved bundle file loads directly (Save ↔ Import).
    const project = docs.length === 1 && isBundle(docs[0].doc)
      ? docs[0].doc
      : assembleProject(docs)
    if (typeof project === 'string') { toast.error(project); return false }
    const shapeError = checkProjectShape(project)
    if (shapeError) { toast.error(`Not a loadable BDF project: ${shapeError}`); return false }
    try {
      loadProject(project)
      toast.success(`Loaded "${project.manifest.project ?? 'project'}"${files.length > 1 ? ` (${files.length} files)` : ''}`)
      return true
    } catch (err) {
      toast.error(`Could not load project: ${err instanceof Error ? err.message : String(err)}`)
      return false
    }
  }, [loadProject])

  const importProject = useCallback(() => {
    const open = pickers().showOpenFilePicker
    if (open) {
      void (async () => {
        try {
          const handles = await open({ multiple: true, types: BDF_TYPES })
          const files = await Promise.all(handles.map(h => h.getFile()))
          const single = files.length === 1
          let wasBundle = false
          if (single) { try { wasBundle = isBundle(JSON.parse(await files[0].text())) } catch { /* reported by loadPicked */ } }
          // only a single bundle file can be saved back in place
          if (await loadPicked(files)) bundleHandle = single && wasBundle ? handles[0] : null
        } catch (e) {
          if (!isAbort(e)) toast.error('Could not open the selected files.')
        }
      })()
      return
    }
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = true
    input.accept = '.json,.bdf.json'
    input.onchange = async (e) => {
      const files = Array.from((e.target as HTMLInputElement).files ?? [])
      if (await loadPicked(files)) bundleHandle = null
    }
    input.click()
  }, [loadPicked])

  const currentFiles = useCallback((): ProjectFiles | null => {
    const s = useProjectStore.getState()
    if (!s.model) return null
    return decompose(s.model, { positions: s.positions, backdrops: s.backdrops, idCounters: s.idCounters, entryMeta: s.entryMeta })
  }, [])

  /**
   * Save the full project as a single bundle JSON (keeps x-editor for
   * round-trip). With File System Access the first save asks where, and later
   * saves write the same file in place; `saveAs` always asks. Elsewhere it
   * downloads.
   */
  const writeBundle = useCallback(async (saveAs: boolean) => {
    const files = currentFiles()
    if (!files) return
    const name = (files.manifest.project ?? 'project').replace(/[^a-z0-9_-]/gi, '_').toLowerCase()
    const text = JSON.stringify(files, null, 2)
    const save = pickers().showSaveFilePicker
    if (!save) {
      download(`${name}.bundle.bdf.json`, text)
      toast.success('Saved project bundle')
      return
    }
    try {
      if (saveAs || !bundleHandle) bundleHandle = await save({ suggestedName: `${name}.bundle.bdf.json`, types: BDF_TYPES })
      const w = await bundleHandle.createWritable()
      await w.write(text)
      await w.close()
      toast.success(`Saved ${bundleHandle.name}`)
    } catch (e) {
      if (isAbort(e)) return
      // permission lost or the file moved: don't lose the work
      bundleHandle = null
      download(`${name}.bundle.bdf.json`, text)
      toast.error('Could not write the file in place — downloaded a copy instead.')
    }
  }, [currentFiles])
  const saveBundle = useCallback(() => { void writeBundle(false) }, [writeBundle])
  const saveBundleAs = useCallback(() => { void writeBundle(true) }, [writeBundle])

  /** Export each module as its own file (engine-facing: x-editor stripped). */
  const exportForEngine = useCallback(() => {
    const files = currentFiles()
    if (!files) return
    const stripped = stripForExport(files)
    const base = (files.manifest.project ?? 'project').replace(/[^a-z0-9_-]/gi, '_').toLowerCase()
    download(`${base}.engine.bdf.json`, JSON.stringify(stripped, null, 2))
    toast.success('Exported engine bundle (x-editor stripped)')
  }, [currentFiles])

  return { importProject, saveBundle, saveBundleAs, exportForEngine, newProject, resetToExample }
}
