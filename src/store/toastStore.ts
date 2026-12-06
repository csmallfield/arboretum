/*
 * store/toastStore.ts — transient notifications (bottom-right stack).
 *
 * push() adds one that dismisses itself after a few seconds (errors stay
 * longer); the `toast` helpers call it from anywhere without a hook.
 */

import { create } from 'zustand'

export type ToastKind = 'success' | 'info' | 'warning' | 'error'

export interface Toast {
  id:      string
  message: string
  kind:    ToastKind
  /** a button on the toast (Undo after a delete) */
  action?: { label: string; run: () => void }
  /** more lines (what a delete cleared) */
  details?: string[]
}

interface ToastStore {
  toasts: Toast[]
  push:   (message: string, kind?: ToastKind, extra?: Pick<Toast, 'action' | 'details'>) => void
  remove: (id: string) => void
}

const AUTO_DISMISS_MS = 3000
const ERROR_DISMISS_MS = 7000
const ACTION_DISMISS_MS = 8000
let nextId = 1

export const useToastStore = create<ToastStore>((set) => ({
  toasts: [],

  push: (message, kind = 'success', extra = {}) => {
    const id = String(nextId++)
    set(s => ({ toasts: [...s.toasts.slice(-4), { id, message, kind, ...extra }] }))
    setTimeout(() => {
      set(s => ({ toasts: s.toasts.filter(t => t.id !== id) }))
    }, kind === 'error' ? ERROR_DISMISS_MS : extra.action ? ACTION_DISMISS_MS : AUTO_DISMISS_MS)
  },

  remove: (id) =>
    set(s => ({ toasts: s.toasts.filter(t => t.id !== id) })),
}))

// Convenience helper — call from anywhere without a hook
export const toast = {
  success: (msg: string) => useToastStore.getState().push(msg, 'success'),
  info:    (msg: string) => useToastStore.getState().push(msg, 'info'),
  warning: (msg: string, details?: string[]) => useToastStore.getState().push(msg, 'warning', details?.length ? { details } : {}),
  error:   (msg: string) => useToastStore.getState().push(msg, 'error'),
  /** an info toast with a button (Undo) and optional detail lines */
  action:  (msg: string, action: Toast['action'], details?: string[]) => useToastStore.getState().push(msg, 'info', { action, details }),
}
