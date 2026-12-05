import { create } from 'zustand'
import type { Problem } from '@/lib/validate'
import { validate } from '@/lib/validate'
import type { ComposedModel } from '@/types/model'

/*
 * validationStore — live refcheck results (design §13). projectStore calls
 * recompute() after model mutations; the problems panel and inline badges read
 * from here. Cheap at single-conversation scale; if it ever isn't, debounce.
 */
interface ValidationStore {
  problems: Problem[]
  recompute: (model: ComposedModel | null, loadNotes?: string[]) => void
  errorCount: () => number
  warnCount: () => number
}

export const useValidationStore = create<ValidationStore>((set, get) => ({
  problems: [],
  recompute: (model, loadNotes = []) => set({
    problems: model
      ? [
          ...loadNotes.map<Problem>(n => ({ severity: 'error', message: `on load: ${n}`, target: { kind: 'project' } })),
          ...validate(model),
        ]
      : [],
  }),
  errorCount: () => get().problems.filter(p => p.severity === 'error').length,
  warnCount:  () => get().problems.filter(p => p.severity === 'warning').length,
}))
