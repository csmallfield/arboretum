/*
 * bdf4 — the BDF 0.4 schema, model, loader, canonical writer, static
 * validator, pack builder and reference runtime, as a pure TypeScript
 * library (no React, no DOM, no Node except fs-node.ts, which is imported
 * separately).
 *
 *   const project = loadProject(memoryFs(files))      // or nodeFs(dir) from './fs-node'
 *   const diagnostics = validateProject(project)
 *   const text = formatFile('conversation', value)    // canonical JSON
 *   const built = buildPack(project)                  // → { ok, pack } | { ok: false, diagnostics }
 *   const rt = new Runtime(new Program(memorySource(built.pack)), { host })
 */

export * from './types'
export { CATALOG, DIAGNOSTIC_CODES, hasErrors, type Diagnostic, type DiagnosticCode, type Severity, type Span } from './diagnostics'
export { isUid, newUid, seededRandom, uidGenerator, uidKind, UID_ALPHABET, type RandomSource, type UidKind } from './uid'
export { parseJson, type JsonValue } from './json'
export { memoryFs, type BdfFs } from './fs'
export { classifyPath, conversationAddress, FORMAT, VERSION, type FileKind } from './files'
export { formatContext, formatFile, formatFiles, type FormatContext } from './format'
export { SHAPES, NODE_TYPES, type ShapeName } from './shapes'
export { parseExpr, walkExpr, type Expr, type BinaryOp } from './expr'
export { checkExpr, type CheckResult } from './typecheck'
export { parseText, checkText, type TextPart, type TextCase } from './text'
export { resolveName, parseTypeName, tyName, type Scope, type Ty, type Resolution, type EntityView, type SchemaView } from './scope'
export { routesOf, defaultRoute, type Route } from './routing'
export { loadProject } from './load'
export { conversationScopes, globalScope, ruleScope, type Project, type LoadedConversation, type SourceFile } from './model'
export type { ProjectIndex, Reference, DispatchCandidate, RuleUses } from './indexes'
export { validateProject } from './validate'
export { buildPack, type BuildOptions, type BuildResult } from './build'
export type { CExpr, CEntity, CRoot, CTarget, CText, CTextPart, Memory, NumType } from './compiled'
export { writePack, filesSource, memorySource, packJson, PACK_FORMAT, PACK_VERSION, type Pack, type PackIndex, type PackChunk, type PackNode, type PackSource } from './pack'
export { Program, type LoadedChunk } from './program'
export { EntityRegistry, RUNTIME_ID } from './entities'
export { Runtime, type RuntimeOptions, type StartOptions, type Frame, type Parked, type FindResult, type BarkResult, type EvaluateResult, type RunResult, type EntityResult, type FindCandidate } from './runtime'
export type { Step, LineStep, OptionsStep, CommandStep, CheckStep, EndStep, SuspendedStep, OfferedOption, CommandCall, CheckRequest, HostProvider, TraceEvent } from './host'
export { RUNTIME_ERRORS, type RuntimeError, type RuntimeErrorCode } from './runtime-errors'
export { MockHost, applySetup, canonicalCall, playtest, registerEntity, scenarioStart, type EntitySpec, type Setup } from './mock-host'
export type { SaveBlob, SavedEntity, RestoreReport } from './save'
export { runScript, explore, Runner, type ConformanceCase, type Run, type Input, type StartSpec } from './conformance'
export { englishPlural, type PluralRule } from './render'
export { formatValue, formatInt, formatFloat, fromJson, toJson, zeroValue, type Value } from './value'
export { varRef, type VarRef } from './vars'
export { Workspace, type FileInput, type RefreshReport } from './workspace'
export { autoLayout, backEdges, placeMissing, type AutoLayoutOptions, type BackEdge, type NodeSize } from './autolayout'
export { renewUids, renewNodes, ownedUids, type Renewed, type RenewedNodes } from './clone'
export { getAt, setAt, parsePath, renameKey, type PathKey } from './paths'
export { applyEdits, rewriteExpr, rewriteText, renameHead, renameUids, type NameSite, type NameRewriter, type Edit } from './rewrite'
export {
  renameConversation, renameEntry, renameRole, renameParam, deleteNodes, copyNodes, pasteNodes, newConversation, duplicateConversation,
  deleteConversation, conversationFolders, isAddress, convPath, layoutPath, type Files, type Fragment, type Refactor, type RefactorResult,
} from './refactor'
export { SWATCHES, isSwatch, type Swatch } from './swatches'
export { portsOf, setPort, firstOpenPort, type Port, type PortKind } from './ports'
export { newNode, newOption, newCase, newVariant, newAction, commandArgs, literalFor, defaultSpeaker, moveRow, kindBlockers, type Gen } from './nodekit'
export { nodeChoiceProblems, conversationChoiceProblems, retargetNode } from './choices'
export { fieldScope, expectedAt, checkExprField, checkTextField, describeExpected, type Expected, type FieldCheck } from './fields'
export { completeExpr, completeText, placeholderAt, type Completion, type CompletionKind, type CompletionResult } from './complete'
export { quickFixes, QUICK_FIX_CODES, type QuickFix, type QuickFixContext } from './quickfix'
export { functionCallKey } from './mock-host'
export { scenarioEntities } from './validate-layout'
export { partnerType, roleTypes, paramTypes } from './model'
export { isNumeric, assignable, entityHeadType } from './scope'
export { exprSpan, forEachTextExpr, PLURAL_CATEGORIES } from './text'
export { isIdent, isDottedIdent } from './names'
export { linesOf, sitesOf, nodePath } from './sites'
export { isOption } from './shapes'
export { at as pathAt } from './diagnostics'
export { readFile, assembleProject, type ParsedFile } from './load'
export { previewText, type ValueOf } from './preview'
export { walkProject, rewriteExprWith, rewriteTextWith, type Hooks, type Place, type CallInfo, type WalkOptions } from './walk'
export {
  renameVariable, renameEntityVariable, renameField, renameEnum, renameEnumMember, reorderEnumMembers,
  renameFunction, setFunctionArgs, renameRule, setRuleParams, renameCommand, setCommandArgs,
  renameCheckModel, setOutcomes, renameTag, renameTagNamespace, renameEntityType, renameEntity,
  findUsages, defaultLiteral, filesOfKind, type UsageTarget, type ArgMapping,
} from './refactor-decl'
export { TextIndex, conversationEntries, replaceText, type SearchEntry, type SearchHit, type SearchKind, type SearchQuery, type SearchResult, type ReplacePreview } from './search'
export { extractConversation } from './extract'
export { lineRows, wordCount, toCsv, parseCsv, textPath, translationsOf, linesCsv, importTranslationsCsv, markReviewed, setTranslation, CSV_COLUMNS, type LineRow, type LocaleCell, type ImportPreview } from './lines'
export { sourceRev, lineStatus, targetLocales, validateLocales, type LineStatus } from './locales'
export { stringsPath, stringsTarget } from './files'
export type { LocaleStrings } from './model'
