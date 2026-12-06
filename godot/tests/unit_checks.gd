# =============================================================================
# tests/unit_checks.gd — direct checks of the runtime's building blocks, run
# ahead of the conformance cases by run_conformance.gd so a failure
# localises quickly.
#
# Every expected value here was computed by the TypeScript reference
# (src/bdf4: eval.ts, value.ts formatNumber, rng.ts, pick.ts, check.ts,
# render.ts) with the same inputs, not written by hand:
#
#   EXPRESSIONS   compiled nodes evaluated in a tiny environment (i = int 7,
#                 f = float 3, Rep = low < mid < high, one generator seeded 1
#                 shared by the whole list, so draw accounting is checked too);
#                 "<tag>:<printed value>" or "fail:<runtime error code>"
#   NUMBERS       format_number (JavaScript Number#toString)
#   RNG           the LCG's first five states and values for three seeds
#   PICKS         eight picks in each mode over passing [T, F, T, T], seed 42,
#                 with the generator state after them
#   DICE / PERM   2d6+1 and a Fisher–Yates permutation of 5, seed 5
#   TEXTS         plural (exact, category, other, float 1.0), select (enum,
#                 string "other"), a failed placeholder, # outside a plural
# =============================================================================
extends RefCounted

const V = preload("res://addons/bdf/bdf_value.gd")
const Eval = preload("res://addons/bdf/bdf_eval.gd")
const Rng = preload("res://addons/bdf/bdf_rng.gd")
const Pick = preload("res://addons/bdf/bdf_pick.gd")
const Check = preload("res://addons/bdf/bdf_check.gd")
const Render = preload("res://addons/bdf/bdf_render.gd")
const Entities = preload("res://addons/bdf/bdf_entities.gd")

const EXPRESSIONS: Array = [
	["int add", "{\"k\":\"add\",\"type\":\"int\",\"a\":{\"k\":\"int\",\"v\":2},\"b\":{\"k\":\"int\",\"v\":3}}", "int:5"],
	["int div trunc neg", "{\"k\":\"div\",\"type\":\"int\",\"a\":{\"k\":\"int\",\"v\":-7},\"b\":{\"k\":\"int\",\"v\":2}}", "int:-3"],
	["int mod neg", "{\"k\":\"mod\",\"type\":\"int\",\"a\":{\"k\":\"int\",\"v\":-7},\"b\":{\"k\":\"int\",\"v\":2}}", "int:-1"],
	["int mod pos/neg", "{\"k\":\"mod\",\"type\":\"int\",\"a\":{\"k\":\"int\",\"v\":7},\"b\":{\"k\":\"int\",\"v\":-2}}", "int:1"],
	["float div of ints", "{\"k\":\"div\",\"type\":\"float\",\"a\":{\"k\":\"int\",\"v\":7},\"b\":{\"k\":\"int\",\"v\":2}}", "float:3.5"],
	["float var div", "{\"k\":\"div\",\"type\":\"float\",\"a\":{\"k\":\"var\",\"name\":\"f\"},\"b\":{\"k\":\"int\",\"v\":2}}", "float:1.5"],
	["float mod", "{\"k\":\"mod\",\"type\":\"float\",\"a\":{\"k\":\"float\",\"v\":-7.5},\"b\":{\"k\":\"float\",\"v\":2}}", "float:-1.5"],
	["int div by zero", "{\"k\":\"div\",\"type\":\"int\",\"a\":{\"k\":\"int\",\"v\":1},\"b\":{\"k\":\"int\",\"v\":0}}", "fail:eval.division_by_zero"],
	["float mod by zero", "{\"k\":\"mod\",\"type\":\"float\",\"a\":{\"k\":\"float\",\"v\":1},\"b\":{\"k\":\"float\",\"v\":0}}", "fail:eval.division_by_zero"],
	["eq int float", "{\"k\":\"eq\",\"a\":{\"k\":\"int\",\"v\":3},\"b\":{\"k\":\"float\",\"v\":3}}", "bool:true"],
	["ne enum", "{\"k\":\"ne\",\"a\":{\"k\":\"enum\",\"enum\":\"Rep\",\"member\":\"low\",\"index\":0},\"b\":{\"k\":\"enum\",\"enum\":\"Rep\",\"member\":\"high\",\"index\":2}}", "bool:true"],
	["lt enum", "{\"k\":\"lt\",\"type\":\"enum\",\"a\":{\"k\":\"enum\",\"enum\":\"Rep\",\"member\":\"low\",\"index\":0},\"b\":{\"k\":\"enum\",\"enum\":\"Rep\",\"member\":\"mid\",\"index\":1}}", "bool:true"],
	["ge number mixed", "{\"k\":\"ge\",\"type\":\"number\",\"a\":{\"k\":\"float\",\"v\":2.5},\"b\":{\"k\":\"int\",\"v\":3}}", "bool:false"],
	["and short-circuit", "{\"k\":\"and\",\"a\":{\"k\":\"bool\",\"v\":false},\"b\":{\"k\":\"gt\",\"type\":\"number\",\"a\":{\"k\":\"div\",\"type\":\"int\",\"a\":{\"k\":\"int\",\"v\":1},\"b\":{\"k\":\"int\",\"v\":0}},\"b\":{\"k\":\"int\",\"v\":0}}}", "bool:false"],
	["or short-circuit", "{\"k\":\"or\",\"a\":{\"k\":\"bool\",\"v\":true},\"b\":{\"k\":\"var\",\"name\":\"nope\"}}", "bool:true"],
	["cond untaken branch", "{\"k\":\"cond\",\"test\":{\"k\":\"bool\",\"v\":true},\"then\":{\"k\":\"str\",\"v\":\"yes\"},\"else\":{\"k\":\"div\",\"type\":\"int\",\"a\":{\"k\":\"int\",\"v\":1},\"b\":{\"k\":\"int\",\"v\":0}}}", "string:yes"],
	["cond mixed / 2", "{\"k\":\"div\",\"type\":\"float\",\"a\":{\"k\":\"cond\",\"test\":{\"k\":\"bool\",\"v\":true},\"then\":{\"k\":\"int\",\"v\":1},\"else\":{\"k\":\"float\",\"v\":2.5}},\"b\":{\"k\":\"int\",\"v\":2}}", "float:0.5"],
	["concat", "{\"k\":\"concat\",\"a\":{\"k\":\"str\",\"v\":\"ab\"},\"b\":{\"k\":\"str\",\"v\":\"!\"}}", "string:ab!"],
	["neg int", "{\"k\":\"neg\",\"type\":\"int\",\"a\":{\"k\":\"var\",\"name\":\"i\"}}", "int:-7"],
	["neg float zero", "{\"k\":\"neg\",\"type\":\"float\",\"a\":{\"k\":\"float\",\"v\":0}}", "float:0"],
	["not on int", "{\"k\":\"not\",\"a\":{\"k\":\"int\",\"v\":1}}", "fail:eval.type"],
	["int mul big", "{\"k\":\"mul\",\"type\":\"int\",\"a\":{\"k\":\"int\",\"v\":123456},\"b\":{\"k\":\"int\",\"v\":1000}}", "int:123456000"],
	["random_int bad range", "{\"k\":\"random_int\",\"min\":{\"k\":\"int\",\"v\":3},\"max\":{\"k\":\"int\",\"v\":1}}", "fail:eval.bad_range"],
	["random_int seed1", "{\"k\":\"random_int\",\"min\":{\"k\":\"int\",\"v\":1},\"max\":{\"k\":\"int\",\"v\":6}}", "int:2"],
	["random seed1 (after one draw)", "{\"k\":\"random\"}", "float:0.3692706737201661"],
	["unknown var", "{\"k\":\"var\",\"name\":\"nope\"}", "fail:eval.unresolved"],
	["unknown node", "{\"k\":\"bogus\"}", "fail:eval.unresolved"],
]

const NUMBERS: Array = [
	[20, "20"], [2.5, "2.5"], [2.0, "2"], [-0.0, "0"], [0.30000000000000004, "0.30000000000000004"],
	[1e21, "1e+21"], [1.5e-7, "1.5e-7"], [123456.789, "123456.789"], [0.3333333333333333, "0.3333333333333333"],
	[-7.25, "-7.25"], [0.000001, "0.000001"], [5e-7, "5e-7"], [1e20, "100000000000000000000"],
	[4294967295, "4294967295"], [0.000025, "0.000025"], [-1e-7, "-1e-7"],
	[1.7976931348623157e308, "1.7976931348623157e+308"],
]

const RNG: Array = [
	[1, [1015568748, 1586005467, 2165703038, 3027450565, 217083232], ["0.23645552527159452", "0.3692706737201661", "0.5042420323006809", "0.7048832636792213", "0.05054362863302231"]],
	[7, [1025555898, 3923423697, 2630631676, 3981355051, 211918734], ["0.23878083983436227", "0.9134932646993548", "0.6124916663393378", "0.9269814591389149", "0.049341175239533186"]],
	[4294967295, [1012239698, 806866057, 579071060, 2709482403, 3082116262], ["0.2356804204173386", "0.18786314339376986", "0.13482548762112856", "0.6308505318593234", "0.7176111130975187"]],
]

## mode, weights, the eight indexes, the generator state after, the final pick state
const PICKS: Array = [
	["first", null, [0, 0, 0, 0, 0, 0, 0, 0], 42, null],
	["random", null, [0, 0, 2, 0, 2, 0, 2, 0], 508781842, null],
	["random", [1, 0, 3, 2], [2, 0, 2, 2, 2, 0, 2, 0], 508781842, null],
	["sequence", null, [0, 2, 3, 3, 3, 3, 3, 3], 42, {"cursor": 4}],
	["cycle", null, [0, 2, 3, 0, 2, 3, 0, 2], 42, {"cursor": 3}],
	["shuffle", null, [2, 3, 0, 2, 3, 0, 2, 3], 3753001289, {"cursor": 2, "order": [2, 3, 0, 1]}],
]

## name, compiled text, rendered, runtime errors reported
const TEXTS: Array = [
	["plural 0", "{\"parts\":[{\"k\":\"lit\",\"v\":\"You have \"},{\"k\":\"plural\",\"e\":{\"k\":\"int\",\"v\":0},\"cases\":{\"=0\":[{\"k\":\"lit\",\"v\":\"no coins\"}],\"one\":[{\"k\":\"hash\"},{\"k\":\"lit\",\"v\":\" coin\"}],\"other\":[{\"k\":\"hash\"},{\"k\":\"lit\",\"v\":\" coins\"}]}},{\"k\":\"lit\",\"v\":\".\"}]}", "You have no coins.", []],
	["plural 1", "{\"parts\":[{\"k\":\"lit\",\"v\":\"You have \"},{\"k\":\"plural\",\"e\":{\"k\":\"int\",\"v\":1},\"cases\":{\"=0\":[{\"k\":\"lit\",\"v\":\"no coins\"}],\"one\":[{\"k\":\"hash\"},{\"k\":\"lit\",\"v\":\" coin\"}],\"other\":[{\"k\":\"hash\"},{\"k\":\"lit\",\"v\":\" coins\"}]}},{\"k\":\"lit\",\"v\":\".\"}]}", "You have 1 coin.", []],
	["plural 2", "{\"parts\":[{\"k\":\"lit\",\"v\":\"You have \"},{\"k\":\"plural\",\"e\":{\"k\":\"int\",\"v\":2},\"cases\":{\"=0\":[{\"k\":\"lit\",\"v\":\"no coins\"}],\"one\":[{\"k\":\"hash\"},{\"k\":\"lit\",\"v\":\" coin\"}],\"other\":[{\"k\":\"hash\"},{\"k\":\"lit\",\"v\":\" coins\"}]}},{\"k\":\"lit\",\"v\":\".\"}]}", "You have 2 coins.", []],
	["plural 1.0 float", "{\"parts\":[{\"k\":\"lit\",\"v\":\"You have \"},{\"k\":\"plural\",\"e\":{\"k\":\"float\",\"v\":1},\"cases\":{\"=0\":[{\"k\":\"lit\",\"v\":\"no coins\"}],\"one\":[{\"k\":\"hash\"},{\"k\":\"lit\",\"v\":\" coin\"}],\"other\":[{\"k\":\"hash\"},{\"k\":\"lit\",\"v\":\" coins\"}]}},{\"k\":\"lit\",\"v\":\".\"}]}", "You have 1 coin.", []],
	["plural 2.5", "{\"parts\":[{\"k\":\"lit\",\"v\":\"You have \"},{\"k\":\"plural\",\"e\":{\"k\":\"float\",\"v\":2.5},\"cases\":{\"=0\":[{\"k\":\"lit\",\"v\":\"no coins\"}],\"one\":[{\"k\":\"hash\"},{\"k\":\"lit\",\"v\":\" coin\"}],\"other\":[{\"k\":\"hash\"},{\"k\":\"lit\",\"v\":\" coins\"}]}},{\"k\":\"lit\",\"v\":\".\"}]}", "You have 2.5 coins.", []],
	["select friend", "{\"parts\":[{\"k\":\"select\",\"e\":{\"k\":\"enum\",\"enum\":\"Rep\",\"member\":\"friend\",\"index\":3},\"cases\":{\"friend\":[{\"k\":\"lit\",\"v\":\"Welcome back, friend.\"}],\"other\":[{\"k\":\"lit\",\"v\":\"Hm. \"},{\"k\":\"value\",\"e\":{\"k\":\"enum\",\"enum\":\"Rep\",\"member\":\"friend\",\"index\":3}}]}}]}", "Welcome back, friend.", []],
	["select wary", "{\"parts\":[{\"k\":\"select\",\"e\":{\"k\":\"enum\",\"enum\":\"Rep\",\"member\":\"wary\",\"index\":1},\"cases\":{\"friend\":[{\"k\":\"lit\",\"v\":\"Welcome back, friend.\"}],\"other\":[{\"k\":\"lit\",\"v\":\"Hm. \"},{\"k\":\"value\",\"e\":{\"k\":\"enum\",\"enum\":\"Rep\",\"member\":\"wary\",\"index\":1}}]}}]}", "Hm. wary", []],
	["select string other", "{\"parts\":[{\"k\":\"select\",\"e\":{\"k\":\"str\",\"v\":\"other\"},\"cases\":{\"friend\":[{\"k\":\"lit\",\"v\":\"Welcome back, friend.\"}],\"other\":[{\"k\":\"lit\",\"v\":\"Hm. \"},{\"k\":\"value\",\"e\":{\"k\":\"str\",\"v\":\"other\"}}]}}]}", "Hm. other", []],
	["failed placeholder", "{\"parts\":[{\"k\":\"lit\",\"v\":\"[\"},{\"k\":\"value\",\"e\":{\"k\":\"div\",\"type\":\"int\",\"a\":{\"k\":\"int\",\"v\":1},\"b\":{\"k\":\"int\",\"v\":0}}},{\"k\":\"lit\",\"v\":\"]\"}]}", "[]", ["eval.division_by_zero"]],
	["hash outside plural", "{\"parts\":[{\"k\":\"hash\"},{\"k\":\"lit\",\"v\":\"!\"}]}", "#!", []],
	["nested plural in select", "{\"parts\":[{\"k\":\"select\",\"e\":{\"k\":\"str\",\"v\":\"x\"},\"cases\":{\"other\":[{\"k\":\"plural\",\"e\":{\"k\":\"int\",\"v\":3},\"cases\":{\"other\":[{\"k\":\"hash\"},{\"k\":\"lit\",\"v\":\" rats\"}]}}]}}]}", "3 rats", []],
]

var passed: int = 0
var failures: Array = []


class UnitEnv:
	extends "res://addons/bdf/bdf_eval.gd".EvalEnv
	var rng: RefCounted

	func _init(p_rng: RefCounted) -> void:
		rng = p_rng

	func variable(var_name: String, _game: bool) -> Variant:
		if var_name == "i":
			return {"t": "int", "v": 7}
		if var_name == "f":
			return {"t": "float", "v": 3.0}
		return fail("eval.unresolved", "x")

	func random() -> Variant:
		return rng.next()

	func enum_index(_enum_name: String, member: String) -> int:
		return ["low", "mid", "high"].find(member)


static func run(program: RefCounted) -> Dictionary:
	var u: RefCounted = new()
	u._run(program)
	return {"passed": u.passed, "failed": u.failures.size(), "failures": u.failures}


func _check(label: String, ok: bool, detail: String) -> void:
	if ok:
		passed += 1
	else:
		failures.append("%s: %s" % [label, detail])


func _run(program: RefCounted) -> void:
	# expressions, one generator for the whole list (draw accounting)
	var rng: RefCounted = Rng.new(1)
	for item in EXPRESSIONS:
		var env: RefCounted = UnitEnv.new(rng)
		var v: Variant = Eval.evaluate(JSON.parse_string(item[1]), env)
		var got: String = ("fail:" + env.fail_code) if env.failed else "%s:%s" % [v["t"], V.format_value(v)]
		_check("expression " + item[0], got == item[2], "expected %s, got %s" % [item[2], got])
	# numbers
	for item in NUMBERS:
		var got: String = V.format_number(item[0])
		_check("format_number(%s)" % str(item[0]), got == item[1], "expected %s, got %s" % [item[1], got])
	# int vs float literals stay apart even though JSON gives both as floats
	var lit: Variant = Eval.evaluate(JSON.parse_string("{\"k\":\"int\",\"v\":5}"), UnitEnv.new(Rng.new(1)))
	_check("int literal from JSON", lit["t"] == "int" and typeof(lit["v"]) == TYPE_INT, str(lit))
	lit = Eval.evaluate(JSON.parse_string("{\"k\":\"float\",\"v\":5}"), UnitEnv.new(Rng.new(1)))
	_check("float literal 5 from JSON", lit["t"] == "float" and V.format_value(lit) == "5", str(lit))
	# the generator
	for item in RNG:
		var g: RefCounted = Rng.new(item[0])
		var states: Array = []
		var values: Array = []
		for i in 5:
			values.append(g.next())
			states.append(g.state)
		_check("rng seed %d states" % item[0], states == item[1], "expected %s, got %s" % [str(item[1]), str(states)])
		# values compared as printed (shortest round trip): GDScript float literals with 17
		# significant digits do not always parse to the nearest double, so none are used here
		var printed: Array = []
		for x in values:
			printed.append(V.format_number(x))
		_check("rng seed %d values" % item[0], printed == item[2], "expected %s, got %s" % [str(item[2]), str(printed)])
	# pick modes
	var passing: Array = [true, false, true, true]
	for item in PICKS:
		var g: RefCounted = Rng.new(42)
		var state: Variant = null
		var idx: Array = []
		for i in 8:
			var r: Dictionary = Pick.pick_index(item[0], passing, item[1], state, g)
			idx.append(r["index"])
			if r.has("state"):
				state = r["state"]
		var label: String = "pick %s%s" % [item[0], " weighted" if item[1] != null else ""]
		_check(label + " order", idx == item[2], "expected %s, got %s" % [str(item[2]), str(idx)])
		_check(label + " draws", g.state == item[3], "generator state %d, expected %d" % [g.state, item[3]])
		_check(label + " state", str(state) == str(item[4]), "pick state %s, expected %s" % [str(state), str(item[4])])
	# dice and permutation
	var g5: RefCounted = Rng.new(5)
	var rolled: Variant = Check.roll_dice({"roll": "2d6+1", "outcomes": ["a", "b"]}, g5)
	_check("2d6+1 seed 5", rolled["roll"] == 8 and rolled["dice"] == [2, 5] and g5.state == 3144284287, str(rolled) + " state %d" % g5.state)
	var g5b: RefCounted = Rng.new(5)
	var perm: Array = g5b.permutation(5)
	_check("permutation(5) seed 5", perm == [3, 4, 0, 2, 1] and g5b.state == 3663386889, str(perm) + " state %d" % g5b.state)
	# text rendering
	var entities: RefCounted = Entities.new({}, "")
	for item in TEXTS:
		var errs: Array = []
		var report: Callable = func(code: String, _message: String) -> void: errs.append(code)
		var got: String = Render.render_text(JSON.parse_string(item[1]), UnitEnv.new(Rng.new(1)), report,
			func(n: Variant) -> String: return Render.english_plural(n), program, entities)
		_check("render " + item[0], got == item[2] and errs == item[3], "expected %s %s, got %s %s" % [item[2], str(item[3]), got, str(errs)])
