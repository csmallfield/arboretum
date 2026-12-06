# =============================================================================
# bdf_render.gd — rendering compiled line text at run time (spec §9.2,
# §10.3.1, §10.5). Mirrors src/bdf4/render.ts.
#
# A text arrives compiled: {"parts": [...]} with parts
#
#   {"k": "lit", "v"}            the run as written
#   {"k": "value", "e"}          the value, printed for players: numbers without decimal
#                                noise, true / false, enum member names, an entity as its
#                                `name` field if its type declares a string field `name`,
#                                else its id
#   {"k": "hash"}                the number of the innermost plural (#)
#   {"k": "plural", "e", "cases"}  "=" + the printed number, else the plural rule's
#                                category if that case exists, else "other"
#   {"k": "select", "e", "cases"}  the case keyed by the enum member or string, else "other"
#
# The plural rule is a Callable (number) -> category, per locale; the default
# is English: exactly 1 is "one", everything else "other". A placeholder
# whose expression fails renders as "" and is reported once; the rest of the
# text still renders.
# =============================================================================
class_name BdfRender
extends RefCounted

const V = preload("bdf_value.gd")
const Eval = preload("bdf_eval.gd")


static func english_plural(n: Variant) -> String:
	return "one" if float(n) == 1.0 else "other"


## Render a compiled text. `env` is an EvalEnv, `report` a Callable (code, message), `plural`
## a Callable (number) -> category, `program` the BdfProgram, `entities` the registry.
static func render_text(t: Dictionary, env: RefCounted, report: Callable, plural: Callable, program: RefCounted, entities: RefCounted) -> String:
	return _parts(t.get("parts", []), env, report, plural, program, entities, null)


static func _parts(parts: Array, env: RefCounted, report: Callable, plural: Callable, program: RefCounted, entities: RefCounted, hash: Variant) -> String:
	var out: String = ""
	for p in parts:
		var k: String = p["k"]
		if k == "lit":
			out += p["v"]
			continue
		if k == "hash":
			out += "#" if hash == null else String(hash)
			continue
		var v: Variant = Eval.eval_value(p["e"], env, report)
		if v == null:
			continue
		if k == "value":
			var shown: Variant = display_value(v, program, entities)
			if shown == null:
				report.call("eval.out_of_range", "a float that cannot be printed")
				continue
			out += shown
			continue
		var cases: Dictionary = p["cases"]
		if k == "plural":
			if not V.is_num(v):
				report.call("eval.type", "plural needs a number, found %s" % v["t"])
				continue
			var printed: Variant = V.format_value(v)
			if printed == null:
				report.call("eval.out_of_range", "a float that cannot be printed")
				continue
			var exact: String = "=" + String(printed)
			var category: String = plural.call(v["v"])
			var chosen: Variant = null
			if cases.has(exact):
				chosen = cases[exact]
			elif cases.has(category):
				chosen = cases[category]
			elif cases.has("other"):
				chosen = cases["other"]
			if chosen != null:
				out += _parts(chosen, env, report, plural, program, entities, printed)
			continue
		var key: Variant = v["v"] if (v["t"] == "enum" or v["t"] == "string") else null
		var picked: Variant = null
		if key != null and key != "other" and cases.has(key):
			picked = cases[key]
		elif cases.has("other"):
			picked = cases["other"]
		if picked != null:
			out += _parts(picked, env, report, plural, program, entities, hash)
	return out


## A value as players see it; null when the float printer refuses it (§10.6).
static func display_value(v: Dictionary, program: RefCounted, entities: RefCounted) -> Variant:
	match v["t"]:
		"ref":
			var entry: Variant = entities.entries.get(v["v"], null)
			if entry != null:
				var type_decl: Dictionary = program.schema_types.get(entry.get("type", ""), {})
				if type_decl.get("fields", {}).get("name", "") == "string":
					var shown: Variant = entry.get("fields", {}).get("name", null)
					if typeof(shown) == TYPE_STRING:
						return shown
			return v["v"]
	return V.format_value(v)
