import { create } from 'zustand'
import { DialogueRuntime, type Step, type TraceEvent } from '@/lib/runtime'
import type { Value } from '@/lib/expr'
import type { ComposedModel, Key } from '@/types/model'
import { useProjectStore, entryConvKey } from '@/store/projectStore'
import { useGraphStore } from '@/store/graphStore'
import { useSelectionStore } from '@/store/selectionStore'

/*
 * playStore — the Playtest session. It owns one DialogueRuntime (lib/runtime,
 * the same interpreter an engine port would mirror) and flattens what it does
 * into a transcript the PlayPanel renders. The runtime is mutable, so `tick`
 * is bumped after every call to re-render subscribers.
 *
 * A session plays the model as it was when the session started; `stale` tells
 * the panel the project has been edited since, so it can offer a restart.
 */

export type TranscriptItem =
  | { kind: 'line'; speaker: string | null; text: string; entryKey: Key }
  | { kind: 'choice'; text: string; entryKey?: Key }
  | { kind: 'trace'; event: TraceEvent }
  | { kind: 'end'; reason: string; message: string }

type StartAt = { conversation: Key } | { entry: Key }

interface PlayStore {
  open: boolean
  rt: DialogueRuntime | null
  tick: number
  transcript: TranscriptItem[]
  startedAt: StartAt | null
  follow: boolean
  showTrace: boolean
  /** variable + inventory state carried across restarts when "keep state" is on */
  keepState: boolean

  setOpen: (v: boolean) => void
  toggle: () => void
  start: (at: StartAt) => void
  restart: () => void
  advance: () => void
  choose: (i: number) => void
  rollCheck: () => void
  resolveCheck: (success: boolean) => void
  setVar: (name: string, value: Value) => void
  setItem: (id: string, count: number) => void
  resetState: () => void
  setFollow: (v: boolean) => void
  setShowTrace: (v: boolean) => void
  setKeepState: (v: boolean) => void
  isStale: (model: ComposedModel | null) => boolean
}

let traceCursor = 0

export const usePlayStore = create<PlayStore>((set, get) => {
  /** Append everything new the runtime produced, then follow it on the canvas. */
  const absorb = (step: Step) => {
    const { rt, transcript, follow } = get()
    if (!rt) return
    const next = [...transcript]
    for (; traceCursor < rt.trace.length; traceCursor++) {
      const ev = rt.trace[traceCursor]
      if (ev.kind === 'choice') next.push({ kind: 'choice', text: ev.message, entryKey: ev.entryKey })
      else next.push({ kind: 'trace', event: ev })
    }
    if (step.type === 'line') next.push({ kind: 'line', speaker: step.speaker, text: step.text, entryKey: step.entryKey })
    if (step.type === 'end') next.push({ kind: 'end', reason: step.reason, message: step.message })
    set(s => ({ transcript: next, tick: s.tick + 1 }))
    if (follow && rt.current && rt.model.entries[rt.current]) focusEntry(rt.current)
  }

  return {
    open: false,
    rt: null,
    tick: 0,
    transcript: [],
    startedAt: null,
    follow: true,
    showTrace: true,
    keepState: false,

    setOpen: (v) => set({ open: v }),
    toggle: () => set(s => ({ open: !s.open })),

    start: (at) => {
      const model = useProjectStore.getState().model
      if (!model) return
      const prev = get().rt
      const carry = get().keepState && prev
      const rt = new DialogueRuntime(model, carry
        ? { variables: Object.fromEntries(Object.entries(prev.vars).filter(([n]) => n in model.variables)), inventory: prev.inventory }
        : { inventory: prev?.inventory })
      traceCursor = 0
      set({ rt, transcript: [], startedAt: at, open: true })
      absorb(rt.start(at))
    },
    restart: () => { const at = get().startedAt; if (at) get().start(at) },

    advance: () => { const rt = get().rt; if (rt) absorb(rt.advance()) },
    choose: (i) => { const rt = get().rt; if (rt) absorb(rt.choose(i)) },
    rollCheck: () => {
      const rt = get().rt
      if (!rt || rt.step.type !== 'check') return
      const r = rt.rollCheck()
      rt.trace.push({ kind: 'note', message: r.detail, entryKey: rt.step.entryKey })
      absorb(rt.resolveCheck(r.success))
    },
    resolveCheck: (success) => { const rt = get().rt; if (rt) absorb(rt.resolveCheck(success)) },

    setVar: (name, value) => { const rt = get().rt; if (rt) { rt.setVar(name, value); set(s => ({ tick: s.tick + 1 })) } },
    setItem: (id, count) => {
      const rt = get().rt
      if (!rt) return
      if (count > 0) rt.inventory[id] = count; else delete rt.inventory[id]
      set(s => ({ tick: s.tick + 1 }))
    },
    resetState: () => { const rt = get().rt; if (rt) { rt.resetVariables(); rt.inventory = {}; set(s => ({ tick: s.tick + 1 })) } },

    setFollow: (v) => set({ follow: v }),
    setShowTrace: (v) => set({ showTrace: v }),
    setKeepState: (v) => set({ keepState: v }),
    isStale: (model) => { const rt = get().rt; return !!rt && !!model && rt.model !== model },
  }
})

/** Select an entry on the canvas, switching graph if it lives in another one. */
export function focusEntry(entryKey: Key): void {
  const graph = useGraphStore.getState()
  const conv = entryConvKey(entryKey)
  if (graph.activeConversation !== conv) graph.setActiveConversation(conv)
  useSelectionStore.getState().select(entryKey)
  useGraphStore.getState().setInspectorTarget({ kind: 'entry', key: entryKey })
}
