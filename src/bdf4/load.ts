/*
 * bdf4/load.ts — reads a project directory into a Project.
 *
 * Loading never throws on bad content. Every file is read, parsed and
 * structure-checked on its own, so one broken file costs only itself:
 *
 *   1. classify each listed path (files.ts); BDF files in the wrong folder
 *      are reported and skipped;
 *   2. parse JSON (json.ts) — syntax errors and duplicate keys carry the
 *      file, line and column;
 *   3. check format/version and structure (structure.ts), keeping what is
 *      sound;
 *   4. compare each file's text with the canonical writer's output
 *      (format.ts, with the context of every schema file read) and report
 *      format.not_canonical if they differ;
 *   5. merge every schema file and every entities file — a name declared twice
 *      is decl.duplicate naming both files;
 *   6. attach each layout file to its sibling conversation;
 *   7. build the indexes (indexes.ts).
 *
 * Semantic checks are validate.ts's job; validateProject() returns these
 * load diagnostics together with its own.
 *
 * The steps are exported one by one (readFile, canonicalDiagnostic,
 * assembleProject) so workspace.ts can redo only what an edit touches.
 */

import { at, diag, type Diagnostic } from './diagnostics'
import { classifyPath, conversationAddress, conversationPathForLayout, FORMAT, PROJECT_FILE, shapeOfKind, stringsTarget, VERSION, type FileKind } from './files'
import { formatContext, formatFile, type FormatContext } from './format'
import type { BdfFs } from './fs'
import { noteDep, TrackedMap } from './deps'
import { buildIndex, type IndexDeps } from './indexes'
import { isJsonObject, parseJson, type JsonValue } from './json'
import type { LoadedConversation, LocaleStrings, Project, SourceFile } from './model'
import type { EntityView, Declared, SchemaView } from './scope'
import { checkField, type StructureContext } from './structure'
import type { EntityDecl, EntitiesFile, ConversationFile, LayoutFile, ProjectFile, RulesFile, SchemaFile, StringsFile } from './types'

/** One file read on its own: its source, the structure-checked value (absent on a syntax error) and what it reported. */
export interface ParsedFile {
  file: SourceFile
  value: unknown
  dropped: Set<string>
  clean: boolean
  /** JSON, format/version and structure problems of this file, in the order found */
  diagnostics: Diagnostic[]
}

export function loadProject(fs: BdfFs): Project {
  const diagnostics: Diagnostic[] = []
  const parsed: ParsedFile[] = []

  for (const path of [...fs.list()].sort()) {
    const cls = classifyPath(path)
    if (!cls) continue
    if (cls.misplaced) {
      diagnostics.push(misplacedDiagnostic(path, cls.kind))
      continue
    }
    let text: string
    try { text = fs.read(path) } catch (e) {
      diagnostics.push(diag('json.syntax', `could not read file: ${(e as Error).message}`, { file: path }))
      continue
    }
    const p = readFile(path, cls.kind, text)
    diagnostics.push(...p.diagnostics)
    parsed.push(p)
  }

  // canonical form depends on declarations in schema files (a command's args, a model's outcomes)
  const ctx = schemaFormatContext(parsed)
  for (const p of parsed) {
    const d = canonicalDiagnostic(p, ctx)
    if (d) diagnostics.push(d)
  }
  return assembleProject(parsed, diagnostics)
}

/** file.misplaced for a BDF file outside its folder (it is not loaded). */
export function misplacedDiagnostic(path: string, kind: FileKind): Diagnostic {
  return diag('file.misplaced', `${path} is a ${kind} file outside its folder and was not loaded`, { file: path })
}

/** The format context of every readable schema file (command args and model outcomes follow their declarations). */
export function schemaFormatContext(parsed: readonly ParsedFile[]): FormatContext {
  return formatContext(parsed.filter(p => p.file.kind === 'schema' && p.file.raw !== undefined).map(p => p.file.raw))
}

/** format.not_canonical when the file's text is not what the canonical writer makes of it. */
export function canonicalDiagnostic(p: ParsedFile, ctx: FormatContext): Diagnostic | undefined {
  const f = p.file
  if (f.fromValue || f.raw === undefined || formatFile(shapeOfKind(f.kind), f.raw, ctx) === f.text) return undefined
  return diag('format.not_canonical', 'the file is not in canonical form; formatting it would change it', { file: f.path })
}

/**
 * Steps 5–7 of the header over files already read: merge the schema and entities, attach layouts,
 * build the indexes. `diagnostics` holds what reading reported; the problems found here are
 * appended to it, and it becomes the project's load diagnostics.
 */
export function assembleProject(parsed: readonly ParsedFile[], diagnostics: Diagnostic[], deps?: IndexDeps): Project {
  const files = new Map<string, SourceFile>()
  for (const p of parsed) files.set(p.file.path, p.file)
  const readable = parsed.filter(p => p.value !== undefined)

  const config = (readable.find(p => p.file.kind === 'project')?.value as ProjectFile | undefined) ?? null
  if (!files.has(PROJECT_FILE)) diagnostics.push(diag('file.missing_project', 'the project has no project.json', { file: PROJECT_FILE }))

  const { schema, entities } = mergeDeclarations(parsed, diagnostics)

  const layouts = new Map<string, ParsedFile>()
  for (const p of readable.filter(q => q.file.kind === 'layout')) layouts.set(conversationPathForLayout(p.file.path), p)

  const conversations: LoadedConversation[] = []
  for (const p of readable.filter(q => q.file.kind === 'conversation')) {
    const layout = layouts.get(p.file.path)
    layouts.delete(p.file.path)
    conversations.push({
      address: conversationAddress(p.file.path),
      path: p.file.path,
      file: p.value as ConversationFile,
      layout: layout?.value as LayoutFile | undefined,
      layoutPath: layout?.file.path,
      droppedUids: p.dropped,
      structurallyClean: p.clean,
    })
  }
  for (const [convPath, p] of layouts) {
    diagnostics.push(diag('file.orphan_layout', `no conversation ${convPath} for this layout file`, { file: p.file.path }))
  }
  conversations.sort((a, b) => (a.address < b.address ? -1 : a.address > b.address ? 1 : 0))

  const translations = new Map<string, LocaleStrings[]>()
  for (const p of readable.filter(q => q.file.kind === 'strings')) {
    const t = stringsTarget(p.file.path)
    if (!t) continue
    translations.set(t.address, [...(translations.get(t.address) ?? []), { ...t, path: p.file.path, file: p.value as StringsFile }])
  }

  const partial = { files, config, schema, entities, conversations, diagnostics, translations }
  return { ...partial, index: buildIndex(partial, deps) }
}

/** Step 5 alone: the merged schema (with rules) and entities of the readable files; decl.duplicate is appended to `out`. */
export function mergeDeclarations(parsed: readonly ParsedFile[], out: Diagnostic[]): { schema: SchemaView; entities: EntityView } {
  const readable = parsed.filter(p => p.value !== undefined)
  return {
    schema: mergeSchema(readable.filter(p => p.file.kind === 'schema'), readable.filter(p => p.file.kind === 'rules'), out),
    entities: mergeEntities(readable.filter(p => p.file.kind === 'entities'), out),
  }
}

/**
 * Steps 2–3 for one file: parse (or take an already parsed value), check format/version and
 * structure. Given `{ value }` instead of text — an editor that keeps files as parsed objects —
 * the file's text is the canonical writer's, made when first read (so it is never
 * format.not_canonical; canonicalDiagnostic skips it).
 */
export function readFile(path: string, kind: FileKind, input: string | { value: unknown; ctx?: FormatContext | (() => FormatContext) }): ParsedFile {
  const out: Diagnostic[] = []
  let v: unknown
  let file: SourceFile
  if (typeof input === 'string') {
    file = { path, kind, text: input }
    const json = parseJson(input)
    for (const pr of json.problems) out.push(diag(pr.code, pr.message, { file: path, line: pr.line, column: pr.column }))
    if (json.value === undefined) return { file, value: undefined, dropped: new Set(), clean: false, diagnostics: out }
    v = json.value
  } else {
    const value = input.value
    const ctx = input.ctx
    let text: string | undefined
    v = value
    // the text is made only when read: an editor holding thousands of objects rarely needs it
    file = {
      path, kind, fromValue: true,
      get text() { return (text ??= formatFile(shapeOfKind(kind), value, typeof ctx === 'function' ? ctx() : ctx)) },
    }
  }
  file.raw = v as SourceFile['raw']

  const shape = shapeOfKind(kind)
  if (isJsonObject(v) && typeof v.format === 'string' && typeof v.version === 'string' && (v.format !== FORMAT || v.version !== VERSION)) {
    out.push(diag('format.version', `expected "format": "${FORMAT}", "version": "${VERSION}", found "${v.format}" ${v.version}`, { file: path }))
  }
  const dropped = new Set<string>()
  const structural: Diagnostic[] = []
  const ctx: StructureContext = { file: path, out: structural, onDropped: uid => dropped.add(uid) }
  const value = checkField(v as JsonValue, { k: 'shape', shape }, '', ctx)
  out.push(...structural)
  return { file, value, dropped, clean: !structural.some(d => d.code.startsWith('struct.')), diagnostics: out }
}

const SCHEMA_SECTIONS = [
  ['enums', 'enums'], ['variables', 'variables'], ['functions', 'functions'],
  ['commands', 'commands'], ['check_models', 'checkModels'], ['types', 'types'], ['tags', 'tags'],
] as const satisfies readonly (readonly [keyof SchemaFile, keyof SchemaView])[]

function mergeSchema(files: readonly ParsedFile[], ruleFiles: readonly ParsedFile[], out: Diagnostic[]): SchemaView {
  // tracked maps: the workspace learns which declarations each check reads (deps.ts)
  const merged = {
    enums: new TrackedMap('enums'), variables: new TrackedMap('variables'), functions: new TrackedMap('functions'), commands: new TrackedMap('commands'),
    checkModels: new TrackedMap('checkModels'), types: new TrackedMap('types'), tags: new TrackedMap('tags'), rules: new TrackedMap('rules'),
  }
  for (const p of ruleFiles) {
    for (const [name, decl] of Object.entries((p.value as RulesFile).rules)) {
      const path = at('rules', name)
      const first = merged.rules.get(name) as Declared<unknown> | undefined
      if (first) out.push(diag('decl.duplicate', `rule "${name}" is declared in ${first.file} and again in ${p.file.path}`, { file: p.file.path, path }))
      else merged.rules.set(name, { decl, file: p.file.path, path })
    }
  }
  for (const p of files) {
    const s = p.value as SchemaFile
    for (const [section, key] of SCHEMA_SECTIONS) {
      const target = merged[key] as Map<string, Declared<unknown>>
      for (const [name, decl] of Object.entries(s[section] ?? {})) {
        const path = at(section, name)
        const first = target.get(name)
        if (first) out.push(diag('decl.duplicate', `${section} "${name}" is declared in ${first.file} and again in ${p.file.path}`, { file: p.file.path, path }))
        else target.set(name, { decl, file: p.file.path, path })
      }
    }
  }
  return merged as SchemaView
}

function mergeEntities(files: readonly ParsedFile[], out: Diagnostic[]): EntityView {
  const entries = new TrackedMap<Declared<EntityDecl>>('entities')
  let player: string | null = null
  for (const p of files) {
    for (const [id, entry] of Object.entries((p.value as EntitiesFile).entities)) {
      const path = at('entities', id)
      const first = entries.get(id)
      if (first) { out.push(diag('decl.duplicate', `entity id "${id}" is declared in ${first.file} and again in ${p.file.path}`, { file: p.file.path, path })); continue }
      entries.set(id, { decl: entry, file: p.file.path, path })
      if (entry.player && player === null) player = id
    }
  }
  // reading the player is a dependency like any lookup (deps.ts)
  return { entries, get player() { noteDep('entities:#player'); return player } }
}
