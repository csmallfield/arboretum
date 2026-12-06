# =============================================================================
# bdf_mock_host.gd — a host with no game behind it (spec §12.1, §17).
# Mirrors src/bdf4/mock-host.ts (minus the call-key parser: see below).
#
# Used by the conformance runner and the in-game permutation check. Game-owned
# state is mocked in this order:
#
#   variables   the setup's value → the declaration's `mock` → the type's zero value
#   functions   the setup's value for that exact call → the declaration's `mock`
#               (a compiled constant expression) → the return type's zero value
#
# The mock is STRICT: it serves only game-owned variables of the shape asked
# (get_variable: a global; get_entity_variable: a per-entity variable of a
# known entity) and writes only game-owned read_write ones, so a runtime
# that routes state by anything but the compiled node kind fails visibly. It
# keeps the host interaction log a transcript prints: the set of names read
# (per-entity ones as <entity id>.<name>), the set of canonical call keys,
# every write in order.
#
# Calls are matched by a canonical key, `name(arg, …)`, each argument written
# as a literal of its declared type: 'text' (with \' and \\ escapes),
# Enum.member, entity ids, numbers as format_value prints them (a float the
# printer refuses makes no key), true/false.
# Setup keys in the reference cases are already canonical, so they are
# stored as written: this addon never parses a key (nor any expression).
#
# clone() makes an independent copy (the game's state is the game's to save:
# the save/restore property restores into a fresh runtime over a clone).
# =============================================================================
class_name BdfMockHost
extends "bdf_host.gd"

const V = preload("bdf_value.gd")
const Vars = preload("bdf_vars.gd")
const Eval = preload("bdf_eval.gd")

var program: RefCounted
## the entities the runtime knows (authored and registered); point it at the runtime's registry
var entities: RefCounted
## game-owned variable values set by the setup or written by dialogue: key → JSON value
var values: Dictionary = {}
## canonical call key → result
var functions: Dictionary = {}
# ── the host interaction log (spec §17) ──
var reads: Dictionary = {}            # name → true: read at least once
var calls: Dictionary = {}            # canonical call key → true: called at least once
var write_log: Array = []            # [[key, value, declared type or null], …] in order
var commands: Array = []
var closes: Array = []
## check node uid → outcome to impose through resolve_check
var forced_checks: Dictionary = {}
## ephemeral entities the game registered (host state, re-registered into a fresh runtime):
## id → {id, type, fields, variables, ephemeral}
var ephemeral: Dictionary = {}
## called for every command after it is recorded (Callable(call)), and every close (Callable(end))
var on_command: Callable = Callable()
var on_ended: Callable = Callable()


func _init(p_program: RefCounted, p_entities: RefCounted = null) -> void:
	program = p_program
	entities = p_entities


func get_variable(var_name: String) -> Variant:
	return _read(var_name, "global")


func get_entity_variable(entity: String, var_name: String) -> Variant:
	return _read(entity + "." + var_name, "entity")


func set_variable(var_name: String, value: Variant) -> void:
	_write(var_name, value, "global")


func set_entity_variable(entity: String, var_name: String, value: Variant) -> void:
	_write(entity + "." + var_name, value, "entity")


func _read(key: String, shape: String) -> Variant:
	reads[key] = true
	var r: Variant = Vars.var_ref(program, entities, key)
	if r == null or r["decl"].get("owner", "dialogue") != "game" or r["k"] != shape:
		return null
	if values.has(key):
		return values[key]
	if r["decl"].has("mock"):
		return r["decl"]["mock"]
	var zero: Variant = V.zero_value(program.type(r["decl"]["type"]), program)
	return V.to_json(zero) if zero != null else null


func _write(key: String, value: Variant, shape: String) -> void:
	var r: Variant = Vars.var_ref(program, entities, key)
	write_log.append([key, value, r["decl"]["type"] if r != null else null])
	if r == null or r["decl"].get("owner", "dialogue") != "game" or r["decl"].get("access", "read") != "read_write" or r["k"] != shape:
		return
	values[key] = value


func call_function(fn: String, args: Array) -> Variant:
	var key: Variant = call_key(fn, args)
	calls[key if key != null else fn + "(?)"] = true
	var decl: Variant = program.schema_functions.get(fn, null)
	if decl == null:
		return null
	if key != null and functions.has(key):
		return functions[key]
	if decl.has("mock"):
		var env: ConstEnv = ConstEnv.new(program)
		var v: Variant = Eval.evaluate(decl["mock"], env)
		return null if env.failed or v == null else V.to_json(v)
	var zero: Variant = V.zero_value(program.type(decl["returns"]), program)
	return V.to_json(zero) if zero != null else null


func command(call: Dictionary) -> void:
	commands.append(call)
	if on_command.is_valid():
		on_command.call(call)


func resolve_check(request: Dictionary) -> Variant:
	return forced_checks.get(request["node"], null)


func ended(end: Dictionary) -> void:
	closes.append(end)
	if on_ended.is_valid():
		on_ended.call(end)


## The canonical key of a call; null if an argument does not fit its declared type.
func call_key(fn: String, args: Array) -> Variant:
	var decl: Variant = program.schema_functions.get(fn, null)
	var params: Array = decl.get("args", []) if decl != null else []     # [{name, type}], positional
	var parts: PackedStringArray = []
	for i in args.size():
		var ty: Dictionary = program.type(params[i]["type"] if i < params.size() else "?")
		var v: Variant = V.from_json(ty, args[i], program, entities)
		var lit: Variant = literal(v) if v != null else null
		if lit == null:
			return null
		parts.append(lit)
	return "%s(%s)" % [fn, ", ".join(parts)]


## A value as a literal in a call key; null for a float the printer refuses.
static func literal(v: Dictionary) -> Variant:
	match v["t"]:
		"string":
			return "'" + String(v["v"]).replace("\\", "\\\\").replace("'", "\\'") + "'"
		"enum":
			return v["e"] + "." + v["v"]
	return V.format_value(v)


## An independent copy.
func clone() -> RefCounted:
	var m: RefCounted = get_script().new(program, entities)
	m.values = values.duplicate(true)
	m.functions = functions.duplicate(true)
	m.reads = reads.duplicate()
	m.calls = calls.duplicate()
	m.write_log = write_log.duplicate(true)
	m.commands = commands.duplicate(true)
	m.closes = closes.duplicate(true)
	m.forced_checks = forced_checks.duplicate()
	m.ephemeral = ephemeral.duplicate(true)
	return m


## A constant environment for function mocks: literals, enum members and entities only.
class ConstEnv:
	extends "bdf_eval.gd".EvalEnv
	var program: RefCounted

	func _init(p_program: RefCounted) -> void:
		program = p_program

	func entity(a: Dictionary) -> Variant:
		if a["k"] == "pc" and program.player != "":
			return program.player
		if a["k"] == "entity" and program.entities.has(a["id"]):
			return a["id"]
		return fail("eval.unresolved", "a constant expression names no such entity")

	func enum_index(enum_name: String, member: String) -> int:
		return program.enum_index(enum_name, member)
