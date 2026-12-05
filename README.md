# Arboretum

A node-graph editor for **BDF** (Branching Dialogue Format): author branching
conversations as graphs, validate them as you type, play them in the editor,
and export a file your game engine can run.

React 19 · Vite · TypeScript · Zustand · a bespoke SVG edge layer (no React Flow).

**Status: beta.** The editor, validator, expression language and reference
runtime are in place and tested. There is no engine-side integration yet — see
[What's missing](#whats-missing).

## Quick start

```bash
npm install
npm run dev        # http://localhost:5173
```

The first launch opens an example project. Your work autosaves to the browser;
use **File ▸ Save** to keep a real file (written in place in Chromium browsers, downloaded elsewhere).

| Script | Does |
|---|---|
| `npm run dev` | dev server |
| `npm run build` | type-check and production build to `dist/` |
| `npm run test` | unit tests (Vitest) |
| `npm run lint` | ESLint |
| `npm run check` | lint + test + build — what CI runs |

## What it does

- **Graph editing** — one graph per conversation. Create nodes from the palette,
  Tab menu, double-click or right-click; drag to connect; multi-select, copy,
  paste, duplicate; backdrops for grouping; undo/redo; auto-layout.
- **Five roles, many kinds** — every node is a BDF entry with one of five roles
  (`say`, `choice`, `hub`, `branch`, `silent`). *Node kinds* (Say, Ask, Check,
  Hub, Branch, Jump, Set, Event) are authoring presets over those roles, and a
  template can ship its own set.
- **Library** — characters, items and custom asset types with per-type field
  schemas; variables (bool, int, float, string, enum) with scope; computed
  variables; check resolution models.
- **Live validation** — broken references, syntax errors in conditions and
  effects, unknown variables and functions, bad assignments, unreachable nodes,
  dead ends, speakerless lines. Click a problem to jump to it.
- **Playtest** — press **▶ Play** to step through the open conversation with
  live variable state: pick options, roll or force checks, edit variables and
  inventory mid-run, and watch the current node on the canvas.
- **Files** — save a round-trippable project bundle, import a bundle or loose
  BDF modules, and export an engine build with all editor data stripped.

## The format and its rules

| Document | Covers |
|---|---|
| [`docs/runtime-semantics.md`](docs/runtime-semantics.md) | How a conversation plays: the expression language, flow rules per role, menus, checks. The contract for an engine integration. |
| [`docs/dialogue-state-checks.md`](docs/dialogue-state-checks.md) | Naming conventions and recipes for dialogue state. |
| [`MANIFEST.md`](MANIFEST.md) | Architecture: the composed model, stores, and where things live. |

`src/lib/expr.ts` (expression language) and `src/lib/runtime.ts` (interpreter)
have no React or store dependencies. They are the reference implementation to
port from, and `src/lib/__tests__/` is the behaviour to match.

## What's missing

- **An engine integration.** Nothing outside this repo consumes BDF yet. The
  reference runtime exists so a Godot (or other) port has something exact to
  mirror.
- **Localization UI.** The format declares `locales` and a `localized` field
  widget; the editor does not edit translations.
- **Project-wide search**, and a per-module split when saving to disk.
- **Touch link-drawing.** Pan, pinch and tap-create work on touch; drawing
  wires does not.
- **A formal schema in the repo.** `src/types/bdf.ts` is currently the
  authoritative description of the on-disk shapes.

## License

Not yet chosen.
