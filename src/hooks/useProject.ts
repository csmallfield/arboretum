/*
 * hooks/useProject.ts — read the open project from components.
 *
 * Components select `revision` so they re-render after any change, then read
 * the doc's derived data (project, index, diagnostics), which the Workspace
 * keeps current incrementally (`checkRevision` too: deferred re-checks that
 * finished). Values are the library's types.
 */

import { useProjectStore } from '@/store/projectStore'
import type { Diagnostic, LoadedConversation, Project } from '@/bdf4'
import type { ProjectDoc } from '@/editor/doc/ProjectDoc'
import { indexDiagnostics, type DiagnosticIndex } from '@/editor/graph/diagnosticIndex'

export function useDoc(): ProjectDoc | null {
  useProjectStore(s => s.revision)
  useProjectStore(s => s.checkRevision)
  return useProjectStore(s => s.doc)
}

export function useProject(): Project | null {
  return useDoc()?.project ?? null
}

export function useConversation(address: string | null): LoadedConversation | null {
  const p = useProject()
  return (address && p?.index.conversationByAddress.get(address)) || null
}

export function useDiagnosticIndex(): { diagnostics: Diagnostic[]; index: DiagnosticIndex } | null {
  const doc = useDoc()
  if (!doc) return null
  const diagnostics = doc.diagnostics
  return { diagnostics, index: indexDiagnostics(doc.project, diagnostics) }
}
