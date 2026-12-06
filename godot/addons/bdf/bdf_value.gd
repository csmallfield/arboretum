# =============================================================================
# bdf_value.gd — runtime values and their conversions (spec §10.6).
# Mirrors src/bdf4/value.ts.
#
# A value is a tagged Dictionary, exactly like the reference's tagged values:
#
#   {"t": "bool",   "v": true}
#   {"t": "int",    "v": 3}          v is a GDScript int
#   {"t": "float",  "v": 2.5}        v is a GDScript float (never -0.0)
#   {"t": "string", "v": "text"}
#   {"t": "enum",   "e": "Rep", "v": "friend"}
#   {"t": "ref",    "v": "marta"}    an entity id
#
# The tag, never the GDScript type of v, decides what a value is. JSON gives
# every number as a float, so a JSON number becomes an int value only where
# a declared type (from_json) or a compiled literal (`{"k": "int"}`) says so.
#
# At every boundary — defaults, entity fields and overrides, host values, save
# blobs, setups — values are JSON scalars converted here against a declared
# type: from_json() refuses a value that does not fit, coerce() is the single
# widening rule (int → float).
#
# format_value() is the one way a value becomes text — rendered text,
# transcripts, call keys (spec §10.6): ints plain, floats in fixed point with at
# most four fractional digits (format_float), which refuses NaN, infinities and
# magnitudes from 2^53 / 10000 up (null: the caller fails, §10.5).
#
# Types ("Ty") are small Dictionaries: {"k": "bool" | "int" | "float" |
# "string"}, {"k": "enum", "name": E}, {"k": "ref", "entity_type": T},
# {"k": "unknown"}; BdfProgram.type(name) parses and caches them.
# =============================================================================
class_name BdfValue
extends RefCounted


static func int_v(n: int) -> Dictionary:
	return {"t": "int", "v": n}


static func float_v(x: float) -> Dictionary:
	return {"t": "float", "v": 0.0 if x == 0.0 else x}


static func bool_v(b: bool) -> Dictionary:
	return {"t": "bool", "v": b}


static func str_v(s: String) -> Dictionary:
	return {"t": "string", "v": s}


static func ref_v(id: String) -> Dictionary:
	return {"t": "ref", "v": id}


static func enum_v(enum_name: String, member: String) -> Dictionary:
	return {"t": "enum", "e": enum_name, "v": member}


static func is_num(v: Dictionary) -> bool:
	return v["t"] == "int" or v["t"] == "float"


## Is a JSON value an int of the int range (spec §10.6): an integer within ±(2^53 − 1), given
## as an int or as a float with no fraction?
static func is_integral(j: Variant) -> bool:
	if typeof(j) == TYPE_INT:
		return absi(j) <= 9007199254740991
	if typeof(j) == TYPE_FLOAT:
		var x: float = j
		return is_finite(x) and x == floor(x) and absf(x) <= 9007199254740991.0
	return false


static func is_number(j: Variant) -> bool:
	return typeof(j) == TYPE_INT or (typeof(j) == TYPE_FLOAT and is_finite(float(j)))


## A JSON literal as a value of the declared type, or null when it does not fit (wrong JSON
## type, non-integer or out-of-range int, non-finite float, unknown enum member, unknown entity id or an entity of another type).
## `program` is a BdfProgram, `entities` a BdfEntities registry.
static func from_json(ty: Dictionary, j: Variant, program: RefCounted, entities: RefCounted) -> Variant:
	match ty["k"]:
		"bool":
			return bool_v(j) if typeof(j) == TYPE_BOOL else null
		"int":
			return int_v(int(j)) if is_integral(j) else null
		"float":
			return float_v(float(j)) if is_number(j) else null
		"string":
			return str_v(j) if typeof(j) == TYPE_STRING else null
		"enum":
			if typeof(j) != TYPE_STRING:
				return null
			var e: Variant = program.schema_enums.get(ty["name"], null)
			if e == null or not (e.get("members", []) as Array).has(j):
				return null
			return enum_v(ty["name"], j)
		"ref":
			if typeof(j) != TYPE_STRING:
				return null
			var entry: Variant = entities.entries.get(j, null)
			if entry == null or entry.get("type", "") != ty["entity_type"]:
				return null
			return ref_v(j)
	return null


## A value as a JSON scalar (enums as member names, refs as entity ids).
static func to_json(v: Dictionary) -> Variant:
	return v["v"]


## The zero value of a type (§16 #16); refs have none (null).
static func zero_value(ty: Dictionary, program: RefCounted) -> Variant:
	match ty["k"]:
		"bool":
			return bool_v(false)
		"int":
			return int_v(0)
		"float":
			return float_v(0.0)
		"string":
			return str_v("")
		"enum":
			var e: Variant = program.schema_enums.get(ty["name"], null)
			var members: Array = e.get("members", []) if e != null else []
			return enum_v(ty["name"], members[0]) if not members.is_empty() else null
	return null


## A value as the declared type for storage or binding: int widens to float, everything else
## must already match. null when it does not fit.
static func coerce(ty: Dictionary, v: Dictionary, entities: RefCounted) -> Variant:
	match ty["k"]:
		"float":
			return float_v(float(v["v"])) if is_num(v) else null
		"int":
			return v if v["t"] == "int" else null
		"bool", "string":
			return v if v["t"] == ty["k"] else null
		"enum":
			return v if v["t"] == "enum" and v["e"] == ty["name"] else null
		"ref":
			if v["t"] != "ref":
				return null
			var entry: Variant = entities.entries.get(v["v"], null)
			return v if entry != null and entry.get("type", "") == ty["entity_type"] else null
	return null


## == on values: numbers compare numerically across int and float; otherwise same kind and value.
static func same_value(a: Dictionary, b: Dictionary) -> bool:
	if is_num(a) and is_num(b):
		return float(a["v"]) == float(b["v"]) if (a["t"] == "float" or b["t"] == "float") else a["v"] == b["v"]
	if a["t"] != b["t"]:
		return false
	if a["t"] == "enum":
		return a["e"] == b["e"] and a["v"] == b["v"]
	return a["v"] == b["v"]


## A value as text (spec §10.6): ints plain, floats by format_float, bools true / false, enums
## as member names, refs as entity ids. null when the float printer refuses the value.
static func format_value(v: Dictionary) -> Variant:
	match v["t"]:
		"int":
			return format_int(int(v["v"]))
		"float":
			return format_float(float(v["v"]))
		"bool":
			return "true" if v["v"] else "false"
	return String(v["v"])


## An int as text: a plain decimal integer.
static func format_int(n: int) -> String:
	return str(n)


## Below this magnitude format_float is exact: |x| · 10000 stays under 2^53.
const FLOAT_PRINT_LIMIT: float = 9007199254740992.0 / 10000.0


## The canonical float printer (spec §10.6), in IEEE-754 double operations every language
## performs identically: n = floor(|x| · 10000 + 0.5); frac = n mod 10000; whole = (n − frac) /
## 10000; whole, then a point and frac as four digits without trailing zeros if frac > 0; a
## minus sign only when x < 0 and n > 0. null (refused) for NaN, infinities and |x| ≥ 2^53 / 10000.
static func format_float(x: float) -> Variant:
	if not (absf(x) < FLOAT_PRINT_LIMIT):
		return null
	var n: int = int(floor(absf(x) * 10000.0 + 0.5))
	var frac: int = n % 10000
	var out: String = str((n - frac) / 10000)
	if frac > 0:
		out += "." + str(frac).pad_zeros(4).rstrip("0")
	return ("-" + out) if x < 0.0 and n > 0 else out


## The declared type of a named argument in a list of {name, type} (a function's or command's
## args, a rule's params: lists, because their order is meaning), or null.
static func arg_type(args: Array, arg_name: String) -> Variant:
	for a in args:
		if a.get("name", "") == arg_name:
			return a.get("type", null)
	return null


## A Dictionary's keys in ascending code-point order: how an unordered map from the host or a
## save is read wherever what happens could depend on the order (spec §10.3).
static func sorted_keys(d: Dictionary) -> Array:
	var keys: Array = d.keys()
	keys.sort()
	return keys
