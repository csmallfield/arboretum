# =============================================================================
# bdf_expr.gd — the BDF expression language for Godot: tokenizer, parser,
# evaluator, effect statements and {…} text templates.
#
# A line-for-line port of src/lib/expr.ts (the TypeScript reference used by the
# Arboretum editor). One grammar serves three surfaces:
#
#   condition   an expression            flag.met and faction.guild >= 'Accepted'
#   effect      statements (; or \n)     flag.met = true; gold -= 30
#   text        template with {…} parts  {flag.met: Back again. | Welcome, {pc.Title}.}
#
# Grammar (lowest -> highest precedence):
#   ternary  c ? a : b  |  or (||)  |  and (&&)  |  not (!)  |  == != < <= > >=
#   + -  |  * / %  |  unary -  |  primary (number, 'text', "text", true, false,
#   null, dotted.name, fn(args), ( expr ))
#
# Why it looks the way it does:
#   - GDScript has no exceptions. The reference throws ExprError; here PARSING
#     returns a result Dictionary {ok, value, error, pos}, and EVALUATION records
#     the first failure in `error` / `error_pos` (see fail()). Every evaluator
#     step checks `error` after each sub-evaluation and unwinds, which is what a
#     throw would do. Callers clear_error() before a top-level evaluation and
#     check has_error() afterwards.
#   - JavaScript has one number type. JSON numbers arrive here as float, visit
#     counters are int; both are "a number" (is_number) and arithmetic is done in
#     float. to_text() is the ONE value-to-text function (JS String(v)); whole
#     floats print without a decimal point, as JS does.
#   - AST nodes are plain Dictionaries with a "t" tag, mirroring the TS union.
#   - The evaluator talks to its host through an `env` Object implementing:
#       env_lookup(name: String) -> Array   [] = no such name, [value] = found
#       env_call(name: String, args: Array) -> Variant   (may call fail())
#       env_enum_members(name: String) -> Variant   Array of members or null
#     BdfRuntime is such an env; tests/run_conformance.gd has a tiny one.
# =============================================================================
class_name BdfExpr
extends RefCounted

const TWO_CHAR_OPS: Array = ["==", "!=", "<=", ">=", "&&", "||", "+=", "-=", "*=", "/=", "%="]
const ONE_CHAR_OPS: String = "+-*/%<>=!?:(),"
const KEYWORDS: Dictionary = {"and": true, "or": true, "not": true, "true": true, "false": true, "null": true}
const ASSIGN_OPS: Array = ["=", "+=", "-=", "*=", "/=", "%="]
const COMPARE_OPS: Array = ["==", "!=", "<", "<=", ">", ">="]

# ---- evaluation error channel (first failure wins, like a throw) ----
var error: String = ""
var error_pos: int = 0

# ---- parser state (separate from the evaluation channel) ----
var _toks: Array = []
var _ti: int = 0
var _perr: String = ""
var _perr_pos: int = 0


func fail(message: String, pos: int) -> Variant:
	if error == "":
		error = message
		error_pos = pos
	return null


func has_error() -> bool:
	return error != ""


func clear_error() -> void:
	error = ""
	error_pos = 0


# =============================================================================
# === VALUE HELPERS (JavaScript semantics) ===
# =============================================================================

static func is_number(v: Variant) -> bool:
	var t: int = typeof(v)
	return t == TYPE_INT or t == TYPE_FLOAT


static func is_text(v: Variant) -> bool:
	var t: int = typeof(v)
	return t == TYPE_STRING or t == TYPE_STRING_NAME


## JS String(n) for a number: whole numbers without a decimal point.
static func number_to_text(f: float) -> String:
	if is_nan(f):
		return "NaN"
	if is_inf(f):
		return "Infinity" if f > 0.0 else "-Infinity"
	if f == floorf(f) and absf(f) < 1e18:
		return str(int(f))
	# shortest decimal form that reads back as the same float (JS prints the
	# shortest round-tripping form; this matches it for ordinary values)
	for d in range(1, 18):
		var s: String = String.num(f, d)
		if s.to_float() == f:
			return s
	return str(f)


## JS String(v): the one value-to-text function. null -> "null".
## (Template output and '+' concatenation map null to "" themselves, as the
## reference does with `?? ''`.)
static func to_text(v: Variant) -> String:
	var t: int = typeof(v)
	if t == TYPE_NIL:
		return "null"
	if t == TYPE_BOOL:
		return "true" if v else "false"
	if t == TYPE_INT:
		return str(v)
	if t == TYPE_FLOAT:
		return number_to_text(v)
	if t == TYPE_STRING:
		return v
	if t == TYPE_STRING_NAME:
		return String(v)
	return str(v)


## JSON.stringify(v) for trace messages.
static func json_text(v: Variant) -> String:
	if is_text(v):
		return JSON.stringify(String(v))
	if typeof(v) == TYPE_FLOAT and (is_nan(v) or is_inf(v)):
		return "null"
	return to_text(v)


## The characters JavaScript's /\s/ and String.prototype.trim treat as space.
static func is_js_space(c: String) -> bool:
	if c.length() != 1:
		return false
	var u: int = c.unicode_at(0)
	if u == 32 or (u >= 9 and u <= 13):
		return true
	if u == 0xA0 or u == 0x1680 or u == 0x2028 or u == 0x2029 or u == 0x202F or u == 0x205F or u == 0x3000 or u == 0xFEFF:
		return true
	return u >= 0x2000 and u <= 0x200A


static func js_trim(s: String) -> String:
	var a: int = 0
	var b: int = s.length()
	while a < b and is_js_space(s[a]):
		a += 1
	while b > a and is_js_space(s[b - 1]):
		b -= 1
	return s.substr(a, b - a)


static func is_digit(c: String) -> bool:
	if c.length() != 1:
		return false
	var u: int = c.unicode_at(0)
	return u >= 48 and u <= 57


static func is_ident_start(c: String) -> bool:
	if c.length() != 1:
		return false
	var u: int = c.unicode_at(0)
	return (u >= 65 and u <= 90) or (u >= 97 and u <= 122) or u == 95


static func is_ident_char(c: String) -> bool:
	return is_ident_start(c) or is_digit(c)


static func _radix_value(s: String, radix: int) -> float:
	if s == "":
		return NAN
	var total: float = 0.0
	for i in range(s.length()):
		var u: int = s.unicode_at(i)
		var d: int = -1
		if u >= 48 and u <= 57:
			d = u - 48
		elif u >= 97 and u <= 102:
			d = u - 97 + 10
		elif u >= 65 and u <= 70:
			d = u - 65 + 10
		if d < 0 or d >= radix:
			return NAN
		total = total * radix + d
	return total


## JS Number(text): trims, "" -> 0, accepts sign/decimals/exponent, Infinity,
## 0x/0o/0b; anything else is NaN.
static func string_to_number(s: String) -> float:
	var t: String = js_trim(s)
	if t == "":
		return 0.0
	if t == "Infinity" or t == "+Infinity":
		return INF
	if t == "-Infinity":
		return -INF
	if t.length() > 2 and t[0] == "0":
		var p: String = t[1]
		if p == "x" or p == "X":
			return _radix_value(t.substr(2), 16)
		if p == "o" or p == "O":
			return _radix_value(t.substr(2), 8)
		if p == "b" or p == "B":
			return _radix_value(t.substr(2), 2)
	# validate [+-]? (digits [. digits?] | . digits) ([eE] [+-]? digits)?
	var n: int = t.length()
	var i: int = 0
	if t[i] == "+" or t[i] == "-":
		i += 1
	var int_digits: int = 0
	while i < n and is_digit(t[i]):
		i += 1
		int_digits += 1
	var frac_digits: int = 0
	if i < n and t[i] == ".":
		i += 1
		while i < n and is_digit(t[i]):
			i += 1
			frac_digits += 1
	if int_digits == 0 and frac_digits == 0:
		return NAN
	if i < n and (t[i] == "e" or t[i] == "E"):
		i += 1
		if i < n and (t[i] == "+" or t[i] == "-"):
			i += 1
		var exp_digits: int = 0
		while i < n and is_digit(t[i]):
			i += 1
			exp_digits += 1
		if exp_digits == 0:
			return NAN
	if i != n:
		return NAN
	if t[0] == "+":
		t = t.substr(1)          # validated above; keep to_float() to the plain form
	if t[0] == ".":
		t = "0" + t
	elif t.begins_with("-."):
		t = "-0" + t.substr(1)
	return t.to_float()


## JS Number(v) for any value (NaN when not numeric).
static func value_to_number(v: Variant) -> float:
	var t: int = typeof(v)
	if t == TYPE_NIL:
		return 0.0
	if t == TYPE_BOOL:
		return 1.0 if v else 0.0
	if t == TYPE_INT or t == TYPE_FLOAT:
		return float(v)
	if t == TYPE_STRING or t == TYPE_STRING_NAME:
		return string_to_number(String(v))
	return NAN


## false, null, 0 and '' are false; everything else (NaN included) is true.
static func truthy(v: Variant) -> bool:
	var t: int = typeof(v)
	if t == TYPE_NIL:
		return false
	if t == TYPE_BOOL:
		return v
	if t == TYPE_INT or t == TYPE_FLOAT:
		return float(v) != 0.0
	if t == TYPE_STRING or t == TYPE_STRING_NAME:
		return String(v) != ""
	return true


## Equality by value with number/text and bool/text coercion (looseEq).
static func loose_eq(a: Variant, b: Variant) -> bool:
	if typeof(a) == TYPE_STRING_NAME:
		a = String(a)
	if typeof(b) == TYPE_STRING_NAME:
		b = String(b)
	var ta: int = typeof(a)
	var tb: int = typeof(b)
	var an: bool = ta == TYPE_INT or ta == TYPE_FLOAT
	var bn: bool = tb == TYPE_INT or tb == TYPE_FLOAT
	# a === b
	if an and bn:
		return float(a) == float(b)
	if ta == tb:
		if ta == TYPE_NIL:
			return true
		if ta == TYPE_BOOL or ta == TYPE_STRING:
			return a == b
		return false
	if an and tb == TYPE_STRING and js_trim(b) != "":
		return float(a) == string_to_number(b)
	if bn and ta == TYPE_STRING and js_trim(a) != "":
		return float(b) == string_to_number(a)
	if ta == TYPE_BOOL and tb == TYPE_STRING:
		return to_text(a) == b
	if tb == TYPE_BOOL and ta == TYPE_STRING:
		return to_text(b) == a
	return false


## Strict ascending comparison by character code (JS default sort order for
## ASCII names; deliberately NOT a natural or case-insensitive sort).
static func code_less(a: String, b: String) -> bool:
	var n: int = mini(a.length(), b.length())
	for i in range(n):
		var ca: int = a.unicode_at(i)
		var cb: int = b.unicode_at(i)
		if ca != cb:
			return ca < cb
	return a.length() < b.length()


## Keys of a Dictionary sorted with code_less (stable insertion sort).
static func sorted_keys(d: Dictionary) -> Array:
	var out: Array = []
	for k in d.keys():
		var ks: String = String(k)
		var j: int = out.size()
		while j > 0 and code_less(ks, out[j - 1]):
			j -= 1
		out.insert(j, ks)
	return out


## The number of a value for arithmetic (num() in the reference).
func num(v: Variant, pos: int, what: String) -> float:
	var t: int = typeof(v)
	if t == TYPE_INT or t == TYPE_FLOAT:
		return float(v)
	if t == TYPE_BOOL:
		return 1.0 if v else 0.0
	if (t == TYPE_STRING or t == TYPE_STRING_NAME) and js_trim(String(v)) != "":
		var f: float = string_to_number(String(v))
		if not is_nan(f):
			return f
	if t == TYPE_NIL:
		return 0.0
	fail(what + " needs a number, got '" + to_text(v) + "'", pos)
	return 0.0


# =============================================================================
# === TOKENIZER ===
# =============================================================================

func _parse_fail(message: String, pos: int) -> void:
	if _perr == "":
		_perr = message
		_perr_pos = pos


func _tok(type: String, value: String, pos: int) -> Dictionary:
	return {"type": type, "value": value, "pos": pos}


func _tokenize(src: String) -> Array:
	var out: Array = []
	var i: int = 0
	var depth: int = 0
	var n: int = src.length()
	while i < n:
		var c: String = src[i]
		if c == "\n" or c == ";":
			# newlines inside parentheses are just whitespace
			if c == ";" or depth == 0:
				out.append(_tok("sep", c, i))
			i += 1
			continue
		if is_js_space(c):
			i += 1
			continue
		var nx: String = src[i + 1] if i + 1 < n else ""
		if is_digit(c) or (c == "." and is_digit(nx)):
			var j: int = i
			if is_digit(c):
				while j < n and is_digit(src[j]):
					j += 1
				if j < n and src[j] == ".":
					j += 1
					while j < n and is_digit(src[j]):
						j += 1
			else:
				j += 1
				while j < n and is_digit(src[j]):
					j += 1
			out.append(_tok("num", src.substr(i, j - i), i))
			i = j
			continue
		if c == "'" or c == "\"":
			var j: int = i + 1
			var s: String = ""
			while j < n and src[j] != c:
				if src[j] == "\\" and j + 1 < n:
					s += src[j + 1]
					j += 2
				else:
					s += src[j]
					j += 1
			if j >= n:
				_parse_fail("unterminated string", i)
				return []
			out.append(_tok("str", s, i))
			i = j + 1
			continue
		if is_ident_start(c):
			var j: int = i + 1
			while j < n and is_ident_char(src[j]):
				j += 1
			while j + 1 < n and src[j] == "." and is_ident_char(src[j + 1]):
				j += 2
				while j < n and is_ident_char(src[j]):
					j += 1
			out.append(_tok("ident", src.substr(i, j - i), i))
			i = j
			continue
		var two: String = src.substr(i, 2)
		if two.length() == 2 and TWO_CHAR_OPS.has(two):
			out.append(_tok("op", two, i))
			i += 2
			continue
		if ONE_CHAR_OPS.find(c) >= 0:
			if c == "(":
				depth += 1
			if c == ")":
				depth = maxi(0, depth - 1)
			out.append(_tok("op", c, i))
			i += 1
			continue
		_parse_fail("unexpected character '" + c + "'", i)
		return []
	out.append(_tok("eof", "", n))
	return out


# =============================================================================
# === PARSER ===
# =============================================================================

func _peek() -> Dictionary:
	if _ti >= _toks.size():
		return _toks[_toks.size() - 1]
	return _toks[_ti]


func _next() -> Dictionary:
	var t: Dictionary = _peek()
	_ti += 1
	return t


func _at_end() -> bool:
	return _peek()["type"] == "eof"


func _is_op(v: String) -> bool:
	var t: Dictionary = _peek()
	return t["type"] == "op" and t["value"] == v


func _is_word(v: String) -> bool:
	var t: Dictionary = _peek()
	return t["type"] == "ident" and t["value"] == v


func _eat_op(v: String) -> bool:
	if _is_op(v):
		_ti += 1
		return true
	return false


func _expect_op(v: String) -> void:
	if not _eat_op(v):
		var t: Dictionary = _peek()
		var tail: String = " before end" if t["type"] == "eof" else " but found '" + String(t["value"]) + "'"
		_parse_fail("expected '" + v + "'" + tail, t["pos"])


func _expression() -> Dictionary:
	return _ternary()


func _ternary() -> Dictionary:
	var c: Dictionary = _or()
	if _perr != "":
		return {}
	if _is_op("?"):
		var pos: int = _next()["pos"]
		var a: Dictionary = _ternary()
		if _perr != "":
			return {}
		_expect_op(":")
		if _perr != "":
			return {}
		var b: Dictionary = _ternary()
		if _perr != "":
			return {}
		return {"t": "cond", "c": c, "a": a, "b": b, "pos": pos}
	return c


func _or() -> Dictionary:
	var a: Dictionary = _and()
	if _perr != "":
		return {}
	while _is_word("or") or _is_op("||"):
		var pos: int = _next()["pos"]
		var b: Dictionary = _and()
		if _perr != "":
			return {}
		a = {"t": "bin", "op": "or", "a": a, "b": b, "pos": pos}
	return a


func _and() -> Dictionary:
	var a: Dictionary = _not()
	if _perr != "":
		return {}
	while _is_word("and") or _is_op("&&"):
		var pos: int = _next()["pos"]
		var b: Dictionary = _not()
		if _perr != "":
			return {}
		a = {"t": "bin", "op": "and", "a": a, "b": b, "pos": pos}
	return a


func _not() -> Dictionary:
	if _is_word("not") or _is_op("!"):
		var pos: int = _next()["pos"]
		var a: Dictionary = _not()
		if _perr != "":
			return {}
		return {"t": "un", "op": "not", "a": a, "pos": pos}
	return _compare()


func _compare() -> Dictionary:
	var a: Dictionary = _add()
	if _perr != "":
		return {}
	while true:
		var t: Dictionary = _peek()
		if t["type"] == "op" and COMPARE_OPS.has(t["value"]):
			_ti += 1
			var b: Dictionary = _add()
			if _perr != "":
				return {}
			a = {"t": "bin", "op": t["value"], "a": a, "b": b, "pos": t["pos"]}
		elif t["type"] == "op" and t["value"] == "=":
			_parse_fail("'=' assigns; use '==' to compare", t["pos"])
			return {}
		else:
			return a
	return a


func _add() -> Dictionary:
	var a: Dictionary = _mul()
	if _perr != "":
		return {}
	while true:
		var t: Dictionary = _peek()
		if t["type"] == "op" and (t["value"] == "+" or t["value"] == "-"):
			_ti += 1
			var b: Dictionary = _mul()
			if _perr != "":
				return {}
			a = {"t": "bin", "op": t["value"], "a": a, "b": b, "pos": t["pos"]}
		else:
			return a
	return a


func _mul() -> Dictionary:
	var a: Dictionary = _unary()
	if _perr != "":
		return {}
	while true:
		var t: Dictionary = _peek()
		if t["type"] == "op" and (t["value"] == "*" or t["value"] == "/" or t["value"] == "%"):
			_ti += 1
			var b: Dictionary = _unary()
			if _perr != "":
				return {}
			a = {"t": "bin", "op": t["value"], "a": a, "b": b, "pos": t["pos"]}
		else:
			return a
	return a


func _unary() -> Dictionary:
	if _is_op("-"):
		var pos: int = _next()["pos"]
		var a: Dictionary = _unary()
		if _perr != "":
			return {}
		return {"t": "un", "op": "neg", "a": a, "pos": pos}
	if _is_op("+"):
		_ti += 1
		return _unary()
	return _primary()


func _primary() -> Dictionary:
	var t: Dictionary = _next()
	var tt: String = t["type"]
	var tv: String = t["value"]
	if tt == "num":
		return {"t": "lit", "v": string_to_number(tv), "pos": t["pos"]}
	if tt == "str":
		return {"t": "lit", "v": tv, "pos": t["pos"]}
	if tt == "ident":
		if tv == "true":
			return {"t": "lit", "v": true, "pos": t["pos"]}
		if tv == "false":
			return {"t": "lit", "v": false, "pos": t["pos"]}
		if tv == "null":
			return {"t": "lit", "v": null, "pos": t["pos"]}
		if KEYWORDS.has(tv):
			_parse_fail("unexpected '" + tv + "'", t["pos"])
			return {}
		if _eat_op("("):
			var args: Array = []
			if not _eat_op(")"):
				while true:
					var arg: Dictionary = _expression()
					if _perr != "":
						return {}
					args.append(arg)
					if not _eat_op(","):
						break
				_expect_op(")")
				if _perr != "":
					return {}
			return {"t": "call", "name": tv, "args": args, "pos": t["pos"]}
		return {"t": "ref", "name": tv, "pos": t["pos"]}
	if tt == "op" and tv == "(":
		var e: Dictionary = _expression()
		if _perr != "":
			return {}
		_expect_op(")")
		if _perr != "":
			return {}
		return e
	if tt == "eof":
		_parse_fail("expression is incomplete", t["pos"])
		return {}
	_parse_fail("unexpected '" + ("line break" if tv == "\n" else tv) + "'", t["pos"])
	return {}


## statement := ['set'] name assignOp expr | expr
func _statement() -> Dictionary:
	var start: Dictionary = _peek()
	if start["type"] == "ident":
		var j: int = _ti
		# optional leading `set` keyword:  set flag.x = true
		if start["value"] == "set" and j + 1 < _toks.size() and _toks[j + 1]["type"] == "ident":
			j += 1
		var target: Dictionary = _toks[j]
		var op: Dictionary = _toks[j + 1] if j + 1 < _toks.size() else {}
		if target["type"] == "ident" and not op.is_empty() and op["type"] == "op" and ASSIGN_OPS.has(op["value"]):
			if KEYWORDS.has(target["value"]):
				_parse_fail("cannot assign to '" + String(target["value"]) + "'", target["pos"])
				return {}
			_ti = j + 2
			var value: Dictionary = _expression()
			if _perr != "":
				return {}
			return {"t": "assign", "target": target["value"], "op": op["value"], "value": value, "pos": target["pos"]}
	var e: Dictionary = _expression()
	if _perr != "":
		return {}
	return {"t": "expr", "expr": e, "pos": start["pos"]}


func _begin_parse(toks: Array) -> void:
	_toks = toks
	_ti = 0


func _parse_result(value: Variant) -> Dictionary:
	if _perr != "":
		var r: Dictionary = {"ok": false, "value": null, "error": _perr, "pos": _perr_pos}
		_perr = ""
		_perr_pos = 0
		return r
	return {"ok": true, "value": value, "error": "", "pos": 0}


## Parse a condition / computed expression.
## Returns {ok: bool, value: AST Dictionary, error: String, pos: int}.
func try_parse_expression(src: String) -> Dictionary:
	_perr = ""
	_perr_pos = 0
	var all: Array = _tokenize(src)
	if _perr != "":
		return _parse_result(null)
	var toks: Array = []
	for t in all:
		if not (t["type"] == "sep" and t["value"] == "\n"):
			toks.append(t)
	_begin_parse(toks)
	var e: Dictionary = _expression()
	if _perr == "" and not _at_end():
		var t: Dictionary = _peek()
		_parse_fail("unexpected '" + String(t["value"]) + "' after expression", t["pos"])
	return _parse_result(e)


## Parse an effect: statements separated by ';' or line breaks.
## Returns {ok, value: Array of statement Dictionaries, error, pos}.
func try_parse_effect(src: String) -> Dictionary:
	_perr = ""
	_perr_pos = 0
	var toks: Array = _tokenize(src)
	if _perr != "":
		return _parse_result(null)
	_begin_parse(toks)
	var out: Array = []
	while true:
		while _peek()["type"] == "sep":
			_next()
		if _at_end():
			break
		var st: Dictionary = _statement()
		if _perr != "":
			break
		out.append(st)
		var t: Dictionary = _peek()
		if t["type"] != "sep" and t["type"] != "eof":
			_parse_fail("unexpected '" + String(t["value"]) + "' — separate statements with ';' or a new line", t["pos"])
			break
	return _parse_result(out)


# =============================================================================
# === TEXT TEMPLATES ===
# =============================================================================

## Index of the matching '}' for the '{' at `open`, or -1.
static func _match_brace(s: String, open: int) -> int:
	var depth: int = 0
	var i: int = open
	while i < s.length():
		var c: String = s[i]
		if c == "\\":
			i += 2
			continue
		if c == "{":
			depth += 1
		elif c == "}":
			depth -= 1
			if depth == 0:
				return i
		i += 1
	return -1


## First index of `ch` at brace/paren depth 0, outside quotes; -1 if none.
## `skip_ternary` ignores a ':' that closes a '?'.
static func _top_level_index(s: String, ch: String, skip_ternary: bool) -> int:
	var brace: int = 0
	var paren: int = 0
	var q: int = 0
	var quote: String = ""
	var i: int = 0
	while i < s.length():
		var c: String = s[i]
		if c == "\\":
			i += 2
			continue
		if quote != "":
			if c == quote:
				quote = ""
			i += 1
			continue
		if brace == 0 and (c == "'" or c == "\"") and ch == ":":
			quote = c
			i += 1
			continue
		if c == "{":
			brace += 1
		elif c == "}":
			brace -= 1
		elif c == "(":
			paren += 1
		elif c == ")":
			paren -= 1
		elif brace == 0 and paren == 0:
			if skip_ternary and c == "?":
				q += 1
			elif c == ch:
				if skip_ternary and q > 0:
					q -= 1
				else:
					return i
		i += 1
	return -1


## Parse dialogue text into parts:
##   {"t":"text","text"}  {"t":"value","expr","src"}
##   {"t":"alt","cond","src","a":[parts],"b":[parts]}  {"t":"error","raw","error","pos"}
## `\{`, `\}` and `\|` are literal. An unbalanced '{' is literal text.
func parse_template(text: String) -> Array:
	var parts: Array = []
	var buf: String = ""
	var i: int = 0
	var n: int = text.length()
	while i < n:
		var c: String = text[i]
		var nx: String = text[i + 1] if i + 1 < n else ""
		if c == "\\" and (nx == "{" or nx == "}" or nx == "|"):
			buf += nx
			i += 2
			continue
		if c != "{":
			buf += c
			i += 1
			continue
		var close: int = _match_brace(text, i)
		if close < 0:
			buf += c
			i += 1
			continue
		var inner: String = text.substr(i + 1, close - i - 1)
		if buf != "":
			parts.append({"t": "text", "text": buf})
			buf = ""
		var colon: int = _top_level_index(inner, ":", true)
		if colon < 0:
			var r: Dictionary = try_parse_expression(inner)
			if r["ok"]:
				parts.append({"t": "value", "expr": r["value"], "src": js_trim(inner)})
			else:
				parts.append({"t": "error", "raw": text.substr(i, close - i + 1), "error": r["error"], "pos": r["pos"]})
		else:
			var cond_src: String = inner.substr(0, colon)
			var body: String = inner.substr(colon + 1)
			var bar: int = _top_level_index(body, "|", false)
			var a_src: String = js_trim(body if bar < 0 else body.substr(0, bar))
			var b_src: String = "" if bar < 0 else js_trim(body.substr(bar + 1))
			var r2: Dictionary = try_parse_expression(cond_src)
			if r2["ok"]:
				parts.append({"t": "alt", "cond": r2["value"], "src": js_trim(cond_src),
					"a": parse_template(a_src), "b": parse_template(b_src)})
			else:
				parts.append({"t": "error", "raw": text.substr(i, close - i + 1), "error": r2["error"], "pos": r2["pos"]})
		i = close + 1
	if buf != "":
		parts.append({"t": "text", "text": buf})
	return parts


## Broken {…} parts of a parsed template (for validators / tests).
static func template_errors(parts: Array) -> Array:
	var out: Array = []
	for p in parts:
		if p["t"] == "error":
			out.append(p)
		elif p["t"] == "alt":
			out.append_array(template_errors(p["a"]))
			out.append_array(template_errors(p["b"]))
	return out


# =============================================================================
# === EVALUATION ===
# =============================================================================

func evaluate(e: Dictionary, env: Object) -> Variant:
	var t: String = e["t"]
	if t == "lit":
		return e["v"]
	if t == "ref":
		var found: Array = env.env_lookup(e["name"])
		if error != "":
			return null
		if found.size() > 0:
			return found[0]
		return e["name"]          # bare word: reads as its own text
	if t == "call":
		var args: Array = []
		for a in e["args"]:
			var v: Variant = evaluate(a, env)
			if error != "":
				return null
			args.append(v)
		var r: Variant = env.env_call(e["name"], args)
		if error != "":
			return null
		return r
	if t == "un":
		var x: Variant = evaluate(e["a"], env)
		if error != "":
			return null
		if e["op"] == "not":
			return not truthy(x)
		var nx: float = num(x, e["pos"], "negation")
		if error != "":
			return null
		return -nx
	if t == "cond":
		var c: Variant = evaluate(e["c"], env)
		if error != "":
			return null
		if truthy(c):
			return evaluate(e["a"], env)
		return evaluate(e["b"], env)
	if t == "bin":
		var op: String = e["op"]
		if op == "and":
			var l: Variant = evaluate(e["a"], env)
			if error != "":
				return null
			if truthy(l):
				return evaluate(e["b"], env)
			return l
		if op == "or":
			var l2: Variant = evaluate(e["a"], env)
			if error != "":
				return null
			if truthy(l2):
				return l2
			return evaluate(e["b"], env)
		var av: Variant = evaluate(e["a"], env)
		if error != "":
			return null
		var bv: Variant = evaluate(e["b"], env)
		if error != "":
			return null
		return binary(op, av, bv, e["a"], e["b"], e["pos"], env)
	return fail("unknown node '" + t + "'", int(e.get("pos", 0)))


## A binary operator on two evaluated operands. The operand nodes are only
## consulted for enum ordering (a ref's declared member list).
func binary(op: String, a: Variant, b: Variant, a_node: Dictionary, b_node: Dictionary, pos: int, env: Object) -> Variant:
	if op == "==":
		return loose_eq(a, b)
	if op == "!=":
		return not loose_eq(a, b)
	if op == "<" or op == "<=" or op == ">" or op == ">=":
		var members: Variant = null
		if a_node.get("t", "") == "ref":
			members = env.env_enum_members(a_node["name"])
		if typeof(members) == TYPE_NIL and b_node.get("t", "") == "ref":
			members = env.env_enum_members(b_node["name"])
		var ia: int = -1
		var ib: int = -1
		if typeof(members) == TYPE_ARRAY:
			ia = members.find(to_text(a))
			ib = members.find(to_text(b))
		if typeof(members) == TYPE_ARRAY and ia >= 0 and ib >= 0:
			return _ordered(op, float(ia), float(ib))
		if is_text(a) and is_text(b):
			var sa: String = String(a)
			var sb: String = String(b)
			if op == "<":
				return sa < sb
			if op == "<=":
				return sa <= sb
			if op == ">":
				return sa > sb
			return sa >= sb
		var x: float = num(a, pos, "'" + op + "'")
		if error != "":
			return null
		var y: float = num(b, pos, "'" + op + "'")
		if error != "":
			return null
		return _ordered(op, x, y)
	if op == "+":
		if is_text(a) or is_text(b):
			var left: String = "" if typeof(a) == TYPE_NIL else to_text(a)
			var right: String = "" if typeof(b) == TYPE_NIL else to_text(b)
			return left + right
		var p: float = num(a, pos, "'+'")
		if error != "":
			return null
		var q: float = num(b, pos, "'+'")
		if error != "":
			return null
		return p + q
	if op == "-" or op == "*":
		var m: float = num(a, pos, "'" + op + "'")
		if error != "":
			return null
		var k: float = num(b, pos, "'" + op + "'")
		if error != "":
			return null
		return m - k if op == "-" else m * k
	if op == "/" or op == "%":
		var d: float = num(b, pos, "'" + op + "'")
		if error != "":
			return null
		if d == 0.0:
			return fail("division by zero" if op == "/" else "modulo by zero", pos)
		var nn: float = num(a, pos, "'" + op + "'")
		if error != "":
			return null
		if op == "/":
			return nn / d
		return fmod(nn, d)        # JS %: the sign follows the dividend
	return fail("unknown operator '" + op + "'", pos)


static func _ordered(op: String, x: float, y: float) -> bool:
	if op == "<":
		return x < y
	if op == "<=":
		return x <= y
	if op == ">":
		return x > y
	return x >= y


## Apply one statement. `assign` is called as assign.call(name, value) with the
## final value of an assignment.
func execute(stmt: Dictionary, env: Object, assign: Callable) -> void:
	if stmt["t"] == "expr":
		evaluate(stmt["expr"], env)
		return
	var rhs: Variant = evaluate(stmt["value"], env)
	if error != "":
		return
	var target: String = stmt["target"]
	var op: String = stmt["op"]
	if op == "=":
		assign.call(target, rhs)
		return
	var found: Array = env.env_lookup(target)
	if error != "":
		return
	var cur: Variant = 0.0
	if found.size() > 0 and typeof(found[0]) != TYPE_NIL:
		cur = found[0]
	var pos: int = stmt["pos"]
	var lit_a: Dictionary = {"t": "lit", "v": cur, "pos": pos}
	var lit_b: Dictionary = {"t": "lit", "v": rhs, "pos": pos}
	var result: Variant = binary(op.substr(0, 1), cur, rhs, lit_a, lit_b, pos, env)
	if error != "":
		return
	assign.call(target, result)


## Render parsed template parts. On an evaluation error, returns "" with
## `error` set (the caller logs it and shows the raw text, as the reference does).
func render_template(parts: Array, env: Object) -> String:
	var out: String = ""
	for p in parts:
		var t: String = p["t"]
		if t == "text":
			out += p["text"]
		elif t == "error":
			out += p["raw"]
		elif t == "value":
			var v: Variant = evaluate(p["expr"], env)
			if error != "":
				return ""
			out += "" if typeof(v) == TYPE_NIL else to_text(v)
		else:
			var c: Variant = evaluate(p["cond"], env)
			if error != "":
				return ""
			var sub: String = render_template(p["a"] if truthy(c) else p["b"], env)
			if error != "":
				return ""
			out += sub
	return out
