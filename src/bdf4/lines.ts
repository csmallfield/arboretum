/*
 * bdf4/lines.ts — every line of a project as a row (Line variants and
 * Choice options), for the line sheet and for recording / translation
 * exports; word counts; and CSV (RFC 4180) written and read.
 *
 *   lineRows(project)            one row per line, conversations in address order
 *   wordCount(text)              words a speaker says: placeholders count as one
 *   toCsv(rows, { bom })         rows of cells → CSV text (quotes where needed, CRLF)
 *   parseCsv(text)               CSV text → rows of cells (a BOM is ignored)
 *   linesCsv / importTranslationsCsv   recording and translation sheets out and back in
 *   translationsOf, setTranslation, markReviewed   per-locale cells for the line sheet
 */

import { at } from './diagnostics'
import { FORMAT, stringsPath, VERSION } from './files'
import { lineStatus, sourceRev, type LineStatus } from './locales'
import type { Project } from './model'
import type { RefactorResult } from './refactor'
import { linesOf } from './sites'
import { parseText } from './text'
import type { StringsFile, Translation } from './types'

export interface LineRow {
  uid: string
  conversation: string
  /** the conversation file */
  file: string
  /** the line's member path in the file (nodes[2].variants[0]) */
  path: string
  node: string
  kind: 'variant' | 'option'
  speaker: string
  text: string
  direction: string
  context: string
  tags: string[]
  words: number
}

export function wordCount(text: string): number {
  const plain = text.replace(/\{[^{}]*(\{[^{}]*\}[^{}]*)*\}/g, ' x ').replace(/\\[{}#\\]/g, '')
  return plain.split(/\s+/).filter(w => /[\p{L}\p{N}]/u.test(w)).length
}

export function lineRows(project: Project): LineRow[] {
  const out: LineRow[] = []
  for (const c of project.conversations) {
    for (const { line, node, path } of linesOf(c.file)) {
      out.push({
        uid: line.uid, conversation: c.address, file: c.path, path, node: node.uid,
        kind: node.type === 'line' ? 'variant' : 'option',
        speaker: node.type === 'line' ? node.speaker : 'pc',
        text: line.text, direction: line.direction ?? '', context: line.context ?? '',
        tags: [...(node.tags ?? []), ...(line.tags ?? [])], words: wordCount(line.text),
      })
    }
  }
  return out
}

/** A line's text member path. */
export const textPath = (row: Pick<LineRow, 'path'>) => at(row.path, 'text')

const needsQuotes = (s: string) => /[",\r\n]/.test(s) || /^\s|\s$/.test(s)

/** CSV text (RFC 4180: CRLF line ends, fields with commas, quotes or line breaks quoted, quotes doubled). */
export function toCsv(rows: readonly (readonly string[])[], opts: { bom?: boolean } = {}): string {
  const body = rows.map(r => r.map(c => (needsQuotes(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(',')).join('\r\n')
  return (opts.bom ? '﻿' : '') + body + '\r\n'
}

/** Parse CSV text into rows of cells; quoted fields may hold commas, quotes ("") and line breaks. */
export function parseCsv(text: string): string[][] {
  const s = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (quoted) {
      if (ch === '"') { if (s[i + 1] === '"') { cell += '"'; i++ } else quoted = false }
      else cell += ch
      continue
    }
    if (ch === '"' && cell === '') quoted = true
    else if (ch === ',') { row.push(cell); cell = '' }
    else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && s[i + 1] === '\n') i++
      row.push(cell); rows.push(row); row = []; cell = ''
    } else cell += ch
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row) }
  return rows
}

// ───────────────────────── exports and imports ─────────────────────────

/** A row's translation into a locale and its status. */
export interface LocaleCell { text: string; status: LineStatus }

/** Each line's translation and status per locale (missing when the locale has no entry for it). */
export function translationsOf(project: Project, rows: readonly LineRow[], locales: readonly string[]): Map<string, Record<string, LocaleCell>> {
  const byConv = new Map<string, Map<string, Record<string, Translation>>>()
  for (const [address, files] of project.translations) {
    const m = new Map<string, Record<string, Translation>>()
    for (const f of files) m.set(f.locale, f.file.strings)
    byConv.set(address, m)
  }
  const out = new Map<string, Record<string, LocaleCell>>()
  for (const r of rows) {
    const cells: Record<string, LocaleCell> = {}
    for (const l of locales) {
      const t = byConv.get(r.conversation)?.get(l)?.[r.uid]
      cells[l] = { text: t?.text ?? '', status: lineStatus(r.text, t) }
    }
    out.set(r.uid, cells)
  }
  return out
}

export const CSV_COLUMNS = ['uid', 'conversation', 'speaker', 'text', 'direction', 'context', 'tags', 'words'] as const

/**
 * Lines as CSV for recording scripts and translators: the columns above, then per locale its translation
 * and status (`<locale>` and `<locale> status`). One header row.
 */
export function linesCsv(project: Project, rows: readonly LineRow[], locales: readonly string[], opts: { bom?: boolean } = {}): string {
  const tr = translationsOf(project, rows, locales)
  const header = [...CSV_COLUMNS, ...locales.flatMap(l => [l, `${l} status`])]
  const body = rows.map(r => [r.uid, r.conversation, r.speaker, r.text, r.direction, r.context, r.tags.join(' '), String(r.words), ...locales.flatMap(l => [tr.get(r.uid)![l].text, tr.get(r.uid)![l].status])])
  return toCsv([header, ...body], opts)
}

export interface ImportPreview { uid: string; conversation: string; before: string; after: string; status: LineStatus }

/**
 * Read a translation CSV back for one locale: rows are matched by `uid`; the translation comes from the
 * column named after the locale (else `translation`). Every imported translation gets the current
 * source's revision (it was made from this text). Unknown uids and empty cells are reported, not applied.
 * Returns the strings-file changes (one refactoring) and a preview of each change.
 */
export function importTranslationsCsv(project: Project, files: Readonly<Record<string, unknown>>, csv: string, locale: string): RefactorResult & { preview?: ImportPreview[] } {
  const rows = parseCsv(csv)
  if (rows.length < 2) return { ok: false, error: 'the CSV has no rows' }
  const header = rows[0].map(h => h.trim())
  const ui = header.indexOf('uid')
  const ti = header.indexOf(locale) >= 0 ? header.indexOf(locale) : header.indexOf('translation')
  if (ui < 0) return { ok: false, error: 'the CSV has no "uid" column' }
  if (ti < 0) return { ok: false, error: `the CSV has no "${locale}" (or "translation") column` }
  const changes: Record<string, unknown> = {}
  const preview: ImportPreview[] = []
  const report: string[] = []
  const unknown: string[] = []
  let empty = 0
  for (const row of rows.slice(1)) {
    const uid = (row[ui] ?? '').trim()
    if (!uid) continue
    const text = row[ti] ?? ''
    const home = project.index.lineByUid.get(uid)
    if (!home) { unknown.push(uid); continue }
    if (!text.trim()) { empty++; continue }
    const address = home.conversation.address
    const path = stringsPath(locale, address)
    const sf = (changes[path] ?? files[path] ?? { format: FORMAT, version: VERSION, strings: {} }) as StringsFile
    const prev = sf.strings[uid]
    const rev = sourceRev(home.line.text)
    if (prev?.text === text && prev.source_rev === rev) continue
    if (parseText(text).diagnostics.length) { report.push(`${uid}: not imported (the translation does not parse)`); continue }
    changes[path] = { ...sf, strings: { ...sf.strings, [uid]: { ...prev, text, source_rev: rev } } }
    preview.push({ uid, conversation: address, before: prev?.text ?? '', after: text, status: lineStatus(home.line.text, prev) })
  }
  report.unshift(`${preview.length} translation${preview.length === 1 ? '' : 's'} to import into ${locale}`)
  if (unknown.length) report.push(`${unknown.length} unknown uid${unknown.length === 1 ? '' : 's'} (not lines of this project): ${unknown.slice(0, 10).join(', ')}${unknown.length > 10 ? '…' : ''}`)
  if (empty) report.push(`${empty} empty translation${empty === 1 ? '' : 's'} skipped`)
  return { ok: true, changes, report, preview }
}

/** Mark a translation reviewed: its source_rev becomes the current source's (status ok). Null when there is none. */
export function markReviewed(project: Project, files: Readonly<Record<string, unknown>>, locale: string, uid: string): Record<string, unknown> | null {
  const home = project.index.lineByUid.get(uid)
  if (!home) return null
  const path = stringsPath(locale, home.conversation.address)
  const sf = files[path] as StringsFile | undefined
  const t = sf?.strings[uid]
  if (!sf || !t) return null
  return { [path]: { ...sf, strings: { ...sf.strings, [uid]: { ...t, source_rev: sourceRev(home.line.text) } } } }
}

/** Set (or, with '', remove) a line's translation; a new or edited translation is made from the current source. */
export function setTranslation(project: Project, files: Readonly<Record<string, unknown>>, locale: string, uid: string, text: string): Record<string, unknown | null> | null {
  const home = project.index.lineByUid.get(uid)
  if (!home) return null
  const path = stringsPath(locale, home.conversation.address)
  const sf = (files[path] ?? { format: FORMAT, version: VERSION, strings: {} }) as StringsFile
  const strings = { ...sf.strings }
  if (text === '') delete strings[uid]
  else strings[uid] = { ...strings[uid], text, source_rev: sourceRev(home.line.text) }
  if (!Object.keys(strings).length) return files[path] ? { [path]: null } : {}
  return { [path]: { ...sf, strings } }
}
