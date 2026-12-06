# =============================================================================
# bdf_env.gd — where an expression's names get their values at run time
# (spec §10.3.1, §9.3, §10.5). Mirrors src/bdf4/env.ts.
#
# RtEnv is the EvalEnv (bdf_eval.gd) a frame — or a rule — evaluates in:
#
#   var / game / entity_var / entity_game   bdf_vars.gd, routed by the compiled kind
#   field                                   the entity's field, against its type
#   param                                   bound, else its default, else its type's zero
#   result                                  only in the node a Call continues to
#   local                                   a check model's roll / input / difficulty
#   call                                    the host's answer, checked against `returns`
#   rule                                    the rule's expression with its params bound, no
#                                           partner, no roles, nested at most max_depth
#   seen / count                            memory keys (bdf_core.gd memory_key)
#
# A context ("ctx") is {frame, conv?, locals?}: a frame (or a frame-like
# Dictionary {node, partner?, roles, params, result?}), its loaded
# conversation and, for check models, the locals. Failures go through
# fail() (bdf_eval.gd), so they fail the whole expression.
# =============================================================================
class_name BdfEnv
extends RefCounted

const V = preload("bdf_value.gd")
const Eval = preload("bdf_eval.gd")
const Render = preload("bdf_render.gd")


class RtEnv:
	extends "bdf_eval.gd".EvalEnv
	var rt: RefCounted
	var ctx: Dictionary

	func _init(p_rt: RefCounted, p_ctx: Dictionary) -> void:
		rt = p_rt
		ctx = p_ctx

	## The entity id an entity node names here: a role, partner, pc, a ref-typed param or an id.
	func entity(a: Dictionary) -> Variant:
		var frame: Dictionary = ctx["frame"]
		match a["k"]:
			"role":
				var roles: Dictionary = frame.get("roles", {})
				if not roles.has(a["name"]):
					return fail("state.unbound", "role \"%s\" is not bound" % a["name"])
				return roles[a["name"]]
			"partner":
				if not frame.has("partner"):
					return fail("state.unbound", "no partner was given")
				return frame["partner"]
			"pc":
				if rt.entities.player == "":
					return fail("state.unbound", "there is no player entity")
				return rt.entities.player
			"param":
				var v: Variant = param(a["name"])
				if failed:
					return null
				if v["t"] != "ref":
					return fail("eval.type", "param \"%s\" is not an entity" % a["name"])
				return v["v"]
			"entity":
				if not rt.entities.entries.has(a["id"]):
					return fail("state.unknown_entity", "no entity \"%s\"" % a["id"])
				return a["id"]
		return fail("eval.unresolved", "not an entity")

	func variable(var_name: String, game: bool) -> Variant:
		var vr: Variant = rt.vars.ref(var_name)
		if vr == null:
			return fail("eval.unresolved", "no variable \"%s\"" % var_name)
		return rt.vars.read(vr, game, self)

	func entity_variable(id: String, var_name: String, game: bool) -> Variant:
		var vr: Variant = rt.vars.entity_ref(id, var_name)
		if vr == null:
			return fail("eval.unresolved", "%s has no variable \"%s\"" % [id, var_name])
		return rt.vars.read(vr, game, self)

	func field(id: String, field_name: String) -> Variant:
		var entry: Variant = rt.entities.entries.get(id, null)
		var type_name: Variant = null
		if entry != null:
			type_name = rt.program.schema_types.get(entry.get("type", ""), {}).get("fields", {}).get(field_name, null)
		var v: Variant = null
		if type_name != null:
			v = V.from_json(rt.program.type(type_name), entry.get("fields", {}).get(field_name, null), rt.program, rt.entities)
		if v == null:
			return fail("eval.unresolved", "%s has no field \"%s\"" % [id, field_name])
		return v

	func param(param_name: String) -> Variant:
		var params: Dictionary = ctx["frame"].get("params", {})
		var v: Variant = params.get(param_name, null)
		if v == null and ctx.get("conv") != null:
			v = BdfEnv.param_default(rt, ctx["conv"]["chunk"], param_name)
		if v == null:
			return fail("state.unbound", "param \"%s\" has no value" % param_name)
		return v

	func result() -> Variant:
		var frame: Dictionary = ctx["frame"]
		if frame.has("result") and frame["result"]["node"] == frame["node"]:
			return V.str_v(frame["result"]["value"])
		return fail("state.unbound", "\"result\" is only readable in the node a Call continues to")

	func local(local_name: String) -> Variant:
		var locals: Dictionary = ctx.get("locals", {})
		if not locals.has(local_name):
			return fail("eval.unresolved", "\"%s\" is not available here" % local_name)
		return locals[local_name]

	func call_function(fn: String, args: Array) -> Variant:
		var decl: Variant = rt.program.schema_functions.get(fn, null)
		if decl == null:
			return fail("eval.unresolved", "no function \"%s\"" % fn)
		var raw: Array = []
		for a in args:
			raw.append(a["v"])
		var j: Variant = rt.host.call_function(fn, raw)
		var v: Variant = V.from_json(rt.program.type(decl["returns"]), j, rt.program, rt.entities) if j != null else null
		if v == null:
			return fail("host.bad_value", "%s() returned %s, not a %s" % [fn, JSON.stringify(j), decl["returns"]])
		return v

	func call_rule(rule_name: String, args: Array) -> Variant:
		return BdfEnv.call_rule(rt, rule_name, args, self)

	func random() -> Variant:
		return rt.rng.next()

	func count(uid: String, memory: String) -> int:
		return int(rt.seen.get(rt.memory_key(uid, memory, ctx["frame"].get("partner", null)), 0))

	func enum_index(enum_name: String, member: String) -> int:
		return rt.program.enum_index(enum_name, member)


static func env(rt: RefCounted, ctx: Dictionary) -> RtEnv:
	return RtEnv.new(rt, ctx)


## A rule (§9.3), evaluated in its own scope: its params bound to `args`, no partner, no roles.
## A failure inside fails `sink` (the caller's environment), so it fails the calling expression.
static func call_rule(rt: RefCounted, rule_name: String, args: Array, sink: RefCounted) -> Variant:
	var decl: Variant = rt.program.schema_rules.get(rule_name, null)
	if decl == null:
		return sink.fail("eval.unresolved", "no rule \"%s\"" % rule_name)
	var params: Array = decl.get("params", [])     # [{name, type}], in declaration order
	if params.size() != args.size():
		return sink.fail("eval.unresolved", "rule %s takes %d arguments, found %d" % [rule_name, params.size(), args.size()])
	var bound: Dictionary = {}
	for i in params.size():
		var p: Dictionary = params[i]
		var c: Variant = V.coerce(rt.program.type(p["type"]), args[i], rt.entities)
		if c == null:
			return sink.fail("eval.type", "argument \"%s\" of rule %s is not a %s" % [p["name"], rule_name, p["type"]])
		bound[p["name"]] = c
	if rt.rule_depth >= rt.max_depth:
		return sink.fail("flow.stack_overflow", "rules nest deeper than %d" % rt.max_depth)
	rt.rule_depth += 1
	var inner: RtEnv = RtEnv.new(rt, {"frame": {"node": "", "roles": {}, "params": bound}})
	var v: Variant = Eval.evaluate(decl["expr"], inner)
	rt.rule_depth -= 1
	if inner.failed:
		return sink.fail(inner.fail_code, inner.fail_message)
	var out: Variant = V.coerce(rt.program.type(decl["returns"]), v, rt.entities)
	if out == null:
		return sink.fail("eval.type", "rule %s did not evaluate to a %s" % [rule_name, decl["returns"]])
	return out


## The entity an entity node names, or null with the failure reported (a Line's speaker falls
## back to no speaker).
static func entity_or_null(rt: RefCounted, ctx: Dictionary, head: Dictionary, at: String) -> Variant:
	var e: RtEnv = RtEnv.new(rt, ctx)
	var id: Variant = e.entity(head)
	if e.failed:
		rt.error(e.fail_code, e.fail_message, at)
		return null
	return id


## A param's default (its declared default, else its type's zero value); null for a ref with none.
static func param_default(rt: RefCounted, chunk: Dictionary, param_name: String) -> Variant:
	var decl: Variant = chunk.get("params", {}).get(param_name, null)
	if decl == null:
		return null
	var ty: Dictionary = rt.program.type(decl["type"])
	if decl.has("default"):
		return V.from_json(ty, decl["default"], rt.program, rt.entities)
	return V.zero_value(ty, rt.program)


## A line's text in the runtime's locale, rendered now in `ctx` (a missing text is reported, "").
static func line_text(rt: RefCounted, ctx: Dictionary, line_uid: String) -> String:
	var t: Variant = rt.program.line_text(ctx["conv"], line_uid, rt.locale)
	if t == null:
		rt.error("flow.missing_node", "no text for line %s" % line_uid, line_uid)
		return ""
	return Render.render_text(t, RtEnv.new(rt, ctx), rt.reporter(line_uid), rt.plural, rt.program, rt.entities)
