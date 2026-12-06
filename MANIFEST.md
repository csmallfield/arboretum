# Arboretum — architecture

How the editor is put together and where things live. For what it does and
how to run it see [`README.md`](README.md); for the format see
[`docs/bdf-0.4-spec.md`](docs/bdf-0.4-spec.md); for the library's API see
[`src/bdf4/README.md`](src/bdf4/README.md).

## The keystone decisions

1. **The files are the model.** The source of truth is the set of project
   files as parsed JSON — exactly the shapes `src/bdf4/types.ts` describes
   (`project.json`, schema, entities, rules, conversations, layouts). There
   is no editor-specific model. Everything derived — the loaded `Project`,
   its indexes, the diagnostics, the pack Playtest runs — is computed from
   the files by the library.
2. **One way to change anything.** `ProjectDoc.apply([{ path, value }],
   label)` replaces whole file values (new objects; nothing is mutated in
   place), records one undo step, marks the files dirty, and refreshes the
   derived data incrementally through the library's `Workspace`. Every
   editing operation is a function in `src/editor/doc/edits.ts` that
   computes new file values (with the library's pure helpers) and makes one
   `apply`; `batch(label, fn)` folds several into one step, and a coalescing
   key folds a typing burst into one. An operation whose result the loader
   would reject structurally is refused, not applied.
3. **The library does the format.** Validation, indexes and find-usages,
   routing (`routesOf`), auto-layout, canonical text, the runtime, dispatch
   explanation — all in `src/bdf4/` with tests. The app never re-derives
   what a node's outputs are or whether something is valid.

```
directory (FS Access / OPFS) ─ readProject ─► ProjectDoc ◄─ working copy (IndexedDB)
                                               │  apply(changes) → undo step, dirty marks
                                               ▼
                                   bdf4 Workspace (incremental)
                                   project · index · diagnostics
                    ┌──────────────────┼─────────────────────┬────────────────┐
                    ▼                  ▼                     ▼                ▼
             project tree       canvas (graph.ts)        problems       PlayController
             inspector          layout edits ─► apply                 (buildPack → Runtime
                                                                        + MockHost)
saveProject ◄── dirty files, canonical text (workspace.textOf)
```

### Incremental refresh

`Workspace.set(path, value)` (`src/bdf4/workspace.ts`) re-reads only the
changed file. A layout edit re-runs that conversation's layout checks; a
conversation edit swaps its contribution to the index and re-checks it,
plus its callers when its *surface* changed (uid, kind, partner, memory,
entries, roles, params, the shape of its start Choice) and whoever names a
uid that appeared or disappeared (`index.uidRefs`). A strings file
(translations) re-checks only its conversation.

Declarations (schema, entities, rules) are bounded by what each check
*read*: the merged declaration maps record every lookup while a
conversation is indexed and checked (`src/bdf4/deps.ts`: `get`/`has` of a
name, found or not; iterating a section records the whole section), so a
declaration edit re-merges the declarations, works out which keys changed
and re-indexes and re-checks only the conversations that read one, plus the
rules and the project-wide declaration checks. A docs-only edit swaps the
declarations in place and re-checks nothing (1 ms per keystroke at 2,000
conversations). A change of a command's argument order or a model's
outcome order (the canonical form) re-checks the canonical form of the
files naming it. A full re-check remains only for project.json, a file
outside its folder, a conversation added or deleted (or moved), and a uid
collision. Several files at once (a refactoring) go file by file, with
declarations first and the re-checks queued and run once, while they are
fewer than a quarter of the conversations; beyond that, one full refresh.
Tests prove the diagnostics and the index always equal a full
`validateProject(loadProject())` after every kind of edit — each kind of
declaration edit, random sequences of them, refactorings, and every
negative fixture applied and reverted.

Deferring: the editor sets `ProjectDoc.deferChecks(12)`, so an edit
re-checks at most ~12 ms at once and queues the rest; the store drains the
queue in idle slices of ≤10 ms (`projectStore.ts`), the status line says
"checking…" and problem counts show stale until it is done, and Playtest
and Save settle it first. Measured on 2,000 conversations / 41,500 nodes
(`src/editor/__tests__/scale.test.ts`; in the browser with
`?synthetic=2000`, a dev-only flag): a layout edit ~3 ms, a content edit
~2 ms, a keystroke in a field ~2 ms, creating a wired node ~10 ms, copy +
paste ~10 ms, delete ~8 ms, undo / redo ~3 ms; a variable's default or
type changed: 308 of 2,000 conversations re-checked, ~35 ms until
interactive and ~120 ms until settled (was ~900 ms blocking) — each
asserted, with incremental diagnostics asserted equal to a full recompute.

Every editor field outside the graph (text, numbers, selects, toggles)
holds a draft and commits when editing pauses (250 ms for typing, 200 ms
for a burst of picks), on blur, and before undo, save, the working-copy
flush and Playtest (`hooks/useDraft.ts` over `lib/pendingEdits.ts`): a
commit re-validates what the edit reaches and re-renders, so it is not
done per keystroke. A declaration's usages are found in idle-time slices,
once per revision.

## Layout

```
src/
  bdf4/                     the format library (pure: no React, relative imports)
  editor/                   the editor's logic — no React; tested in node
    doc/
      ProjectDoc.ts         files, apply / undo / redo, dirty, working copy
      ops.ts                layout edits as pure functions (positions, backdrops, notes, collapsed, scenarios)
      edits.ts              every editing operation (nodes, wiring, rows, entries, conversations, extract, board items, scenarios, quick fixes)
      declEdits.ts          declarations, entities, rules, project.json and declaration files (plain edits + the library's refactorings)
    persistence/
      directory.ts          ProjectDirectory interface + in-memory implementation
      fsAccess.ts           over a FileSystemDirectoryHandle (picked folder or OPFS)
      idb.ts                tiny IndexedDB key-value store
      session.ts            readProject, saveProject, WorkingCopyStore
      example.ts            Wayside embedded with import.meta.glob ?raw
      templates.ts          File ▸ New project: the empty starter and the Wayside copy
    graph/
      shapes.ts             node geometry: header/row sizes, port offsets, height estimate (one place)
      graph.ts              a conversation as a canvas graph; editor-placed (virtual) positions
      minimap.ts            the minimap's geometry and when it shows
      placement.ts          finding a free place (insert on a wire, extract's Call, paste, new nodes)
      heights.ts            measured node heights
      diagnosticIndex.ts    diagnostics filed per conversation / node / scenario
    play/
      PlayController.ts     Playtest: start points, transcript, inputs, replay, state, tools, save-as-scenario, locale
      tryRule.ts            "try it" for a rule: against the running Playtest, else the defaults
    search/textIndex.ts     the open project's text index (bdf4 search.ts), synced lazily
    dev/synthetic.ts        the scale test's generated project (also ?synthetic=<n> in dev builds; never shipped)
      defaults.ts           a sensible partner and roles for a start
    __tests__/              doc, persistence, play, scale (+ synthetic project generator)
  store/                    Zustand bindings
    projectStore.ts         the open ProjectDoc; open / save / revert; autosave
    viewStore.ts            open conversation, back/forward, selection, inspector target, panels, centre documents (tabs),
                            return-wire toggle, a pending Call/Jump, usages shown
    dialogStore.ts          the app's own dialogs (never prompt/confirm/alert)
    usageActions.ts         Find usages / Rename… wherever a name appears
    playStore.ts            the PlayController, run options, stale flag
    canvasActions.ts        canvas gestures → layout edits (one undo step each)
    editActions.ts          editing gestures → edits.ts (auto-connect, clipboard, delete with Undo toast, nudge, reorder, quick fix)
    viewerStore · themeStore · toastStore    (salvaged)
  hooks/                    useProject (revision-aware reads), useDraft (field drafts, commit on pause), useItemDrag, useSpeakerLabel, useLongPress
  lib/                      viewportMath, geometry (wire beziers, backward U loops), canvasRegistry (gesture geometry),
                            wireDrag (port-to-node wiring), exprTokens (syntax colouring), pendingEdits (field drafts),
                            drafts (a line's text as typed, shown on the canvas before the commit)
  components/
    Toolbar/  ProjectTree/ (+ ConversationDialog)  Canvas/ (+ AddNodeMenu, create, Minimap)
    Node/ (NodeView, Rows, Bodies, Chips, meta, InPlace, portDrag)
    EdgeLayer/  Backdrop/  Scenario/ (cards, notes)  ConversationHeader/  StatusLine/
    Fields/ (CodeField: coloured, checked, completing expression / text field; Fields: typed inputs, pickers that mark invalid choices)
    Inspector/ (Inspector, NodeInspector, ActionsEditor, ConversationEditor, ScenarioEditor,
                BoardInspector, WireInspector, members, goTo)
    Docs/ (DocView + DocTabs, parts/common, VariablesDoc, VariableForm, EnumsDoc, CallablesDoc, ArgsEditor,
           CheckModelsDoc, TagsDoc, TypesDoc, EntitiesDoc, RulesDoc, SettingsDoc, LineSheet)
    SearchPanel/  Dialog/  Canvas/TargetPrompt
    ProblemsPanel/  PlayPanel/ (PlayPanel, Transcript, Prompt, StateTab, ToolsTab, ValueInput)
    QuickOpen/  ContextMenu/  Toast/  Code/
  styles/                   tokens.css (dark + light), globals.css
```

## Canvas

- The world is a transformed div; a store subscription writes the
  transform and the grid's background directly, so panning never renders
  React. The set of items in view (plus a margin) is recomputed on viewport
  changes and only a change of that set renders.
- Node geometry is computed from data (`shapes.ts`): single-output nodes
  carry their port in the header; Choice options, Select cases and Check
  outcomes are fixed-height rows each with a port; free content is below and
  never moves a port. The edge layer and auto-layout use the same numbers,
  and `Node.module.css` reads them as CSS variables set from those
  constants.
- The minimap (`Canvas/Minimap.tsx`, geometry in `editor/graph/minimap.ts`):
  one `<canvas>` with one path per node type in its swatch colour, plus
  backdrops, redrawn only when the graph or the theme changes; the viewport
  rectangle is a div moved by the viewer-store subscription, so panning
  costs a style write. Click or drag pans. Shown automatically from 24
  nodes; the toolbar toggles it (remembered).
- Return stubs: the canvas decides which wires are returns (a back edge to
  a Choice from the library's `backEdges`, or a backward wire longer than
  900 world units) and the edge layer draws them as a stub and a chip; the
  target's NodeView shows "returns: N". Drags update stub and chip
  imperatively like any wire.
- Drags (nodes, scenarios, backdrops, notes) write transforms and wire
  paths directly during the gesture (`lib/canvasRegistry.ts`) and commit
  once. A wire drag from a port is imperative too (`lib/wireDrag.ts`): a
  temporary path in the edge layer, the node under the pointer marked as
  the drop target; one `connect` (or `createNode` on empty canvas) at the
  end.
- Ports are named by stable ids from the library (`portsOf`: `next`,
  `option:<uid>`, `case:<uid>`, `otherwise`, `outcome:<name>`, `jump`), so
  a reorder or an edit never re-points a wire. A wire going backwards is
  drawn as a U under the nodes.
- A node the editor creates gets a position written with it (beside its
  source, or at the canvas centre), so nothing moves; if it lands off
  screen the view pans by the minimum to show it. Every placement goes
  through one helper (`editor/graph/placement.ts`: the nearest free offset
  for a group of boxes, searching down or in rings): a node inserted on a
  wire lands between source and target and pushes the target and what
  follows it right by exactly the shortfall when there is no room (one
  undo step, backdrops whose nodes all moved follow); the Call Extract
  leaves sits at the extracted nodes' bounding box, clear of the rest;
  pasted and duplicated nodes never cover what is there. Nodes the layout file does not place are placed by the library's
  `placeMissing()` and written with the first move in that conversation.

## Documents

Every editor of what is not a conversation graph is a document tab in the
centre (`viewStore.openDoc`); the canvas is the first tab and the inspector
is hidden while a document is shown. A document is a list and a detail
form built from the same field components; edits are `declEdits.ts` (one
`apply` each), renames and argument changes the library's refactorings,
usages the library's `findUsages`. A type change is previewed with
`ProjectDoc.trial` (applied to the workspace and taken back).

## Pickers

A picker asks the library which of the choices in view would produce a
diagnostic if picked (`bdf4/choices.ts`: each candidate written into a copy —
the node alone in its conversation through `validateConversation`, or the
whole file through `validateFlow` for routes — so the answer is the
validator's, never a second rule list); those are dimmed with the reason on
hover. The current value's diagnostic shows inside the control. A Call or
Jump changes target only through `retargetNode` (bindings kept or filled),
which is also what its picker judges.

## Playtest

`PlayController` builds the project as it is (`buildPack(project, { debug:
true })`), runs the library's `Runtime` with the library's `MockHost`, and
records a transcript. Determinism makes step back work: the state a run
starts from is captured (save blob, host values, ephemeral entities), every
input after that is recorded, and step back replays all but the last
decision from that baseline with the same seed. Keep-state carries a run's
end state into the next run (across rebuilds, since restore tolerates
changed content).

## Tests

`npm run test` (Vitest, node): the library's suites (`src/bdf4/__tests__/`,
including workspace, auto-layout, identity, refactorings and the editing
helpers) and the editor's (`src/editor/__tests__/`: document, every edit
operation with undo / redo round trips and a property test of hundreds of
random edits that must stay loadable, canonical and incrementally valid,
persistence against an in-memory directory and files changed on disk, the
Playtest controller, the scale test). The UI is verified in
a real browser with Playwright scripts outside the repo (they drive the
OPFS-backed folder path through `window.__arboretum`).

## Salvaged from the 0.3 editor

Design tokens and global styles; the canvas's pan/zoom/pinch maths and
viewer store; the wire bezier geometry and the imperative drag-with-wires
technique; backdrops (move with contents, resize); context menu; toast; the
Tab menu shell (now quick open); theme store; long-press hook. Everything
that encoded 0.3 is gone (git history keeps it).
