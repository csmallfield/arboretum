# =============================================================================
# bdf_vars.gd — variable storage and routing (spec §6.2, §6.6). Mirrors
# src/bdf4/vars.ts.
#
# Dialogue-owned variables live here; game-owned ones are read and written
# through the host. One key space for both:
#
#   flag.met_piper     a global variable (its declared, dotted name)
#   marta.rep          a per-entity variable: "<entity id>.<variable>"
#
# A dialogue-owned variable never set reads as its starting value: for a
# per-entity variable the entity's own override, else the declared default,
# else the type's zero value (a ref with no default has none; reading it
# fails). Only values that have been set are stored, so a save carries only
# what play changed.
#
# THE COMPILED KIND IS THE ROUTING: read() and write() take `game` from the
# compiled node (var / entity_var → false, game / entity_game → true) and
# fail when it disagrees with the declaration (a stale pack) rather than
# looking the variable up and guessing. The host is asked for a global by
# name and a per-entity variable by entity id and name, never by a composed
# key.
#
# Scopes: `save` is never reset; `run` lives for one run — reset("run")
# forgets every stored run-scope value. take_run() / restore_run() swap a
# private run scope in and out (bark, run(), a parked dialogue).
#
# `values` is an ordered Dictionary key → value; failures go to the EvalEnv
# passed in (env.fail), so a failed read fails its expression and a failed
# write skips its action.
# =============================================================================
class_name BdfVars
extends RefCounted

const V = preload("bdf_value.gd")

## storage key → value (only what play has set)
var values: Dictionary = {}
var program: RefCounted
var host: RefCounted
var entities: RefCounted


func _init(p_program: RefCounted, p_host: RefCounted, p_entities: RefCounted) -> void:
	program = p_program
	host = p_host
	entities = p_entities


## What a storage key names: {"k": "global", key, decl} or {"k": "entity", key, entity,
## variable, decl}; null when it names nothing declared.
static func var_ref(p_program: RefCounted, p_entities: RefCounted, key: String) -> Variant:
	if p_program.schema_variables.has(key):
		return {"k": "global", "key": key, "decl": p_program.schema_variables[key]}
	var dot: int = key.find(".")
	if dot < 0:
		return null
	return entity_var_ref(p_program, p_entities, key.substr(0, dot), key.substr(dot + 1))


static func entity_var_ref(p_program: RefCounted, p_entities: RefCounted, entity: String, variable: String) -> Variant:
	var entry: Variant = p_entities.entries.get(entity, null)
	if entry == null:
		return null
	var type_decl: Dictionary = p_program.schema_types.get(entry.get("type", ""), {})
	var decl: Variant = type_decl.get("variables", {}).get(variable, null)
	if decl == null:
		return null
	return {"k": "entity", "key": entity + "." + variable, "entity": entity, "variable": variable, "decl": decl}


func ref(key: String) -> Variant:
	return var_ref(program, entities, key)


func entity_ref(entity: String, variable: String) -> Variant:
	return entity_var_ref(program, entities, entity, variable)


static func owner_of(decl: Dictionary) -> String:
	return decl.get("owner", "dialogue")


## The compiled node's kind (game or dialogue) must agree with the declaration.
func _owned(r: Dictionary, game: bool, env: RefCounted) -> bool:
	var is_game: bool = owner_of(r["decl"]) == "game"
	if game != is_game:
		env.fail("eval.unresolved", "\"%s\" is %s-owned, but the pack reads it as %s-owned (a stale pack)" % [r["key"], "game" if is_game else "dialogue", "game" if game else "dialogue"])
		return false
	return true


## Read a variable where the compiled node said it lives. A value, or null with env failed.
func read(r: Dictionary, game: bool, env: RefCounted) -> Variant:
	var ty: Dictionary = program.type(r["decl"]["type"])
	if not _owned(r, game, env):
		return null
	if game:
		var j: Variant
		if r["k"] == "entity":
			j = host.get_entity_variable(r["entity"], r["variable"])
		else:
			j = host.get_variable(r["key"])
		var v: Variant = V.from_json(ty, j, program, entities) if j != null else null
		if v == null:
			return env.fail("host.bad_value", "the game has no %s value for \"%s\" (got %s)" % [r["decl"]["type"], r["key"], JSON.stringify(j)])
		return v
	if values.has(r["key"]):
		return values[r["key"]]
	var start_v: Variant = start(r)
	if start_v == null:
		return env.fail("state.unbound", "\"%s\" has no value and no default" % r["key"])
	return start_v


## The starting value of a dialogue-owned variable (override, default, zero); null for none.
func start(r: Dictionary) -> Variant:
	var ty: Dictionary = program.type(r["decl"]["type"])
	var literal: Variant = null
	if r["k"] == "entity":
		var entry: Variant = entities.entries.get(r["entity"], null)
		if entry != null:
			literal = entry.get("variables", {}).get(r["variable"], null)
	if literal == null:
		literal = r["decl"].get("default", null)
	if literal != null:
		return V.from_json(ty, literal, program, entities)
	return V.zero_value(ty, program)


## Write a variable where the compiled target said it lives; false with env failed.
func write(r: Dictionary, v: Dictionary, game: bool, env: RefCounted) -> bool:
	var ty: Dictionary = program.type(r["decl"]["type"])
	if not _owned(r, game, env):
		return false
	var c: Variant = V.coerce(ty, v, entities)
	if c == null:
		env.fail("eval.type", "a %s cannot be stored in \"%s\" (%s)" % [v["t"], r["key"], r["decl"]["type"]])
		return false
	if game:
		if r["decl"].get("access", "read") != "read_write":
			env.fail("state.not_writable", "\"%s\" is a game variable with read access" % r["key"])
			return false
		if r["k"] == "entity":
			host.set_entity_variable(r["entity"], r["variable"], V.to_json(c))
		else:
			host.set_variable(r["key"], V.to_json(c))
		return true
	values[r["key"]] = c
	return true


func reset(scope: String) -> void:
	_take(scope)


## Remove the stored run-scope values and return them (a private run scope starts empty).
func take_run() -> Dictionary:
	return _take("run")


## Forget the current run-scope values and put back the ones take_run() removed.
func restore_run(saved: Dictionary) -> void:
	_take("run")
	for k in saved:
		values[k] = saved[k]


func _take(scope: String) -> Dictionary:
	var out: Dictionary = {}
	for key in values.keys():
		var r: Variant = ref(key)
		var s: String = r["decl"].get("scope", "save") if r != null else "save"
		if s == scope:
			out[key] = values[key]
			values.erase(key)
	return out


## Every dialogue-owned variable with its current value (null: no value), sorted by key:
## [[key, value], …].
func dump() -> Array:
	var out: Array = []
	for name in program.schema_variables:
		_dump_add(out, ref(name))
	for id in entities.entries:
		var type_decl: Dictionary = program.schema_types.get(entities.entries[id].get("type", ""), {})
		for v in type_decl.get("variables", {}):
			_dump_add(out, entity_ref(id, v))
	out.sort_custom(func(a: Array, b: Array) -> bool: return a[0] < b[0])
	return out


func _dump_add(out: Array, r: Variant) -> void:
	if r == null or owner_of(r["decl"]) == "game":
		return
	out.append([r["key"], values[r["key"]] if values.has(r["key"]) else start(r)])
