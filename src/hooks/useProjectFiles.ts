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
    loadProject(blankProject())
    toast.success('Started a blank project')
  }, [loadProject])

  const resetToExample = useCallback(() => {
    loadProject(EXAMPLE_PROJECT)
    toast.success('Loaded the example project')
  }, [loadProject])

  const importProject = useCallback(() => {
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = true
    input.accept = '.json,.bdf.json'
    input.onchange = async (e) => {
      const files = Array.from((e.target as HTMLInputElement).files ?? [])
      if (files.length === 0) return
      let docs: { name: string; doc: unknown }[]
      try {
        docs = await Promise.all(files.map(async f => ({
          name: f.name,
          doc: JSON.parse(await f.text()) as unknown,
        })))
      } catch {
        toast.error('Could not parse one of the selected files as JSON.')
        return
      }
      // A single saved bundle file loads directly (Save bundle ↔ Import).
      const project = docs.length === 1 && isBundle(docs[0].doc)
        ? docs[0].doc
        : assembleProject(docs)
      if (typeof project === 'string') { toast.error(project); return }
      const shapeError = checkProjectShape(project)
      if (shapeError) { toast.error(`Not a loadable BDF project: ${shapeError}`); return }
      try {
        loadProject(project)
        toast.success(`Loaded "${project.manifest.project ?? 'project'}"${files.length > 1 ? ` (${files.length} files)` : ''}`)
      } catch (err) {
        toast.error(`Could not load project: ${err instanceof Error ? err.message : String(err)}`)
      }
    }
    input.click()
  }, [loadProject])

  const currentFiles = useCallback((): ProjectFiles | null => {
    const s = useProjectStore.getState()
    if (!s.model) return null
    return decompose(s.model, { positions: s.positions, backdrops: s.backdrops, idCounters: s.idCounters, entryMeta: s.entryMeta })
  }, [])

  /** Save the full project as a single bundle JSON (keeps x-editor for round-trip). */
  const saveBundle = useCallback(() => {
    const files = currentFiles()
    if (!files) return
    const name = (files.manifest.project ?? 'project').replace(/[^a-z0-9_-]/gi, '_').toLowerCase()
    download(`${name}.bundle.bdf.json`, JSON.stringify(files, null, 2))
    toast.success('Saved project bundle')
  }, [currentFiles])

  /** Export each module as its own file (engine-facing: x-editor stripped). */
  const exportForEngine = useCallback(() => {
    const files = currentFiles()
    if (!files) return
    const stripped = stripForExport(files)
    const base = (files.manifest.project ?? 'project').replace(/[^a-z0-9_-]/gi, '_').toLowerCase()
    download(`${base}.engine.bdf.json`, JSON.stringify(stripped, null, 2))
    toast.success('Exported engine bundle (x-editor stripped)')
  }, [currentFiles])

  return { importProject, saveBundle, exportForEngine, newProject, resetToExample }
}
