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
   derived data incrementally through the library's `Workspace`.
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
uid that appeared or disappeared (`index.uidRefs`). Schema, entities and
rules re-merge and re-check everything, without re-parsing. A test proves
the diagnostics always equal a full `validateProject(loadProject())` after
every kind of edit and every negative fixture applied and reverted.
Measured on 2,000 conversations / 40,000 nodes: a layout or content edit
refreshes in ~7 ms (`src/editor/__tests__/scale.test.ts`).

## Layout

```
src/
  bdf4/                     the format library (pure: no React, relative imports)
  editor/                   the editor's logic — no React; tested in node
    doc/
      ProjectDoc.ts         files, apply / undo / redo, dirty, working copy
      ops.ts                layout edits as pure functions (positions, backdrops, notes, collapsed, scenarios)
    persistence/
      directory.ts          ProjectDirectory interface + in-memory implementation
      fsAccess.ts           over a FileSystemDirectoryHandle (picked folder or OPFS)
      idb.ts                tiny IndexedDB key-value store
      session.ts            readProject, saveProject, WorkingCopyStore
      example.ts            Wayside embedded with import.meta.glob ?raw
    graph/
      shapes.ts             node geometry: header/row sizes, port offsets, height estimate (one place)
      graph.ts              a conversation as a canvas graph; editor-placed (virtual) positions
      heights.ts            measured node heights
      diagnosticIndex.ts    diagnostics filed per conversation / node / scenario
    play/
      PlayController.ts     Playtest: start points, transcript, inputs, replay, state, tools, save-as-scenario
      defaults.ts           a sensible partner and roles for a start
    __tests__/              doc, persistence, play, scale (+ synthetic project generator)
  store/                    Zustand bindings
    projectStore.ts         the open ProjectDoc; open / save / revert; autosave
    viewStore.ts            open conversation, back/forward, selection, inspector target, panels
    playStore.ts            the PlayController, run options, stale flag
    canvasActions.ts        canvas gestures → layout edits (one undo step each)
    viewerStore · themeStore · toastStore    (salvaged)
  hooks/                    useProject (revision-aware reads), useItemDrag, useSpeakerLabel, useLongPress
  lib/                      viewportMath, geometry (wire beziers), canvasRegistry (gesture geometry), exprTokens (syntax colouring)
  components/
    Toolbar/  ProjectTree/  Canvas/  Node/ (NodeView, Rows, Bodies, Chips, meta)
    EdgeLayer/  Backdrop/  Scenario/ (cards, notes)  ConversationHeader/
    Inspector/ (Inspector, NodeInspector, OtherInspectors, members, goTo)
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
- Drags (nodes, scenarios, backdrops, notes) write transforms and wire
  paths directly during the gesture (`lib/canvasRegistry.ts`) and commit
  once. Nodes the layout file does not place are placed by the library's
  `placeMissing()` and written with the first move in that conversation.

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
including workspace and auto-layout) and the editor's
(`src/editor/__tests__/`: document, persistence against an in-memory
directory, the Playtest controller, the scale test). The UI is verified in
a real browser with Playwright scripts outside the repo (they drive the
OPFS-backed folder path through `window.__arboretum`).

## Salvaged from the 0.3 editor

Design tokens and global styles; the canvas's pan/zoom/pinch maths and
viewer store; the wire bezier geometry and the imperative drag-with-wires
technique; backdrops (move with contents, resize); context menu; toast; the
Tab menu shell (now quick open); theme store; long-press hook. Everything
that encoded 0.3 is gone (git history keeps it).
