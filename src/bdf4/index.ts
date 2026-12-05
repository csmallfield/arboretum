/*
 * bdf4 — the BDF 0.4 schema, model, loader, canonical writer and static
 * validator, as a pure TypeScript library (no React, no DOM, no Node except
 * fs-node.ts, which is imported separately).
 *
 *   const project = loadProject(memoryFs(files))      // or nodeFs(dir) from './fs-node'
 *   const diagnostics = validateProject(project)
 *   const text = formatFile('conversation', value)    // canonical JSON
 */

export * from './types'
export { CATALOG, DIAGNOSTIC_CODES, hasErrors, type Diagnostic, type DiagnosticCode, type Severity, type Span } from './diagnostics'
export { isUid, newUid, seededRandom, uidGenerator, uidKind, UID_ALPHABET, type RandomSource, type UidKind } from './uid'
export { parseJson, type JsonValue } from './json'
export { memoryFs, type BdfFs } from './fs'
export { classifyPath, conversationAddress, FORMAT, VERSION, type FileKind } from './files'
export { formatFile } from './format'
export { SHAPES, NODE_TYPES, type ShapeName } from './shapes'
export { parseExpr, walkExpr, type Expr, type BinaryOp } from './expr'
export { checkExpr, type CheckResult } from './typecheck'
export { parseText, checkText, type TextPart, type TextCase } from './text'
export { resolveName, parseTypeName, tyName, type Scope, type Ty, type Resolution } from './scope'
export { routesOf, defaultRoute, type Route } from './routing'
export { loadProject } from './load'
export { conversationScopes, type Project, type LoadedConversation, type SourceFile } from './model'
export type { ProjectIndex, Reference, DispatchCandidate } from './indexes'
export { validateProject } from './validate'
