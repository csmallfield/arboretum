/*
 * hooks/useSpeakerLabel.ts — how a Line's speaker reads on the canvas: the
 * entity's name field, or (for a role, param or partner) the name itself.
 */

import { useProject } from './useProject'

/** How a Line's speaker reads: the entity's name, or the role / partner / param it names. */
export function useSpeakerLabel(speaker: string): { label: string; kind: 'entity' | 'role' } {
  const project = useProject()
  if (speaker === 'pc') {
    const id = project?.entities.player
    const name = id ? project?.entities.entries.get(id)?.decl.fields?.name : undefined
    return { label: typeof name === 'string' ? `${name} (pc)` : 'pc', kind: 'entity' }
  }
  const name = project?.entities.entries.get(speaker)?.decl.fields?.name
  if (typeof name === 'string') return { label: name, kind: 'entity' }
  return { label: speaker, kind: 'role' }
}
