# =============================================================================
# bdf_steps.gd — starting a dialogue, the steps it rests on, and the host's
# answers to them (spec §5.3, §7, §10.1). Mirrors src/bdf4/steps.ts.
#
#   start()         closes a running dialogue first (as abandoned — or refused over an
#                   `interrupt: never` one), checks the conversation may be started,
#                   resets run scope and runs the bottom frame;
#   present()       the step a resting frame shows: a line (text rendered now), the
#                   menu as offered, the awaited command, the check's proposal;
#   offer()/menu    a Choice's menu: rows in order, `once` options already picked hidden
#                   without evaluating their `when`, include rows gating the whole set,
#                   included options evaluated in the included conversation's scope
#                   (params at defaults, no roles, the includer's partner);
#   advance() choose() command_done() check_done()   the host's answers; a call that
#                   does not fit the step is refused (input.invalid) and the runtime
#                   stays on the same step.
# =============================================================================
class_name BdfSteps
extends RefCounted

const V = preload("bdf_value.gd")
const Eval = preload("bdf_eval.gd")
const Env = preload("bdf_env.gd")
const Core = preload("bdf_core.gd")
const Closing = preload("bdf_closing.gd")
const Machine = preload("bdf_machine.gd")
const Check = preload("bdf_check.gd")

const END: Dictionary = {"kind": "end"}


# ───────────────────────── start ─────────────────────────

## Start a conversation (address or uid) at top level. options: entry, node, partner,
## roles {role: id}, args {param: JSON value}.
static func start(rt: RefCounted, conversation: String, options: Dictionary = {}) -> Dictionary:
	if not rt.stack.is_empty() and rt.policy() == "never":
		rt.error("start.refused", "the running dialogue (%s) cannot be interrupted" % rt.program.address_of(rt.stack[0]["conversation"]))
		return rt.step
	Closing.leave(rt)
	var uid: String = rt.program.conversation_uid(conversation)
	var conv: Variant = rt.program.conversation(uid) if uid != "" else null
	if conv == null:
		rt.error("flow.missing_conversation", "no conversation \"%s\"" % conversation)
		return rt.set_step(END.duplicate())
	var refused: String = _refusal(rt, conv, options.get("partner", null))
	if refused != "":
		rt.error("start.refused", refused)
		return rt.set_step(END.duplicate())
	rt.vars.reset("run")
	var frame: Variant = top_frame(rt, conv, options)
	if frame == null:
		return Closing.finish(rt, null)
	rt.stack.append(frame)
	return Machine.pump(rt)


## The bottom frame of a dialogue or a run(): partner, roles and args from the host (bad ones
## reported and skipped), at an entry (default start) or a node; null (reported) when that
## entry or node does not exist.
static func top_frame(rt: RefCounted, conv: Dictionary, options: Dictionary) -> Variant:
	var chunk: Dictionary = conv["chunk"]
	var frame: Dictionary = rt.new_frame(conv, options.get("partner", null))
	# host maps are unordered: read in ascending key order, so what is reported does not depend on it
	var roles: Dictionary = options.get("roles", {})
	for role in V.sorted_keys(roles):
		var id: Variant = roles[role]
		if not conv["role_names"].has(role):
			rt.error("input.invalid", "%s has no role \"%s\"" % [chunk["address"], role])
		elif not rt.entities.entries.has(id):
			rt.error("state.unknown_entity", "no entity \"%s\"" % id)
		else:
			frame["roles"][role] = id
	for role in conv["role_names"]:
		if not frame["roles"].has(role):
			rt.error("input.invalid", "role \"%s\" of %s is not bound" % [role, chunk["address"]])
	var args: Dictionary = options.get("args", {})
	for arg_name in V.sorted_keys(args):
		var decl: Variant = chunk.get("params", {}).get(arg_name, null)
		var v: Variant = V.from_json(rt.program.type(decl["type"]), args[arg_name], rt.program, rt.entities) if decl != null else null
		if v != null:
			frame["params"][arg_name] = v
		else:
			rt.error("input.invalid", "\"%s\" is not a param of %s, or %s does not fit it" % [arg_name, chunk["address"], JSON.stringify(args[arg_name])])
	var node: Variant = options.get("node", null)
	var entry: String = options.get("entry", "start")
	if node == null:
		node = chunk["entries"].get(entry, null)
	if node == null or not conv["nodes"].has(node):
		var what: String = ("node " + String(options["node"])) if options.has("node") else ("entry \"%s\"" % entry)
		rt.error("flow.missing_node", "%s has no %s" % [chunk["address"], what])
		return null
	frame["node"] = node
	return frame


## Why start() refuses a conversation, or "" (§7: topics and logic graphs are not started; a
## declared partner must be given, of its type).
static func _refusal(rt: RefCounted, conv: Dictionary, partner: Variant) -> String:
	var c: Dictionary = conv["chunk"]
	if c.get("kind", "scene") == "topic":
		return "%s is a topic; call or include it instead" % c["address"]
	if c.get("kind", "scene") == "logic":
		return "%s is a logic graph; call it or run() it instead" % c["address"]
	return partner_refusal(rt, conv, partner)


## Why a declared partner type is not met by `partner`, or "".
static func partner_refusal(rt: RefCounted, conv: Dictionary, partner: Variant) -> String:
	var c: Dictionary = conv["chunk"]
	if not c.has("partner"):
		return ""
	if partner == null:
		return "%s needs a %s partner" % [c["address"], c["partner"]]
	var entry: Variant = rt.entities.entries.get(partner, null)
	var type: Variant = entry.get("type", null) if entry != null else null
	if type != c["partner"]:
		return "%s needs a %s partner; \"%s\" is %s" % [c["address"], c["partner"], partner, "not an entity" if type == null else "a " + String(type)]
	return ""


# ───────────────────────── the host's answers ─────────────────────────

static func advance(rt: RefCounted) -> Dictionary:
	var f: Variant = rt.resting("line")
	if f == null:
		return rt.step
	var node: Variant = rt.node_of(f)
	Machine.go_to(f, node.get("next", null) if node != null else null)
	return Machine.pump(rt)


static func choose(rt: RefCounted, index: int) -> Dictionary:
	var f: Variant = rt.resting("options")
	if f == null:
		return rt.step
	var offered: Array = f.get("options", [])
	var o: Variant = offered[index] if index >= 0 and index < offered.size() else null
	if o == null or o["locked"]:
		rt.error("input.invalid", ("option %d is locked" % index) if o != null else ("there is no option %d" % index), f["node"])
		return rt.step
	rt.bump(rt.key_in(o["conversation"], f.get("partner", null), o["uid"]))
	f.erase("options")
	if o["conversation"] == f["conversation"]:
		f["phase"] = "actions"
		f["option"] = o["uid"]
		f["action"] = 0
	else:
		var inc: Dictionary = rt.program.conversation(o["conversation"])
		f["phase"] = "include"
		rt.trace({"kind": "include", "conversation": inc["chunk"]["address"]})
		var callee: Dictionary = rt.new_frame(inc, f.get("partner", null))
		callee["node"] = inc["chunk"]["entries"]["start"]
		callee["phase"] = "actions"
		callee["option"] = o["uid"]
		callee["action"] = 0
		rt.stack.append(callee)
	return Machine.pump(rt)


static func command_done(rt: RefCounted) -> Dictionary:
	if rt.closing != null and rt.closing.has("waiting") and rt.stack.is_empty():
		rt.closing.erase("waiting")
		return Closing.drain(rt)
	var f: Variant = rt.resting("command")
	if f == null:
		return rt.step
	f["phase"] = "actions"
	f["action"] = int(f.get("action", 0)) + 1
	f.erase("command")
	return Machine.pump(rt)


## Accept the proposed outcome (outcome ""), or impose one of the model's outcomes.
static func check_done(rt: RefCounted, outcome: String = "") -> Dictionary:
	var f: Variant = rt.resting("check")
	if f == null or not f.has("check"):
		return rt.step
	var node: Variant = rt.node_of(f)
	var c: Dictionary = f["check"]
	var model: Variant = rt.program.schema_check_models.get(c["model"], null)
	var chosen: String = outcome if outcome != "" else c["outcome"]
	if model == null or not (model["outcomes"] as Array).has(chosen):
		rt.error("check.bad_outcome", "\"%s\" is not an outcome of %s" % [chosen, c["model"]], f["node"])
		return rt.step
	if not c["remembered"] or chosen != c["outcome"]:
		rt.checks[rt.key_in(f["conversation"], f.get("partner", null), f["node"])] = {"outcome": chosen, "input": Check.value_text(float(c["input"])), "difficulty": Check.value_text(float(c["difficulty"]))}
	var target: Variant = null
	if node != null and node["type"] == "check":
		target = node.get("outcomes", {}).get(chosen, null)
	if target == null:
		var s: Variant = Machine.dead_end(rt, f, "no route for outcome \"%s\"" % chosen)
		return s if s != null else Machine.pump(rt)
	Machine.go_to(f, target)
	return Machine.pump(rt)


# ───────────────────────── menus ─────────────────────────

## Build a Choice's menu and rest on it; with nothing open, take otherwise (or a topic set
## returns, or a dead end).
static func offer(rt: RefCounted, f: Dictionary, conv: Dictionary, node: Dictionary) -> Variant:
	var offered: Array = _menu(rt, f, conv, node)
	var any_open: bool = false
	for o in offered:
		if not o["locked"]:
			any_open = true
			break
	if not any_open:
		# a topic's start Choice that has run out of options returns to its caller (§5.3)
		var chunk: Dictionary = conv["chunk"]
		if not node.has("otherwise") and chunk.get("kind", "scene") == "topic" and node["uid"] == chunk["entries"]["start"]:
			return Machine.end_conversation(rt, null)
		if not node.has("otherwise"):
			return Machine.dead_end(rt, f, "choice %s has no open option and no otherwise" % node["uid"])
		Machine.go_to(f, node["otherwise"])
		return null
	f["phase"] = "options"
	f["options"] = offered
	return present(rt, f)


static func _menu(rt: RefCounted, f: Dictionary, conv: Dictionary, node: Dictionary) -> Array:
	var out: Array = []
	for row in node["options"]:
		if not row.has("include"):
			_consider(rt, out, row, conv, {"frame": f, "conv": conv})
			continue
		if not Eval.eval_gate(row.get("when", null), Env.env(rt, {"frame": f, "conv": conv}), rt.reporter(node["uid"])):
			continue
		var inc: Variant = _include_target(rt, row["include"], node["uid"])
		if inc == null:
			continue
		var ctx: Dictionary = _include_ctx(inc["conv"], f)
		for o in inc["choice"]["options"]:
			if not o.has("include"):
				_consider(rt, out, o, inc["conv"], ctx)
	return out


static func _consider(rt: RefCounted, out: Array, o: Dictionary, c: Dictionary, ctx: Dictionary) -> void:
	var conv_uid: String = c["chunk"]["uid"]
	if o.get("once", false) and int(rt.seen.get(rt.key_in(conv_uid, ctx["frame"].get("partner", null), o["uid"]), 0)) > 0:
		return
	if Eval.eval_gate(o.get("when", null), Env.env(rt, ctx), rt.reporter(o["uid"])):
		out.append({"uid": o["uid"], "locked": false, "conversation": conv_uid})
	elif o.get("if_unavailable", "hide") == "lock":
		out.append({"uid": o["uid"], "locked": true, "conversation": conv_uid})


static func _include_target(rt: RefCounted, address: String, at: String) -> Variant:
	var uid: String = rt.program.conversation_uid(address)
	var conv: Variant = rt.program.conversation(uid) if uid != "" else null
	var start_node: Variant = conv["nodes"].get(conv["chunk"]["entries"].get("start", ""), null) if conv != null else null
	if conv == null or start_node == null or start_node["type"] != "choice":
		rt.error("flow.missing_conversation", "cannot include \"%s\"" % address, at)
		return null
	return {"conv": conv, "choice": start_node}


## An included conversation's scope: its params at their defaults, no roles, the includer's partner.
static func _include_ctx(conv: Dictionary, f: Dictionary) -> Dictionary:
	var frame: Dictionary = {"node": conv["chunk"]["entries"]["start"], "roles": {}, "params": {}}
	if f.has("partner"):
		frame["partner"] = f["partner"]
	return {"frame": frame, "conv": conv}


# ───────────────────────── steps ─────────────────────────

## The step a resting frame presents (also used after restore and resume).
static func present(rt: RefCounted, f: Dictionary) -> Dictionary:
	var conv: Variant = rt.program.conversation(f["conversation"])
	var node: Variant = conv["nodes"].get(f["node"], null) if conv != null else null
	if node == null:
		var s: Variant = Machine.dead_end(rt, f, "no node %s" % f["node"], "flow.missing_node")
		return s if s != null else Machine.pump(rt)
	match f["phase"]:
		"line":
			if node["type"] == "line":
				var variant: Variant = null
				for x in node["variants"]:
					if x["uid"] == f.get("variant", ""):
						variant = x
						break
				if variant != null:
					var ctx: Dictionary = {"frame": f, "conv": conv}
					var step: Dictionary = {
						"kind": "line", "conversation": f["conversation"], "node": node["uid"], "uid": variant["uid"],
						"speaker": Env.entity_or_null(rt, ctx, node["speaker"], node["uid"]),
						"text": Env.line_text(rt, ctx, variant["uid"]),
					}
					if variant.has("direction"):
						step["direction"] = variant["direction"]
					var tags: Array = []
					tags.append_array(node.get("tags", []))
					tags.append_array(variant.get("tags", []))
					step["tags"] = tags
					return rt.set_step(step)
		"options":
			if node["type"] == "choice":
				var options: Array = []
				for o in f.get("options", []):
					var c: Dictionary = rt.program.conversation(o["conversation"])
					var own: bool = c["chunk"]["uid"] == f["conversation"]
					var opt: Variant = Core.option_of(node, o["uid"]) if own else Core.option_of(c["nodes"][c["chunk"]["entries"]["start"]], o["uid"])
					var ctx: Dictionary = {"frame": f, "conv": conv} if own else _include_ctx(c, f)
					var shown: Dictionary = {"uid": o["uid"], "text": Env.line_text(rt, ctx, o["uid"]), "locked": o["locked"]}
					if opt != null and opt.has("direction"):
						shown["direction"] = opt["direction"]
					shown["tags"] = (opt.get("tags", []) as Array).duplicate() if opt != null else []
					options.append(shown)
				return rt.set_step({"kind": "options", "conversation": f["conversation"], "node": node["uid"], "options": options})
		"command":
			if f.has("command"):
				return rt.set_step({"kind": "command", "command": f["command"]})
		"check":
			if f.has("check"):
				var c: Dictionary = f["check"]
				var step: Dictionary = {"kind": "check", "node": f["node"], "model": c["model"], "input": c["input"], "difficulty": c["difficulty"]}
				if c.has("roll"):
					step["roll"] = c["roll"]
					step["dice"] = (c.get("dice", []) as Array).duplicate()
				step["outcome"] = c["outcome"]
				var model: Variant = rt.program.schema_check_models.get(c["model"], null)
				step["outcomes"] = (model["outcomes"] as Array).duplicate() if model != null else []
				step["remembered"] = c["remembered"]
				return rt.set_step(step)
	var s2: Variant = Machine.dead_end(rt, f, "cannot present %s at %s" % [f["phase"], f["node"]], "flow.missing_node")
	return s2 if s2 != null else Machine.pump(rt)
