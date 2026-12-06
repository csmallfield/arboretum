/*
 * store/playStore.ts — Playtest for React: the current PlayController, the
 * run options the panel edits, and whether the run is stale.
 *
 * A run is built from the project as it is when Play is pressed (unsaved
 * edits included). When the project changes afterwards the run is STALE
 * (its revision is older than the doc's); the panel says so and restarts on
 * one click — or replays to the same point: the same start, seed and
 * inputs on the current project (`replaySame`), so a writer can fix a line
 * and see it again where they were in one click. A project with errors
 * cannot be built: `buildErrors` lists them so the panel can offer to jump
 * to each.
 */

import { create } from 'zustand'
import type { Diagnostic } from '@/bdf4'
import { fitOptions } from '@/editor/play/defaults'
import { PlayController, type Input, type RunOptions, type StartPoint } from '@/editor/play/PlayController'
import { settleChecks, useProjectStore } from './projectStore'

export type PlayTab = 'dialogue' | 'state' | 'tools'

interface PlayState {
  controller: PlayController | null
  /** bumped whenever the controller changes */
  version: number
  buildErrors: Diagnostic[]
  /** the project revision the build errors were found at (editor/play/buildErrors.ts) */
  buildRevision: number
  tab: PlayTab
  options: RunOptions
  autoCommands: boolean
  keepState: boolean
  follow: boolean
  /** the last save from the Tools tab, as JSON text (editable before restoring) */
  savedBlob: string
  setSavedBlob: (text: string) => void

  play: (point: StartPoint, options?: Partial<RunOptions>, fresh?: boolean) => void
  /** restart on the current project from the same inputs (to the same point, if they still apply) */
  replaySame: () => void
  input: (i: Input) => void
  restart: () => void
  stepBack: () => void
  setTab: (t: PlayTab) => void
  setOptions: (o: Partial<RunOptions>) => void
  setFlag: (flag: 'autoCommands' | 'keepState' | 'follow', on: boolean) => void
}

let unsubscribe: (() => void) | null = null

export const usePlayStore = create<PlayState>((set, get) => ({
  controller: null,
  version: 0,
  buildErrors: [],
  buildRevision: -1,
  tab: 'dialogue',
  options: { seed: 1 },
  autoCommands: false,
  keepState: false,
  follow: true,
  savedBlob: '',
  setSavedBlob: text => set({ savedBlob: text }),

  play(point, options, fresh = false) {
    settleChecks()
    const doc = useProjectStore.getState().doc
    if (!doc) return
    const merged = { ...get().options, ...options }
    // entry and node starts: a partner and roles that fit the conversation (defaults when not chosen)
    const opts = point.kind === 'entry' || point.kind === 'node' || point.kind === 'scenario' ? { ...merged, ...fitOptions(doc.project, point.conversation, merged) } : merged
    const built = PlayController.build(doc.project, doc.revision)
    if (!built.ok) { set({ buildErrors: built.errors, buildRevision: doc.revision, controller: null, options: opts, version: get().version + 1 }); return }
    const previous = get().controller
    const c = built.controller
    c.autoCommands = get().autoCommands
    unsubscribe?.()
    unsubscribe = c.subscribe(() => set({ version: c.version }))
    c.start(point, opts, !fresh && get().keepState && previous ? previous : undefined)
    set({ controller: c, buildErrors: [], options: opts, version: get().version + 1, tab: get().tab === 'tools' ? 'tools' : get().tab })
  },

  input(i) {
    get().controller?.input(i)
  },

  restart() {
    const c = get().controller
    const doc = useProjectStore.getState().doc
    if (!c?.point) return
    // a stale run restarts on a fresh build of the current project
    if (doc && c.revision !== doc.revision) get().play(c.point, c.options)
    else c.restart()
  },

  stepBack() {
    get().controller?.stepBack()
  },

  replaySame() {
    const c = get().controller
    if (!c?.point) return
    const inputs = [...c.inputs]
    get().play(c.point, c.options, true)
    const next = get().controller
    if (next && next !== c) next.replay(inputs)
  },

  setTab: tab => set({ tab }),
  setOptions: o => set(s => ({ options: { ...s.options, ...o } })),
  setFlag: (flag, on) => {
    set({ [flag]: on } as Pick<PlayState, typeof flag>)
    const c = get().controller
    if (flag === 'autoCommands' && c) {
      c.autoCommands = on
      if (on && c.step.kind === 'command') c.input({ k: 'command' })
    }
  },
}))
