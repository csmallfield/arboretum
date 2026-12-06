/*
 * bdf4/files.ts — which files make up a project and how each is read.
 *
 * One table maps a file's suffix to its kind, the folder it must live in and
 * the shape (shapes.ts) of its root object. The loader, the formatter's
 * callers and the misplaced-file check all use this table.
 *
 *   project.json                       the project root file
 *   schema/**\/*.schema.json            declarations, merged
 *   entities/**\/*.entities.json        entities, merged
 *   rules/**\/*.rules.json              named, typed expressions, merged
 *   dialogue/**\/*.conv.json            one conversation each; address = path
 *   dialogue/**\/*.layout.json          editor data beside a conversation
 *   locales/<locale>/**\/*.strings.json one conversation's translations (§11)
 *
 * Other files (tests/, README, …) are not loaded.
 */

import type { ShapeName } from './shapes'

export type FileKind = 'project' | 'schema' | 'entities' | 'rules' | 'conversation' | 'layout' | 'strings'

interface FileKindInfo { kind: FileKind; suffix: string; folder: string | null; shape: ShapeName }

export const FILE_KINDS: readonly FileKindInfo[] = [
  { kind: 'schema', suffix: '.schema.json', folder: 'schema/', shape: 'schema' },
  { kind: 'entities', suffix: '.entities.json', folder: 'entities/', shape: 'entities' },
  { kind: 'rules', suffix: '.rules.json', folder: 'rules/', shape: 'rules' },
  { kind: 'conversation', suffix: '.conv.json', folder: 'dialogue/', shape: 'conversation' },
  { kind: 'layout', suffix: '.layout.json', folder: 'dialogue/', shape: 'layout' },
  { kind: 'strings', suffix: '.strings.json', folder: 'locales/', shape: 'strings' },
]

export const PROJECT_FILE = 'project.json'

/** The current format identity every source file declares. */
export const FORMAT = 'bdf'
export const VERSION = '0.4'

export function shapeOfKind(kind: FileKind): ShapeName {
  return kind === 'project' ? 'project' : FILE_KINDS.find(k => k.kind === kind)!.shape
}

/**
 * Classify a project-relative path. Returns null for files BDF does not load,
 * and `misplaced: true` for a BDF file outside the folder of its kind.
 */
export function classifyPath(path: string): { kind: FileKind; misplaced: boolean } | null {
  if (path === PROJECT_FILE) return { kind: 'project', misplaced: false }
  for (const k of FILE_KINDS) {
    if (path.endsWith(k.suffix)) return { kind: k.kind, misplaced: k.folder !== null && !path.startsWith(k.folder) }
  }
  return null
}

/** dialogue/inn/marta.conv.json → inn/marta */
export function conversationAddress(path: string): string {
  return path.slice('dialogue/'.length, -'.conv.json'.length)
}

/** dialogue/inn/marta.layout.json → dialogue/inn/marta.conv.json */
export function conversationPathForLayout(layoutPath: string): string {
  return layoutPath.slice(0, -'.layout.json'.length) + '.conv.json'
}

/** locales/de/inn/marta.strings.json → { locale: de, address: inn/marta } (null when the path has no locale folder) */
export function stringsTarget(path: string): { locale: string; address: string } | null {
  const m = /^locales\/([^/]+)\/(.+)\.strings\.json$/.exec(path)
  return m ? { locale: m[1], address: m[2] } : null
}

/** The strings file of a conversation in a locale. */
export const stringsPath = (locale: string, address: string) => `locales/${locale}/${address}.strings.json`
