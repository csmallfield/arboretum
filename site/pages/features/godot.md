---
title: Using it in Godot
summary: Build a pack from your project, load it with the Godot runtime, and implement the host — lines, options, commands, game-owned state, save and load.
---

# Using it in Godot

> [!LEARN]
> How a project leaves the editor and runs in a game: built into a **pack**, loaded by the Godot 4.5 port of the BDF runtime, and played by a **host** you write. You build a small Lantern Ferry conversation and play it in Godot headless with a twenty-line host, then look at the sample game that implements the whole contract.

> [!NEED]
> A checkout of the [repository](repo:README.md) with `npm install` done, Godot 4.5 or newer, and a Lantern Ferry project saved into a folder ([QuickStart](../quickstart.md#save-it-into-a-folder)).

## The shape of it

The project folder is the **source**: what you edit and commit. A **build** compiles it one way into a **pack** — JSON the game loads, with every expression already parsed and type-checked, so the runtime never parses anything. Playtest runs the same build in memory, so what you test is what ships.

```text
lantern-ferry/          the source (editor, git)
lantern-ferry.bdfpack/  the build (the game)
  index.json            schema subset, entities, dispatch index, rules
  chunks/c_….json       one compiled conversation each, loaded on first use
  strings/en/c_….json   line text per locale
```

## Build a pack

From the repository folder:

```bash
npm run bdf:pack -- path/to/lantern-ferry path/to/lantern-ferry.bdfpack
```

It prints `built 5 files into …` for a small project. A project with errors is refused, with the errors listed — fix them in the editor first (the Problems panel shows the same ones). There is no build button in the editor yet; this script is the library's `buildPack` and `writePack`.

## Load it and play it

Copy `godot/addons/bdf/` from the repository into your Godot project and put the pack folder under `res://` (or anywhere readable). The runtime is a **pull state machine**: you start a conversation, it stops on a **step**, you handle the step and call back.

```gdscript
extends SceneTree
# A minimal host: loads the pack in BDF_PACK, plays BDF_CONV, picks option BDF_PICK at every menu.
const BdfProgramScript = preload("res://addons/bdf/bdf_program.gd")
const BdfRuntimeScript = preload("res://addons/bdf/bdf_runtime.gd")
const BdfHostScript = preload("res://addons/bdf/bdf_host.gd")
func _init() -> void:
	var program := BdfProgramScript.new()
	if not program.load_dir(OS.get_environment("BDF_PACK")):
		print("could not load the pack"); quit(1); return
	var rt = BdfRuntimeScript.new(program, BdfHostScript.new(), {"seed": 1})
	var step: Dictionary = rt.start(OS.get_environment("BDF_CONV"))
	var pick := int(OS.get_environment("BDF_PICK"))
	var n := 0
	while step.kind != "end" and n < 100:
		n += 1
		match step.kind:
			"line": print("LINE ", step.speaker, ": ", step.text); step = rt.advance()
			"options": print("OPTIONS ", step.options.size()); step = rt.choose(pick)
			"command": step = rt.command_done()
			"check": step = rt.check_done()
	print("END ", step.get("result", ""))
	quit(0 if step.kind == "end" else 1)
```

Run headless against the pack (here *ferry/boarding*: Odile's line, a Choice, the second option's reply, an End with the result *boarded*):

```bash
BDF_PACK=/path/to/lantern-ferry.bdfpack BDF_CONV=ferry/boarding BDF_PICK=1 \
  godot --headless --path my_game -s play_pack.gd
```

```text
LINE odile: Step aboard. Mind the gap.
OPTIONS 2
LINE odile: Far enough to need a lantern.
END boarded
```

## Implement the host

A real game replaces the loop's `print`s with its UI and gives the runtime a host: a class that extends `bdf_host.gd` and overrides what the pack needs.

| The runtime asks the host to… | You implement |
|---|---|
| present a **line** (speaker, text, tags, direction) | show it; call `advance()` when the player continues |
| present **options** (text, locked flag, tags) | show them; call `choose(index)` |
| run a **command** (name, arguments in declaration order) | `command(call)`; for a blocking one, call `command_done()` when finished |
| read or write **game-owned state** | `get_variable` / `set_variable`, `get_entity_variable` / `set_entity_variable`, `call_function` |
| resolve a **check** (optional) | `resolve_check`, or let the runtime roll; then `check_done()` |

And the calls the game makes: `find(entity, tag)` for dispatch ("what does Marta say?"), `bark`, `register` / `unregister` for generated NPCs, `interrupt` / `resume`, `evaluate` for rules, `run` for logic graphs, and `save()` / `restore()`, which work between any two steps — mid-conversation included. A save holds only dialogue-owned state; the game saves its own.

The repository's [godot/README.md](repo:godot/README.md) has a complete host in a few dozen lines, the porting notes, and the full API.

## The sample game

`godot/` is also a small sample game that implements the whole contract on the Wayside example — every part of the engine contract is used somewhere, and `game/main.gd` says where:

![The Godot sample game: the Talk list with dispatch results, the dialogue with Marta's line, numbered options with one locked, and the game-owned world state](img/features/godot/sample-game.png)

Open `godot/project.godot` in Godot and press **Run**. It verifies itself: **Run all permutations** replays every reference case (199 of them) in-engine.

## What just happened

- `npm run bdf:pack` built the project into a pack.
- A short GDScript host loaded the pack with the Godot runtime and played a conversation to its End.
- The sample game shows a complete host: lines, options, commands with handlers, game-owned state, dispatch, barks, generated NPCs, interruptions and save/load.
