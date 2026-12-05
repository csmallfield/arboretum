# Arboretum — architecture

How the editor is put together and where things live. For what it does and how
to run it see [`README.md`](README.md); for how a conversation plays see
[`docs/runtime-semantics.md`](docs/runtime-semantics.md).

## The keystone decision

**The validator's composed model is the editor's runtime model.** The store
holds exactly what `compose()` produces — flat `Record<Key, …>` maps of
entries, assets and conversations plus a `LinkRec[]`, keyed `"module:id"`.
There is no card/entity/instance triple: a canvas node *is* one BDF dialogue
entry. `compose.ts` and `decompose.ts` are the load/save boundary; everything
between mutates the composed model directly.

```
ProjectFiles (on-disk BDF)
   │  projectGuard → compose()                decompose()  │
   ▼                                                       ▲
ComposedModel ──► projectStore (the spine) ──► save / export / autosave
   │                   ├─ positions · backdrops · idCounters · entryMeta  (x-editor overlay)
   │                   └─ undo/redo via structuredClone snapshots
   ├─► validate()  ──► validationStore ──► Problems panel + node badges
   └─► DialogueRuntime ──► playStore ──► Playtest panel
```

Both `validate()` and `DialogueRuntime` sit on the same expression engine
(`lib/expr.ts`), so the editor can never flag as valid something the runtime
reads differently.

## Layout

```
src/
  types/
    bdf.ts            on-disk shapes (the authoritative description of the format)
    model.ts          ComposedModel, roles, ports
  lib/                pure logic — no React, no stores
    compose · decompose     load/save boundary
    projectGuard            shape check on untrusted input before compose
    expr                    expression language: tokenizer, parser, evaluator, text templates
    builtins                the engine functions (signature, arity, doc)
    validate                live validation, on the parser
    runtime                 reference interpreter (what Playtest and an engine port follow)
    nodeKinds               authoring presets over the five roles; migration of older sets
    ports · layout · nodeMetrics · geometry · viewGraph · edgeRegistry · viewportMath
    setEffect               structured face of a Set node's effect string
    templatePresets · exampleProject · idAllocator · world
    __tests__/              round-trip, expressions, runtime, store behaviour, node kinds
  store/
    projectStore      THE SPINE: model + overlay + every mutation
    validationStore · historyStore · snapshot
    playStore         the Playtest session
    graphStore · selectionStore · viewerStore · connectStore
    themeStore · toastStore · tooltipStore · editorSignalStore
  hooks/
    useProjectFiles   persistence: autosave, import, save in place, engine export
    useNodeDrag · useLongPress · useMediaQuery
  components/
    Toolbar · LeftPanel · Canvas (Backdrop, EdgeLayer, Node, PortalNode)
    Inspector (ExpressionInput, NameInput) · ProblemsPanel · PlayPanel
    AtomStrip · TabMenu · ContextMenu · TemplatePicker · Toast · Tooltip
```

## Roles and node kinds

The format has five roles: `say`, `choice`, `hub`, `branch`, `silent`. Older
role names (`line`, `condition`, `switch`, `set`, `event`, `jump`) are mapped
on load by `normalizeRole`.

Authors pick a **node kind** — Say, Ask, Check, Hub, Branch, Jump, Set, Event —
which is a role plus the inspector fields it exposes plus a colour. Kinds are
editor opinion, stored in the template (`node_kinds`) and stamped per entry in
`x-editor.entryMeta`; the engine only ever sees roles.

## Persistence

- **Autosave** to `localStorage` (one slot, debounced) so a refresh is safe.
- **Save / Save as** write one round-trippable `.bundle.bdf.json`. Chromium
  browsers write the file in place through the File System Access API; others
  download it.
- **Import** takes a bundle, or loose BDF modules assembled by `kind`. Input
  is shape-checked first; non-fatal load notes (duplicate ids, module
  mismatches) appear in the Problems panel.
- **Export for engine** strips `x-editor` and canvas positions.

## Deliberate deviations from the original design

1. **Overlay lives in `projectStore`**, not a separate editor store, so one
   undo snapshot captures model and layout together.
2. **Single-file bundle** rather than a per-module split on disk; the `.bdfdb`
   SQLite path is not built.
3. **Portal nodes** (cross-conversation link targets) are positioned
   deterministically and are not draggable.
4. **Backdrops** are plain `{id, title, note, color, position, size}`.

## Known limits

- Validation and undo both work on the whole model per mutation: fine at the
  scale of the bundled projects (tens of entries), untested at thousands.
- `Inspector.tsx` and `projectStore.ts` are large single files.
- Touch can pan, pinch and create, but not draw wires.
- Cross-graph navigation is click-a-portal only: no breadcrumb or back.

## Verifying

```
npm run check     # eslint · vitest · tsc -b && vite build
```
