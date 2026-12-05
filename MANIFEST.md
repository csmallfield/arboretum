# Arboretum — BDF Editor

A web-based node-graph editor for the **BDF (Branching Dialogue File)** format,
harvested from the Scriptyard codebase per the Revision 3 design doc. React 19 +
Vite + TypeScript + Zustand, bespoke SVG edge layer (no React Flow).

**Status:** builds clean (`tsc -b && vite build`) and the core data path is
runtime-verified (compose → validate → view-graph → round-trip → export). This
is roughly **end of Phase 2 into Phase 3, plus Phase 4 (live validation) and a
lite Phase 5 (bundle save / engine export)**. Player runtime (Phase 7) is out.

---

## How to run

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # tsc -b && vite build  → dist/
```

The bundled example project (the `region_north` / `region_south` sample from the
kickoff) loads automatically on first mount, so the canvas is populated on launch.

---

## The keystone decision, realized

Per design §2, **the validator's composed model IS the editor's runtime model.**
The Zustand store holds exactly the dict that `step_compose` produces — flat
`Record<Key, …>` maps of entries / assets / conversations + a `LinkRec[]`, keyed
`"module:id"`. There is **no card/entity/instance triple**: a canvas node *is* a
single BDF dialogue entry. `src/lib/compose.ts` and `src/lib/decompose.ts` are the
load/save boundary; everything in between mutates the composed model directly.

```
ProjectFiles (on-disk BDF)
   │  compose()                        decompose()  │
   ▼                                                ▲
ComposedModel  ──►  projectStore (the spine)  ──►  download
   │                     │
   │                     ├─ positions / backdrops / idCounters  (x-editor overlay)
   │                     └─ undo/redo via structuredClone snapshots
   ▼
validate()  ──►  validationStore  ──►  ProblemsPanel + inline node badges
```

---

## Layout of the build

```
src/
  types/        bdf.ts (on-disk shapes)   model.ts (ComposedModel + ROLE_META + ports)
  lib/          compose · decompose · validate · ports · geometry · layout
                viewGraph (entries + cross-conv portals) · edgeRegistry (60fps drag)
                viewportMath · world · idAllocator · exampleProject
  store/        projectStore (THE SPINE) · graphStore · selectionStore · viewerStore
                validationStore · historyStore · connectStore · themeStore · toastStore
  hooks/        useNodeDrag · useProjectFiles · useLongPress · useMediaQuery
  components/
    Toolbar/        file lifecycle + view controls + problems badge
    LeftPanel/      Graphs (conversations) + Library (assets by type)
    Canvas/         pan/zoom/pinch/selecto/long-press; hosts the three layers:
      Backdrop/       editor-only visual grouping (stripped on export)
      EdgeLayer/      bespoke SVG bezier edges + rubber-band connect
      Node/           one node = one entry;  PortalNode = cross-graph jump target
    Inspector/      entry / asset / link detail editor
    ProblemsPanel/  live validation, click-to-navigate
    AtomStrip/      role palette (Content / Flow / Organize)
    TabMenu/        spotlight create (7 roles)
  App.tsx · main.tsx
```

---

## What works

- **Compose/decompose round-trip** — verified: load → edit → save bundle → reload
  preserves the model. `asset_types` migrates from the 0.2 `string[]` form to the
  0.3 object-map at load.
- **Five roles** (say/choice/hub/branch/silent) with per-role port layouts;
  node archetypes ("kinds": Say, Ask, Check, Hub, Branch, Jump, Set, Event)
  layer over them in `src/lib/nodeKinds.ts`.
- **Graph editing** — create (double-click / Tab / right-click / AtomStrip), drag
  (edges follow live), connect (drag from an output port to an input port),
  delete, multi-select rubber-band, backdrops.
- **Cross-conversation links render as portals** (§8a). One graph = one
  conversation; a link whose destination lives in another conversation shows as a
  teal portal node you can click to jump to the target graph.
- **Inspector** edits everything inside a node — role, visibility, speaker,
  fields, condition/effect, check, link policy, root flag, group flag — plus
  assets (template-declared fields by widget) and links (priority/condition).
- **Live validation** (§13) recomputed after every mutation; errors/warnings show
  in the Problems dock and as per-node badges.
- **Save bundle** (round-trippable, keeps `x-editor`) and **Export for engine**
  (strips `x-editor`). **Import** takes a multi-file picker.
- Undo/redo, dark/light theme, frame-all, keyboard shortcuts.

---

## Deviations from the design (please review)

These are the places I made a call you should sign off on or correct:

1. **No browser filesystem, so file I/O is download/upload, not per-module split.**
   Save emits a single `.bundle.bdf.json`; Export emits a single stripped
   `.engine.bdf.json`; Import takes multiple files and reassembles by `kind`. The
   per-module split write + the `.bdfdb` SQLite path (sql.js) are Phase 5 proper —
   not done here. The example is **embedded** as the default project.

2. **Merged the editor overlay into `projectStore` rather than the strict
   two-store split in §12.** Positions, backdrops, and id counters live alongside
   the model in one store so a single undo snapshot captures model + overlay
   together. The design's separate `editorStore` would split undo across two
   histories. Flagged in code comments; reversible if you want the strict split.

3. **`condition` true/false port routing is inferred.** BDF has no per-link
   true/false flag — routing semantics live in `link_policy` /
   `false_condition_action`. Condition nodes render true/false ports and links are
   attributed to the `true` port by default. The design itself flagged this as the
   detail most likely to change; it needs your ruling on how a condition's two
   branches map to links.

4. **Portal nodes are positioned deterministically and are not draggable** this
   milestone (`derivePortalPos`, origin-relative). They're editor-only
   projections of a cross-graph link, so they don't persist a position yet.

5. **Backdrops simplified hard** to `{id,title,note,color,position,size}` — the
   attribute-schema machinery from Scriptyard backdrops was dropped as out of
   scope.

6. **Dropped `marked` and `react-moveable`**; **reconstructed `tsconfig.app.json`**
   (it was missing from the kickoff) and removed its now-deprecated `baseUrl`
   (TS 6 resolves `paths` without it).

7. **`group` is gone.** It was folded onto `is_group`, then removed entirely
   (testing notes 007). `migrateNodeKinds` (lib/nodeKinds) drops a stored
   Group archetype when an older project loads; use backdrops to group.

---

## Known risks / things to feel out

- **Connection-drag UX.** Dragging from a port hit-tests the input port under the
  pointer on release (`elementFromPoint`). It works but the feel (hit target size,
  snapping, cancel) wants real-hands testing — this is the interaction most likely
  to need tuning.
- **Cross-graph navigation** via portals is functional but minimal: click to jump.
  No breadcrumb, no "show both graphs", no back button yet.
- **Touch edge-drawing is deferred** (design §0). Pan/pinch/long-press/tap-create
  work on touch; drawing links does not.
- **Validation cost** is fine at single-conversation scale; it recomputes the
  whole model on each mutation. If projects get large, debounce or scope it.

---

## Build verification

```
tsc -b && vite build   → ✓ 92 modules, dist/ generated, 0 type errors
runtime smoke test     → compose 6 entries / 2 conv / 4 assets / 6 links
                         validate: 0 problems
                         north graph: 5 nodes + 1 portal + 6 edges
                         round-trip: entries preserved
                         export: x-editor stripped
```

(The `vite build` emits one rolldown `[INVALID_ANNOTATION]` warning about a
`/*#__PURE__*/` comment inside `@daybrush/utils`, a transitive dependency of
`react-selecto`. It is a dead-code-elimination hint the bundler couldn't place,
not an error in this code, and does not affect the output.)
