# BDF 0.4 for Godot

A Godot 4.5 (GDScript) port of the **BDF 0.4 runtime** (`addons/bdf/`) and a
small sample game around it (`main.tscn`, `game/`), playing the Wayside pack.
The runtime mirrors the TypeScript reference in `src/bdf4/` module for module
and is verified against it by the reference's own conformance transcripts.

> **Verified on Godot 4.5-stable** (measured, headless): **199 of 199**
> conformance cases match the reference byte for byte (12,763 transcript
> lines) after 128 unit checks (three of them: `set_locale` and the German
> string table with source fallback); the save/restore property holds at **1,859**
> restore points (the same count as the reference); at all **110** points
> of the cross-implementation save fixture this port writes the reference's
> blob and continues from it (and the reference restores this port's
> blobs); the UI smoke test passes 44 checks headless. Zero `SCRIPT ERROR`
> lines in any of them.

## Run it

1. Open `godot/project.godot` in Godot 4.5 or newer (Project Manager ▸ Import).
2. Press **Run** (F5). Click **Run all permutations** to replay every
   reference case in-engine: it should say *All 199 cases match*.

The sample game is the reference **host**: every part of the engine contract
(spec §10) is used somewhere, and `game/main.gd`'s header says where.

- **Talk** — every entity that can speak, authored or generated. *Talk* asks
  dispatch (`find(entity, "talk")`, shown under the name) and starts that
  conversation with the entity as partner; *Bark* plays `bark(entity, "bark")`
  beside whatever runs. **Register a pedlar** makes up an NPC
  (`register()`, persistent or ephemeral) who then talks through the generic
  conversations; *×* unregisters it.
- **Start** — every scene and bark, started directly.
- **Dialogue** — lines with the speaker's name; numbered options (keys 1–9),
  locked ones disabled and tagged; *Continue* on Space/Enter; checks show
  input vs difficulty, the roll and the proposed outcome, with *Accept* or
  *Force &lt;outcome&gt;*; the end with its result, or *abandoned*.
- **Commands** — every command lands in the command log. Handlers are
  registered by name in `main.gd` (`_register_command_handlers`):
  `give_item`/`take_item` change the inventory, `fade` dims the screen for
  its duration, `play_anim` plays a toy animation; the rest are logged as
  stubs. A blocking command holds the dialogue until its handler finishes,
  *Done* (D) is clicked, or (unhandled) a short timer runs out.
- **World / Dialogue** — the game-owned state (`game/world.gd`: coins, day,
  hour, weather, skills, the raid's stage, inventory), editable and read by the
  runtime through the host; beside it every dialogue-owned variable, read-only
  until *edit* is ticked (typed edits through `set_variable()`).
- **Interrupt (raid!)** — sets the raid at the gates and calls `interrupt()`.
  Marta's greeting suspends (parked; the cellar brawl plays in front of it;
  *Resume* brings her back through `on_resume`), most scenes abandon, Bryn's
  deal refuses (`interrupt: never`) and the refusal is shown.
- **Save / Load** — writes `user://wayside_save.json`: the runtime's blob,
  the world, and the game's ephemeral NPCs (registered again before
  restoring); loading mid-conversation re-presents the step it was saved at.
- **Events** — the event-system corner: `evaluate()` rules and `run()` the
  logic graph `inn/raid_reaction`, no dialogue needed.
- **Open pack…** loads another built `.bdfpack` folder (anything this host
  does not implement falls back to the pack's mocks); **Trace** shows runtime
  errors and call/return events in the log.

## Use the runtime in your game

Copy `addons/bdf/` into your project. Everything `extends RefCounted`, has no
scene-tree dependency and no expression parser: it loads a built pack
(`index.json`, chunks and string tables on first use) and evaluates the
compiled expressions in it. Each file declares a `class_name` (`BdfRuntime`,
`BdfProgram`, `BdfHost`, …); preload constants work before the class cache
exists. A host extends `BdfHost` and overrides what the pack needs:

```gdscript
extends Node
const BdfProgramScript = preload("res://addons/bdf/bdf_program.gd")
const BdfRuntimeScript = preload("res://addons/bdf/bdf_runtime.gd")
signal advanced
signal chose(index: int)

class Host extends "res://addons/bdf/bdf_host.gd":
	var coins: int = 12
	var handlers: Dictionary = {}                     # command name -> Callable(call)
	func get_variable(n: String) -> Variant: return coins if n == "coins" else null
	func set_variable(n: String, v: Variant) -> void: if n == "coins": coins = int(v)
	func call_function(fn: String, args: Array) -> Variant: return false if fn == "has_item" else null
	func command(call: Dictionary) -> void:          # every command, as it runs; args: [{name, value}]
		if handlers.has(call.cmd): handlers[call.cmd].call(call)

var rt: BdfRuntimeScript

func _ready() -> void:
	var program := BdfProgramScript.new()
	program.load_dir("res://data/wayside.bdfpack")
	var host := Host.new()
	host.handlers["give_item"] = func(c: Dictionary) -> void: print("got ", BdfHost.arg(c, "item"))
	rt = BdfRuntimeScript.new(program, host, {"seed": randi()})
	rt.register("gen:pedlar_1", "Character", {"name": "Ansel", "voice": "m2"}, {"sells": true}, true)
	var found: Variant = rt.find("marta", "talk")    # dispatch: what does Marta say now?
	await play(rt.start(found.conversation, {"partner": "marta"}))

func play(step: Dictionary) -> void:                 # the pull loop, with awaits
	while step.kind != "end" and step.kind != "suspended":
		match step.kind:
			"line": print(step.speaker, ": ", step.text); await advanced; step = rt.advance()
			"options": step = rt.choose(await chose)    # locked options cannot be chosen
			"check": step = rt.check_done()               # or check_done("success")
			"command": await get_tree().create_timer(1.0).timeout; step = rt.command_done()

func raid() -> void:                                 # interrupt; suspend parks the dialogue
	if rt.interrupt().kind == "suspended":
		await play(rt.start("inn/cellar_dispute", {"roles": {"brawler": "dov"}}))
		await play(rt.resume())

func save_text() -> String: return JSON.stringify(rt.save())  # between steps (null inside a callback); any key order
func load_text(t: String) -> void: await play(rt.restore(JSON.parse_string(t)).step)
```

The rest of the API (`stop()`, `stop("parked")`, `bark()`, `run()`,
`evaluate()`, `unregister()`, `errors`) is in `addons/bdf/bdf_runtime.gd`;
the step and host shapes are in `addons/bdf/bdf_host.gd`.

**Porting notes** worth knowing if you touch the addon (each is commented
where it matters): values are tagged Dictionaries because JSON gives every
number as a float — a literal's `k` or a declared type decides int vs float,
never the GDScript type; GDScript has no exceptions, so an expression failure
is a flag on the evaluation environment and every node stops at the first
one; ints stay inside ±(2^53 − 1) (`BdfEval.checked`, a product tested in
doubles before the int64 multiply); floats print in fixed point with at most
four fractional digits (`BdfValue.format_float`), so Godot's JSON float
precision (15 significant digits written, not correctly rounded read) never
shows in a transcript; nothing depends on key order, so `JSON.stringify`'s
default sorted keys are fine; commands carry their args as a list in
declaration order (`BdfHost.arg(call, name)`); `save()` is refused (null)
inside a host callback; a `RegEx` held in a `static var` leaks at exit.

## Headless tests

```bash
godot --headless --path godot --import                        # once, on a fresh clone
godot --headless --path godot -s res://tests/run_conformance.gd
godot --headless --path godot -s res://tests/run_save_property.gd
godot --headless --path godot -s res://tests/ui_smoke.gd
BDF_SHOTS=/tmp/shots xvfb-run -a -s "-screen 0 1100x720x24" \
    godot --path godot --rendering-driver opengl3 -s res://tests/ui_smoke.gd
```

Each exits 0 only on success.

- **`run_conformance.gd`** — 125 unit checks first (evaluator node kinds and
  the failure rule, the int range at its boundaries, the fixed-point
  printer's shared vectors, LCG states, each pick mode's order, dice,
  plural/select rendering; expected values computed by the TypeScript
  reference), then every case in `data/wayside.expected.json` replayed
  against `data/wayside.bdfpack`, with a per-group summary and, for the first
  15 failures, the first differing line. ~0.5 s.
- **`run_save_property.gd`** — at every step of every case: save, restore
  through JSON (Godot's default, key-sorting writer) into a fresh runtime
  over a copy of the game state, finish, and require the identical
  remaining transcript, every line of it. Also requires restores inside an
  option's blocking command (included and called), while parked, while
  waiting on a deferred blocking command and with registered entities;
  that `save()` from inside a host callback is refused; and, at each point
  of `data/wayside.saves.json`, that this port's blob equals the
  reference's and the reference's blob continues the case here. It writes
  its own blobs at those points to `.godot/wayside.saves.godot.json`; run
  `npm test` afterwards and the reference restores them too. ~4 s.
- **`ui_smoke.gd`** — drives the game through its view signals and
  controller methods: talks to every authored NPC and plays every startable
  conversation to an end, holds a blocking command, forces a check, talks to
  a generated pedlar, interrupts and resumes, is refused by Bryn, saves and
  loads mid-conversation, runs the Events panel and the in-game permutation
  check; a watchdog stops it if a script error hangs it; screenshots with
  `BDF_SHOTS`.

The files in `data/` are byte-identical copies of `../examples/wayside.bdfpack/`,
`../examples/wayside.expected.json` and `../examples/wayside.saves.json`;
`npm run examples:bdf4` refreshes them and the TypeScript tests fail if
they drift.

## What is verified, and what is not

Verified: everything the 199 Wayside cases exercise — every node type,
pick mode, check model and retry rule, includes, calls, jumps, params,
roles and handed partners, per-partner memory, deferred and awaited
commands, abandonment, interruptions and resume, barks, `run()`,
`evaluate()`, registration (persistent and ephemeral, reloads), the loop
guard paths the cases reach, runtime error codes, and save/restore at every
step; reading and writing the reference's save blobs at 110 sampled
points (and the reference reading this port's); the printer and the int
range on shared boundary vectors. The sample game's flows are
verified by the smoke test and were inspected in screenshots.

Locales: `set_locale()` switches the rendered locale (a line without a
translation falls back to the source); the German table of the Wayside
pack is exercised by a unit check. Not verified: plural rules other than
English (the hook is there); packs much larger than Wayside (no performance
work beyond lazy chunk loading); stale-content restores beyond what the
reference's cases cover; the in-game host on another pack than Wayside
(it loads and plays on mocks, nothing checks it); real game use.
