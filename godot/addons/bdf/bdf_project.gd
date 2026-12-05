# =============================================================================
# bdf_project.gd — load a BDF project file and compose the flat runtime model.
#
# Port of src/lib/compose.ts (plus the shape guard from src/lib/projectGuard.ts).
# Accepts a saved editor bundle (`*.bundle.bdf.json`) and the engine export —
# both are one JSON object shaped
#
#   { manifest, template: {path, doc}, libraries: [{path, doc}],
#     contents: [{module_id, path, doc}] }
#
# and produces `model`, a Dictionary keyed the way the runtime expects:
#
#   variables          name -> {name, type, scope, hint, members, default, module}
#   computed           name -> {name, type, expression, module}
#   resolution_models  name -> {name, roll_fn, auto_success, auto_fail, label, description, module}
#   assets             "module:id" -> {module, id, type, external_id, is_pc, fields}
#   conversations      "module:id" -> {module, id, title, root_entry_id}
#   entries            "module:id" -> {module, id, conversation_id, speaker_module,
#                        speaker_ref, role, visibility, condition, effect, link_policy,
#                        false_condition_action, is_root, ends_conversation, fields,
#                        check, menu_variants, menu_mode}
#   links              Array of {id, origin_module, origin_conversation_id, origin_entry_id,
#                        destination_module, destination_conversation_id,
#                        destination_entry_id, priority, condition, branch, detached}
#   template, manifest, modules, module_paths, template_module, library_order, content_order
#
# Why the care with numbers: Godot's JSON parser yields floats, so every id is
# normalised to int here and keys are built as "module:501", never
# "module:501.0". Composition order (template -> libraries -> content) and
# Dictionary insertion order follow compose.ts, because the runtime relies on
# it (first is_pc asset, link order for branch cases).
#
# Usage:
#   var project := BdfProjectScript.new()
#   if not project.load_file("res://data/my.bundle.bdf.json"):
#       push_error(project.load_error)
#   var model: Dictionary = project.model
# =============================================================================
class_name BdfProject
extends RefCounted

const BdfExprScript = preload("res://addons/bdf/bdf_expr.gd")

## The composed model (empty until a load succeeds).
var model: Dictionary = {}
## Non-fatal notes from composition (duplicate ids, module mismatches).
var errors: Array = []
## Why the last load failed ("" when it succeeded).
var load_error: String = ""
## Where the project came from (a path, or "" for text).
var source_path: String = ""


func load_file(path: String) -> bool:
	source_path = path
	if not FileAccess.file_exists(path):
		load_error = "File not found: " + path
		return false
	var text: String = FileAccess.get_file_as_string(path)
	if text == "":
		load_error = "Could not read " + path + " (error " + str(FileAccess.get_open_error()) + ")"
		return false
	return load_text(text)


func load_text(text: String) -> bool:
	var json: JSON = JSON.new()
	var err: int = json.parse(text)
	if err != OK:
		load_error = "JSON error at line " + str(json.get_error_line()) + ": " + json.get_error_message()
		return false
	return load_data(json.data)


func load_data(data: Variant) -> bool:
	model = {}
	errors = []
	load_error = check_shape(data)
	if load_error != "":
		return false
	model = compose(data)
	return true


## Display title of a conversation key.
func conversation_title(conv_key: String) -> String:
	var c: Dictionary = model.get("conversations", {}).get(conv_key, {})
	var t: Variant = c.get("title", null)
	if typeof(t) == TYPE_STRING and t != "":
		return t
	return conv_key


## Conversation keys sorted by id (the order the conformance file uses).
func conversation_keys() -> Array:
	var keys: Array = []
	var convs: Dictionary = model.get("conversations", {})
	for k in convs.keys():
		var id: int = convs[k]["id"]
		var j: int = keys.size()
		while j > 0 and convs[keys[j - 1]]["id"] > id:
			j -= 1
		keys.insert(j, k)
	return keys


# =============================================================================
# === SHAPE GUARD (projectGuard.ts) ===
# =============================================================================

static func _is_obj(v: Variant) -> bool:
	return typeof(v) == TYPE_DICTIONARY


static func _is_num(v: Variant) -> bool:
	return typeof(v) == TYPE_INT or typeof(v) == TYPE_FLOAT


static func _id_text(v: Variant) -> String:
	if _is_num(v):
		return str(int(v))
	return str(v)


## Returns "" when the input is loadable, else a human-readable reason.
static func check_shape(input: Variant) -> String:
	if not _is_obj(input):
		return "Project is not a JSON object."
	var manifest: Variant = input.get("manifest", null)
	var template: Variant = input.get("template", null)
	var libraries: Variant = input.get("libraries", null)
	var contents: Variant = input.get("contents", null)
	if not _is_obj(manifest):
		return "Project has no manifest."
	if typeof(manifest.get("content", null)) != TYPE_ARRAY:
		return "Manifest has no \"content\" list."
	if not _is_obj(template) or not _is_obj(template.get("doc", null)):
		return "Project has no template document."
	if typeof(template["doc"].get("module", null)) != TYPE_STRING:
		return "Template is missing its \"module\" id."
	if typeof(libraries) != TYPE_NIL and typeof(libraries) != TYPE_ARRAY:
		return "\"libraries\" must be a list."
	if typeof(libraries) == TYPE_ARRAY:
		for i in range(libraries.size()):
			var lib: Variant = libraries[i]
			if not _is_obj(lib) or not _is_obj(lib.get("doc", null)):
				return "Library #" + str(i + 1) + " has no document."
			var ld: Dictionary = lib["doc"]
			if typeof(ld.get("module", null)) != TYPE_STRING:
				return "Library #" + str(i + 1) + " is missing its \"module\" id."
			for f in ["assets", "variables", "computed_variables", "resolution_models"]:
				if ld.has(f) and typeof(ld[f]) != TYPE_NIL and typeof(ld[f]) != TYPE_ARRAY:
					return "Library \"" + String(ld["module"]) + "\": \"" + f + "\" must be a list."
	if typeof(contents) != TYPE_ARRAY:
		return "Project has no \"contents\" list."
	for i in range(contents.size()):
		var c: Variant = contents[i]
		if not _is_obj(c) or not _is_obj(c.get("doc", null)):
			return "Content module #" + str(i + 1) + " has no document."
		var mod: Variant = c["doc"].get("module", null)
		if typeof(mod) != TYPE_STRING:
			return "Content module #" + str(i + 1) + " is missing its \"module\" id."
		var convs: Variant = c["doc"].get("conversations", null)
		if typeof(convs) != TYPE_NIL and typeof(convs) != TYPE_ARRAY:
			return "Module \"" + mod + "\": \"conversations\" must be a list."
		if typeof(convs) != TYPE_ARRAY:
			continue
		for conv in convs:
			if not _is_obj(conv) or not _is_num(conv.get("id", null)):
				return "Module \"" + mod + "\" has a conversation without a numeric id."
			var ents: Variant = conv.get("entries", null)
			if typeof(ents) != TYPE_NIL and typeof(ents) != TYPE_ARRAY:
				return "Module \"" + mod + "\" conversation " + _id_text(conv["id"]) + ": \"entries\" must be a list."
			if typeof(ents) != TYPE_ARRAY:
				continue
			for e in ents:
				if not _is_obj(e) or not _is_num(e.get("id", null)):
					return "Module \"" + mod + "\" conversation " + _id_text(conv["id"]) + " has an entry without a numeric id."
				if typeof(e.get("role", null)) != TYPE_STRING:
					return "Entry " + mod + ":" + _id_text(e["id"]) + " has no role."
				var ol: Variant = e.get("outgoing_links", null)
				if typeof(ol) != TYPE_NIL and typeof(ol) != TYPE_ARRAY:
					return "Entry " + mod + ":" + _id_text(e["id"]) + ": \"outgoing_links\" must be a list."
	return ""


# =============================================================================
# === COMPOSE (compose.ts) ===
# =============================================================================

static func make_key(module: String, id: int) -> String:
	return module + ":" + str(id)


## A condition/effect is a bare string or {serialized}; null when absent.
static func expr_str(v: Variant) -> Variant:
	if typeof(v) == TYPE_NIL:
		return null
	if typeof(v) == TYPE_DICTIONARY:
		var s: Variant = v.get("serialized", null)
		return "" if typeof(s) == TYPE_NIL else BdfExprScript.to_text(s)
	return BdfExprScript.to_text(v)


## Legacy on-disk role names -> the five roles (normalizeRole in nodeKinds.ts).
static func normalize_role(role: String) -> String:
	if role == "line":
		return "say"
	if role == "condition" or role == "switch":
		return "branch"
	if role == "set" or role == "event" or role == "jump":
		return "silent"
	return role


static func _int_or_null(v: Variant) -> Variant:
	if _is_num(v):
		return int(v)
	return null


static func _int0(v: Variant) -> int:
	if _is_num(v):
		return int(v)
	return 0


static func _arr(v: Variant) -> Array:
	if typeof(v) == TYPE_ARRAY:
		return v
	return []


## `v ?? fallback` (JS nullish: only a missing/null value takes the fallback).
static func _str_or(v: Variant, fallback: String) -> String:
	if typeof(v) == TYPE_NIL:
		return fallback
	return BdfExprScript.to_text(v)


static func _bool(v: Variant) -> bool:
	return BdfExprScript.truthy(v)


## Fields as [{title: String, value: String, type}] (values coerced to text).
static func _fields(v: Variant) -> Array:
	var out: Array = []
	for f in _arr(v):
		if typeof(f) != TYPE_DICTIONARY:
			continue
		var title: Variant = f.get("title", null)
		var value: Variant = f.get("value", null)
		out.append({
			"title": "" if typeof(title) == TYPE_NIL else BdfExprScript.to_text(title),
			"value": "" if typeof(value) == TYPE_NIL else BdfExprScript.to_text(value),
			"type": f.get("type", "Text"),
		})
	return out


func compose(files: Dictionary) -> Dictionary:
	var tpl: Dictionary = (files["template"]["doc"] as Dictionary).duplicate(true)
	# 0.2 ships asset_types as an array of names; normalise to the object map
	if typeof(tpl.get("asset_types", null)) == TYPE_ARRAY:
		var map: Dictionary = {}
		for name in tpl["asset_types"]:
			map[BdfExprScript.to_text(name)] = {}
		tpl["asset_types"] = map
	elif typeof(tpl.get("asset_types", null)) != TYPE_DICTIONARY:
		tpl["asset_types"] = {}
	var tpl_module: String = tpl["module"]

	var m: Dictionary = {
		"manifest": files["manifest"],
		"template": tpl,
		"variables": {},
		"computed": {},
		"resolution_models": {},
		"assets": {},
		"conversations": {},
		"entries": {},
		"links": [],
		"modules": {},
		"module_paths": {},
		"template_module": tpl_module,
		"library_order": [],
		"content_order": [],
	}
	m["modules"][tpl_module] = "template"
	m["module_paths"][tpl_module] = files["template"].get("path", "")

	var var_types: Dictionary = tpl.get("variable_types", {}) if typeof(tpl.get("variable_types", null)) == TYPE_DICTIONARY else {}

	# ---- libraries ----
	for lib in _arr(files.get("libraries", null)):
		var d: Dictionary = lib["doc"]
		var mod: String = d["module"]
		m["modules"][mod] = "library"
		m["module_paths"][mod] = lib.get("path", "")
		m["library_order"].append(mod)

		for a in _arr(d.get("assets", null)):
			var aid: int = _int0(a.get("id", 0))
			var ak: String = make_key(mod, aid)
			if m["assets"].has(ak):
				errors.append("duplicate asset id " + ak + " (partition policy)")
			var ext: Variant = a.get("external_id", null)
			m["assets"][ak] = {
				"module": mod, "id": aid, "type": BdfExprScript.to_text(a.get("type", "")),
				"external_id": null if typeof(ext) == TYPE_NIL else BdfExprScript.to_text(ext),
				"is_pc": _bool(a.get("is_pc", false)),
				"fields": _fields(a.get("fields", null)),
			}
		for v in _arr(d.get("variables", null)):
			var vname: String = BdfExprScript.to_text(v.get("name", ""))
			if m["variables"].has(vname):
				errors.append("duplicate variable '" + vname + "'")
			# legacy heal: an old file has no `type`; derive it from its named of_type
			var legacy: Variant = null
			var of_type: Variant = v.get("of_type", null)
			if typeof(of_type) == TYPE_STRING and of_type != "" and var_types.has(of_type):
				legacy = var_types[of_type]
			var vtype: String = "string"
			if typeof(v.get("type", null)) == TYPE_STRING:
				vtype = v["type"]
			elif typeof(legacy) == TYPE_DICTIONARY:
				var base: String = BdfExprScript.to_text(legacy.get("base", "string"))
				vtype = "int" if base == "number" else base
			var members: Variant = null
			if typeof(v.get("members", null)) == TYPE_ARRAY:
				members = v["members"]
			elif typeof(legacy) == TYPE_DICTIONARY and legacy.get("base", "") == "enum" and typeof(legacy.get("members", null)) == TYPE_ARRAY:
				members = legacy["members"]
			if typeof(members) == TYPE_ARRAY:
				var clean: Array = []
				for mem in members:
					clean.append(BdfExprScript.to_text(mem))
				members = clean
			m["variables"][vname] = {
				"name": vname, "type": vtype, "scope": _str_or(v.get("scope", null), "global"),
				"hint": v.get("hint", null), "members": members,
				"default": v.get("default", null), "module": mod,
			}
		for cv in _arr(d.get("computed_variables", null)):
			var cname: String = BdfExprScript.to_text(cv.get("name", ""))
			m["computed"][cname] = {
				"name": cname, "type": cv.get("type", null),
				"expression": BdfExprScript.to_text(cv.get("expression", "")), "module": mod,
			}
		for rm in _arr(d.get("resolution_models", null)):
			var rname: String = BdfExprScript.to_text(rm.get("name", ""))
			m["resolution_models"][rname] = {
				"name": rname, "roll_fn": rm.get("roll_fn", null),
				"auto_success": rm.get("auto_success", null), "auto_fail": rm.get("auto_fail", null),
				"label": rm.get("label", null), "description": rm.get("description", null), "module": mod,
			}

	# ---- content ----
	for c in _arr(files.get("contents", null)):
		var doc: Dictionary = c["doc"]
		var cmod: String = doc["module"]
		var module_id: Variant = c.get("module_id", null)
		if typeof(module_id) != TYPE_STRING or module_id != cmod:
			errors.append("module field '" + cmod + "' disagrees with manifest module_id '" + BdfExprScript.to_text(module_id) + "' (" + BdfExprScript.to_text(c.get("path", "")) + ")")
		m["modules"][cmod] = "content"
		m["module_paths"][cmod] = c.get("path", "")
		m["content_order"].append(cmod)

		for conv in _arr(doc.get("conversations", null)):
			var conv_id: int = _int0(conv.get("id", 0))
			var ck: String = make_key(cmod, conv_id)
			m["conversations"][ck] = {
				"module": cmod, "id": conv_id, "title": conv.get("title", null),
				"root_entry_id": _int0(conv.get("root_entry_id", 0)),
			}
			for e in _arr(conv.get("entries", null)):
				var eid: int = _int0(e.get("id", 0))
				var ek: String = make_key(cmod, eid)
				if m["entries"].has(ek):
					errors.append("duplicate entry id " + ek + " (partition policy)")
				var check: Variant = null
				if typeof(e.get("check", null)) == TYPE_DICTIONARY:
					check = (e["check"] as Dictionary).duplicate(true)
					for port in ["on_success", "on_failure"]:
						if check.has(port):
							check[port] = _int_or_null(check[port])
				var variants: Variant = null
				if typeof(e.get("menu_variants", null)) == TYPE_ARRAY:
					var vs: Array = []
					for s in e["menu_variants"]:
						vs.append(BdfExprScript.to_text(s))
					variants = vs
				var smod: Variant = e.get("speaker_module", null)
				m["entries"][ek] = {
					"module": cmod, "id": eid,
					"conversation_id": _int0(e.get("conversation_id", conv_id)),
					"speaker_module": null if typeof(smod) == TYPE_NIL else BdfExprScript.to_text(smod),
					"speaker_ref": _int_or_null(e.get("speaker_ref", null)),
					"role": normalize_role(BdfExprScript.to_text(e.get("role", ""))),
					"visibility": _str_or(e.get("visibility", null), "show"),
					"condition": expr_str(e.get("condition", null)),
					"effect": expr_str(e.get("effect", null)),
					"link_policy": _str_or(e.get("link_policy", null), "collect_valid"),
					"false_condition_action": _str_or(e.get("false_condition_action", null), "Passthrough"),
					"is_root": _bool(e.get("is_root", false)),
					"ends_conversation": _bool(e.get("ends_conversation", false)),
					"fields": _fields(e.get("fields", null)),
					"check": check,
					"menu_variants": variants,
					"menu_mode": e["menu_mode"] if typeof(e.get("menu_mode", null)) == TYPE_STRING else "",
				}
				for ln in _arr(e.get("outgoing_links", null)):
					var dmod: Variant = ln.get("destination_module", null)
					var branch: Variant = ln.get("branch", null)
					m["links"].append({
						"id": _int0(ln.get("id", 0)),
						"origin_module": cmod,
						"origin_conversation_id": _int0(ln.get("origin_conversation_id", conv_id)),
						"origin_entry_id": _int0(ln.get("origin_entry_id", eid)),
						"destination_module": cmod if typeof(dmod) == TYPE_NIL else BdfExprScript.to_text(dmod),
						"destination_conversation_id": _int0(ln.get("destination_conversation_id", 0)),
						"destination_entry_id": _int0(ln.get("destination_entry_id", 0)),
						"priority": _str_or(ln.get("priority", null), "Normal"),
						"condition": expr_str(ln.get("condition", null)),
						"branch": branch if (typeof(branch) == TYPE_STRING) else "",
						"detached": _bool(ln.get("detached", false)),
					})

	# Heal duplicate link ids: earlier builds allocated link ids per module, so
	# two links may share one. Reassign collisions to fresh ids and fix the
	# check that pointed at the moved link (matched by origin entry).
	var seen: Dictionary = {}
	var max_id: int = 0
	for l in m["links"]:
		max_id = maxi(max_id, l["id"])
	for l in m["links"]:
		if seen.has(l["id"]):
			max_id += 1
			var new_id: int = max_id
			var oe: Variant = m["entries"].get(make_key(l["origin_module"], l["origin_entry_id"]), null)
			if typeof(oe) == TYPE_DICTIONARY and typeof(oe["check"]) == TYPE_DICTIONARY:
				var chk: Dictionary = oe["check"]
				if _same_id(chk.get("on_success", null), l["id"]):
					chk["on_success"] = new_id
				elif _same_id(chk.get("on_failure", null), l["id"]):
					chk["on_failure"] = new_id
			l["id"] = new_id
		seen[l["id"]] = true
	return m


static func _same_id(a: Variant, b: Variant) -> bool:
	return _is_num(a) and _is_num(b) and int(a) == int(b)

