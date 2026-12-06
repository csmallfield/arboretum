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
# format_number() is the one way numbers print, in text and transcripts: the
# shortest decimal that round-trips, as JavaScript's Number#toString writes it
# (20, 2.5, a float 2.0 as "2", 1e+21, 1.5e-7); -0 prints "0".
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


## Is a JSON value a whole number (an int, or a float with no fraction)?
static func is_integral(j: Variant) -> bool:
	if typeof(j) == TYPE_INT:
		return true
	if typeof(j) == TYPE_FLOAT:
		var x: float = j
		return is_finite(x) and x == floor(x) and absf(x) < 9.2e18
	return false


static func is_number(j: Variant) -> bool:
	return typeof(j) == TYPE_INT or (typeof(j) == TYPE_FLOAT and is_finite(float(j)))


## A JSON literal as a value of the declared type, or null when it does not fit (wrong JSON
## type, non-integer int, unknown enum member, unknown entity id or an entity of another type).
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


## A value as transcripts and save dumps print it: refs as entity ids, enums as member names.
static func format_value(v: Dictionary) -> String:
	match v["t"]:
		"int", "float":
			return format_number(v["v"])
		"bool":
			return "true" if v["v"] else "false"
	return String(v["v"])


## A JSON scalar as transcripts print it (numbers per format_number, bools true/false).
static func format_scalar(j: Variant) -> String:
	if typeof(j) == TYPE_INT or typeof(j) == TYPE_FLOAT:
		return format_number(j)
	if typeof(j) == TYPE_BOOL:
		return "true" if j else "false"
	return str(j)


## Numbers as JavaScript's Number#toString prints them: the shortest decimal that round-trips,
## the closest one when several are as short, laid out as JavaScript does (20, 2.5, 0.000001,
## 1.5e-7, 100000000000000000000, 1e+21).
##
## PORTING NOTE: Godot cannot do this with its own conversions. Its string → float conversion
## (String.to_float, JSON.parse_string, float literals) is not correctly rounded for some 16–17
## digit decimals, so "add digits until it parses back" fails; String.num_scientific() is close
## but sometimes one digit too long or one off in the last place. So the digits are generated
## exactly here (Burger & Dybvig's free-format algorithm over small big integers): verified bit
## for bit against the reference on 9,000 doubles.
static func format_number(n: Variant) -> String:
	if typeof(n) == TYPE_INT:
		return str(n)
	var x: float = n
	if x == 0.0:
		return "0"
	if is_nan(x):
		return "NaN"
	if is_inf(x):
		return "Infinity" if x > 0.0 else "-Infinity"
	var dk: Array = _shortest_digits(absf(x))
	var digits: String = dk[0]
	var pos: int = dk[1]                       # value = 0.<digits> × 10^pos
	var k: int = digits.length()
	var out: String
	if k <= pos and pos <= 21:
		out = digits + "0".repeat(pos - k)
	elif 0 < pos and pos <= 21:
		out = digits.substr(0, pos) + "." + digits.substr(pos)
	elif -6 < pos and pos <= 0:
		out = "0." + "0".repeat(-pos) + digits
	else:
		var p: int = pos - 1
		out = digits.substr(0, 1) + ("." + digits.substr(1) if k > 1 else "") + "e" + ("+" if p >= 0 else "-") + str(absi(p))
	return ("-" + out) if x < 0.0 else out


## [digits, k] with v = 0.<digits> × 10^k: the shortest digits inside v's rounding interval,
## the closest to v (ties to even).
static func _shortest_digits(v: float) -> Array:
	var bytes: PackedByteArray = PackedByteArray()
	bytes.resize(8)
	bytes.encode_double(0, v)
	var bits: int = bytes.decode_s64(0)
	var mantissa: int = bits & ((1 << 52) - 1)
	var biased: int = (bits >> 52) & 0x7FF
	var f: int = mantissa if biased == 0 else mantissa | (1 << 52)
	var e: int = -1074 if biased == 0 else biased - 1075
	var even: bool = f % 2 == 0
	var r: Array
	var s: Array
	var mp: Array
	var mm: Array
	if e >= 0:
		if f != (1 << 52):
			r = _big_shl(_big(f), e + 1)
			s = _big(2)
			mp = _big_shl(_big(1), e)
			mm = _big_shl(_big(1), e)
		else:
			r = _big_shl(_big(f), e + 2)
			s = _big(4)
			mp = _big_shl(_big(1), e + 1)
			mm = _big_shl(_big(1), e)
	elif e == -1074 or f != (1 << 52):
		r = _big(f * 2)
		s = _big_shl(_big(1), 1 - e)
		mp = _big(1)
		mm = _big(1)
	else:
		r = _big(f * 4)
		s = _big_shl(_big(1), 2 - e)
		mp = _big(2)
		mm = _big(1)
	# k: the smallest power of ten above the high boundary
	var k: int = int(ceil(log(v) / log(10.0)))
	if k >= 0:
		for i in k:
			s = _big_mul(s, 10)
	else:
		for i in -k:
			r = _big_mul(r, 10)
			mp = _big_mul(mp, 10)
			mm = _big_mul(mm, 10)
	while true:
		var c: int = _big_cmp(_big_add(r, mp), s)
		if c > 0 or (c == 0 and even):
			s = _big_mul(s, 10)
			k += 1
		else:
			break
	while true:
		var c: int = _big_cmp(_big_mul(_big_add(r, mp), 10), s)
		if c < 0 or (c == 0 and not even):
			r = _big_mul(r, 10)
			mp = _big_mul(mp, 10)
			mm = _big_mul(mm, 10)
			k -= 1
		else:
			break
	var digits: String = ""
	while true:
		r = _big_mul(r, 10)
		mp = _big_mul(mp, 10)
		mm = _big_mul(mm, 10)
		var d: int = 0
		while _big_cmp(r, s) >= 0:
			r = _big_sub(r, s)
			d += 1
		var c_low: int = _big_cmp(r, mm)
		var c_high: int = _big_cmp(_big_add(r, mp), s)
		var tc1: bool = c_low < 0 or (c_low == 0 and even)
		var tc2: bool = c_high > 0 or (c_high == 0 and even)
		if not tc1 and not tc2:
			digits += str(d)
			continue
		if tc1 and tc2:
			var half: int = _big_cmp(_big_mul(r, 2), s)
			if half > 0 or (half == 0 and d % 2 == 1):
				d += 1
		elif tc2:
			d += 1
		digits += str(d)
		break
	return [digits, k]


# ── small unsigned big integers: Arrays of 24-bit limbs, least significant first ──

const _LIMB: int = 1 << 24


static func _big(n: int) -> Array:
	var out: Array = []
	while n > 0:
		out.append(n & (_LIMB - 1))
		n >>= 24
	return out


static func _big_mul(a: Array, m: int) -> Array:
	var out: Array = []
	var carry: int = 0
	for limb in a:
		var t: int = limb * m + carry
		out.append(t & (_LIMB - 1))
		carry = t >> 24
	while carry > 0:
		out.append(carry & (_LIMB - 1))
		carry >>= 24
	return out


static func _big_shl(a: Array, bits: int) -> Array:
	var out: Array = a
	while bits >= 16:
		out = _big_mul(out, 1 << 16)
		bits -= 16
	return _big_mul(out, 1 << bits) if bits > 0 else out


static func _big_add(a: Array, b: Array) -> Array:
	var out: Array = []
	var carry: int = 0
	for i in maxi(a.size(), b.size()):
		var t: int = (a[i] if i < a.size() else 0) + (b[i] if i < b.size() else 0) + carry
		out.append(t & (_LIMB - 1))
		carry = t >> 24
	if carry > 0:
		out.append(carry)
	return out


## a - b, for a >= b
static func _big_sub(a: Array, b: Array) -> Array:
	var out: Array = []
	var borrow: int = 0
	for i in a.size():
		var t: int = a[i] - (b[i] if i < b.size() else 0) - borrow
		borrow = 1 if t < 0 else 0
		out.append(t + _LIMB if t < 0 else t)
	while not out.is_empty() and out[out.size() - 1] == 0:
		out.pop_back()
	return out


static func _big_cmp(a: Array, b: Array) -> int:
	var na: int = a.size()
	var nb: int = b.size()
	while na > 0 and a[na - 1] == 0:
		na -= 1
	while nb > 0 and b[nb - 1] == 0:
		nb -= 1
	if na != nb:
		return -1 if na < nb else 1
	for i in range(na - 1, -1, -1):
		if a[i] != b[i]:
			return -1 if a[i] < b[i] else 1
	return 0
