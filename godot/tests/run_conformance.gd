# =============================================================================
# tests/run_conformance.gd — headless acceptance test for the BDF Godot port.
#
#   godot --headless --path godot -s res://tests/run_conformance.gd
#
# Two parts, so a failure points at the right layer:
#   1. direct expression checks (expected values from src/lib/__tests__/expr.test.ts
#      plus a few number-formatting / LCG checks) — the expression engine alone;
#   2. every conformance case in res://data/branching_sampler.expected.json
#      replayed against res://data/branching_sampler.bundle.bdf.json — the flow.
#
# Prints a per-conversation pass/fail summary and, for the first 15 failing
# cases, the case name and the first differing line. Exit code 0 only when
# everything passes.
#
# Scripts run with -s may start before Godot has built its global class cache,
# so everything is reached through preload() constants, never class_name globals.
# =============================================================================
extends SceneTree

const BdfExprScript = preload("res://addons/bdf/bdf_expr.gd")
const BdfProjectScript = preload("res://addons/bdf/bdf_project.gd")
const BdfConformanceScript = preload("res://addons/bdf/bdf_conformance.gd")

const BUNDLE_PATH: String = "res://data/branching_sampler.bundle.bdf.json"
const EXPECTED_PATH: String = "res://data/branching_sampler.expected.json"
const MAX_REPORTED: int = 15

var _expr_pass: int = 0
var _expr_fail: int = 0
var _expr: BdfExprScript = BdfExprScript.new()


## A minimal evaluation environment, like the one in expr.test.ts.
class TestEnv:
	extends RefCounted
	var vars: Dictionary = {}
	var enums: Dictionary = {}
	var expr: Variant = null

	func env_lookup(name: String) -> Array:
		if vars.has(name):
			return [vars[name]]
		return []

	func env_call(name: String, args: Array) -> Variant:
		if name == "has_item":
			return args.size() > 0 and typeof(args[0]) == TYPE_STRING and args[0] == "guild_seal"
		if name == "two":
			return 2
		return expr.fail("unknown function " + name, 0)

	func env_enum_members(name: String) -> Variant:
		return enums.get(name, null)

	func assign(name: String, value: Variant) -> void:
		vars[name] = value


func _init() -> void:
	var expr_ok: bool = _run_expression_checks()
	var flow_ok: bool = _run_conformance()
	print("")
	if expr_ok and flow_ok:
		print("ALL PASSED")
		quit(0)
	else:
		print("FAILED (expressions: %s, conformance: %s)" % ["ok" if expr_ok else "FAIL", "ok" if flow_ok else "FAIL"])
		quit(1)


# =============================================================================
# === EXPRESSION CHECKS ===
# =============================================================================

func _env(vars: Dictionary = {}, enums: Dictionary = {}) -> TestEnv:
	var e: TestEnv = TestEnv.new()
	e.vars = vars.duplicate()
	e.enums = enums
	e.expr = _expr
	return e


## Same kind (number / text / bool / null) and same value.
static func _same(a: Variant, b: Variant) -> bool:
	var an: bool = BdfExprScript.is_number(a)
	var bn: bool = BdfExprScript.is_number(b)
	if an or bn:
		return an and bn and float(a) == float(b)
	if typeof(a) != typeof(b):
		return false
	if typeof(a) == TYPE_NIL:
		return true
	return a == b


func _record(label: String, ok: bool, detail: String) -> void:
	if ok:
		_expr_pass += 1
	else:
		_expr_fail += 1
		print("  EXPR FAIL  %s  %s" % [label, detail])


## Evaluate `src` and compare with `want`.
func _ev(src: String, want: Variant, vars: Dictionary = {}, enums: Dictionary = {}) -> void:
	var r: Dictionary = _expr.try_parse_expression(src)
	if not r["ok"]:
		_record(src, false, "parse error: " + String(r["error"]))
		return
	_expr.clear_error()
	var got: Variant = _expr.evaluate(r["value"], _env(vars, enums))
	if _expr.has_error():
		var msg: String = _expr.error
		_expr.clear_error()
		_record(src, false, "eval error: " + msg)
		return
	_record(src, _same(got, want), "expected %s got %s" % [BdfExprScript.to_text(want), BdfExprScript.to_text(got)])


## Evaluate `src` expecting an evaluation error containing `fragment`.
func _ev_error(src: String, fragment: String) -> void:
	var r: Dictionary = _expr.try_parse_expression(src)
	if not r["ok"]:
		_record(src, false, "unexpected parse error: " + String(r["error"]))
		return
	_expr.clear_error()
	_expr.evaluate(r["value"], _env())
	var msg: String = _expr.error
	_expr.clear_error()
	_record(src + " (error)", msg.find(fragment) >= 0, "expected error ~ '%s', got '%s'" % [fragment, msg])


## Run an effect against `vars` and compare the resulting variables with `want`.
func _effect(src: String, vars: Dictionary, want: Dictionary) -> void:
	var r: Dictionary = _expr.try_parse_effect(src)
	if not r["ok"]:
		_record(src, false, "parse error: " + String(r["error"]))
		return
	var env: TestEnv = _env(vars)
	for st in r["value"]:
		_expr.clear_error()
		_expr.execute(st, env, env.assign)
		if _expr.has_error():
			_record(src, false, "eval error: " + _expr.error)
			_expr.clear_error()
			return
	var ok: bool = env.vars.size() == want.size()
	for k in want.keys():
		ok = ok and env.vars.has(k) and _same(env.vars[k], want[k])
	_record("effect: " + src.replace("\n", "\\n"), ok, "expected %s got %s" % [str(want), str(env.vars)])


func _tpl(text: String, want: String, vars: Dictionary = {}) -> void:
	var parts: Array = _expr.parse_template(text)
	_expr.clear_error()
	var got: String = _expr.render_template(parts, _env(vars))
	var err: String = _expr.error
	_expr.clear_error()
	_record("template: " + text, err == "" and got == want, "expected '%s' got '%s' %s" % [want, got, err])


func _run_expression_checks() -> bool:
	print("== expression engine ==")
	# arithmetic and precedence
	_ev("1 + 2 * 3", 7)
	_ev("(1 + 2) * 3", 9)
	_ev("-2 + 5", 3)
	_ev("7 % 4", 3)
	_ev("10 / 4", 2.5)
	# logic: words and symbols; and/or return operand values
	_ev("true and not false", true)
	_ev("true && !false", true)
	_ev("false or 0 or 3", 3)
	_ev("not a.b", true, {"a.b": false})
	# comparison binds tighter than not/and/or
	_ev("not x == 1", true, {"x": 2})
	_ev("x >= 3 and y < 2", true, {"x": 3, "y": 1})
	# ternary, including nested
	_ev("mod.drunk ? -2 : 0", -2, {"mod.drunk": true})
	_ev("12 + (mod.drunk ? 2 : 0)", 12, {"mod.drunk": false})
	_ev("a ? 1 : b ? 2 : 3", 2, {"a": false, "b": true})
	# strings and concatenation
	_ev("'a' + 'b'", "ab")
	_ev("\"it's\"", "it's")
	_ev("'n=' + 3", "n=3")
	# function calls
	_ev("flag.met and has_item('guild_seal')", true, {"flag.met": true})
	_ev("two() + two()", 4)
	# ordered enum comparison follows member order
	var enums: Dictionary = {"faction.guild": ["Exiled", "Hostile", "Neutral", "Accepted", "Honored"]}
	_ev("faction.guild >= 'Accepted'", true, {"faction.guild": "Honored"}, enums)
	_ev("faction.guild >= 'Accepted'", false, {"faction.guild": "Neutral"}, enums)
	_ev("'Hostile' < faction.guild", true, {"faction.guild": "Neutral"}, enums)
	# bare unknown word reads as its own name
	_ev("mood == aggressive", true, {"mood": "aggressive"})
	_ev("mood == aggressive", false, {"mood": "calm"})
	# loose equality across bool/number text
	_ev("flag == true", true, {"flag": true})
	_ev("n == '3'", true, {"n": 3})
	# port-specific: JS number semantics
	_ev("-7 % 4", -3)
	_ev("'a' + null", "a")
	_ev("1 == true", false)
	_ev("'2' * 3", 6)
	_ev("n == ' 3 '", true, {"n": 3.0})
	_ev("'' == 0", false)
	_ev("5 > '10'", false)
	_ev("'b' > 'a'", true)
	# syntax errors are reported with a position
	for bad in ["a ==", "(a", "a b", "'open", "a = 1", "a ? 1", "1 +* 2", "f(1,"]:
		var r: Dictionary = _expr.try_parse_expression(bad)
		_record("syntax error: " + bad, not r["ok"] and typeof(r["pos"]) == TYPE_INT, "expected a parse error")
	# runtime errors are reported, not crashes
	_ev_error("1 / 0", "division by zero")
	_ev_error("'x' * 2", "needs a number")
	_ev_error("frob(1)", "unknown function")
	# effects
	_effect("flag.x = true", {}, {"flag.x": true})
	_effect("set flag.x = true", {}, {"flag.x": true})
	_effect("gold -= 30", {"gold": 100}, {"gold": 70})
	_effect("gold += 5; gold *= 2", {"gold": 1}, {"gold": 12})
	_effect("a = 1\nb = a + 1\n", {}, {"a": 1, "b": 2})
	_effect("f = not f", {"f": false}, {"f": true})
	_effect("s = 'x' + s", {"s": "y"}, {"s": "xy"})
	_effect("n += 1", {}, {"n": 1})
	var r1: Dictionary = _expr.try_parse_effect("\n\na = 1;\n;\n")
	_record("effect: blank lines and trailing separators", r1["ok"] and r1["value"].size() == 1, str(r1))
	var r2: Dictionary = _expr.try_parse_effect("")
	_record("effect: empty", r2["ok"] and r2["value"].size() == 0, str(r2))
	var r3: Dictionary = _expr.try_parse_effect("a = 1 b = 2")
	_record("effect: two statements without separator rejected", not r3["ok"], str(r3))
	# text templates
	_tpl("Don't think we've met: really.", "Don't think we've met: really.")
	_tpl("Hi {pc.Title}.", "Hi Magus.", {"pc.Title": "Magus"})
	_tpl("{flag.met: Back again. | Welcome!}", "Back again.", {"flag.met": true})
	_tpl("{flag.met: Back again. | Welcome!}", "Welcome!", {"flag.met": false})
	_tpl("{flag.met: Hello again.}", "", {"flag.met": false})
	_tpl("{flag.has_met_borin: Back again, {pc.Title} {pc.LastName}. | You must be {pc.Title} {pc.LastName}.}",
		"You must be Magus Vey.", {"flag.has_met_borin": false, "pc.Title": "Magus", "pc.LastName": "Vey"})
	_tpl("{n > 1 ? 'coins' : 'coin'}", "coins", {"n": 2})
	_tpl("a { b", "a { b")
	_tpl("a \\{b\\}", "a {b}")
	_tpl("You have {gold} coins, {null}.", "You have 20 coins, .", {"gold": 20.0})
	_record("template: broken part reported",
		BdfExprScript.template_errors(_expr.parse_template("x {a ==} y")).size() == 1, "expected 1 error part")
	_tpl("x {a ==} y", "x {a ==} y")
	# value formatting (the transcript's format_value) and the shared LCG
	_record("format 20.0", BdfConformanceScript.format_value(20.0) == "20", BdfConformanceScript.format_value(20.0))
	_record("format 2.5", BdfConformanceScript.format_value(2.5) == "2.5", BdfConformanceScript.format_value(2.5))
	_record("format -0.0", BdfConformanceScript.format_value(-0.0) == "0", BdfConformanceScript.format_value(-0.0))
	_record("format null", BdfConformanceScript.format_value(null) == "null", "")
	_record("format bool", BdfConformanceScript.format_value(false) == "false", "")
	var lcg = BdfConformanceScript.Lcg.new(1)
	var want_s: Array = [1015568748, 1586005467, 2165703038, 3027450565]
	var lcg_ok: bool = true
	for w in want_s:
		var v: float = lcg.next()
		lcg_ok = lcg_ok and lcg.s == w and v == float(w) / 4294967296.0
	_record("lcg seed 1", lcg_ok, "state " + str(lcg.s))
	print("expressions: %d passed, %d failed" % [_expr_pass, _expr_fail])
	return _expr_fail == 0


# =============================================================================
# === CONFORMANCE CASES ===
# =============================================================================

func _run_conformance() -> bool:
	print("")
	print("== conformance: %s ==" % EXPECTED_PATH)
	var project: BdfProjectScript = BdfProjectScript.new()
	if not project.load_file(BUNDLE_PATH):
		print("  cannot load project: " + project.load_error)
		return false
	for note in project.errors:
		print("  compose note: " + String(note))
	var json: JSON = JSON.new()
	var text: String = FileAccess.get_file_as_string(EXPECTED_PATH)
	if json.parse(text) != OK or typeof(json.data) != TYPE_DICTIONARY:
		print("  cannot parse expected file: " + json.get_error_message())
		return false
	var cases: Array = json.data.get("cases", [])
	var per_conv: Dictionary = {}       # conversation -> [passed, total]
	var failures: Array = []
	var passed: int = 0
	for c in cases:
		var conv: String = c["conversation"]
		if not per_conv.has(conv):
			per_conv[conv] = [0, 0]
		per_conv[conv][1] += 1
		var res: Dictionary = BdfConformanceScript.check_case(project.model, c)
		if res["pass"]:
			per_conv[conv][0] += 1
			passed += 1
		else:
			failures.append({"name": c["name"], "diff": res["diff"]})
	for conv in project.conversation_keys():
		if not per_conv.has(conv):
			continue
		var pc: Array = per_conv[conv]
		var mark: String = "PASS" if pc[0] == pc[1] else "FAIL"
		print("  %s  %-10s %3d/%-3d  %s" % [mark, conv, pc[0], pc[1], project.conversation_title(conv)])
	for i in range(mini(failures.size(), MAX_REPORTED)):
		var f: Dictionary = failures[i]
		var d: Dictionary = f["diff"]
		print("")
		print("  FAILED: " + String(f["name"]))
		print("    line %d" % int(d["index"]))
		print("    expected: " + String(d["expected"]))
		print("    actual:   " + String(d["actual"]))
	if failures.size() > MAX_REPORTED:
		print("  ... and %d more failing cases" % (failures.size() - MAX_REPORTED))
	print("conformance: %d/%d cases passed" % [passed, cases.size()])
	return passed == cases.size() and cases.size() > 0
