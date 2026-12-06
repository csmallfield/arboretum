# =============================================================================
# tests/unit_checks.gd — direct checks of the runtime's building blocks, run
# ahead of the conformance cases by run_conformance.gd so a failure
# localises quickly.
#
# Every expected value here was computed by the TypeScript reference
# (src/bdf4: eval.ts, value.ts formatFloat, rng.ts, pick.ts, check.ts,
# render.ts) with the same inputs, not written by hand:
#
#   EXPRESSIONS   compiled nodes evaluated in a tiny environment (i = int 7,
#                 f = float 3, Rep = low < mid < high, one generator seeded 1
#                 shared by the whole list, so draw accounting is checked too);
#                 "<tag>:<printed value>" or "fail:<runtime error code>"
#   INT_RANGE     the value range: int results beyond ±(2^53 − 1) and non-finite
#                 float results fail (eval.out_of_range), boundaries pass
#   NUMBERS       the canonical float printer (format_float, spec §10.6): the
#                 shared vectors of src/bdf4/__tests__/eval.test.ts, each double
#                 given by its IEEE-754 bit pattern (GDScript float literals are
#                 not always correctly rounded); null = refused. INTS: format_int
#   RNG           the LCG's first five states for three seeds (value = state / 2^32)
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
const RuntimeScript = preload("res://addons/bdf/bdf_runtime.gd")
const MockHostScript = preload("res://addons/bdf/bdf_mock_host.gd")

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
	["random seed1 (after one draw)", "{\"k\":\"random\"}", "float:0.3693"],
	["unknown var", "{\"k\":\"var\",\"name\":\"nope\"}", "fail:eval.unresolved"],
	["unknown node", "{\"k\":\"bogus\"}", "fail:eval.unresolved"],
]

## the value range (spec §10.6): the shared vectors of src/bdf4/__tests__/eval.test.ts
## (RANGE_VECTORS), evaluated with random() = 0.5
const INT_RANGE: Array = [
	["int max literal", "{\"k\":\"int\",\"v\":9007199254740991}", "int:9007199254740991"],
	["int max + 0", "{\"k\":\"add\",\"type\":\"int\",\"a\":{\"k\":\"int\",\"v\":9007199254740991},\"b\":{\"k\":\"int\",\"v\":0}}", "int:9007199254740991"],
	["int max + 1", "{\"k\":\"add\",\"type\":\"int\",\"a\":{\"k\":\"int\",\"v\":9007199254740991},\"b\":{\"k\":\"int\",\"v\":1}}", "fail:eval.out_of_range"],
	["int -max - 1", "{\"k\":\"sub\",\"type\":\"int\",\"a\":{\"k\":\"int\",\"v\":-9007199254740991},\"b\":{\"k\":\"int\",\"v\":1}}", "fail:eval.out_of_range"],
	["int -max - 0", "{\"k\":\"sub\",\"type\":\"int\",\"a\":{\"k\":\"int\",\"v\":-9007199254740991},\"b\":{\"k\":\"int\",\"v\":0}}", "int:-9007199254740991"],
	["int 2^52 * 2", "{\"k\":\"mul\",\"type\":\"int\",\"a\":{\"k\":\"int\",\"v\":4503599627370496},\"b\":{\"k\":\"int\",\"v\":2}}", "fail:eval.out_of_range"],
	["int (2^52 - 1) * 2", "{\"k\":\"mul\",\"type\":\"int\",\"a\":{\"k\":\"int\",\"v\":4503599627370495},\"b\":{\"k\":\"int\",\"v\":2}}", "int:9007199254740990"],
	["int 94906265 * 94906265", "{\"k\":\"mul\",\"type\":\"int\",\"a\":{\"k\":\"int\",\"v\":94906265},\"b\":{\"k\":\"int\",\"v\":94906265}}", "int:9007199136250225"],
	["int 94906266 * 94906266", "{\"k\":\"mul\",\"type\":\"int\",\"a\":{\"k\":\"int\",\"v\":94906266},\"b\":{\"k\":\"int\",\"v\":94906266}}", "fail:eval.out_of_range"],
	["int max * max", "{\"k\":\"mul\",\"type\":\"int\",\"a\":{\"k\":\"int\",\"v\":9007199254740991},\"b\":{\"k\":\"int\",\"v\":9007199254740991}}", "fail:eval.out_of_range"],
	["int -max / -1", "{\"k\":\"div\",\"type\":\"int\",\"a\":{\"k\":\"int\",\"v\":-9007199254740991},\"b\":{\"k\":\"int\",\"v\":-1}}", "int:9007199254740991"],
	["int max / 2", "{\"k\":\"div\",\"type\":\"int\",\"a\":{\"k\":\"int\",\"v\":9007199254740991},\"b\":{\"k\":\"int\",\"v\":2}}", "int:4503599627370495"],
	["int -max % 10", "{\"k\":\"mod\",\"type\":\"int\",\"a\":{\"k\":\"int\",\"v\":-9007199254740991},\"b\":{\"k\":\"int\",\"v\":10}}", "int:-1"],
	["neg int -max", "{\"k\":\"neg\",\"type\":\"int\",\"a\":{\"k\":\"int\",\"v\":-9007199254740991}}", "int:9007199254740991"],
	["int literal 2^53", "{\"k\":\"int\",\"v\":9007199254740992}", "fail:eval.out_of_range"],
	["float 1e308 * 10", "{\"k\":\"mul\",\"type\":\"float\",\"a\":{\"k\":\"float\",\"v\":1e+308},\"b\":{\"k\":\"int\",\"v\":10}}", "fail:eval.out_of_range"],
	["float -1e308 - 1e308", "{\"k\":\"sub\",\"type\":\"float\",\"a\":{\"k\":\"float\",\"v\":-1e+308},\"b\":{\"k\":\"float\",\"v\":1e+308}}", "fail:eval.out_of_range"],
	["float 1e308 * 1", "{\"k\":\"mul\",\"type\":\"float\",\"a\":{\"k\":\"float\",\"v\":1e+308},\"b\":{\"k\":\"int\",\"v\":1}}", "float:?"],
	["float max int + 1.0", "{\"k\":\"add\",\"type\":\"float\",\"a\":{\"k\":\"int\",\"v\":9007199254740991},\"b\":{\"k\":\"float\",\"v\":1}}", "float:?"],
	["random_int full range", "{\"k\":\"random_int\",\"min\":{\"k\":\"int\",\"v\":-9007199254740991},\"max\":{\"k\":\"int\",\"v\":9007199254740991}}", "fail:eval.out_of_range"],
	["random_int span 2^53 - 1", "{\"k\":\"random_int\",\"min\":{\"k\":\"int\",\"v\":0},\"max\":{\"k\":\"int\",\"v\":9007199254740990}}", "int:4503599627370495"],
]

const NUMBERS: Array = [
	["0", 0, "0"],
	["-0", -9223372036854775807 - 1, "0"],
	["20", 4626322717216342016, "20"],
	["2.5", 4612811918334230528, "2.5"],
	["-7.25", -4603523244102778880, "-7.25"],
	["0.1 + 0.2", 4599075939470750516, "0.3"],
	["1 / 3", 4599676419421066581, "0.3333"],
	["2 / 3", 4604180019048437077, "0.6667"],
	["0.00005", 4542503522391573293, "0.0001"],
	["0.00004999", 4542502046652047396, "0"],
	["-0.00004", -4682344253989099279, "0"],
	["-0.00005", -4680868514463202515, "-0.0001"],
	["1e-7", 4502148214488346440, "0"],
	["123456.789", 4683220299150161609, "123456.789"],
	["1.23456789", 4608238818662014491, "1.2346"],
	["0.99995", 4607181968440054671, "1"],
	["9.99999", 4621819111959471986, "10"],
	["2.675", 4613205983301625446, "2.675"],
	["1.00005", 4607182643979998777, "1.0001"],
	["0.3692706737201661", 4600323808992165888, "0.3693"],
	["4294967295.5", 4751297606874824704, "4294967295.5"],
	["1e11", 4771362005757984768, "100000000000"],
	["900719925474.0991", 4785697902269580076, "900719925474.0992"],
	["-900719925474.099", -4437674134585195733, "-900719925474.099"],
	["2^53 / 10000", 4785697902269580077, null],
	["-(2^53 / 10000)", -4437674134585195731, null],
	["1e12", 4786511204640096256, null],
	["1.7976931348623157e308", 9218868437227405311, null],
	["NaN", 9221120237041090560, null],
	["Infinity", 9218868437227405312, null],
	["-Infinity", -4503599627370496, null],
]

## ints print as plain decimal integers
const INTS: Array = [[0, "0"], [-7, "-7"], [20, "20"], [4294967296, "4294967296"], [9007199254740991, "9007199254740991"], [-9007199254740991, "-9007199254740991"]]

const RNG: Array = [
	[1, [1015568748, 1586005467, 2165703038, 3027450565, 217083232]],
	[7, [1025555898, 3923423697, 2630631676, 3981355051, 211918734]],
	[4294967295, [1012239698, 806866057, 579071060, 2709482403, 3082116262]],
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
	["unprintable float placeholder", "{\"parts\":[{\"k\":\"lit\",\"v\":\"[\"},{\"k\":\"value\",\"e\":{\"k\":\"float\",\"v\":1000000000000}},{\"k\":\"lit\",\"v\":\"]\"}]}", "[]", ["eval.out_of_range"]],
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


class HalfEnv:
	extends UnitEnv

	func _init(p_rng: RefCounted) -> void:
		super(p_rng)

	func random() -> Variant:
		return 0.5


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
	# the value range
	for item in INT_RANGE:
		var env: RefCounted = HalfEnv.new(rng)
		var v: Variant = Eval.evaluate(JSON.parse_string(item[1]), env)
		var printed: Variant = V.format_value(v) if v != null else null
		var got: String = ("fail:" + env.fail_code) if env.failed else "%s:%s" % [v["t"], printed if printed != null else "?"]
		_check("range " + item[0], got == item[2], "expected %s, got %s" % [item[2], got])
	# the canonical printer
	var bytes: PackedByteArray = PackedByteArray()
	bytes.resize(8)
	for item in NUMBERS:
		bytes.encode_s64(0, item[1])
		var got: Variant = V.format_float(bytes.decode_double(0))
		_check("format_float(%s)" % item[0], got == item[2], "expected %s, got %s" % [str(item[2]), str(got)])
	for item in INTS:
		_check("format_int(%d)" % item[0], V.format_int(item[0]) == item[1], "got " + V.format_int(item[0]))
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
		var exact: bool = true
		for i in 5:
			exact = exact and values[i] == float(states[i]) / 4294967296.0
		_check("rng seed %d values" % item[0], exact, "values are not state / 2^32: %s" % str(values))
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
	# locales: a translated line in German, an untranslated one falls back to the source; set_locale switches
	var host: RefCounted = MockHostScript.new(program)
	var rt: RefCounted = RuntimeScript.new(program, host, {"seed": 1, "locale": "de"})
	host.entities = rt.entities
	var step: Dictionary = rt.start("inn/marta_greeting", {"partner": "marta"})
	_check("locale de: translated line", step.get("text", "") == "Dir läuft der Regen ja in Strömen herunter. Setz dich, bevor du mir den Boden flutest.", str(step.get("text")))
	step = rt.advance()
	var texts: Array = []
	for o in step.get("options", []):
		texts.append(o["text"])
	_check("locale de: untranslated option falls back to the source", texts.has("Heard anything about a lost ledger?") and texts.has("Schenk mir ein Bier ein."), str(texts))
	var host2: RefCounted = MockHostScript.new(program)
	var rt2: RefCounted = RuntimeScript.new(program, host2, {"seed": 1, "locale": "de"})
	host2.entities = rt2.entities
	rt2.set_locale("en")
	var again: Dictionary = rt2.start("inn/marta_greeting", {"partner": "marta"})
	_check("set_locale(en): source text", again.get("text", "") == "Rain's coming off you in sheets. Sit before you flood my floor.", str(again.get("text")))
