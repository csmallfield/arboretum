/// <reference types="vite/client" />
/* vite-env.d.ts — Vite's client types, and the side-effect font packages (imported for their CSS). */

declare module '@fontsource-variable/inter'
declare module '@fontsource-variable/fraunces'

/** Set (to anything) only for a measurement build: lets ?synthetic=<n> open the generated scale project (store/projectStore.ts). */
interface ImportMetaEnv { readonly VITE_ARBORETUM_SYNTHETIC?: string }
