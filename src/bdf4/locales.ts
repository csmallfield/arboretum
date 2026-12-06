/*
 * bdf4/locales.ts — translations (§11): the source revision a translation
 * was made from, the checks on strings files, and the per-locale status of
 * every line.
 *
 *   sourceRev(text)       the first 8 hex digits of the SHA-256 of the source
 *                         text's UTF-8 bytes — any tool computes the same
 *   lineStatus(…)         missing | stale | ok for one line in one locale
 *   validateLocales(project, conv)   the checks of one conversation's
 *                         strings files (run with the conversation's own checks,
 *                         so the workspace re-runs them when either changes)
 *   validateOrphanStrings(project)   strings files of no conversation
 *
 * Diagnostics: locale.unknown (a strings folder for a locale project.json does
 * not list), locale.orphan_file, locale.orphan (a translation of a uid that is
 * not a line of the conversation), locale.stale (info: the source changed since
 * the translation was made), locale.missing (info: lines a started strings
 * file still lacks, one per file — a conversation with no strings file in a
 * locale is untranslated, not reported); a translation's text
 * is checked like the source (placeholders in the line's scope).
 */

import { at, diag, type Diagnostic } from './diagnostics'
import { conversationScopes, type LoadedConversation, type Project } from './model'
import { sha256 } from './sha256'
import { linesOf } from './sites'
import { checkText } from './text'
import type { Translation } from './types'

/** The source revision of a text: first 8 hex digits of SHA-256 over its UTF-8 bytes. */
export function sourceRev(text: string): string {
  return sha256(text).slice(0, 8)
}

export type LineStatus = 'missing' | 'stale' | 'ok'

export function lineStatus(sourceText: string, t: Translation | undefined): LineStatus {
  if (!t) return 'missing'
  return t.source_rev === sourceRev(sourceText) ? 'ok' : 'stale'
}

/** The locales a project translates into (project.json `locales`, without the source locale). */
export function targetLocales(project: Pick<Project, 'config'>): string[] {
  const src = project.config?.source_locale
  return (project.config?.locales ?? []).filter(l => l !== src)
}

export function validateLocales(project: Project, conv: LoadedConversation): Diagnostic[] {
  const out: Diagnostic[] = []
  const lines = new Map<string, { text: string; path: string; node: (typeof conv.file.nodes)[number] }>()
  for (const { line, node, path } of linesOf(conv.file)) lines.set(line.uid, { text: line.text, path, node })
  const scopes = conversationScopes(project, conv.file)
  const listed = new Set(targetLocales(project))
  const files = project.translations.get(conv.address) ?? []
  for (const f of files) {
    if (!listed.has(f.locale)) out.push(diag('locale.unknown', `project.json does not list the locale "${f.locale}"`, { file: f.path }))
    for (const [uid, t] of Object.entries(f.file.strings)) {
      const p = at('strings', uid)
      const line = lines.get(uid)
      if (!line) { out.push(diag('locale.orphan', `${uid} is not a line of ${conv.address}`, { file: f.path, path: p, uid })); continue }
      for (const d of checkText(t.text, scopes.node(line.node)).diagnostics) out.push(diag(d.code, d.message, { file: f.path, path: at(p, 'text'), uid, ...(d.span ? { span: d.span } : {}) }))
      if (t.source_rev !== sourceRev(line.text)) out.push(diag('locale.stale', `the source of ${uid} changed since it was translated`, { file: f.path, path: at(p, 'source_rev'), uid }))
    }
  }
  // a conversation not translated into a locale at all has no strings file there: that is not reported
  // (the line sheet shows it); one that has been started reports what it still lacks
  for (const f of files) {
    if (!listed.has(f.locale)) continue
    const missing = [...lines.keys()].filter(u => !f.file.strings[u])
    if (missing.length) out.push(diag('locale.missing', `${missing.length} of ${lines.size} line${lines.size === 1 ? '' : 's'} have no ${f.locale} translation yet`, { file: f.path }))
  }
  return out
}

/** Strings files whose conversation does not exist. */
export function validateOrphanStrings(project: Project): Diagnostic[] {
  const out: Diagnostic[] = []
  for (const [address, files] of project.translations) {
    if (project.index.conversationByAddress.has(address)) continue
    for (const f of files) out.push(diag('locale.orphan_file', `no conversation ${address} for these translations`, { file: f.path }))
  }
  return out
}
