/*
 * store/themeStore.ts — dark / light theme, persisted in localStorage and
 * applied to <html data-theme> (tokens.css switches on it) before first paint.
 */

import { create } from 'zustand'

type Theme = 'dark' | 'light'

function applyTheme(theme: Theme) {
  document.documentElement.setAttribute('data-theme', theme)
}

const _stored = (typeof localStorage !== 'undefined'
  ? localStorage.getItem('arboretum_theme')
  : null) as Theme | null
applyTheme(_stored ?? 'dark')

interface ThemeStore {
  theme: Theme
  toggle: () => void
}

export const useThemeStore = create<ThemeStore>((set, get) => ({
  theme: _stored ?? 'dark',
  toggle: () => {
    const next: Theme = get().theme === 'dark' ? 'light' : 'dark'
    applyTheme(next)
    try { localStorage.setItem('arboretum_theme', next) } catch { /* ignore */ }
    set({ theme: next })
  },
}))
