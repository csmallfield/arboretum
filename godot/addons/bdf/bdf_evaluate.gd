# =============================================================================
# bdf_evaluate.gd — evaluate(rule, args): a rule for the host (spec §9.3,
# §10.12). Mirrors src/bdf4/evaluate.ts.
#
# Works with or without a dialogue running or parked and changes no
# dialogue state (a rule that calls random() draws from the generator).
# `args` bind the rule's params BY NAME, checked against their types as JSON
# scalars (refs must name an entity, registered ones included): an unknown
# rule, or a missing, unknown or ill-typed argument refuses the call
# (rule.refused). A failure while evaluating is reported like any expression
# failure and returned as the error. Inside expressions a rule is called with
# positional args (bdf_env.gd call_rule).
#
# Returns {"ok": true, "value": JSON scalar} or {"ok": false, "error": {code, message, uid?}}.
# =============================================================================
class_name BdfEvaluate
extends RefCounted

const V = preload("bdf_value.gd")
const Eval = preload("bdf_eval.gd")
const Env = preload("bdf_env.gd")


static func evaluate(rt: RefCounted, rule: String, args: Dictionary = {}) -> Dictionary:
	var decl: Variant = rt.program.schema_rules.get(rule, null)
	if decl == null:
		rt.error("rule.refused", "no rule \"%s\"" % rule)
		return _failed(rt)
	var params: Array = decl.get("params", [])     # [{name, type}], in declaration order
	for arg_name in V.sorted_keys(args):
		if V.arg_type(params, arg_name) == null:
			rt.error("rule.refused", "rule %s has no param \"%s\"" % [rule, arg_name])
			return _failed(rt)
	var values: Array = []
	for param in params:
		var p: String = param["name"]
		var v: Variant = V.from_json(rt.program.type(param["type"]), args[p], rt.program, rt.entities) if args.has(p) else null
		if v == null:
			rt.error("rule.refused", "rule %s needs a %s for \"%s\", got %s" % [rule, param["type"], p, JSON.stringify(args.get(p, null))])
			return _failed(rt)
		values.append(v)
	var sink: RefCounted = Eval.EvalEnv.new()
	var out: Variant = Env.call_rule(rt, rule, values, sink)
	if sink.failed:
		rt.error(sink.fail_code, sink.fail_message)
		return _failed(rt)
	return {"ok": true, "value": V.to_json(out)}


static func _failed(rt: RefCounted) -> Dictionary:
	return {"ok": false, "error": rt.errors[rt.errors.size() - 1]}
