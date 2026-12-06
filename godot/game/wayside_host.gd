# =============================================================================
# game/wayside_host.gd — the sample game's HOST: the engine side of the BDF
# contract (spec §10, addons/bdf/bdf_host.gd), for the Wayside pack.
#
# Everything the runtime asks of a game goes through here:
#
#   game-owned variables   get_variable / set_variable (globals: coins, world.*, stats.*)
#                          get_entity_variable (per-entity: raid.stage on the `raid` Event)
#                          → fields of the World (game/world.gd)
#   functions              call_function: has_item / item_count read the World's
#                          inventory, price_of reads the item entity's `price` field,
#                          distance is a toy constant
#   commands               command(call): looked up BY NAME in `handlers`
#                          (register_command(name, callable) — main.gd registers the
#                          real ones); anything without a handler is logged as a stub.
#                          A blocking command (call.wait) keeps the dialogue on a
#                          "command" step until main.gd calls runtime.command_done():
#                          a handler that blocks calls finish_command(call) when done.
#   checks                 resolve_check returns null: the runtime rolls, the UI can
#                          accept or force an outcome (check_done(outcome))
#   ended                  every close of a dialogue (result, or abandoned)
#
# Anything this game does not implement falls back to the pack's own mocks
# (a private BdfMockHost), so "Open pack…" can play a pack this host was not
# written for. A real game would implement what its packs declare.
# =============================================================================
extends "res://addons/bdf/bdf_host.gd"

const BdfMockHostScript = preload("res://addons/bdf/bdf_mock_host.gd")

## every command as delivered: (call, how) — how is "handled" or "stub"
signal command_logged(call: Dictionary, how: String)
## a blocking command's handler has finished: main.gd answers runtime.command_done()
signal command_finished(call: Dictionary)
## the dialogue closed (the runtime's `ended`)
signal dialogue_ended(end: Dictionary)

var world: RefCounted
var program: RefCounted
## the runtime's entity registry (authored + registered), for price_of
var entities: RefCounted
## command name → Callable(call: Dictionary)
var handlers: Dictionary = {}
var _fallback: RefCounted


func _init(p_program: RefCounted, p_world: RefCounted) -> void:
	program = p_program
	world = p_world
	_fallback = BdfMockHostScript.new(p_program)


## Point the host at the runtime's entities (call after creating the runtime).
func bind_entities(p_entities: RefCounted) -> void:
	entities = p_entities
	_fallback.entities = p_entities


## Register the handler for a declared command, by its name in the schema.
func register_command(command_name: String, handler: Callable) -> void:
	handlers[command_name] = handler


## A blocking command's handler calls this when it is done.
func finish_command(call: Dictionary) -> void:
	command_finished.emit(call)


# ── game-owned variables ──

func get_variable(var_name: String) -> Variant:
	match var_name:
		"coins":
			return world.coins
		"world.day":
			return world.day
		"world.hour":
			return world.hour
		"world.weather":
			return world.weather
		"stats.wits":
			return world.wits
		"stats.grit":
			return world.grit
	return _fallback.get_variable(var_name)


func set_variable(var_name: String, value: Variant) -> void:
	# only game-owned variables declared read_write ever arrive here; Wayside has one
	if var_name == "coins":
		world.coins = int(value)
		world.notify()
		return
	_fallback.set_variable(var_name, value)


func get_entity_variable(entity: String, var_name: String) -> Variant:
	if entity == "raid" and var_name == "stage":
		return world.raid_stage
	return _fallback.get_entity_variable(entity, var_name)


func set_entity_variable(entity: String, var_name: String, value: Variant) -> void:
	_fallback.set_entity_variable(entity, var_name, value)


# ── functions ──

func call_function(fn: String, args: Array) -> Variant:
	match fn:
		"has_item":
			return world.item_count(args[0]) > 0
		"item_count":
			return world.item_count(args[0])
		"price_of":
			var entry: Variant = entities.entries.get(args[0], null) if entities != null else null
			if entry != null and entry.get("fields", {}).has("price"):
				return int(entry["fields"]["price"])
		"distance":
			return 3.0
	return _fallback.call_function(fn, args)


# ── commands ──

func command(call: Dictionary) -> void:
	var handler: Variant = handlers.get(call["cmd"], null)
	command_logged.emit(call, "handled" if handler != null else "stub")
	if handler != null:
		(handler as Callable).call(call)


func ended(end: Dictionary) -> void:
	dialogue_ended.emit(end)
