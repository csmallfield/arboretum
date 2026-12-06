/*
 * store/dialogStore.ts — the app's own dialogs (never the browser's prompt,
 * confirm or alert): a question with an optional list of details (the
 * usages a delete would leave dangling, what a type change breaks) and
 * optional fields (a name, a file), answered with the field values or null
 * for Cancel. One dialog at a time; components/Dialog renders it.
 *
 *   const r = await ask({ title: 'New folder', fields: [{ key: 'name', label: 'name' }], confirm: 'Create' })
 *   if (r) … r.name …
 */

import { create } from 'zustand'

export interface DialogField {
  key: string
  label: string
  value?: string
  placeholder?: string
  /** a select instead of a text input */
  options?: readonly (string | { value: string; label: string })[]
  /** a message when the value is not acceptable (blocks confirm) */
  validate?: (v: string, all: Record<string, string>) => string | null
  mono?: boolean
}

export interface DialogSpec {
  title: string
  message?: string
  /** a list shown under the message (usages, problems) */
  details?: string[]
  fields?: DialogField[]
  confirm: string
  /** the cancel button's label; '' for none (a notice) */
  cancel?: string
  danger?: boolean
  testId?: string
}

interface Open extends DialogSpec { resolve: (r: Record<string, string> | null) => void }

interface DialogState {
  open: Open | null
  ask: (spec: DialogSpec) => Promise<Record<string, string> | null>
  close: (r: Record<string, string> | null) => void
}

export const useDialogStore = create<DialogState>((set, get) => ({
  open: null,
  ask: spec => new Promise(resolve => {
    get().open?.resolve(null)
    set({ open: { ...spec, resolve } })
  }),
  close: r => {
    const o = get().open
    set({ open: null })
    o?.resolve(r)
  },
}))

/** Ask a question in the app's dialog; resolves to the field values (or {}) on confirm, null on cancel. */
export const ask = (spec: DialogSpec) => useDialogStore.getState().ask(spec)

/** A yes/no question; resolves true on confirm. */
export const confirmDialog = async (spec: Omit<DialogSpec, 'fields'>) => (await ask(spec)) !== null
