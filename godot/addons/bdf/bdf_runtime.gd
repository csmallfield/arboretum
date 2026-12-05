# =============================================================================
# bdf_runtime.gd — the BDF dialogue interpreter for Godot.
#
# A faithful port of src/lib/runtime.ts (DialogueRuntime), the reference
# interpreter behind the Arboretum editor's Playtest panel. Pure logic: no
# nodes, no UI, no scene tree — drive it from any game.
#
# After every call the runtime rests on one `step` (a Dictionary) the host
# must answer:
#
#   {type:"line",  entry_key, speaker, text}     show it, then advance()
#   {type:"menu",  options:[{entry_key, text, speaker, locked}]}
#                                                show options, then choose(i)
#   {type:"check", entry_key, check:{input, input_value, difficulty,
#                  resolution, roll_fn, [remembered]}}
#                                                roll_check() and/or resolve_check(ok)
#   {type:"end",   reason, message, entry_key}   reason: ends_conversation |
#                                                dead_end | blocked | error
#   {type:"idle"}                                before the first start
#
# Everything it did on the way (effects, skips, branch decisions, engine
# events, errors) is appended to `trace` as {kind, message, entry_key}; kind is
# enter | set | skip | branch | event | choice | check | note | error.
# A silent entry with text emits an "event" whose message is that text — hook
# your game's signals there.
#
# Errors never escape: a failing condition counts as false, a failing effect
# statement is skipped, a failing text renders raw — each is logged as an
# "error" trace entry. See docs/runtime-semantics.md for the rules in prose.
#
# Options for new(model, options):
#   random     Callable returning a float in [0, 1) (inject for determinism;
#              keep the object that owns the method alive yourself)
#   inventory  Dictionary item external_id -> count (has_item / item_count)
#   variables  Dictionary name -> value applied over the declared defaults
# =============================================================================
class_name BdfRuntime
extends RefCounted

const BdfExprScript = preload("res://addons/bdf/bdf_expr.gd")

const PRIORITY: Dictionary = {"High": 0, "Normal": 1, "Low": 2}
const MAX_SILENT_CHAIN: int = 500
const TEXT_FIELD_TITLES: Array = ["Text", "DialogueText", "MenuText"]
const NAME_FIELD_TITLES: Array = ["displayname", "name", "display name"]

var model: Dictionary
var vars: Dictionary = {}
var inventory: Dictionary = {}
var visits: Dictionary = {}
var trace: Array = []
var step: Dictionary = {"type": "idle"}
## the entry the runtime is currently resting on / last presented ("" = none)
var current: String = ""

var _random: Callable
var _rng: RandomNumberGenerator = RandomNumberGenerator.new()
var _check_results: Dictionary = {}
var _pending: Dictionary = {}          # the line entry waiting for advance(); {} = none
var _chain: int = 0
var _computing: Dictionary = {}
var _expr_cache: Dictionary = {}
var _effect_cache: Dictionary = {}
var _text_cache: Dictionary = {}
var _expr: BdfExprScript = BdfExprScript.new()


func _init(p_model: Dictionary, options: Dictionary = {}) -> void:
	model = p_model
	_rng.randomize()
	var r: Variant = options.get("random", null)
	if typeof(r) == TYPE_CALLABLE:
		_random = r
	else:
		_random = _default_random
	var inv: Variant = options.get("inventory", null)
	if typeof(inv) == TYPE_DICTIONARY:
		inventory = (inv as Dictionary).duplicate()
	reset_variables()
	var overrides: Variant = options.get("variables", null)
	if typeof(overrides) == TYPE_DICTIONARY:
		for k in overrides.keys():
			vars[String(k)] = overrides[k]


func _default_random() -> float:
	# RandomNumberGenerator.randf() may return exactly 1.0; the format wants [0, 1)
	var r: float = _rng.randf()
	while r >= 1.0:
		r = _rng.randf()
	return r


func _rand() -> float:
	return float(_random.call())


static func default_value(type: String, def: Variant, members: Variant) -> Variant:
	if typeof(def) != TYPE_NIL:
		return def
	if type == "bool":
		return false
	if type == "int" or type == "float":
		return 0
	if type == "enum":
		if typeof(members) == TYPE_ARRAY and members.size() > 0:
			return members[0]
		return null
	return ""


static func make_key(module: String, id: int) -> String:
	return module + ":" + str(id)


static func _key_of(e: Dictionary) -> String:
	return make_key(e["module"], e["id"])


# =============================================================================
# === PUBLIC API ===
# =============================================================================

## Reset every variable to its declared default.
func reset_variables() -> void:
	vars = {}
	var all: Dictionary = model.get("variables", {})
	for name in all.keys():
		var v: Dictionary = all[name]
		vars[v["name"]] = default_value(v["type"], v["default"], v["members"])


## Begin at a conversation's root ("module:id").
func start_conversation(conv_key: String) -> Dictionary:
	_begin()
	var conv: Variant = model["conversations"].get(conv_key, null)
	if typeof(conv) != TYPE_DICTIONARY:
		return _end("error", "conversation " + conv_key + " does not exist", "")
	return _start_at(make_key(conv["module"], conv["root_entry_id"]))


## Begin at a specific entry (spot tests).
func start_entry(entry_key: String) -> Dictionary:
	_begin()
	return _start_at(entry_key)


func _begin() -> void:
	# conversation- and temp-scoped variables do not outlive a conversation
	var all: Dictionary = model.get("variables", {})
	for name in all.keys():
		var v: Dictionary = all[name]
		if v["scope"] != "global":
			vars[v["name"]] = default_value(v["type"], v["default"], v["members"])
	_pending = {}
	_chain = 0


func _start_at(entry_key: String) -> Dictionary:
	var e: Variant = model["entries"].get(entry_key, null)
	if typeof(e) != TYPE_DICTIONARY:
		return _end("error", "entry " + entry_key + " does not exist", "")
	# a conversation that opens on a player option presents it as a one-item menu
	if e["role"] == "choice":
		return _offer([_option_for(e, false)])
	return _goto(entry_key)


## Continue after a `line` step.
func advance() -> Dictionary:
	if step["type"] != "line" or _pending.is_empty():
		return step
	var e: Dictionary = _pending
	_pending = {}
	_chain = 0
	return _after_present(e)


## Pick option `index` of the current `menu` step.
func choose(index: int) -> Dictionary:
	if step["type"] != "menu":
		return step
	var options: Array = step["options"]
	if index < 0 or index >= options.size():
		return step
	var opt: Dictionary = options[index]
	if opt["locked"]:
		return step
	var ok: String = opt["entry_key"]
	var e: Dictionary = model["entries"][ok]
	_chain = 0
	current = ok
	visits[ok] = int(visits.get(ok, 0)) + 1
	_log("choice", opt["text"] if opt["text"] != "" else "(empty option)", ok)
	_apply_effect(e)
	return _after_present(e)


## Roll the current check with its resolution model. Does not advance.
## Returns {success: bool, detail: String}.
func roll_check() -> Dictionary:
	if step["type"] != "check":
		return {"success": false, "detail": "no check pending"}
	var c: Dictionary = step["check"]
	if c.has("remembered"):
		return {"success": c["remembered"], "detail": "one-shot check — result remembered"}
	var input: float = BdfExprScript.value_to_number(c["input_value"])
	if is_nan(input):
		input = 0.0
	var difficulty: float = BdfExprScript.value_to_number(c["difficulty"])
	if is_nan(difficulty):
		difficulty = 0.0
	var dice: Array = _parse_dice(BdfExprScript.js_trim(BdfExprScript.to_text(c["roll_fn"])))
	if dice.is_empty():
		var flat_ok: bool = input >= difficulty
		return {"success": flat_ok, "detail": _t(input) + " vs " + _t(difficulty) + " (no roll)"}
	var n: int = dice[0]
	var sides: int = dice[1]
	var rolls: Array = []
	for i in range(n):
		rolls.append(1 + int(floor(_rand() * sides)))
	var total: float = input
	var sum: int = 0
	for r in rolls:
		sum += r
	total = float(sum) + input
	var rm: Variant = model["resolution_models"].get(c["resolution"], null)
	var auto_success: Variant = rm.get("auto_success", null) if typeof(rm) == TYPE_DICTIONARY else null
	var auto_fail: Variant = rm.get("auto_fail", null) if typeof(rm) == TYPE_DICTIONARY else null
	var success: bool = total >= difficulty
	var note: String = ""
	if _double_rule(auto_success, rolls):
		success = true
		note = " — automatic success"
	elif _double_rule(auto_fail, rolls):
		success = false
		note = " — automatic failure"
	var faces: PackedStringArray = PackedStringArray()
	for r in rolls:
		faces.append(str(r))
	return {"success": success,
		"detail": "rolled " + " + ".join(faces) + " + " + _t(input) + " = " + _t(total) + " vs " + _t(difficulty) + note}


## Answer a `check` step.
func resolve_check(success: bool) -> Dictionary:
	if step["type"] != "check":
		return step
	var k: String = step["entry_key"]
	var e: Dictionary = model["entries"][k]
	var chk: Variant = e["check"]
	var persistence: Variant = null
	if typeof(chk) == TYPE_DICTIONARY:
		persistence = chk.get("persistence", null)
	if typeof(persistence) == TYPE_NIL:
		var preset: Variant = _preset_for(e)
		if typeof(preset) == TYPE_DICTIONARY:
			persistence = preset.get("persistence", null)
	if typeof(persistence) == TYPE_STRING and persistence == "one_shot":
		_check_results[k] = success
	_log("check", "success" if success else "failure", k)
	_chain = 0
	var on_success: Variant = chk.get("on_success", null) if typeof(chk) == TYPE_DICTIONARY else null
	var on_failure: Variant = chk.get("on_failure", null) if typeof(chk) == TYPE_DICTIONARY else null
	var link_id: Variant = on_success if success else on_failure
	var outs: Array = _outgoing(e)
	# wires not bound to an outcome leave from "success" (mirrors lib/ports.ts)
	var link: Dictionary = {}
	for l in outs:
		if _same_id(l["id"], link_id):
			link = l
			break
	if link.is_empty() and success:
		for l in outs:
			if not _same_id(l["id"], on_failure):
				link = l
				break
	if link.is_empty():
		return _end("dead_end", "check " + ("success" if success else "failure") + " is not wired to anything", k)
	return _goto(make_key(link["destination_module"], link["destination_entry_id"]))


## Forget visit counts and remembered one-shot check results (a fresh "run").
## Not part of the reference API: a convenience for hosts such as debug panels.
func reset_memory() -> void:
	visits.clear()
	_check_results.clear()


## Set a variable from the host (e.g. a debug panel).
func set_var(name: String, value: Variant) -> void:
	vars[name] = value


## Current value of a variable, computed variable or pc.* descriptor; null if
## there is no such name (or it failed to evaluate).
func get_var(name: String) -> Variant:
	_expr.clear_error()
	var found: Array = env_lookup(name)
	_expr.clear_error()
	return found[0] if found.size() > 0 else null


## Evaluate an arbitrary expression against the live state (host tooling).
## Returns {ok: bool, value, error: String}.
func eval_expr(src: String) -> Dictionary:
	_expr.clear_error()
	var v: Variant = _eval_src(src)
	if _expr.has_error():
		var msg: String = _expr.error
		_expr.clear_error()
		return {"ok": false, "value": null, "error": msg}
	return {"ok": true, "value": v, "error": ""}


## Item ids referenced by has_item('…') / item_count('…') anywhere in the model.
func referenced_items() -> Array:
	var out: Array = []
	var re: RegEx = RegEx.new()
	re.compile("(?:has_item|item_count)\\(\\s*['\"]([^'\"]*)['\"]\\s*\\)")
	var sources: Array = []
	for k in model["entries"].keys():
		var e: Dictionary = model["entries"][k]
		sources.append(e["condition"])
		sources.append(e["effect"])
		for f in e["fields"]:
			sources.append(f["value"])
		if typeof(e["menu_variants"]) == TYPE_ARRAY:
			sources.append_array(e["menu_variants"])
		if typeof(e["check"]) == TYPE_DICTIONARY:
			sources.append(e["check"].get("input", null))
			sources.append(e["check"].get("difficulty", null))
	for l in model["links"]:
		sources.append(l["condition"])
	for k in model["computed"].keys():
		sources.append(model["computed"][k]["expression"])
	for s in sources:
		if typeof(s) != TYPE_STRING:
			continue
		for m in re.search_all(s):
			var id: String = m.get_string(1)
			if id != "" and not out.has(id):
				out.append(id)
	return out


# =============================================================================
# === EXPRESSION ENVIRONMENT (called by BdfExpr) ===
# =============================================================================

func env_lookup(name: String) -> Array:
	if vars.has(name):
		return [vars[name]]
	var c: Variant = model["computed"].get(name, null)
	if typeof(c) == TYPE_DICTIONARY:
		if _computing.has(name):
			_expr.fail("computed variable '" + name + "' refers to itself", 0)
			return []
		_computing[name] = true
		var v: Variant = _eval_src(c["expression"])
		_computing.erase(name)
		if _expr.has_error():
			return []
		return [v]
	if name.begins_with("pc."):
		var field: String = name.substr(3).to_lower()
		var pc: Variant = _pc_asset()
		if typeof(pc) == TYPE_DICTIONARY:
			for f in pc["fields"]:
				if String(f["title"]).to_lower() == field:
					return [f["value"]]
		# engine-supplied descriptor the project doesn't define: a visible placeholder
		return ["[" + name + "]"]
	return []


func env_call(name: String, args: Array) -> Variant:
	var a0: String = BdfExprScript.to_text(args[0]) if args.size() > 0 else "undefined"
	if name == "has_item":
		return _inv_count(a0) > 0.0
	if name == "item_count":
		var have: Variant = inventory.get(a0, null)
		return 0 if typeof(have) == TYPE_NIL else have
	if name == "visited":
		return int(visits.get(_resolve_entry_arg(a0), 0)) > 0
	if name == "visit_count":
		return visits.get(_resolve_entry_arg(a0), 0)
	if name == "random":
		if args.size() < 2:
			return _rand()
		var lo: float = BdfExprScript.value_to_number(args[0])
		var hi: float = BdfExprScript.value_to_number(args[1])
		return lo + floor(_rand() * (hi - lo + 1.0))
	if name == "faction_rank":
		var v: Variant = model["variables"].get("faction." + a0, null)
		if typeof(v) != TYPE_DICTIONARY:
			return 0
		var cur: Variant = vars.get(v["name"], null)
		if BdfExprScript.is_number(cur):
			return cur
		if typeof(v["members"]) != TYPE_ARRAY:
			return 0
		return maxi(0, v["members"].find(BdfExprScript.to_text(cur)))
	return _expr.fail("unknown function '" + name + "()'", 0)


func env_enum_members(name: String) -> Variant:
	var v: Variant = model["variables"].get(name, null)
	if typeof(v) != TYPE_DICTIONARY:
		return null
	return v["members"]


# =============================================================================
# === FLOW ===
# =============================================================================

func _goto(entry_key: String) -> Dictionary:
	while true:
		_chain += 1
		if _chain > MAX_SILENT_CHAIN:
			return _end("error", "followed 500 nodes without showing a line — is there a silent loop?", entry_key)
		var ev: Variant = model["entries"].get(entry_key, null)
		if typeof(ev) != TYPE_DICTIONARY:
			return _end("error", "link leads to missing entry " + entry_key, "")
		var e: Dictionary = ev
		current = entry_key

		if not _test(e["condition"], entry_key):
			if e["false_condition_action"] == "Block":
				return _end("blocked", "entry " + entry_key + " is blocked by its condition", entry_key)
			_log("skip", "condition false — passed through", entry_key)
			var nx: Variant = _next(e)
			if typeof(nx) != TYPE_STRING:
				return nx
			entry_key = nx
			continue

		visits[entry_key] = int(visits.get(entry_key, 0)) + 1
		var role: String = e["role"]

		if role == "say" or role == "hub":
			# text is rendered BEFORE the effect runs, so the common idiom
			# `{flag.met: Back again. | Welcome!}` + `flag.met = true` on one node works
			var text: String = _text_of(e)
			_apply_effect(e)
			if role == "hub" and text == "":       # a prompt-less hub is a pure junction
				var hn: Variant = _after_present_target(e)
				if typeof(hn) != TYPE_STRING:
					return hn
				entry_key = hn
				continue
			_pending = e
			step = {"type": "line", "entry_key": entry_key, "speaker": _speaker_of(e), "text": text}
			return step

		if role == "choice":
			# reached by a plain link rather than a menu: offer it on its own
			visits[entry_key] = int(visits[entry_key]) - 1
			return _offer([_option_for(e, false)])

		if role == "branch":
			var hit: Dictionary = {}
			for l in model["links"]:
				if l["origin_module"] != e["module"] or l["origin_entry_id"] != e["id"]:
					continue
				if l["branch"] != "default" and not l["detached"] and typeof(l["condition"]) == TYPE_STRING \
						and l["condition"] != "" and _test(l["condition"], entry_key):
					hit = l
					break
			if hit.is_empty():
				for l in model["links"]:
					if l["origin_module"] == e["module"] and l["origin_entry_id"] == e["id"] \
							and l["branch"] == "default" and not l["detached"]:
						hit = l
						break
			if hit.is_empty():
				return _end("dead_end", "branch matched no case and has no default exit", entry_key)
			if hit["branch"] == "default":
				_log("branch", "no case matched → default", entry_key)
			else:
				_log("branch", "case '" + String(hit["condition"]) + "' matched", entry_key)
			entry_key = make_key(hit["destination_module"], hit["destination_entry_id"])
			continue

		# silent: apply the effect, emit a signal when it carries text, move on
		_apply_effect(e)
		var signal_text: String = _text_of(e)
		if signal_text != "":
			_log("event", signal_text, entry_key)
		var sn: Variant = _after_present_target(e)
		if typeof(sn) != TYPE_STRING:
			return sn
		entry_key = sn
	return step


## What follows a presented entry: its check, its end, or its links.
func _after_present(e: Dictionary) -> Dictionary:
	var nx: Variant = _after_present_target(e)
	if typeof(nx) == TYPE_STRING:
		return _goto(nx)
	return nx


## Returns a step Dictionary or the next entry key (String).
func _after_present_target(e: Dictionary) -> Variant:
	var k: String = _key_of(e)
	if typeof(e["check"]) == TYPE_DICTIONARY:
		var info: Dictionary = _check_info(e)
		if info.has("remembered"):
			step = {"type": "check", "entry_key": k, "check": info}
			return resolve_check(info["remembered"])
		step = {"type": "check", "entry_key": k, "check": info}
		return step
	return _next(e)


## Resolve an entry's outgoing links to the next entry key (String), a menu, or an end.
func _next(e: Dictionary) -> Variant:
	var k: String = _key_of(e)
	if e["ends_conversation"]:
		return _end("ends_conversation", "conversation ended", k)
	var outs: Array = _outgoing(e)
	if outs.is_empty():
		return _end("dead_end", "entry " + k + " has no way forward", k)

	var options: Array = []
	var first_spoken: String = ""
	var first_is_choice: int = -1          # -1 unset (null), 0 false, 1 true
	for l in outs:
		if typeof(l["condition"]) == TYPE_STRING and l["condition"] != "" and not _test(l["condition"], k):
			continue
		var dk: String = make_key(l["destination_module"], l["destination_entry_id"])
		var dv: Variant = model["entries"].get(dk, null)
		if typeof(dv) != TYPE_DICTIONARY:
			_log("error", "link " + str(l["id"]) + " leads to missing entry " + dk, k)
			continue
		var d: Dictionary = dv
		var ok: bool = _test(d["condition"], dk)
		if d["role"] == "choice":
			if ok:
				options.append(_option_for(d, false))
				if first_is_choice == -1:
					first_is_choice = 1
			elif d["visibility"] == "locked":
				options.append(_option_for(d, true))
		elif ok or d["false_condition_action"] != "Block":
			if first_spoken == "":
				first_spoken = dk
			if first_is_choice == -1:
				first_is_choice = 0

	var open: Array = []
	for o in options:
		if not o["locked"]:
			open.append(o)
	# the first valid link decides the kind of turn: an NPC/flow node is taken
	# outright; a player option opens a menu of every option on offer
	if first_is_choice == 1 and open.size() > 0:
		if e["link_policy"] == "first_true":
			return _offer([open[0]])
		return _offer(options)
	if first_spoken != "":
		return first_spoken
	if open.size() > 0:
		return _offer(options)
	if options.size() > 0:
		var names: PackedStringArray = PackedStringArray()
		for o in options:
			names.append("\"" + String(o["text"]) + "\"")
		return _end("dead_end", "every option after " + k + " is locked: " + ", ".join(names), k)
	return _end("dead_end", "no link out of " + k + " is currently valid", k)


func _offer(options: Array) -> Dictionary:
	step = {"type": "menu", "options": options}
	return step


func _end(reason: String, message: String, entry_key: String) -> Dictionary:
	if reason == "error":
		_log("error", message, entry_key)
	_pending = {}
	step = {"type": "end", "reason": reason, "message": message, "entry_key": entry_key}
	return step


# =============================================================================
# === HELPERS ===
# =============================================================================

static func _same_id(a: Variant, b: Variant) -> bool:
	return BdfExprScript.is_number(a) and BdfExprScript.is_number(b) and int(a) == int(b)


static func _t(v: Variant) -> String:
	return BdfExprScript.to_text(v)


## Links leaving `e`, not detached, ordered by priority (High, Normal, Low) then
## id. A stable insertion sort, so the order matches JS Array.prototype.sort.
func _outgoing(e: Dictionary) -> Array:
	var out: Array = []
	for l in model["links"]:
		if l["origin_module"] != e["module"] or l["origin_entry_id"] != e["id"] or l["detached"]:
			continue
		var j: int = out.size()
		while j > 0 and _link_before(l, out[j - 1]):
			j -= 1
		out.insert(j, l)
	return out


static func _link_before(a: Dictionary, b: Dictionary) -> bool:
	# reference comparator: (PRIORITY[a] - PRIORITY[b]) || (a.id - b.id); an
	# unknown priority makes the first term NaN, which falls through to the id
	if PRIORITY.has(a["priority"]) and PRIORITY.has(b["priority"]):
		var pa: int = PRIORITY[a["priority"]]
		var pb: int = PRIORITY[b["priority"]]
		if pa != pb:
			return pa < pb
	return int(a["id"]) < int(b["id"])


func _option_for(e: Dictionary, locked: bool) -> Dictionary:
	return {"entry_key": _key_of(e), "text": _text_of(e), "speaker": _speaker_of(e), "locked": locked}


func _preset_for(e: Dictionary) -> Variant:
	if typeof(e["check"]) != TYPE_DICTIONARY:
		return null
	var presets: Variant = model["template"].get("check_presets", null)
	if typeof(presets) != TYPE_DICTIONARY:
		return null
	return presets.get(e["check"].get("resolution", null), null)


func _check_info(e: Dictionary) -> Dictionary:
	var c: Dictionary = e["check"]
	var k: String = _key_of(e)
	var res_models: Dictionary = model["resolution_models"]
	var c_res: Variant = c.get("resolution", null)
	var resolution: Variant = c_res
	if not res_models.has(c_res):
		var preset: Variant = _preset_for(e)
		if typeof(preset) == TYPE_DICTIONARY and typeof(preset.get("resolution", null)) != TYPE_NIL:
			resolution = preset["resolution"]
	var input_src: Variant = c.get("input", null)
	var input_value: Variant = 0
	var difficulty: Variant = 0
	if BdfExprScript.truthy(input_src):
		_expr.clear_error()
		var iv: Variant = _eval_src(BdfExprScript.to_text(input_src))
		if _expr.has_error():
			_log("error", "check input: " + _expr.error, k)
			_expr.clear_error()
		else:
			input_value = iv
	var d: Variant = c.get("difficulty", null)
	if BdfExprScript.is_number(d):
		difficulty = d
	else:
		# String(undefined) / String(null), exactly as the reference would see it
		var dsrc: String = "undefined" if not c.has("difficulty") else BdfExprScript.to_text(d)
		_expr.clear_error()
		var dv: Variant = _eval_src(dsrc)
		if _expr.has_error():
			_log("error", "check difficulty: " + _expr.error, k)
			_expr.clear_error()
		else:
			difficulty = dv
	var roll_fn: Variant = "none"
	var rm: Variant = res_models.get(resolution, null)
	if typeof(rm) == TYPE_DICTIONARY and typeof(rm.get("roll_fn", null)) != TYPE_NIL:
		roll_fn = rm["roll_fn"]
	var info: Dictionary = {
		"input": input_src, "input_value": input_value, "difficulty": difficulty,
		"resolution": resolution, "roll_fn": roll_fn,
	}
	if _check_results.has(k):
		info["remembered"] = _check_results[k]
	return info


func _pc_asset() -> Variant:
	var assets: Dictionary = model["assets"]
	for k in assets.keys():
		if assets[k]["is_pc"]:
			return assets[k]
	return null


## Speaker display name, or null when the entry has none.
func _speaker_of(e: Dictionary) -> Variant:
	var asset: Variant = null
	if typeof(e["speaker_ref"]) != TYPE_NIL:
		var smod: String = e["speaker_module"] if typeof(e["speaker_module"]) != TYPE_NIL else e["module"]
		asset = model["assets"].get(make_key(smod, e["speaker_ref"]), null)
	if typeof(asset) != TYPE_DICTIONARY and e["role"] == "choice":
		asset = _pc_asset()
	if typeof(asset) != TYPE_DICTIONARY:
		return null
	for f in asset["fields"]:
		if NAME_FIELD_TITLES.has(String(f["title"]).to_lower()) and BdfExprScript.js_trim(f["value"]) != "":
			return f["value"]
	if typeof(asset["external_id"]) != TYPE_NIL:
		return asset["external_id"]
	return String(asset["type"]) + " " + str(asset["id"])


## The entry's rendered text. Hubs pick from menu_variants by visit count.
func _text_of(e: Dictionary) -> String:
	var raw: String = ""
	for f in e["fields"]:
		if TEXT_FIELD_TITLES.has(f["title"]):
			raw = f["value"]
			break
	var variants: Array = []
	if typeof(e["menu_variants"]) == TYPE_ARRAY:
		for v in e["menu_variants"]:
			if BdfExprScript.js_trim(v) != "":
				variants.append(v)
	if e["role"] == "hub" and variants.size() > 0:
		var visit: int = int(visits.get(_key_of(e), 1))      # 1 on first presentation
		if visit <= 1:
			raw = variants[0]
		else:
			var pool: Array = variants.slice(1) if variants.size() > 1 else variants
			var n: int = visit - 2
			if e["menu_mode"] == "random":
				raw = pool[int(floor(_rand() * pool.size()))]
			elif e["menu_mode"] == "cycle":
				raw = pool[n % pool.size()]
			else:
				raw = pool[mini(n, pool.size() - 1)]             # clamp (default)
	if raw.find("{") < 0:
		return raw
	var parts: Variant = _text_cache.get(raw, null)
	if typeof(parts) != TYPE_ARRAY:
		parts = _expr.parse_template(raw)
		_text_cache[raw] = parts
	_expr.clear_error()
	var out: String = _expr.render_template(parts, self)
	if _expr.has_error():
		_log("error", "text: " + _expr.error, _key_of(e))
		_expr.clear_error()
		return raw
	return out


## Evaluate a source string (cached parse); errors land on _expr.
func _eval_src(src: String) -> Variant:
	var parsed: Variant = _expr_cache.get(src, null)
	if typeof(parsed) != TYPE_DICTIONARY:
		parsed = _expr.try_parse_expression(src)
		_expr_cache[src] = parsed
	if not parsed["ok"]:
		return _expr.fail(parsed["error"], parsed["pos"])
	return _expr.evaluate(parsed["value"], self)


## Evaluate a condition; empty is true, an error is logged and counts as false.
func _test(src: Variant, at: String) -> bool:
	if typeof(src) != TYPE_STRING or BdfExprScript.js_trim(src) == "":
		return true
	_expr.clear_error()
	var v: Variant = _eval_src(src)
	if _expr.has_error():
		_log("error", "condition '" + String(src) + "': " + _expr.error, at)
		_expr.clear_error()
		return false
	return BdfExprScript.truthy(v)


func _apply_effect(e: Dictionary) -> void:
	var src: Variant = e["effect"]
	if typeof(src) != TYPE_STRING or BdfExprScript.js_trim(src) == "":
		return
	var k: String = _key_of(e)
	var parsed: Variant = _effect_cache.get(src, null)
	if typeof(parsed) != TYPE_DICTIONARY:
		parsed = _expr.try_parse_effect(src)
		_effect_cache[src] = parsed
	if not parsed["ok"]:
		_log("error", "effect '" + BdfExprScript.js_trim(src) + "': " + String(parsed["error"]), k)
		return
	var assign: Callable = _on_effect_set.bind(k)
	for st in parsed["value"]:
		_expr.clear_error()
		_expr.execute(st, self, assign)
		if _expr.has_error():
			_log("error", "effect: " + _expr.error, k)
			_expr.clear_error()


func _on_effect_set(name: String, value: Variant, k: String) -> void:
	vars[name] = value
	_log("set", name + " = " + BdfExprScript.json_text(value), k)


func _inv_count(id: String) -> float:
	var have: Variant = inventory.get(id, null)
	if typeof(have) == TYPE_NIL:
		return 0.0
	return BdfExprScript.value_to_number(have)


func _resolve_entry_arg(s: String) -> String:
	if model["entries"].has(s):
		return s
	var here: Variant = null
	if current != "" and model["entries"].has(current):
		here = model["entries"][current]["module"]
	if typeof(here) == TYPE_NIL:
		return s
	return String(here) + ":" + BdfExprScript.number_to_text(BdfExprScript.string_to_number(s))


func _parse_dice(s: String) -> Array:
	# /^(\d+)d(\d+)$/i
	var re: RegEx = RegEx.new()
	re.compile("^([0-9]+)[dD]([0-9]+)$")
	var m: RegExMatch = re.search(s)
	if m == null:
		return []
	return [m.get_string(1).to_int(), m.get_string(2).to_int()]


func _double_rule(rule: Variant, rolls: Array) -> bool:
	# /^double-(\d+)$/ and every die shows that face
	if typeof(rule) != TYPE_STRING:
		return false
	var re: RegEx = RegEx.new()
	re.compile("^double-([0-9]+)$")
	var m: RegExMatch = re.search(rule)
	if m == null:
		return false
	var face: int = m.get_string(1).to_int()
	for r in rolls:
		if r != face:
			return false
	return true


func _log(kind: String, message: String, entry_key: String) -> void:
	trace.append({"kind": kind, "message": message, "entry_key": entry_key})
