# =============================================================================
# bdf_check.gd — check models and a Check node's proposal (spec §5.6, §6.5,
# §10.1). Mirrors src/bdf4/check.ts.
#
# A model is resolved by:
#   1. rolling, if it has `roll` (NdM or NdM±K): N dice, each one draw
#      (rng.die(M)), in order; roll = their sum + K;
#   2. trying `auto` in the model's outcome order: the first whose condition
#      is true is the outcome (a failed condition is false);
#   3. else `compare`: true takes `pass` (default: the first outcome), false
#      or failed takes `fail` (default: the last outcome).
#
# resolve_check() is a Check node's work: input, then difficulty, then the
# outcome — remembered (`retry`), the host's resolve_check, or rolled and
# computed. checkDone (bdf_steps.gd) remembers the outcome taken, with the
# input and difficulty as printed text.
#
# retry: after_change compares those values through the value printer
# (§10.6): unchanged means "prints identically", so a float that comes back
# from a save's JSON round trip an ulp away is still unchanged. Input and
# difficulty are floats in the model, so they print as floats; a value the
# printer refuses prints as "?", which never counts as unchanged.
# =============================================================================
class_name BdfCheck
extends RefCounted

const V = preload("bdf_value.gd")
const Eval = preload("bdf_eval.gd")
const Env = preload("bdf_env.gd")

## A check's input or difficulty as remembered and compared: the float printer's text, or "?".
static func value_text(x: float) -> String:
	var t: Variant = V.format_float(x)
	return "?" if t == null else String(t)


## Whether a remembered value (value_text) still describes x: printed identically, and printable.
static func unchanged(remembered: Variant, x: float) -> bool:
	return typeof(remembered) == TYPE_STRING and remembered != "?" and remembered == value_text(x)


## {count, sides, modifier} or null: dice notation ^([1-9]\d*)d([1-9]\d*)([+-]\d+)?$.
static func parse_dice(s: String) -> Variant:
	var d: int = s.find("d")
	if d <= 0:
		return null
	var count_text: String = s.substr(0, d)
	var rest: String = s.substr(d + 1)
	var sign_at: int = maxi(rest.find("+"), rest.find("-"))
	var sides_text: String = rest if sign_at < 0 else rest.substr(0, sign_at)
	var mod_text: String = "" if sign_at < 0 else rest.substr(sign_at + 1)
	if not _positive(count_text) or not _positive(sides_text) or (sign_at >= 0 and not _digits(mod_text)):
		return null
	var modifier: int = 0
	if sign_at >= 0:
		modifier = (-1 if rest[sign_at] == "-" else 1) * mod_text.to_int()
	return {"count": count_text.to_int(), "sides": sides_text.to_int(), "modifier": modifier}


static func _digits(t: String) -> bool:
	if t.is_empty():
		return false
	for ch in t:
		if ch < "0" or ch > "9":
			return false
	return true


static func _positive(t: String) -> bool:
	return _digits(t) and t[0] != "0"


static func pass_outcome(m: Dictionary) -> String:
	return m["pass"] if m.has("pass") else m["outcomes"][0]


static func fail_outcome(m: Dictionary) -> String:
	return m["fail"] if m.has("fail") else m["outcomes"][m["outcomes"].size() - 1]


## Roll the model's dice: {roll, dice}, or null when it has none.
static func roll_dice(m: Dictionary, rng: RefCounted) -> Variant:
	var d: Variant = parse_dice(m["roll"]) if m.has("roll") else null
	if d == null:
		return null
	var dice: Array = []
	var total: int = 0
	for i in d["count"]:
		var x: int = rng.die(d["sides"])
		dice.append(x)
		total += x
	return {"roll": total + d["modifier"], "dice": dice}


## The outcome steps 2 and 3 arrive at; `env` answers the locals roll, input and difficulty.
static func model_outcome(m: Dictionary, env: RefCounted, report: Callable) -> String:
	var auto: Dictionary = m.get("auto", {})
	for o in m["outcomes"]:
		if auto.has(o) and Eval.eval_gate(auto[o], env, report):
			return o
	return pass_outcome(m) if Eval.eval_gate(m["compare"], env, report) else fail_outcome(m)


## A Check node's proposal (§5.6, §10.1): {model, input, difficulty, roll?, dice?, outcome,
## remembered}. A failed input or difficulty proposes the fail outcome without rolling; a
## remembered result is proposed with `remembered`; else the host's, else the dice and the
## model. null when the model is not declared (a stale pack: the caller dead-ends).
static func resolve_check(rt: RefCounted, ctx: Dictionary, node: Dictionary) -> Variant:
	var model: Variant = rt.program.schema_check_models.get(node["model"], null)
	if model == null:
		return null
	var report: Callable = rt.reporter(node["uid"])
	var iv: Variant = Eval.eval_value(node["input"], Env.env(rt, ctx), report)
	var dv: Variant = Eval.eval_value(node["difficulty"], Env.env(rt, ctx), report)
	if iv == null or dv == null or not V.is_num(iv) or not V.is_num(dv):
		return {
			"model": node["model"],
			"input": iv["v"] if iv != null and V.is_num(iv) else 0,
			"difficulty": dv["v"] if dv != null and V.is_num(dv) else 0,
			"outcome": fail_outcome(model), "remembered": false,
		}
	var input: Variant = iv["v"]
	var difficulty: Variant = dv["v"]
	var rec_key: String = rt.key_in(ctx["conv"]["chunk"]["uid"], ctx["frame"].get("partner", null), node["uid"])
	var rec: Variant = rt.checks.get(rec_key, null)
	var retry: String = node.get("retry", "never")
	if rec != null and (model["outcomes"] as Array).has(rec["outcome"]) \
			and (retry == "never" or (retry == "after_change" and unchanged(rec["input"], float(input)) and unchanged(rec["difficulty"], float(difficulty)))):
		return {"model": node["model"], "input": input, "difficulty": difficulty, "outcome": rec["outcome"], "remembered": true}
	var hosted: Variant = rt.host.resolve_check({"node": node["uid"], "model": node["model"], "input": input, "difficulty": difficulty})
	if hosted != null:
		if (model["outcomes"] as Array).has(hosted):
			return {"model": node["model"], "input": input, "difficulty": difficulty, "outcome": hosted, "remembered": false}
		rt.error("check.bad_outcome", "the host resolved %s as \"%s\"" % [node["model"], hosted], node["uid"])
	var rolled: Variant = roll_dice(model, rt.rng)
	var locals: Dictionary = {"input": V.float_v(float(input)), "difficulty": V.float_v(float(difficulty))}
	if rolled != null:
		locals["roll"] = V.int_v(rolled["roll"])
	var local_ctx: Dictionary = ctx.duplicate()
	local_ctx["locals"] = locals
	var outcome: String = model_outcome(model, Env.env(rt, local_ctx), report)
	var out: Dictionary = {"model": node["model"], "input": input, "difficulty": difficulty}
	if rolled != null:
		out["roll"] = rolled["roll"]
		out["dice"] = rolled["dice"]
	out["outcome"] = outcome
	out["remembered"] = false
	return out
