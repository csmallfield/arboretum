# BDF for Godot

A Godot 4.5 (GDScript) port of the BDF dialogue runtime, plus a small sample
player. The runtime is a line-for-line port of the TypeScript reference in
`src/lib/` (`expr.ts`, `runtime.ts`, `compose.ts`, `conformance.ts`) and is
meant to play every project exactly as the Arboretum editor's Playtest does.

> **Verified against the reference** on Godot 4.5-stable: the conformance
> check (below) replays 277 recorded playthroughs and all of them match the
> TypeScript runtime line for line. Re-run it after changing the runtime; if
> anything fails, the first differing line it prints is where to look.

## Run it

1. Open `godot/project.godot` in Godot 4.5 or newer (Project Manager ▸ Import).
2. Press **Run** (F5).
3. Click **Run all permutations** first. It should say
   *All 277 cases match the reference runtime.*

The sample player:

- **Conversations** — the loaded project's conversations; click one to play.
- **Dialogue** — Space / Enter continues a line, 1–9 pick a menu option
  (locked options are shown disabled), checks offer Roll / Force success /
  Force failure, and the end offers Play again / Back to list.
- **State panel** — every variable with a live, editable value, an inventory
  editor for the item ids the project mentions (plus a field to add any id),
  **Reset state**, and a toggleable runtime trace (sets, skips, branch
  decisions, events, errors).
- One runtime lives for the whole session, so `global` variables carry over
  between conversations (sampler conversations 05 and 07 show this);
  `conversation` and `temp` variables reset whenever a conversation starts.
- **Open project…** loads any `.bdf.json` bundle saved by the editor or any
  engine export from it. **Run all permutations** is only enabled for the
  bundled sampler, the one project with recorded transcripts.

## Headless conformance test

```bash
godot --headless --path godot --import                               # once, on a fresh clone
godot --headless --path godot -s res://tests/run_conformance.gd
godot --headless --path godot -s res://tests/ui_smoke.gd              # the sample game itself
```

It runs two blocks and exits 0 only if both pass:

1. **Expression engine** — direct checks taken from
   `src/lib/__tests__/expr.test.ts` (precedence, ternary, enum ordering, bare
   words, templates, parse errors, effects) plus number formatting and the
   shared random source. A failure here is in `bdf_expr.gd`.
2. **Conformance** — every case in `data/branching_sampler.expected.json`
   replayed against `data/branching_sampler.bundle.bdf.json`, with a
   per-conversation summary and the first differing line of up to 15 failing
   cases. A failure here (with block 1 green) is in the flow: `bdf_runtime.gd`,
   `bdf_project.gd` or `bdf_conformance.gd`.

The files in `data/` are byte-identical copies of `../examples/`; `npm run
examples` refreshes them and the TypeScript test suite fails if they drift.

## Use the runtime in your game

Copy `addons/bdf/` into your project. It has no UI and no scene-tree
dependency (everything `extends RefCounted`). Each file also declares a
`class_name` (`BdfProject`, `BdfRuntime`, `BdfExpr`, `BdfConformance`); the
sample code uses `preload` so it works even before Godot has built its class
cache.

```gdscript
# (const names differ from the class_name globals to avoid shadowing them)
const BdfProjectScript = preload("res://addons/bdf/bdf_project.gd")
const BdfRuntimeScript = preload("res://addons/bdf/bdf_runtime.gd")

var runtime: BdfRuntimeScript

func _ready() -> void:
    var project := BdfProjectScript.new()
    if not project.load_file("res://dialogue/inn.bundle.bdf.json"):
        push_error(project.load_error)
        return
    # one runtime per save game: globals persist across conversations
    runtime = BdfRuntimeScript.new(project.model, {"inventory": {"brass_key": 1}})
    show_step(runtime.start_conversation("sampler:300"))

func show_step(step: Dictionary) -> void:
    react_to_trace()
    match step["type"]:
        "line":   # {entry_key, speaker (String or null), text}
            print("%s: %s" % [step["speaker"], step["text"]])
            # ...when the player continues:
            show_step(runtime.advance())
        "menu":   # {options: [{entry_key, text, speaker, locked}]}
            for i in step["options"].size():
                var o: Dictionary = step["options"][i]
                print("%d. %s%s" % [i + 1, o["text"], " (locked)" if o["locked"] else ""])
            # ...when the player picks option i:  show_step(runtime.choose(i))
        "check":  # {entry_key, check: {input_value, difficulty, resolution, roll_fn}}
            var roll: Dictionary = runtime.roll_check()   # {success, detail}
            show_step(runtime.resolve_check(roll["success"]))
        "end":    # {reason: ends_conversation | dead_end | blocked | error, message}
            print("-- ", step["reason"])

var _seen := 0
func react_to_trace() -> void:
    # silent entries with text emit "event" trace entries: hook game signals here
    while _seen < runtime.trace.size():
        var t: Dictionary = runtime.trace[_seen]
        _seen += 1
        if t["kind"] == "event":
            print("event: ", t["message"])      # e.g. "play_chime"
        elif t["kind"] == "error":
            push_warning(t["message"])
```

Other API on `BdfRuntime`:

| Member | Purpose |
|---|---|
| `start_conversation(key)` / `start_entry(key)` | begin at a conversation root / any entry (`"module:id"`) |
| `advance()`, `choose(i)`, `roll_check()`, `resolve_check(ok)` | answer the current `step` |
| `step`, `current` | the step the runtime rests on; the entry key it is on |
| `vars`, `set_var(name, v)`, `get_var(name)` | variables (`get_var` also resolves computed and `pc.*`) |
| `inventory` | item external_id → count, read by `has_item` / `item_count` |
| `visits` | entry key → times shown (`visited` / `visit_count`) |
| `trace` | `{kind, message, entry_key}` log of everything that happened |
| `reset_variables()` | every variable back to its declared default |
| `reset_memory()` | forget visits and one-shot check results (port extra) |
| `eval_expr(src)` | evaluate an expression against live state → `{ok, value, error}` |
| `referenced_items()` | item ids named by `has_item('…')` / `item_count('…')` |

Options for `BdfRuntime.new(model, options)`: `random` (a Callable returning a
float in [0, 1) — keep the object that owns it alive), `inventory`,
`variables` (applied over the declared defaults; non-global ones are reset by
the next start, as in the reference).

Errors never escape the runtime: a failing condition counts as false, a
failing effect statement is skipped, a failing text renders raw, and each is
logged as an `error` trace entry. See `../docs/runtime-semantics.md` for the
full rules.

### Exporting a game

Godot does not pack non-resource files by default. If you ship `.bdf.json`
files, add `*.json` to the export preset's *Filters to export non-resource
files/folders*.

## Layout

| Path | What |
|---|---|
| `addons/bdf/bdf_expr.gd` | expression language: tokenizer, parser, evaluator, effects, `{…}` templates |
| `addons/bdf/bdf_project.gd` | load a bundle / engine export and compose the runtime model |
| `addons/bdf/bdf_runtime.gd` | the interpreter |
| `addons/bdf/bdf_conformance.gd` | the shared LCG, transcript format and `run_script` |
| `tests/run_conformance.gd` | headless acceptance test |
| `tests/ui_smoke.gd` | plays every conversation through the game's own views, then runs the in-game permutation check |
| `main.tscn`, `game/` | the sample player (UI built in code) |
| `data/` | the Branching Sampler project and its expected transcripts |

## Porting notes

- JSON numbers arrive as floats; ids are normalised to `int` on load and keys
  are built as `"module:501"`. All values print through one function
  (`BdfExpr.to_text`, JavaScript `String()` semantics): whole numbers without
  a decimal point, `null` as `null` in transcripts but empty in `{…}` text and
  `+` concatenation.
- `%` is a float remainder whose sign follows the dividend (`fmod`), `/` is
  float division, `+` concatenates when either side is text, `==` coerces
  number/text and bool/text, and `and` / `or` return operand values.
- GDScript has no exceptions: parsing returns `{ok, value, error, pos}` and
  evaluation records the first failure on the `BdfExpr` instance, which every
  step checks before continuing.
