/*
 * main.tsx — the entry point: fonts, tokens and global styles, the theme
 * applied before first paint, and the App.
 */

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter'
import '@fontsource-variable/fraunces'
import './styles/tokens.css'
import './styles/globals.css'
// Importing the theme store applies the persisted (or default dark) theme to
// <html> before first paint.
import '@/store/themeStore'
import { App } from './App'

const root = document.getElementById('root')
if (!root) throw new Error('Root element #root not found')

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
