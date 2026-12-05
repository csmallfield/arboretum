# bdf4 — BDF 0.4 model, loader, formatter and validator

A pure TypeScript library for BDF 0.4 projects (`docs/bdf-0.4-spec.md`):
types for every source file, a loader that never throws, the canonical
writer, the expression and text languages with a strict type checker, and
static validation with stable diagnostic codes. No React, no DOM, no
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
const text = formatFile('conversation', conv.file)            // canonical bytes
```

## Public API (`index.ts`)

| | |
|---|---|
| `loadProject(fs)` | Read a project through a `BdfFs` (`list()`, `read(path)`) into a `Project`: merged schema and cast, conversations with their layouts, indexes, load diagnostics. |
| `validateProject(project)` | Every diagnostic: load problems plus semantic checks. |
| `formatFile(shape, value)` | Canonical JSON for a whole file (`'project'`, `'schema'`, `'cast'`, `'conversation'`, `'layout'`). |
| `memoryFs(files)` / `nodeFs(dir)` | File-system adapters. |
| `parseExpr`, `checkExpr(src, scope)` | Expression AST with spans; type, diagnostics and name resolutions. |
| `parseText`, `checkText(src, scope)` | Line text: literals, `{name}`, ICU plural/select. |
| `conversationScopes(project, conv)` | The scopes expressions in a conversation are checked in. |
| `routesOf(node, path)`, `defaultRoute(node, path)` | Where each node can go; the single description of routing. |
| `CATALOG`, `DIAGNOSTIC_CODES` | Every diagnostic code with severity and description. |
| `newUid`, `uidGenerator`, `seededRandom`, `isUid` | Uids, with an injectable random source. |
| `project.index` | Conversations by address/uid, nodes and lines by uid, callers, uses of variables/functions/commands/speakers, dispatch candidates. |

## Where things are

`types.ts` file shapes · `shapes.ts` member lists and canonical order (one
place) · `structure.ts` shape checks · `json.ts` strict parser · `format.ts`
writer · `expr.ts` / `typecheck.ts` / `scope.ts` expressions and names ·
`text.ts` text · `routing.ts` node outputs · `sites.ts` every expression site
· `load.ts`, `indexes.ts`, `model.ts` the project · `validate*.ts` checks ·
`diagnostics.ts` codes.

Fixtures: `examples/wayside.bdf/` (clean, uses every feature) and
`examples/negative/` (one broken project per code, listed in `CASES.json`,
generated from `__tests__/negative-cases.ts` with `BDF4_WRITE_FIXTURES=1`).
