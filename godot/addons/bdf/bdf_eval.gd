# =============================================================================
# bdf_eval.gd — evaluating compiled expressions at run time (spec §10.3.1,
# §10.5). Mirrors src/bdf4/eval.ts. The input is the pack's compiled form:
# trees of Dictionaries tagged by "k". This file never sees expression
# source, resolves a name or infers a type.
#
#   literals            int float bool str enum (int vs float from the literal's k)
#   entities            entity role partner pc param          → a ref value
#   state               var game entity_var entity_game field param result local
#   builtins            seen count random random_int
#   functions           call (the host) rule (the runtime, in its own scope)
#   operators           not neg add sub mul div mod concat eq ne lt le gt ge and or cond
#
# Arithmetic is in the node's `type`: "int" needs two int values and
# truncates toward zero, `%` takes the dividend's sign; "float" converts both
# sides to float first (so int operands never divide as ints). / and % by
# zero fail. and / or short-circuit; cond evaluates only the branch taken;
# operands and arguments are evaluated left to right.
#
# ── The value range (spec §10.6), in one place: checked() ──
#
# Every int and float the evaluator produces (a literal, an arithmetic result,
# a random_int span) passes through checked(): an int outside ±(2^53 − 1) or
# a float that is NaN or infinite fails with eval.out_of_range — never
# wraparound. int64 add / sub of in-range ints cannot overflow; a product is
# tested in doubles first (exact when in range, and monotonic), so it never
# overflows int64 either. Host, save and setup values are range-checked where
# they enter (bdf_value.gd from_json).
#
# ── The failure rule (spec §10.5), without exceptions ──
#
# GDScript has no exceptions, so a failure is a flag on the environment:
# env.fail(code, message) records the first failure and returns null, and
# every node returns null as soon as a child has failed — nothing after the
# failure is evaluated (no further host reads or calls), exactly as a thrown
# EvalFailure would stop the reference. eval_value() / eval_gate() clear the
# flag, evaluate, and report a failure once through `report` (a Callable
# (code, message)); the site then takes its fallback:
#
#   when (node, variant, option, case, include row, dispatch, check auto)   false
#   check model compare                                 false (the model's fail outcome)
#   check input or difficulty                           the fail outcome, no roll
#   set … to                                            the action is skipped
#   command argument                                    the command is skipped
#   call / jump argument                                the param's default / zero; a role unbound
#   text placeholder (bdf_render.gd)                    the placeholder renders as ''
# =============================================================================
class_name BdfEval
extends RefCounted

const V = preload("bdf_value.gd")

## The int range (spec §10.6): ±(2^53 − 1).
const INT_MAX: int = 9007199254740991


## The value range: an int within ±(2^53 − 1), a finite float; anything else fails (null).
static func checked(v: Dictionary, env: EvalEnv) -> Variant:
	if v["t"] == "int" and absi(int(v["v"])) > INT_MAX:
		return env.fail("eval.out_of_range", "an int result is outside ±(2^53 − 1)")
	if v["t"] == "float" and not is_finite(float(v["v"])):
		return env.fail("eval.out_of_range", "a float result is not finite")
	return v


## Where state comes from. The runtime supplies one per evaluation (bdf_env.gd); each method
## returns its value, or calls fail() and returns null.
class EvalEnv:
	extends RefCounted
	var failed: bool = false
	var fail_code: String = ""
	var fail_message: String = ""

	## Record a failure (the first one wins) and return null.
	func fail(code: String, message: String) -> Variant:
		if not failed:
			failed = true
			fail_code = code
			fail_message = message
		return null

	func clear_failure() -> void:
		failed = false
		fail_code = ""
		fail_message = ""

	## the entity id an entity node names here (String), or null
	func entity(_a: Dictionary) -> Variant:
		return fail("eval.unresolved", "no entities here")

	## a global variable; `game` says the compiled node reads it through the host
	func variable(_name: String, _game: bool) -> Variant:
		return fail("eval.unresolved", "no variables here")

	func entity_variable(_id: String, _name: String, _game: bool) -> Variant:
		return fail("eval.unresolved", "no variables here")

	func field(_id: String, _name: String) -> Variant:
		return fail("eval.unresolved", "no fields here")

	func param(_name: String) -> Variant:
		return fail("eval.unresolved", "no params here")

	func result() -> Variant:
		return fail("eval.unresolved", "no result here")

	func local(_name: String) -> Variant:
		return fail("eval.unresolved", "no locals here")

	func call_function(_name: String, _args: Array) -> Variant:
		return fail("eval.unresolved", "no functions here")

	func call_rule(_name: String, _args: Array) -> Variant:
		return fail("eval.unresolved", "no rules here")

	## one draw of the generator, in [0, 1); null when there is none
	func random() -> Variant:
		return fail("eval.unresolved", "no random here")

	## the count of a node or line uid under its conversation's memory mode
	func count(_uid: String, _memory: String) -> int:
		return 0

	func enum_index(_enum_name: String, _member: String) -> int:
		return -1


## A gate: an absent when (null) passes; a failed one is false.
static func eval_gate(c: Variant, env: EvalEnv, report: Callable) -> bool:
	if c == null:
		return true
	var v: Variant = eval_value(c, env, report)
	if v == null:
		return false
	if v["t"] != "bool":
		report.call("eval.type", "a condition did not evaluate to bool")
		return false
	return v["v"]


## A value, or null when evaluation failed (already reported).
static func eval_value(c: Dictionary, env: EvalEnv, report: Callable) -> Variant:
	env.clear_failure()
	var v: Variant = evaluate(c, env)
	if env.failed:
		report.call(env.fail_code, env.fail_message)
		env.clear_failure()
		return null
	return v


static func _truth(v: Dictionary, op: String, env: EvalEnv) -> Variant:
	if v["t"] == "bool":
		return v["v"]
	return env.fail("eval.type", "'%s' needs bool, found %s" % [op, v["t"]])


static func _num_of(v: Dictionary, op: String, env: EvalEnv) -> Variant:
	if V.is_num(v):
		return v["v"]
	return env.fail("eval.type", "'%s' needs numbers, found %s" % [op, v["t"]])


static func _int_of(v: Dictionary, op: String, env: EvalEnv) -> Variant:
	if v["t"] == "int":
		return v["v"]
	return env.fail("eval.type", "'%s' needs ints, found %s" % [op, v["t"]])


## Evaluate; null with env.failed set on a runtime failure.
static func evaluate(e: Dictionary, env: EvalEnv) -> Variant:
	var k: String = e.get("k", "")
	match k:
		"int":
			return checked(V.int_v(int(e["v"])), env)
		"float":
			return checked(V.float_v(float(e["v"])), env)
		"bool":
			return V.bool_v(bool(e["v"]))
		"str":
			return V.str_v(String(e["v"]))
		"enum":
			return V.enum_v(e["enum"], e["member"])
		"entity", "role", "partner", "pc":
			var id: Variant = env.entity(e)
			return null if env.failed else V.ref_v(id)
		"var", "game":
			return env.variable(e["name"], k == "game")
		"entity_var", "entity_game":
			var of: Variant = env.entity(e["of"])
			if env.failed:
				return null
			return env.entity_variable(of, e["name"], k == "entity_game")
		"field":
			var of: Variant = env.entity(e["of"])
			if env.failed:
				return null
			return env.field(of, e["name"])
		"param":
			return env.param(e["name"])
		"result":
			return env.result()
		"local":
			return env.local(e["name"])
		"seen":
			return V.bool_v(env.count(e["uid"], e.get("memory", "global")) > 0)
		"count":
			return V.int_v(env.count(e["uid"], e.get("memory", "global")))
		"random":
			var r: Variant = env.random()
			return null if env.failed else V.float_v(r)
		"random_int":
			var lo_v: Variant = evaluate(e["min"], env)
			if env.failed:
				return null
			var lo: Variant = _int_of(lo_v, "random", env)
			if env.failed:
				return null
			var hi_v: Variant = evaluate(e["max"], env)
			if env.failed:
				return null
			var hi: Variant = _int_of(hi_v, "random", env)
			if env.failed:
				return null
			if hi < lo:
				return env.fail("eval.bad_range", "random(%d, %d): max is below min" % [lo, hi])
			var span: Variant = checked(V.int_v(hi - lo + 1), env)
			if env.failed:
				return null
			var draw: Variant = env.random()
			if env.failed:
				return null
			return V.int_v(lo + int(floor(float(draw) * float(span["v"]))))
		"call", "rule":
			var args: Array = []
			for a in e["args"]:
				var av: Variant = evaluate(a, env)
				if env.failed:
					return null
				args.append(av)
			if k == "call":
				return env.call_function(e["fn"], args)
			return env.call_rule(e["name"], args)
		"not":
			var a: Variant = evaluate(e["a"], env)
			if env.failed:
				return null
			var t: Variant = _truth(a, "not", env)
			return null if env.failed else V.bool_v(not t)
		"neg":
			var a: Variant = evaluate(e["a"], env)
			if env.failed:
				return null
			if e["type"] == "int":
				var n: Variant = _int_of(a, "-", env)
				return null if env.failed else checked(V.int_v(-n), env)
			var x: Variant = _num_of(a, "-", env)
			return null if env.failed else checked(V.float_v(-float(x)), env)
		"add", "sub", "mul", "div", "mod":
			var a: Variant = evaluate(e["a"], env)
			if env.failed:
				return null
			var b: Variant = evaluate(e["b"], env)
			if env.failed:
				return null
			return _arithmetic(k, e["type"], a, b, env)
		"concat":
			var a: Variant = evaluate(e["a"], env)
			if env.failed:
				return null
			var b: Variant = evaluate(e["b"], env)
			if env.failed:
				return null
			if a["t"] != "string" or b["t"] != "string":
				return env.fail("eval.type", "concatenation needs two strings, found %s and %s" % [a["t"], b["t"]])
			return V.str_v(a["v"] + b["v"])
		"eq", "ne":
			var a: Variant = evaluate(e["a"], env)
			if env.failed:
				return null
			var b: Variant = evaluate(e["b"], env)
			if env.failed:
				return null
			var same: bool = V.same_value(a, b)
			return V.bool_v(same if k == "eq" else not same)
		"lt", "le", "gt", "ge":
			var a: Variant = evaluate(e["a"], env)
			if env.failed:
				return null
			var b: Variant = evaluate(e["b"], env)
			if env.failed:
				return null
			var x: Variant
			var y: Variant
			if e["type"] == "number":
				x = _num_of(a, k, env)
				if env.failed:
					return null
				y = _num_of(b, k, env)
				if env.failed:
					return null
			else:
				if a["t"] != "enum" or b["t"] != "enum" or a["e"] != b["e"]:
					return env.fail("eval.type", "'%s' compares two members of one enum, found %s and %s" % [k, a["t"], b["t"]])
				x = env.enum_index(a["e"], a["v"])
				y = env.enum_index(b["e"], b["v"])
			match k:
				"lt":
					return V.bool_v(x < y)
				"le":
					return V.bool_v(x <= y)
				"gt":
					return V.bool_v(x > y)
			return V.bool_v(x >= y)
		"and", "or":
			var a: Variant = evaluate(e["a"], env)
			if env.failed:
				return null
			var ta: Variant = _truth(a, k, env)
			if env.failed:
				return null
			if k == "and" and not ta:
				return V.bool_v(false)
			if k == "or" and ta:
				return V.bool_v(true)
			var b: Variant = evaluate(e["b"], env)
			if env.failed:
				return null
			var tb: Variant = _truth(b, k, env)
			return null if env.failed else V.bool_v(tb)
		"cond":
			var test: Variant = evaluate(e["test"], env)
			if env.failed:
				return null
			var t: Variant = _truth(test, "?:", env)
			if env.failed:
				return null
			return evaluate(e["then"] if t else e["else"], env)
	return env.fail("eval.unresolved", "unknown expression node \"%s\"" % k)


## add sub mul div mod in a static numeric type ("int" or "float"), the result range-checked.
static func _arithmetic(op: String, type: String, a: Dictionary, b: Dictionary, env: EvalEnv) -> Variant:
	if type == "int":
		var x: Variant = _int_of(a, op, env)
		if env.failed:
			return null
		var y: Variant = _int_of(b, op, env)
		if env.failed:
			return null
		var xi: int = x
		var yi: int = y
		match op:
			"add":
				return checked(V.int_v(xi + yi), env)
			"sub":
				return checked(V.int_v(xi - yi), env)
			"mul":
				# tested in doubles first, so an out-of-range product never overflows int64
				if absf(float(xi) * float(yi)) > float(INT_MAX):
					return env.fail("eval.out_of_range", "an int result is outside ±(2^53 − 1)")
				return checked(V.int_v(xi * yi), env)
		if yi == 0:
			return env.fail("eval.division_by_zero", "%s by zero" % op)
		if op == "div":
			return checked(V.int_v(xi / yi), env)   # GDScript int division truncates toward zero, as Math.trunc
		return checked(V.int_v(xi % yi), env)       # int % takes the dividend's sign, as JavaScript
	var xf_v: Variant = _num_of(a, op, env)
	if env.failed:
		return null
	var yf_v: Variant = _num_of(b, op, env)
	if env.failed:
		return null
	var xf: float = float(xf_v)
	var yf: float = float(yf_v)
	match op:
		"add":
			return checked(V.float_v(xf + yf), env)
		"sub":
			return checked(V.float_v(xf - yf), env)
		"mul":
			return checked(V.float_v(xf * yf), env)
	if yf == 0.0:
		return env.fail("eval.division_by_zero", "%s by zero" % op)
	if op == "div":
		return checked(V.float_v(xf / yf), env)
	return checked(V.float_v(fmod(xf, yf)), env)   # float % is fmod (the dividend's sign), as JavaScript
