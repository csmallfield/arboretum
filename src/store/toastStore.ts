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
}

interface ToastStore {
  toasts: Toast[]
  push:   (message: string, kind?: ToastKind) => void
  remove: (id: string) => void
}

const AUTO_DISMISS_MS = 3000
const ERROR_DISMISS_MS = 7000
let nextId = 1

export const useToastStore = create<ToastStore>((set) => ({
  toasts: [],

  push: (message, kind = 'success') => {
    const id = String(nextId++)
    set(s => ({ toasts: [...s.toasts, { id, message, kind }] }))
    setTimeout(() => {
      set(s => ({ toasts: s.toasts.filter(t => t.id !== id) }))
    }, kind === 'error' ? ERROR_DISMISS_MS : AUTO_DISMISS_MS)
  },

  remove: (id) =>
    set(s => ({ toasts: s.toasts.filter(t => t.id !== id) })),
}))

// Convenience helper — call from anywhere without a hook
export const toast = {
  success: (msg: string) => useToastStore.getState().push(msg, 'success'),
  info:    (msg: string) => useToastStore.getState().push(msg, 'info'),
  warning: (msg: string) => useToastStore.getState().push(msg, 'warning'),
  error:   (msg: string) => useToastStore.getState().push(msg, 'error'),
}
