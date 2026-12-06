# =============================================================================
# bdf_runtime.gd — the BDF 0.4 runtime's public face (spec §5–§8, §10).
# Mirrors src/bdf4/runtime.ts.
#
#   var program := BdfProgram.new()
#   program.load_dir("res://data/wayside.bdfpack")
#   var rt := BdfRuntime.new(program, my_host, {"seed": 7})
#   var step := rt.start("inn/marta_greeting", {"partner": "marta"})
#   while step.kind != "end":
#       match step.kind:
#           "line": step = rt.advance()
#           "options": step = rt.choose(0)
#           "command": step = rt.command_done()
#           "check": step = rt.check_done()
#
# A synchronous pull machine over a call stack of frames. This script is only
# the API a host calls; the state lives in bdf_core.gd (which it extends) and
# the behaviour in one script per concern (see bdf_core.gd's header). Nothing
# here stops on a problem: problems are runtime errors (`errors`, codes in
# bdf_runtime_errors.gd) with defined fallbacks. Typed GDScript, RefCounted,
# no scene-tree dependency: a game drives it from wherever it likes (await a
# signal between steps, a coroutine, a test loop).
# =============================================================================
class_name BdfRuntime
extends "bdf_core.gd"

const Steps = preload("bdf_steps.gd")
const Closing = preload("bdf_closing.gd")
const Interrupts = preload("bdf_interrupts.gd")
const Dispatch = preload("bdf_dispatch.gd")
const Asides = preload("bdf_asides.gd")
const Evaluate = preload("bdf_evaluate.gd")
const Registration = preload("bdf_registration.gd")
const Save = preload("bdf_save.gd")
const Value = preload("bdf_value.gd")


func _init(p_program: RefCounted, p_host: RefCounted, options: Dictionary = {}) -> void:
	super(p_program, p_host, options)


## Start a conversation (address or uid) at top level. options: entry | node, partner, roles
## {role: entity id}, args {param: JSON value}. A dialogue already running is closed first, as
## abandoned (its deferred commands delivered, the host told) — unless it is `interrupt: never`,
## which refuses the start.
func start(conversation: String, options: Dictionary = {}) -> Dictionary:
	return Steps.start(self, conversation, options)


## Abandon the running dialogue (which = "running"), or the parked one ("parked").
func stop(which: String = "running") -> Dictionary:
	if which == "parked":
		return Interrupts.abandon_parked(self)
	if not is_running():
		return step
	return Closing.leave(self)


## Interrupt the running dialogue: its outermost conversation's policy decides (abandon,
## suspend → a "suspended" step, never → refused).
func interrupt() -> Dictionary:
	return Interrupts.interrupt(self)


## Resume the parked dialogue (on_resume first, then its resting step again).
func resume() -> Dictionary:
	return Interrupts.resume(self)


func advance() -> Dictionary:
	return Steps.advance(self)


func choose(index: int) -> Dictionary:
	return Steps.choose(self, index)


func command_done() -> Dictionary:
	return Steps.command_done(self)


## Accept the proposed outcome, or impose one of the model's outcomes.
func check_done(outcome: String = "") -> Dictionary:
	return Steps.check_done(self, outcome)


## The best dispatch candidate for an entity and tag: {conversation: address, uid}, or null.
func find(entity: String, tag: String) -> Variant:
	return Dispatch.find(self, entity, tag)


## Play a bark beside the dialogue: {conversation, lines, result?}, or null when none matches.
func bark(entity: String, tag: String, on_line: Callable = Callable()) -> Variant:
	return Asides.bark(self, entity, tag, on_line)


## Run a logic graph to its End: {result?, commands, errors}. options: entry, args, roles, partner.
func run(logic: String, options: Dictionary = {}) -> Dictionary:
	return Asides.run(self, logic, options)


## Evaluate a rule for the host, args by name: {ok: true, value} or {ok: false, error}.
func evaluate(rule: String, args: Dictionary = {}) -> Dictionary:
	return Evaluate.evaluate(self, rule, args)


## Register an entity while the game runs; persistent unless ephemeral. {ok} / {ok: false, error}.
func register(id: String, type: String, fields: Dictionary = {}, variables: Dictionary = {}, ephemeral: bool = false) -> Dictionary:
	return Registration.register(self, id, type, fields, variables, ephemeral)


## Unregister a registered entity; refused while it is in use.
func unregister(id: String) -> Dictionary:
	return Registration.unregister(self, id)


## Set a dialogue-owned variable from a JSON literal (a scenario setup); false if it is not one
## or the value does not fit.
func set_variable(key: String, value: Variant) -> bool:
	var r: Variant = vars.ref(key)
	if r == null or r["decl"].get("owner", "dialogue") == "game":
		return false
	var v: Variant = Value.from_json(program.type(r["decl"]["type"]), value, program, entities)
	if v == null:
		return false
	vars.values[r["key"]] = v
	return true


## Mark a memory key (a uid, or uid@<entity id>) as seen (a scenario setup).
func mark_seen(key: String, times: int = 1) -> void:
	seen[key] = int(seen.get(key, 0)) + times


## The save blob (deep-copied: later play never changes it).
func save() -> Dictionary:
	return Save.save_runtime(self)


## Restore a blob: {ok, content_changed, errors, step}.
func restore(blob: Variant) -> Dictionary:
	return Save.restore_runtime(self, blob)
