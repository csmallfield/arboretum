# =============================================================================
# bdf_registration.gd — register() and unregister(): entities the host
# creates while the game runs (spec §10.10). Mirrors src/bdf4/registration.ts.
# The registry itself is bdf_entities.gd; this is the checking and cleanup.
#
#   register     refused whole (register.refused), changing nothing, for an id
#                without ':' or already an entity, an undeclared type, a declared
#                field missing, unknown or of the wrong type, or a variable override
#                that is not a dialogue-owned per-entity variable of the type or does
#                not fit it.
#   unregister   refused (unregister.refused), changing nothing, for an id that is
#                not registered, and while the entity is in use by the dialogue in
#                play — running, closing or parked: a frame's partner, role or param,
#                an argument of a queued or waited-for command. Otherwise everything
#                keyed to it (per-entity variables, memory keys uid@<id>) and every
#                stored variable naming it are dropped.
#
# Both return {"ok": true} or {"ok": false, "error": {code, message}}.
# =============================================================================
class_name BdfRegistration
extends RefCounted

const V = preload("bdf_value.gd")
const Entities = preload("bdf_entities.gd")


static func register(rt: RefCounted, id: String, type: String, fields: Dictionary = {}, variables: Dictionary = {}, ephemeral: bool = false) -> Dictionary:
	if not Entities.is_runtime_id(id):
		return _refuse(rt, "register.refused", "cannot register \"%s\": a runtime entity id is identifiers joined by \":\" (like gen:vendor_4821)" % id)
	if rt.entities.entries.has(id):
		return _refuse(rt, "register.refused", "cannot register \"%s\": it is already an entity" % id)
	var decl: Variant = rt.program.schema_types.get(type, null)
	if decl == null:
		return _refuse(rt, "register.refused", "cannot register \"%s\": no entity type \"%s\"" % [id, type])
	var declared: Dictionary = decl.get("fields", {})
	for f in fields:
		if not declared.has(f):
			return _refuse(rt, "register.refused", "cannot register \"%s\": %s has no field \"%s\"" % [id, type, f])
	for f in declared:
		if not fields.has(f):
			return _refuse(rt, "register.refused", "cannot register \"%s\": field \"%s\" is not given" % [id, f])
		if V.from_json(rt.program.type(declared[f]), fields[f], rt.program, rt.entities) == null:
			return _refuse(rt, "register.refused", "cannot register \"%s\": field \"%s\" is not a %s" % [id, f, declared[f]])
	for v in variables:
		var vd: Variant = decl.get("variables", {}).get(v, null)
		if vd == null or vd.get("owner", "dialogue") == "game":
			return _refuse(rt, "register.refused", "cannot register \"%s\": %s has no dialogue-owned per-entity variable \"%s\"" % [id, type, v])
		if V.from_json(rt.program.type(vd["type"]), variables[v], rt.program, rt.entities) == null:
			return _refuse(rt, "register.refused", "cannot register \"%s\": variable \"%s\" is not a %s" % [id, v, vd["type"]])
	var entry: Dictionary = {"type": type, "fields": fields.duplicate()}
	if not variables.is_empty():
		entry["variables"] = variables.duplicate()
	rt.entities.add(id, entry, ephemeral)
	return {"ok": true}


static func unregister(rt: RefCounted, id: String) -> Dictionary:
	if not rt.entities.registered.has(id):
		return _refuse(rt, "unregister.refused", "cannot unregister \"%s\": %s" % [id, "it is authored, not registered" if rt.entities.entries.has(id) else "no such entity"])
	if _in_use(rt, id):
		return _refuse(rt, "unregister.refused", "cannot unregister \"%s\": it is in use by the running or the parked dialogue" % id)
	_forget(rt, id)
	rt.entities.remove(id)
	return {"ok": true}


static func _refuse(rt: RefCounted, code: String, message: String) -> Dictionary:
	rt.error(code, message)
	return {"ok": false, "error": rt.errors[rt.errors.size() - 1]}


## A JSON scalar or a value naming the entity?
static func _refers(v: Variant, id: String) -> bool:
	if typeof(v) == TYPE_DICTIONARY:
		return v.get("t", "") == "ref" and v.get("v", "") == id
	return typeof(v) == TYPE_STRING and v == id


static func _any_refers(values: Array, id: String) -> bool:
	for v in values:
		if _refers(v, id):
			return true
	return false


## Does dialogue state in play (running, closing or parked) refer to an entity?
static func _in_use(rt: RefCounted, id: String) -> bool:
	var frames: Array = rt.stack.duplicate()
	if rt.parked != null:
		frames.append_array(rt.parked["stack"])
	for f in frames:
		if f.get("partner", "") == id or (f["roles"] as Dictionary).values().has(id) or _any_refers((f["params"] as Dictionary).values(), id):
			return true
		if f.has("command") and _any_refers(_arg_values(f["command"]), id):
			return true
	if rt.closing != null and rt.closing.has("waiting") and _any_refers(_arg_values(rt.closing["waiting"]), id):
		return true
	var queued: Array = rt.deferred.duplicate()
	if rt.parked != null:
		queued.append_array(rt.parked["deferred"])
	for d in queued:
		if _any_refers(_arg_values(d), id):
			return true
	return false


static func _arg_values(call: Dictionary) -> Array:
	var out: Array = []
	for a in call["args"]:
		out.append(a["value"])
	return out


## Drop everything keyed to an entity, and stored variables holding it.
static func _forget(rt: RefCounted, id: String) -> void:
	var suffix: String = "@" + id
	for m in [rt.seen, rt.checks, rt.picks]:
		for k in (m as Dictionary).keys():
			if String(k).ends_with(suffix):
				m.erase(k)
	var stores: Array = [rt.vars.values]
	if rt.parked != null:
		stores.append(rt.parked["run"])
	for values in stores:
		for k in (values as Dictionary).keys():
			var v: Dictionary = values[k]
			if String(k).begins_with(id + ".") or (v["t"] == "ref" and v["v"] == id):
				values.erase(k)
