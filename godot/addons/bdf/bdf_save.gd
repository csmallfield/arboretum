# =============================================================================
# bdf_save.gd — save state (spec §10.4): the blob and tolerant restore.
# Mirrors src/bdf4/save.ts; the blob is the reference's, byte for byte in
# content (tests/run_save_property.gd compares them and restores each other's):
#
#   format, version   "bdf-save", 4
#   content           SHA-256 of the pack's index.json the save was made with
#   entities          persistent registered entities [{id, type, fields, variables?}], by id
#   variables         dialogue-owned values that were set ("flag.met": true, "marta.rep": "friend")
#   seen / checks / picks   by memory key (uid, or uid@<entity id>); a check keeps its
#                           input and difficulty as printed text (bdf_check.gd value_text)
#   random            the generator state
#   deferred          [{cmd, args: [{name, value}], wait?, node}] queued at: "end" commands
#   stack             the frames, bottom first: {conversation, node, partner?, roles,
#                     params (JSON scalars), result? (a string), resume?, rest?}
#   parked?           {stack, deferred, variables} a suspended dialogue
#   closing?          {result?, waiting} a dialogue past its End awaiting a command
#
# A save describes RESTING POINTS only: the top frame (and the frame an
# on_resume call sits on) carries `rest`, one of a closed set —
#   {kind: "line", variant}
#   {kind: "options", options: [{uid, conversation, locked}]}
#   {kind: "check", input, difficulty, roll?, dice?, outcome, remembered}
#   {kind: "command", in: "node" | "option", option?, index, variant?, cmd, args}
# — and every other frame waits for its callee (its node says how: a Call for
# a call, a Choice for an include). This runtime's phases ("enter", "actions",
# …) never reach a blob: restore rebuilds them from the descriptors. save() is
# refused unless the runtime rests (bdf_runtime.gd).
#
# Nothing keyed to an ephemeral registered entity is written; values naming
# one are, and survive restore only if the entity is registered by then.
# Maps are written with sorted keys (equal states give equal blobs) and read
# in sorted order.
#
# PORTING NOTES. The blob is plain Dictionaries and Arrays, deep-copied on the
# way out, so later play never changes a blob already taken. Any JSON writer
# will do, Godot's key-sorting default included: nothing in a blob depends on
# key order (command arguments are lists), and restore reads maps in sorted
# order. After a JSON round trip every number is a float: restore reads
# counts, cursors, the random state, dice and command indexes with int(), and
# values through their declared types.
#
# Restore never stops on a problem and tolerates stale content (a newer pack):
# registered entities first (the save's persistent ones replace the runtime's
# persistent registrations; ephemeral ones stay); a different content hash is
# reported, not refused; unknown uids, bad memory keys, undeclared or no
# longer dialogue-owned variables, values that no longer fit and undeclared
# deferred commands are dropped and reported; the lowest stale frame is
# dropped with everything above it and the frame below resumes as if its
# callee had ended with no result (none left: the dialogue ends as at an End);
# the parked dialogue is unwound the same way (none left: abandoned); a
# waited-for deferred command is waited for again. A blob that is not
# bdf-save version 4 restores nothing.
# =============================================================================
class_name BdfSave
extends RefCounted

const V = preload("bdf_value.gd")
const Entities = preload("bdf_entities.gd")
const Core = preload("bdf_core.gd")
const Closing = preload("bdf_closing.gd")
const Interrupts = preload("bdf_interrupts.gd")
const Machine = preload("bdf_machine.gd")
const Steps = preload("bdf_steps.gd")

const SAVE_VERSION: int = 4


static func _sorted(d: Dictionary) -> Dictionary:
	var keys: Array = d.keys()
	keys.sort()
	var out: Dictionary = {}
	for k in keys:
		out[k] = d[k]
	return out


static func save_runtime(rt: RefCounted) -> Dictionary:
	var entities: Array = []
	for pair in rt.entities.persistent():
		var d: Dictionary = pair[1]
		var e: Dictionary = {"id": pair[0], "type": d["type"], "fields": _sorted((d.get("fields", {}) as Dictionary).duplicate(true))}
		if d.has("variables"):
			e["variables"] = _sorted((d["variables"] as Dictionary).duplicate(true))
		entities.append(e)
	var out: Dictionary = {
		"format": "bdf-save",
		"version": SAVE_VERSION,
		"content": rt.program.content_hash,
		"entities": entities,
		"variables": _saved_values(rt, rt.vars.values),
		"seen": _sorted(_unkeyed(rt, rt.seen, false)),
		"checks": _sorted(_unkeyed(rt, rt.checks, true)),
		"picks": _sorted(_unkeyed(rt, rt.picks, true)),
		"random": rt.rng.state,
		"deferred": _saved_deferred_list(rt.deferred),
		"stack": _saved_frames(rt.stack),
	}
	if rt.parked != null:
		out["parked"] = {
			"stack": _saved_frames(rt.parked["stack"]),
			"deferred": _saved_deferred_list(rt.parked["deferred"]),
			"variables": _saved_values(rt, rt.parked["run"]),
		}
	if rt.closing != null and rt.closing.has("waiting"):
		var c: Dictionary = {}
		if rt.closing.has("result"):
			c["result"] = rt.closing["result"]
		var w: Dictionary = rt.closing["waiting"]
		c["waiting"] = {"cmd": w["cmd"], "args": (w["args"] as Array).duplicate(true), "node": w["node"]}
		out["closing"] = c
	return out


## Memory entries not keyed to an ephemeral entity (deep-copied when `copy`).
static func _unkeyed(rt: RefCounted, m: Dictionary, copy: bool) -> Dictionary:
	var out: Dictionary = {}
	for k in m:
		var at: int = String(k).find("@")
		if at >= 0 and rt.entities.is_ephemeral(String(k).substr(at + 1)):
			continue
		out[k] = (m[k] as Dictionary).duplicate(true) if copy else m[k]
	return out


## Stored values as JSON, sorted, without the per-entity variables of ephemeral entities.
static func _saved_values(rt: RefCounted, values: Dictionary) -> Dictionary:
	var out: Dictionary = {}
	for k in values:
		var r: Variant = rt.vars.ref(k)
		if r != null and r["k"] == "entity" and rt.entities.is_ephemeral(r["entity"]):
			continue
		out[k] = V.to_json(values[k])
	return _sorted(out)


static func _saved_deferred_list(list: Array) -> Array:
	var out: Array = []
	for d in list:
		var s: Dictionary = {"cmd": d["cmd"], "args": (d["args"] as Array).duplicate(true)}
		if d.get("wait", false):
			s["wait"] = true
		s["node"] = d["node"]
		out.append(s)
	return out


## Does frame i rest (rather than wait for its callee)? The top frame, and the frame an
## on_resume call sits on.
static func _rests(frames: Array, i: int) -> bool:
	return i == frames.size() - 1 or (frames[i + 1] is Dictionary and frames[i + 1].get("resume", false) == true)


static func _saved_frames(frames: Array) -> Array:
	var out: Array = []
	for i in frames.size():
		var f: Dictionary = frames[i]
		var params: Dictionary = {}
		for k in f["params"]:
			params[k] = V.to_json(f["params"][k])
		var s: Dictionary = {"conversation": f["conversation"], "node": f["node"]}
		if f.has("partner"):
			s["partner"] = f["partner"]
		s["roles"] = _sorted((f["roles"] as Dictionary).duplicate())
		s["params"] = _sorted(params)
		if f.has("result") and f["result"]["node"] == f["node"]:
			s["result"] = f["result"]["value"]
		if f.get("resume", false):
			s["resume"] = true
		if _rests(frames, i):
			var rest: Variant = _rest_of(f)
			if rest != null:
				s["rest"] = rest
		out.append(s)
	return out


## A resting frame's descriptor, from this runtime's phases.
static func _rest_of(f: Dictionary) -> Variant:
	match f["phase"]:
		"line":
			return {"kind": "line", "variant": f["variant"]}
		"options":
			var options: Array = []
			for o in f.get("options", []):
				options.append({"uid": o["uid"], "conversation": o["conversation"], "locked": o["locked"]})
			return {"kind": "options", "options": options}
		"check":
			var c: Dictionary = f["check"]
			var r: Dictionary = {"kind": "check", "input": c["input"], "difficulty": c["difficulty"]}
			if c.has("roll"):
				r["roll"] = c["roll"]
				r["dice"] = (c.get("dice", []) as Array).duplicate()
			r["outcome"] = c["outcome"]
			r["remembered"] = c["remembered"]
			return r
		"command":
			var r: Dictionary = {"kind": "command", "in": "option" if f.has("option") else "node"}
			if f.has("option"):
				r["option"] = f["option"]
			r["index"] = f.get("action", 0)
			if f.has("variant"):
				r["variant"] = f["variant"]
			r["cmd"] = f["command"]["cmd"]
			r["args"] = (f["command"]["args"] as Array).duplicate(true)
			return r
	return null


# ───────────────────────── restore ─────────────────────────

## Restore a blob into the runtime: {ok, content_changed, errors, step}.
static func restore_runtime(rt: RefCounted, blob: Variant) -> Dictionary:
	var before: int = rt.errors.size()
	if typeof(blob) != TYPE_DICTIONARY or blob.get("format", "") != "bdf-save" or not V.is_number(blob.get("version", null)) or int(blob["version"]) != SAVE_VERSION:
		rt.error("save.bad_format", "not a bdf-save version %d blob" % SAVE_VERSION)
		return _report(rt, before, false, false, rt.step)
	var program: RefCounted = rt.program
	rt.vars.values.clear()
	rt.seen.clear()
	rt.checks.clear()
	rt.picks.clear()
	rt.deferred = []
	rt.stack = []
	rt.closing = null
	var content_changed: bool = blob.get("content", "") != program.content_hash

	# registered entities first, so everything else can name them: the save's persistent ones
	# replace the persistent registrations; ephemeral ones the host has registered stay
	for id in rt.entities.registered.keys():
		if not rt.entities.registered[id]["ephemeral"]:
			rt.entities.remove(id)
	var added: Array = []
	for e in _array(blob.get("entities", null)):
		var ok: bool = typeof(e) == TYPE_DICTIONARY and typeof(e.get("id", null)) == TYPE_STRING and Entities.is_runtime_id(e["id"]) \
			and not rt.entities.entries.has(e["id"]) and typeof(e.get("type", null)) == TYPE_STRING and program.schema_types.has(e["type"]) \
			and typeof(e.get("fields", null)) == TYPE_DICTIONARY and (not e.has("variables") or typeof(e["variables"]) == TYPE_DICTIONARY)
		if not ok:
			rt.error("save.bad_entity", "a saved entity (%s) is malformed, of an unknown type, or its id is taken" % (str(e.get("id", "?")) if typeof(e) == TYPE_DICTIONARY else "?"))
			continue
		var entry: Dictionary = {"type": e["type"], "fields": (e["fields"] as Dictionary).duplicate(true)}
		if e.has("variables"):
			entry["variables"] = (e["variables"] as Dictionary).duplicate(true)
		rt.entities.add(e["id"], entry, false)
		added.append(e)
	# then their fields and overrides, which may name each other
	for e in added:
		var type_decl: Dictionary = program.schema_types[e["type"]]
		var fields_decl: Dictionary = type_decl.get("fields", {})
		var fits: bool = true
		for f in e["fields"]:
			if not fields_decl.has(f):
				fits = false
		for f in fields_decl:
			if V.from_json(program.type(fields_decl[f]), e["fields"].get(f, null), program, rt.entities) == null:
				fits = false
		var vars_decl: Dictionary = type_decl.get("variables", {})
		for v in e.get("variables", {}):
			var d: Variant = vars_decl.get(v, null)
			if d == null or d.get("owner", "dialogue") == "game" or V.from_json(program.type(d["type"]), e["variables"][v], program, rt.entities) == null:
				fits = false
		if not fits:
			rt.error("save.bad_entity", "the saved entity %s no longer fits %s" % [e["id"], e["type"]])
			rt.entities.remove(e["id"])
		else:
			# keep the converted values (a JSON round trip makes every number a float)
			var entry: Dictionary = rt.entities.entries[e["id"]]
			for f in fields_decl:
				entry["fields"][f] = V.to_json(V.from_json(program.type(fields_decl[f]), entry["fields"][f], program, rt.entities))
			for v in entry.get("variables", {}):
				entry["variables"][v] = V.to_json(V.from_json(program.type(vars_decl[v]["type"]), entry["variables"][v], program, rt.entities))

	var variables: Dictionary = blob.get("variables", {}) if typeof(blob.get("variables", null)) == TYPE_DICTIONARY else {}
	for key in V.sorted_keys(variables):
		var r: Variant = rt.vars.ref(key)
		if r == null or r["decl"].get("owner", "dialogue") == "game":
			rt.error("save.unknown_variable", "\"%s\" is not a dialogue-owned variable" % key)
			continue
		var v: Variant = V.from_json(program.type(r["decl"]["type"]), variables[key], program, rt.entities)
		if v == null:
			rt.error("save.bad_value", "%s does not fit \"%s\" (%s)" % [JSON.stringify(variables[key]), key, r["decl"]["type"]])
			continue
		rt.vars.values[r["key"]] = v
	var seen: Dictionary = _dict(blob.get("seen", null))
	for key in V.sorted_keys(seen):
		if not _known(rt, key, "seen"):
			continue
		var n: Variant = seen[key]
		if V.is_integral(n) and int(n) > 0:
			rt.seen[key] = int(n)
	var checks: Dictionary = _dict(blob.get("checks", null))
	for key in V.sorted_keys(checks):
		if not _known(rt, key, "checks"):
			continue
		var c: Variant = checks[key]
		if typeof(c) == TYPE_DICTIONARY and typeof(c.get("outcome", null)) == TYPE_STRING and typeof(c.get("input", null)) == TYPE_STRING and typeof(c.get("difficulty", null)) == TYPE_STRING:
			rt.checks[key] = {"outcome": c["outcome"], "input": c["input"], "difficulty": c["difficulty"]}
	var picks: Dictionary = _dict(blob.get("picks", null))
	for key in V.sorted_keys(picks):
		if not _known(rt, key, "picks"):
			continue
		var p: Variant = picks[key]
		if typeof(p) == TYPE_DICTIONARY and V.is_number(p.get("cursor", null)):
			var state: Dictionary = {"cursor": int(p["cursor"])}
			if typeof(p.get("order", null)) == TYPE_ARRAY:
				var order: Array = []
				for x in p["order"]:
					if V.is_number(x):
						order.append(int(x) if V.is_integral(x) else x)
				state["order"] = order
			rt.picks[key] = state
	if V.is_number(blob.get("random", null)):
		rt.rng.state = int(blob["random"]) & 0xFFFFFFFF
	rt.deferred = _deferred_from(rt, blob.get("deferred", null))

	# the parked dialogue: frames as for the stack; if none is left it is closed as abandoned
	rt.parked = null
	if typeof(blob.get("parked", null)) == TYPE_DICTIONARY:
		var p: Dictionary = blob["parked"]
		var deferred: Array = _deferred_from(rt, p.get("deferred", null))
		var stack: Array = _frames_from(rt, p.get("stack", null))
		var run: Dictionary = {}
		var pv: Dictionary = _dict(p.get("variables", null))
		for key in V.sorted_keys(pv):
			var r: Variant = rt.vars.ref(key)
			var v: Variant = null
			if r != null and r["decl"].get("owner", "dialogue") != "game" and r["decl"].get("scope", "save") == "run":
				v = V.from_json(program.type(r["decl"]["type"]), pv[key], program, rt.entities)
			if v != null:
				run[key] = v
			else:
				rt.error("save.bad_value", "parked run-scope value \"%s\" dropped" % key)
		rt.parked = {"stack": stack, "deferred": deferred, "run": run}
		if stack.is_empty():
			Interrupts.abandon_parked(rt)

	# a dialogue that had reached its End, waiting for a blocking deferred command: it waits
	# again (not delivered again)
	if typeof(blob.get("closing", null)) == TYPE_DICTIONARY:
		var c: Dictionary = blob["closing"]
		rt.closing = {"result": c["result"]} if typeof(c.get("result", null)) == TYPE_STRING else {}
		var w: Variant = c.get("waiting", null)
		var args: Variant = null
		if typeof(w) == TYPE_DICTIONARY and typeof(w.get("cmd", null)) == TYPE_STRING and program.schema_commands.has(w["cmd"]):
			args = _command_args(rt, w["cmd"], w.get("args", null))
		if typeof(w) == TYPE_DICTIONARY and args != null:
			rt.closing["waiting"] = {"cmd": w["cmd"], "args": args, "wait": true, "deferred": true, "node": w["node"] if typeof(w.get("node", null)) == TYPE_STRING else ""}
			rt.step = {"kind": "command", "command": rt.closing["waiting"]}
			return _report(rt, before, true, content_changed, rt.step)
		rt.error("save.unknown_command", "the deferred command the dialogue was waiting for is no longer declared, or its arguments no longer fit")
		return _report(rt, before, true, content_changed, Closing.drain(rt))

	var saved: Array = _array(blob.get("stack", null))
	rt.stack = _frames_from(rt, saved)
	if saved.is_empty():
		rt.step = {"kind": "suspended"} if rt.parked != null else {"kind": "end"}
		return _report(rt, before, true, content_changed, rt.step)
	var top: Variant = rt.top()
	var step: Dictionary
	if top != null and rt.stack.size() == saved.size():
		step = Steps.present(rt, top)
	else:
		step = Machine.pump(rt)
	return _report(rt, before, true, content_changed, step)


static func _report(rt: RefCounted, before: int, ok: bool, content_changed: bool, step: Dictionary) -> Dictionary:
	return {"ok": ok, "content_changed": content_changed, "errors": rt.errors.slice(before), "step": step}


static func _array(v: Variant) -> Array:
	return v if typeof(v) == TYPE_ARRAY else []


static func _dict(v: Variant) -> Dictionary:
	return v if typeof(v) == TYPE_DICTIONARY else {}


## Keep a memory key, or report why it is dropped.
static func _known(rt: RefCounted, key: String, what: String) -> bool:
	var k: String = rt.program.check_memory_key(key, rt.entities)
	if k == "unknown_uid":
		rt.error("save.unknown_uid", "%s: no uid %s" % [what, key])
	elif k == "bad_key":
		rt.error("save.bad_key", "%s: %s names no entity, or does not fit its conversation's memory" % [what, key])
	return k == "ok"


## Saved deferred commands still declared and whose arguments still fit (others dropped).
static func _deferred_from(rt: RefCounted, raw: Variant) -> Array:
	var out: Array = []
	for d in _array(raw):
		if typeof(d) != TYPE_DICTIONARY or typeof(d.get("cmd", null)) != TYPE_STRING or not rt.program.schema_commands.has(d["cmd"]):
			rt.error("save.unknown_command", "deferred: command %s is not declared" % (str(d.get("cmd", "?")) if typeof(d) == TYPE_DICTIONARY else "?"))
			continue
		var args: Variant = _command_args(rt, d["cmd"], d.get("args", null))
		if args == null:
			rt.error("save.bad_value", "deferred: the arguments of %s no longer fit it" % d["cmd"])
			continue
		out.append({"cmd": d["cmd"], "args": args, "wait": d.get("wait", false) == true, "deferred": true, "node": d["node"] if typeof(d.get("node", null)) == TYPE_STRING else ""})
	return out


## Saved frames, bottom first, up to (not including) the lowest one that points at missing content.
static func _frames_from(rt: RefCounted, raw: Variant) -> Array:
	var list: Array = _array(raw)
	var out: Array = []
	for i in list.size():
		var r: Variant = list[i]
		var f: Variant = _frame_from(rt, r, _rests(list, i))
		if f == null:
			var what: String = ("%s %s" % [str(r.get("conversation", "")), str(r.get("node", ""))]) if typeof(r) == TYPE_DICTIONARY else "?"
			rt.error("save.stale_frame", "a saved frame (%s) points at content that no longer exists" % what)
			break
		out.append(f)
	return out


## A saved frame as a live one, or null when it points at missing content. A resting frame takes
## its phase from its descriptor; a waiting one from its node (a Call waits for a call, a Choice
## for an include).
static func _frame_from(rt: RefCounted, raw: Variant, resting: bool) -> Variant:
	var program: RefCounted = rt.program
	if typeof(raw) != TYPE_DICTIONARY or typeof(raw.get("conversation", null)) != TYPE_STRING or typeof(raw.get("node", null)) != TYPE_STRING:
		return null
	var conv: Variant = program.conversation(raw["conversation"])
	var node: Variant = conv["nodes"].get(raw["node"], null) if conv != null else null
	if node == null:
		return null
	var f: Dictionary = {"conversation": conv["chunk"]["uid"], "node": node["uid"], "phase": "enter"}
	if raw.has("partner"):
		if typeof(raw["partner"]) != TYPE_STRING or not rt.entities.entries.has(raw["partner"]):
			return null
		f["partner"] = raw["partner"]
	f["roles"] = {}
	f["params"] = {}
	var roles: Dictionary = _dict(raw.get("roles", null))
	for role in V.sorted_keys(roles):
		var id: Variant = roles[role]
		if not conv["role_names"].has(role) or typeof(id) != TYPE_STRING or not rt.entities.entries.has(id):
			return null
		f["roles"][role] = id
	var params: Dictionary = _dict(raw.get("params", null))
	for p in V.sorted_keys(params):
		var decl: Variant = conv["chunk"].get("params", {}).get(p, null)
		var v: Variant = V.from_json(program.type(decl["type"]), params[p], program, rt.entities) if decl != null else null
		if v != null:
			f["params"][p] = v
		else:
			rt.error("save.bad_value", "param \"%s\" of %s dropped" % [p, conv["chunk"]["address"]])
	if typeof(raw.get("result", null)) == TYPE_STRING:
		f["result"] = {"node": node["uid"], "value": raw["result"]}
	if raw.get("resume", false) == true:
		f["resume"] = true
	if not resting:
		if node["type"] == "call":
			f["phase"] = "call"
		elif node["type"] == "choice":
			f["phase"] = "include"
		else:
			return null
		return f
	return f if _rest_from(rt, f, conv, node, raw.get("rest", null)) else null


static func _has_variant(node: Dictionary, uid: Variant) -> bool:
	if node["type"] != "line" or typeof(uid) != TYPE_STRING:
		return false
	for v in node["variants"]:
		if v["uid"] == uid:
			return true
	return false


## Rebuild this runtime's resting phase from a descriptor; false when it no longer fits the content.
static func _rest_from(rt: RefCounted, f: Dictionary, conv: Dictionary, node: Dictionary, r: Variant) -> bool:
	var program: RefCounted = rt.program
	if typeof(r) != TYPE_DICTIONARY:
		return false
	match r.get("kind", ""):
		"line":
			if not _has_variant(node, r.get("variant", null)):
				return false
			f["phase"] = "line"
			f["variant"] = r["variant"]
			return true
		"options":
			if node["type"] != "choice" or typeof(r.get("options", null)) != TYPE_ARRAY:
				return false
			var offered: Array = []
			for o in r["options"]:
				if typeof(o) != TYPE_DICTIONARY or typeof(o.get("uid", null)) != TYPE_STRING or typeof(o.get("conversation", null)) != TYPE_STRING:
					return false
				var c: Variant = program.conversation(o["conversation"])
				var home: Variant = null
				if c != null:
					home = node if c["chunk"]["uid"] == conv["chunk"]["uid"] else c["nodes"].get(c["chunk"]["entries"].get("start", ""), null)
				if home == null or Core.option_of(home, o["uid"]) == null:
					return false
				offered.append({"uid": o["uid"], "locked": o.get("locked", false) == true, "conversation": o["conversation"]})
			f["phase"] = "options"
			f["options"] = offered
			return true
		"check":
			var model: Variant = program.schema_check_models.get(node.get("model", ""), null) if node["type"] == "check" else null
			if model == null or typeof(r.get("outcome", null)) != TYPE_STRING or not (model["outcomes"] as Array).has(r["outcome"]):
				return false
			if not V.is_number(r.get("input", null)) or not V.is_number(r.get("difficulty", null)):
				return false
			var check: Dictionary = {"model": node["model"], "input": r["input"], "difficulty": r["difficulty"], "outcome": r["outcome"], "remembered": r.get("remembered", false) == true}
			if V.is_number(r.get("roll", null)):
				check["roll"] = int(r["roll"])
				var dice: Array = []
				for x in _array(r.get("dice", null)):
					if V.is_number(x):
						dice.append(int(x))
				check["dice"] = dice
			f["phase"] = "check"
			f["check"] = check
			return true
		"command":
			if typeof(r.get("cmd", null)) != TYPE_STRING or not program.schema_commands.has(r["cmd"]) or not V.is_integral(r.get("index", null)):
				return false
			var list: Array = node.get("do", [])
			if r.get("in", "") == "option":
				var option: Variant = Core.option_of(node, r["option"]) if typeof(r.get("option", null)) == TYPE_STRING else null
				if option == null:
					return false
				f["option"] = option["uid"]
				list = option.get("do", [])
			elif r.get("in", "") != "node":
				return false
			# the action at index must still be that command
			var index: int = int(r["index"])
			if index < 0 or index >= list.size() or list[index].get("cmd", null) != r["cmd"]:
				return false
			if node["type"] == "line" and r["in"] == "node":
				if not _has_variant(node, r.get("variant", null)):
					return false
				f["variant"] = r["variant"]
			var args: Variant = _command_args(rt, r["cmd"], r.get("args", null))
			if args == null:
				return false
			f["phase"] = "command"
			f["action"] = index
			f["command"] = {"cmd": r["cmd"], "args": args, "wait": true, "deferred": false, "node": node["uid"]}
			return true
	return false


## Saved command arguments (a list of {name, value}) checked against the command's declared types
## (refs must name an entity now), as JSON scalars of those types, in the command's declaration
## order; null when they no longer fit.
static func _command_args(rt: RefCounted, cmd: String, raw: Variant) -> Variant:
	var decl: Variant = rt.program.schema_commands.get(cmd, null)
	if decl == null or typeof(raw) != TYPE_ARRAY:
		return null
	var given: Dictionary = {}
	for a in raw:
		if typeof(a) != TYPE_DICTIONARY or typeof(a.get("name", null)) != TYPE_STRING or given.has(a["name"]):
			return null
		var t: Variant = V.arg_type(decl.get("args", []), a["name"])
		var v: Variant = V.from_json(rt.program.type(t), a.get("value", null), rt.program, rt.entities) if t != null else null
		if v == null:
			return null
		given[a["name"]] = V.to_json(v)
	var out: Array = []
	for d in decl.get("args", []):
		if given.has(d["name"]):
			out.append({"name": d["name"], "value": given[d["name"]]})
	return out
