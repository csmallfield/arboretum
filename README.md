# Arboretum

A node-graph editor for **BDF 0.4** (Branching Dialogue Format): browse a
project of conversations as graphs, see every validation problem live, and
play any conversation — from any node, any scenario, or "talk to" any
entity — instantly, with no game running.

React 19 · Vite · TypeScript · Zustand · a bespoke SVG edge layer (no React Flow).

**Status: phase 2 of the editor on BDF 0.4.** The format (`docs/bdf-0.4-spec.md`)
and its pure-TypeScript library (`src/bdf4/`: loader, canonical writer, type
checker, validator, pack build, reference runtime, save/restore,
conformance, refactorings, completions) are complete; a Godot 4.5 port
passes every conformance case. The editor opens, browses, lays out,
validates and playtests 0.4 projects, and a writer can author a whole
conversation — nodes, wiring, every member, scenarios — without touching
JSON. Schema, entity and rule editing is phase 3 — see
[What's missing](#whats-missing).

## Quick start

```bash
npm install
npm run dev        # http://localhost:5173
```

The first launch opens the built-in example, **Wayside** (`examples/wayside.bdf/`,
embedded at build time). **File ▸ Open folder…** opens a project directory
(Chromium: File System Access API); **Save** writes back only the files that
changed, in canonical form. Unsaved work is autosaved to the browser
(IndexedDB) and restored after a reload. Browsers without the API can still
use the example and a working copy in browser storage; the toolbar says so.

| Script | Does |
|---|---|
| `npm run dev` | dev server |
| `npm run build` | type-check and production build to `dist/` |
| `npm run test` | unit tests (Vitest, node) — the library, the editor's stores, persistence, Playtest, and a 2,000-conversation scale test |
| `npm run lint` | ESLint |
| `npm run check` | lint + test + build — what CI runs |
| `npm run examples:bdf4` | rebuild `examples/wayside.bdfpack/`, `wayside.expected.json`, `wayside.saves.json` (and the copies in `godot/data/`) |

## What it does

- **Project tree** — conversations as a folder tree (kind glyph, problem dot),
  entities by type, the schema (variables grouped by prefix with type and
  owner, entity types, enums, functions, commands, check models, tags) and
  rules, with a filter. Anything that is not a conversation opens read-only
  in the inspector with **used by** (the library's find-usages), every usage
  a link.
- **Canvas** — one conversation at a time. The eight node types (Line,
  Choice, Do, Select, Check, Call, Jump, End) each have their own visual in
  one family; Choice options, Select cases and Check outcomes each carry a
  port. Entry markers, the conversation strip (kind, partner, memory,
  interrupt policy, dispatch, roles, params, entries), scenario cards,
  backdrops and notes from the layout file, diagnostics badges. Pan, zoom,
  box select, drag (nodes, scenarios, backdrops with their contents, notes),
  collapse, auto-layout, frame. Call / Jump / include targets navigate; back
  and forward (Alt+←/→). Ctrl+K searches the project.
- **Editing** — create nodes from the palette, the Tab menu, a double-click
  on empty canvas, the context menu, or by dropping a wire from a port on
  empty canvas (the new node is wired and placed beside its source); drag
  port to node to wire, drop a wire on nothing to clear it. Delete (with an
  Undo toast listing what was cleared), cut / copy / paste / duplicate with
  fresh uids (across conversations), select all, nudge, reorder options /
  cases / variants (Alt+↑/↓ or drag). Double-click a line, option or case on
  the canvas to edit it in place; Tab goes on to the next row, Enter ends.
  The inspector edits every member of every node, the conversation (kind,
  partner, memory, interrupt, dispatch, entries, roles, params — renames
  rewrite every caller), scenarios, backdrops (title, swatch) and notes.
  Expression and text fields colour, check and complete as you type (names,
  enum members, entity fields, functions, `{…}` placeholders with an insert
  menu for plural / select), with a preview of the text. Call / Jump
  targets are picked from a list or by clicking a node on the canvas.
  Conversations are created, renamed, moved (callers follow), copied and
  deleted from the tree. Problems with an obvious fix offer it (in the
  Problems panel and the inspector). Every change is one undo step
  (Ctrl+Z / Ctrl+Shift+Z; typing in a field is one step), files stay
  canonical, and nothing the editor writes is ever rejected by the loader.
  The status line shows what is selected, the open conversation's
  problems, and undo / redo.
- **Problems** — every diagnostic of the current (unsaved) project, grouped
  by file, filterable by severity and file; a click goes to the node,
  scenario or declaration.
- **Playtest** — the library's runtime on an in-memory build of the project
  as it is now, with a mock host: start from an entry, the selected node, a
  scenario, or **Talk to…** an entity with a dispatch tag (shows which
  conversation won and why the others lost). Lines, picks (1–9),
  commands as stubs (blocking ones wait for **Done**, or finish
  automatically), checks with their roll (accept, or force any outcome),
  call / include / return boundaries, runtime errors in red. Step back
  replays to the previous decision with the same seed. Interrupt / resume /
  stop follow the dialogue's policy. The **State** tab edits dialogue and
  game variables, function results, registered entities and memory; the
  **Tools** tab evaluates rules, runs logic graphs (path shown on the
  canvas), plays barks, saves and restores mid-conversation, and saves the
  current state (including registered entities) as a scenario. **Replay**
  restarts from the same inputs. The node being played is followed on the
  canvas without adding history entries.
- **Files changed on disk** — when the window regains focus, files changed
  outside the editor are reported (reload them, or keep yours); saving over
  a changed file asks first. The working copy is flushed when the tab is
  hidden or closed.

## The format

| Document | Covers |
|---|---|
| [`docs/bdf-0.4-spec.md`](docs/bdf-0.4-spec.md) | The format: project layout, the eight node types, declarations, conversations, dispatch, expressions and text, the engine contract, save state, testing, decisions. |
| [`src/bdf4/README.md`](src/bdf4/README.md) | The library's public API. |
| [`MANIFEST.md`](MANIFEST.md) | The editor's architecture and where things live. |

## Godot

[`godot/`](godot/) is a Godot 4.5 project: a GDScript port of the **BDF 0.4
runtime** (`godot/addons/bdf/`, typed, RefCounted, no scene-tree dependency
and no expression parser: it plays built packs) plus a small sample game that
is a reference host for the whole engine contract — dispatch, barks,
commands with handlers, game-owned state, generated NPCs, interruptions,
save/load, rules and logic graphs. See [`godot/README.md`](godot/README.md).

Measured on Godot 4.5-stable: all 199 Wayside conformance cases match the
TypeScript reference byte for byte, the save/restore property holds at all
1,859 restore points, both implementations write the same save blobs and
restore each other's at 110 sampled points, and the UI smoke test passes
headless. `npm run examples:bdf4` refreshes the pack, transcripts and save
points in `godot/data/`; a test fails if those copies drift.

## What's missing

- **Schema, entity and rule editors, project search and the line sheet
  (phase 3).** Those open read-only in the inspector.
- **Extract to topic / to conversation** (the library has the pieces —
  renewUids, refactorings by span — but no operation yet).
- **A wire inspector** (a wire is selected and deleted, not inspected).
- **Localization, line sheet, script view, project-wide text search beyond
  quick open** (spec §13).
- **Engines other than Godot.**

## License

Not yet chosen.
