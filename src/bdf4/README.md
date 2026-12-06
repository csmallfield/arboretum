# bdf4 — BDF 0.4 model, validator, pack builder and reference runtime

A pure TypeScript library for BDF 0.4 projects (`docs/bdf-0.4-spec.md`):
types for every source file, a loader that never throws, the canonical
writer, the expression and text languages with a strict type checker,
static validation with stable diagnostic codes, the JSON pack build, and the
reference runtime with its save format and conformance transcripts. No React, no DOM, no
dependencies; relative imports only, so the folder can be lifted out as a
package for the editor, a CLI and other tools. `fs-node.ts` is the only file
that touches Node and is imported on its own.

## Use

```ts
import { loadProject, validateProject, formatFile, memoryFs } from './bdf4'
import { nodeFs } from './bdf4/fs-node'

const project = loadProject(nodeFs('examples/wayside.bdf'))   // or memoryFs({ path: text, … })
for (const d of validateProject(project)) {
  console.log(`${d.severity} ${d.code} ${d.file} ${d.path ?? ''}: ${d.message}`)
}
const conv = project.index.conversationByAddress.get('inn/marta_greeting')!
const ctx = formatContext([...project.files.values()].filter(f => f.kind === 'schema').map(f => f.raw))
const text = formatFile('conversation', conv.file, ctx)       // canonical bytes (command args follow their declaration)
```

## Run a conversation

```ts
import { buildPack, loadProject, memorySource, Program, Runtime, MockHost } from './bdf4'
import { nodeFs } from './bdf4/fs-node'

const built = buildPack(loadProject(nodeFs('examples/wayside.bdf')))
if (!built.ok) throw new Error(built.diagnostics.map(d => d.message).join('\n'))
const program = new Program(memorySource(built.pack))     // or filesSource(writePack(pack))
const host = new MockHost(program)                         // a game implements HostProvider instead
const rt = new Runtime(program, { host, seed: 7 })
let step = rt.start('inn/marta_greeting', { partner: 'marta' })
while (step.kind !== 'end') {
  if (step.kind === 'line') { console.log(`${step.speaker}: ${step.text}`); step = rt.advance() }
  else if (step.kind === 'options') step = rt.choose(step.options.map(o => !o.locked).lastIndexOf(true))
  else if (step.kind === 'command') step = rt.commandDone()
  else step = rt.checkDone()
}
const blob = rt.save()                                    // JSON (null inside a host callback); rt.restore(blob) into any runtime on the pack
```

## Public API (`index.ts`)

| | |
|---|---|
| `loadProject(fs)` | Read a project through a `BdfFs` (`list()`, `read(path)`) into a `Project`: merged schema (with tags and the rules of `rules/` files) and entities, conversations with their layouts, indexes, load diagnostics. |
| `validateProject(project)` | Every diagnostic: load problems plus semantic checks. |
| `formatFile(shape, value, ctx?)`, `formatContext(schemaFiles)`, `formatFiles({ path: value })` | Canonical JSON for a whole file (`'project'`, `'schema'`, `'entities'`, `'rules'`, `'conversation'`, `'layout'`). User-keyed maps are ascending, except a command action's args and a Check's outcomes, which follow their declarations in schema files — hence the context (`formatFiles` builds it from the schema files it is given). |
| `memoryFs(files)` / `nodeFs(dir)` | File-system adapters. |
| `parseExpr`, `checkExpr(src, scope)` | Expression AST with spans; type, diagnostics and name resolutions. |
| `parseText`, `checkText(src, scope)` | Line text: literals, `{expression}`, ICU plural/select. |
| `conversationScopes(project, conv)` | The scopes expressions in a conversation are checked in. |
| `routesOf(node, path)`, `defaultRoute(node, path)` | Where each node can go; the single description of routing. |
| `CATALOG`, `DIAGNOSTIC_CODES` | Every diagnostic code with severity and description. |
| `newUid`, `uidGenerator`, `seededRandom`, `isUid` | Uids, with an injectable random source. |
| `project.index` | Conversations by address/uid, nodes and lines by uid, callers, uses of variables/functions/rules/entities/commands/speakers (in conversations and rules), what each rule uses (`ruleUses`), dispatch candidates. |
| `buildPack(project, { debug? })`, `writePack(pack)` | Compile to the JSON pack (refused with diagnostics on errors), every expression and text compiled (spec §10.3.1); `debug: true` keeps each one's source as `src` for Playtest. The pack as path → text. |
| `Program(source)`, `memorySource`, `filesSource` | A loaded pack, shared by runtimes; chunks load on first use. Nothing is parsed at run time. |
| `Runtime(program, { host, seed, locale, plural, trace })` | The state machine (`setLocale` switches the locale; lines fall back to the source). Steps: `advance`, `choose`, `commandDone`, `checkDone`. Dialogue: `start` (closes a running dialogue first, as abandoned — refused over an `interrupt: never` one), `stop()` / `stop('parked')`, `interrupt`, `resume`, `find`. Beside a dialogue: `bark`, `run(logic, { entry, args, roles, partner })` → `{ result, commands, errors }`, `evaluate(rule, args)` → `{ ok, value }` / `{ ok: false, error }`. Entities: `register(id, type, fields, variables?, { ephemeral? })`, `unregister(id)` → `{ ok }` / `{ ok: false, error }`; `entities` is the registry. `save()` → the blob (version 4: frames with resting descriptors, a check's remembered values as printed text, spec §10.4), or `null` with `save.refused` from inside a host callback; `restore`; `running`, `parked`, `errors`. |
| `HostProvider`, `Step` (`host.ts`) | The engine contract: game-owned globals (`getVariable` / `setVariable`) and per-entity variables (`getEntityVariable(entity, name)` / `setEntityVariable`), `callFunction`, `command(call)` (its `args` a list of `{ name, value }` in the command's declaration order), optional `resolveCheck` and `ended(end)` told of every close (result, or `abandoned`). Steps: line, options, command, check, end, suspended. `MockHost` (strict, with the host interaction log: read and call sets, ordered writes), `playtest(program, setup)` stand in for a game. |
| `formatValue`, `formatInt`, `formatFloat` | The one value printer (spec §10.6): ints plain, floats in fixed point with at most four fractional digits (undefined — a runtime failure — outside ±2^53 / 10000). |
| `runScript`, `explore`, `Runner` | Conformance transcripts (spec §17, format version 6: fixed-point floats, scalars by declared type, read / call sets). |
| `Workspace(files)` | A project edited one file at a time: `set(path, text \| { value } \| null)` re-reads that file only and refreshes what depends on it (a layout edit re-checks one layout; a conversation edit re-checks it, its callers when its surface changed, and whoever names a uid that came or went; a declaration edit re-checks the conversations whose checks read a declaration that changed — `deps.ts`); `setMany` for refactorings; `diagnostics` always equals `validateProject(loadProject(…))`; with `deferMs` set, re-checks beyond that budget are queued (`pending`, `runPending(budget)`, `settle()`, `currentDiagnostics` stale until drained); `textOf(path)` is the canonical text to save. What the editor holds its project in. |
| `autoLayout(conv, size, opts)`, `placeMissing(conv, positions, size, opts)` | Left-to-right layered positions for a conversation's nodes (routing read through `routesOf`), never overlapping whatever the node sizes; `placeMissing` places only nodes without a position, beside their predecessors. |
| `renewUids(conv, layout, gen)`, `renewNodes(nodes, gen)`, `ownedUids` | A copy of a conversation and its layout (or of some nodes, for paste) under fresh uids — node, line, row (`k_`), board (`b_`) and scenario uids — every reference rewritten by span (routing, entries, `#jumps`, `seen()` in expressions and texts, positions, scenarios). |
| `refactor.ts`: `renameConversation` (also a move), `newConversation`, `duplicateConversation`, `deleteConversation`, `renameEntry`, `renameRole`, `renameParam`, `deleteNodes`, `copyNodes` / `pasteNodes` | Refactorings as pure functions over file values: each returns the new values of every file it touches and a report; expressions and texts are rewritten through their parsed spans (`rewrite.ts`: `rewriteExpr`, `rewriteText`, `renameHead`, `renameUids`), never by pattern matching. |
| `getAt` / `setAt` / `parsePath` (`paths.ts`) | Read and write a member by its diagnostic path (`nodes[3].options[1].when`). |
| `portsOf`, `setPort`, `firstOpenPort` (`ports.ts`) | A node's outputs as stable port ids (`next`, `option:<uid>`, `case:<uid>`, `otherwise`, `outcome:<name>`, `jump`) and the one way to re-point one. |
| `newNode`, `newOption`, `newCase`, `newVariant`, `newAction`, `moveRow`, `kindBlockers` (`nodekit.ts`) | Fresh, loadable members of every kind; what stops a conversation changing kind. |
| `fieldScope`, `expectedAt`, `checkExprField`, `checkTextField` (`fields.ts`) | The scope and expected type of any expression or text member, and a check of a draft against them (diagnostics with spans, `parses`). |
| `completeExpr`, `completeText` (`complete.ts`) | Completions at a caret from the same scope: names, enum members, entity fields, functions with signatures, rules, uids for `seen()`, placeholders. |
| `quickFixes(diagnostic, ctx)` (`quickfix.ts`) | The obvious repairs for a diagnostic, as file changes. |
| `previewText(src, scope, valueOf)` (`preview.ts`) | A line text rendered with given values or each name's default. |
| `SWATCHES`, `isSwatch` | The board colours a backdrop may name (`layout.bad_color` otherwise). |
| `backEdges(conv)` | The wires that return to an ancestor in flow order (auto-layout leaves them out; the editor draws them as return stubs). |
| `walkProject(project, files, hooks)` (`walk.ts`) | Visit or rewrite every place a declaration is named, in the validator's scopes: names, calls and select keys in expressions and texts (translations too), set targets, speakers, command names and argument maps, tags, Check models and outcomes, types, literals, scenario keys, registered entities. |
| `refactor-decl.ts`: `renameVariable`, `renameEntityVariable`, `renameField`, `renameEnum`, `renameEnumMember`, `reorderEnumMembers`, `renameFunction`, `setFunctionArgs`, `renameRule`, `setRuleParams`, `renameCommand`, `setCommandArgs`, `renameCheckModel`, `setOutcomes`, `renameTag`, `renameTagNamespace`, `renameEntityType`, `renameEntity`, `findUsages` | Declaration refactorings by span over the walker; argument lists change by a mapping (reorder, drop, add with a reported placeholder). |
| `nodeChoiceProblems`, `conversationChoiceProblems`, `retargetNode` (`choices.ts`) | What picking each candidate value of a member would make the validator say (pickers mark invalid choices); a Call / Jump pointed at another conversation with its bindings kept or filled. |
| `extractConversation` (`extract.ts`) | Move nodes into a new conversation the old one calls; refused with reasons unless the meaning is kept. |
| `TextIndex`, `replaceText` (`search.ts`) | The project's text index (incremental `sync`), queries with kind / folder / speaker / tag filters and regex; replace in line text only. |
| `sourceRev`, `lineStatus`, `targetLocales`, `validateLocales` (`locales.ts`) | Translations (§11): the source revision, missing / stale / ok, the strings-file checks. |
| `lineRows`, `wordCount`, `toCsv`, `parseCsv`, `linesCsv`, `importTranslationsCsv`, `translationsOf`, `setTranslation`, `markReviewed` (`lines.ts`) | The line sheet's rows and every translation edit; RFC 4180 CSV out and in. |
| `explainFind` (on `Runtime`), trace `{ kind: 'node' }` | Tool views: every dispatch candidate with why it won or lost; a trace event when a node takes effect (not part of conformance). |

## Where things are

`types.ts` file shapes · `shapes.ts` member lists and canonical order (one
place) · `structure.ts` shape checks · `json.ts` strict parser · `format.ts`
writer · `expr.ts` / `typecheck.ts` / `scope.ts` expressions and names ·
`ty.ts` value types (shared with the runtime) · `text.ts` text ·
`routing.ts` node outputs · `sites.ts` every expression site and tag list ·
`load.ts`, `indexes.ts`, `model.ts` the project (and the conversation and
rule scopes) · `workspace.ts` incremental refresh · `deps.ts` which
declarations each check read · `autolayout.ts` node
positions · `clone.ts` copies under fresh uids · editing helpers:
`paths.ts`, `rewrite.ts`, `refactor.ts`, `ports.ts`, `nodekit.ts`,
`fields.ts`, `complete.ts`, `quickfix.ts`, `preview.ts`, `swatches.ts`,
`walk.ts`, `refactor-decl.ts`, `extract.ts`, `choices.ts`, `search.ts`, `locales.ts`, `lines.ts` · `validate*.ts` checks (`validate-rules.ts` for rules) ·
`diagnostics.ts` codes · `compile.ts` expressions and texts into the
compiled form · `build.ts` the pack.

Runtime (it never imports the authoring modules above; `__tests__/boundary.test.ts`
enforces it): `compiled.ts` the compiled expression and text form, the
porting contract · `pack.ts` / `program.ts` the pack · `value.ts` values ·
`eval.ts` expressions and the failure rule · `render.ts` text · `rng.ts`
randomness and draw accounting · `pick.ts` pick modes · `check.ts` check
models · `vars.ts` variable storage, routed by compiled kind ·
`entities.ts` the entity registry (authored + registered) ·
`registration.ts` `register()` / `unregister()` · `core.ts` runtime state,
frames, memory keys, errors · `env.ts` the evaluation environment (names,
rules, text) · `machine.ts` entering nodes, actions, Call / Jump / End ·
`steps.ts` `start()`, resting steps, menus and includes, the host's answers ·
`closing.ts` closing a dialogue and the deferred queue · `interrupts.ts`
`interrupt()` / `resume()` / `stop('parked')` · `asides.ts` `bark()` and
`run()` · `dispatch.ts` `find()` · `evaluate.ts` `evaluate()` ·
`runtime.ts` the public facade over all of them · `host.ts` the contract · `runtime-errors.ts` error codes · `save.ts` save and
restore · `mock-host.ts` mocks and setups · `conformance.ts` transcripts ·
`sha256.ts`.

Fixtures: `examples/wayside.bdf/` (clean, uses every feature) and
`examples/negative/` (one broken project per code, listed in `CASES.json`,
generated from `__tests__/negative-cases.ts` with `BDF4_WRITE_FIXTURES=1`).
`examples/wayside.bdfpack/` and `examples/wayside.expected.json` are the
built pack and its conformance cases (`__tests__/wayside-cases.ts`), and
`examples/wayside.saves.json` the cross-implementation save points (spec
§10.4), all regenerated by `npm run examples:bdf4`. Order never comes from
JSON key order (spec §4): `__tests__/examples.test.ts` builds Wayside with
every object's keys shuffled and requires the same pack bytes. What an engine port must implement,
with sizes: spec §19.
