# =============================================================================
# bdf_machine.gd — the step machine: entering nodes, running their actions,
# and the flow between frames (spec §5, §7, §10.7, §10.9). Mirrors
# src/bdf4/machine.ts.
#
# pump() runs the top frame until something must be presented (a step).
# Entering a node (phase "enter"), in this order:
#   1. gate: a false `when` skips the node through its default route — no
#      actions, no count;
#   2. Line only: every variant's `when` is evaluated and one is picked
#      (bdf_pick.gd); none passing skips the Line like a failed gate;
#   3. count: the node's count goes up by one;
#   4. actions: the node's `do` list runs (phase "actions"); a blocking
#      command rests on a "command" step;
#   5. the node's own work:
#        line    its variant's line count goes up; it rests on a "line" step
#        choice  the menu (bdf_steps.gd offer); nothing open takes `otherwise`
#        do      next
#        select  every case's `when`, then the pick
#        check   input, difficulty, outcome (bdf_check.gd); rests on a "check" step
#        call    a new frame (args evaluated in the caller), at the entry
#        jump    "#uid" moves within the frame; a conversation replaces the frame
#        end     pops the frame: the caller continues (Call: at next, with
#                result; include: re-entering its Choice), or the dialogue
#                closes (bdf_closing.gd)
#
# Safety: at most loop_limit nodes entered without presenting anything
# (flow.loop_guard ends the dialogue); calls nest at most max_depth deep
# (flow.stack_overflow skips the call). Flow failures are dead ends: the
# current conversation ends as at an End with no result. The machine is a
# loop, not recursion, so a long or cyclic graph cannot exhaust GDScript's
# call stack.
#
# Every function returns a step Dictionary, or null for "keep going".
# =============================================================================
class_name BdfMachine
extends RefCounted

const V = preload("bdf_value.gd")
const Eval = preload("bdf_eval.gd")
const Env = preload("bdf_env.gd")
const Pick = preload("bdf_pick.gd")
const Check = preload("bdf_check.gd")
const Core = preload("bdf_core.gd")
const Closing = preload("bdf_closing.gd")
const Steps = preload("bdf_steps.gd")
const Interrupts = preload("bdf_interrupts.gd")

const RESTING_KEYS: Array = ["action", "option", "variant", "options", "check", "command"]


## Continue until a step is reached.
static func pump(rt: RefCounted) -> Dictionary:
	rt.pumping += 1
	var s: Dictionary = _machine(rt)
	rt.pumping -= 1
	return s


static func _machine(rt: RefCounted) -> Dictionary:
	var budget: int = rt.loop_limit
	while true:
		var f: Variant = rt.top()
		if f == null:
			return Closing.finish(rt, null)
		var s: Variant = null
		match f["phase"]:
			"enter":
				if budget <= 0:
					rt.error("flow.loop_guard", "more than %d nodes ran without presenting anything" % rt.loop_limit, f["node"])
					rt.stack = []
					return Closing.finish(rt, null)
				budget -= 1
				s = _enter(rt, f)
			"actions":
				s = _actions(rt, f)
			"call", "include":
				s = _return_to(rt, f, null)
			_:
				return Steps.present(rt, f)
		if s != null:
			return s
	return rt.step


## Where flow continues when a node's `when` is false (§5.1): next for line / do / call,
## otherwise for a choice, the case without a when for a select; null for none.
static func default_route(node: Dictionary) -> Variant:
	match node["type"]:
		"line", "do", "call":
			return node.get("next", null)
		"choice":
			return node.get("otherwise", null)
		"select":
			for c in node["cases"]:
				if not c.has("when"):
					return c.get("next", null)
	return null


static func _enter(rt: RefCounted, f: Dictionary) -> Variant:
	var conv: Variant = rt.program.conversation(f["conversation"])
	var node: Variant = conv["nodes"].get(f["node"], null) if conv != null else null
	if node == null:
		return dead_end(rt, f, "no node %s" % f["node"], "flow.missing_node")
	if f.has("result") and f["result"]["node"] != node["uid"]:
		f.erase("result")
	var ctx: Dictionary = {"frame": f, "conv": conv}
	var report: Callable = rt.reporter(node["uid"])
	if not Eval.eval_gate(node.get("when", null), Env.env(rt, ctx), report):
		var skip: Variant = default_route(node)
		if skip == null:
			return dead_end(rt, f, "%s %s was skipped but has no default route" % [node["type"], node["uid"]])
		go_to(f, skip)
		return null
	if node["type"] == "line":
		var passing: Array = []
		for v in node["variants"]:
			passing.append(Eval.eval_gate(v.get("when", null), Env.env(rt, ctx), report))
		var i: int = _pick(rt, rt.key_in(f["conversation"], f.get("partner", null), node["uid"]), node.get("pick", "first"), passing, null)
		if i < 0:
			go_to(f, node.get("next", null))
			return null
		f["variant"] = node["variants"][i]["uid"]
	rt.bump(rt.key_in(f["conversation"], f.get("partner", null), node["uid"]))
	f["phase"] = "actions"
	f["action"] = 0
	f.erase("option")
	return null


static func _actions(rt: RefCounted, f: Dictionary) -> Variant:
	var conv: Variant = rt.program.conversation(f["conversation"])
	var node: Variant = conv["nodes"].get(f["node"], null) if conv != null else null
	if node == null:
		return dead_end(rt, f, "no node %s" % f["node"], "flow.missing_node")
	var option: Variant = Core.option_of(node, f["option"]) if f.has("option") else null
	if f.has("option") and option == null:
		return dead_end(rt, f, "no option %s" % f["option"], "flow.missing_node")
	var list: Array = (option.get("do", []) if option != null else node.get("do", []))
	var i: int = int(f.get("action", 0))
	while i < list.size():
		var a: Dictionary = list[i]
		if a.has("set"):
			_do_set(rt, {"frame": f, "conv": conv}, a["set"], a["to"], node["uid"])
			i += 1
			continue
		if not a.has("cmd"):
			i += 1
			continue
		var blocking: bool = a.get("wait", false) == true
		var at_end: bool = a.get("at", "") == "end"
		# a bark (or a run()) ends at a blocking command, which is not delivered (§10.1)
		if rt.mode != "dialogue" and blocking and not at_end:
			return rt.set_step({"kind": "command", "command": {"cmd": a["cmd"], "args": [], "wait": true, "deferred": false, "node": node["uid"]}})
		var call: Variant = _command(rt, {"frame": f, "conv": conv}, a["cmd"], a.get("args", []), blocking, at_end, node["uid"])
		if call == null:
			i += 1
			continue
		if call["deferred"]:
			rt.deferred.append(call)
			i += 1
			continue
		Closing.deliver(rt, call)
		if call["wait"]:
			f["phase"] = "command"
			f["action"] = i
			f["command"] = call
			return rt.set_step({"kind": "command", "command": call})
		i += 1
	if option != null:
		go_to(f, option.get("next", null))
		return null
	return _body(rt, f, conv, node)


static func _body(rt: RefCounted, f: Dictionary, conv: Dictionary, node: Dictionary) -> Variant:
	var ctx: Dictionary = {"frame": f, "conv": conv}
	var report: Callable = rt.reporter(node["uid"])
	match node["type"]:
		"line":
			rt.bump(rt.key_in(f["conversation"], f.get("partner", null), f["variant"]))
			f["phase"] = "line"
			return Steps.present(rt, f)
		"choice":
			return Steps.offer(rt, f, conv, node)
		"do":
			go_to(f, node.get("next", null))
			return null
		"select":
			var passing: Array = []
			var weights: Array = []
			for c in node["cases"]:
				passing.append(Eval.eval_gate(c.get("when", null), Env.env(rt, ctx), report))
				weights.append(c.get("weight", null))
			var i: int = _pick(rt, rt.key_in(f["conversation"], f.get("partner", null), node["uid"]), node.get("pick", "first"), passing, weights)
			if i < 0:
				return dead_end(rt, f, "select %s has no passing case" % node["uid"])
			go_to(f, node["cases"][i].get("next", null))
			return null
		"check":
			var check: Variant = Check.resolve_check(rt, ctx, node)
			if check == null:
				return dead_end(rt, f, "no check model \"%s\"" % node["model"], "check.unknown_model")
			f["phase"] = "check"
			f["check"] = check
			return Steps.present(rt, f)
		"call":
			return _call(rt, f, conv, node)
		"jump":
			return _jump(rt, f, conv, node)
		"end":
			return end_conversation(rt, node.get("result", null))
	return dead_end(rt, f, "unknown node type %s" % node["type"])


# ───────────────────────── Call, Jump, End ─────────────────────────

static func _call(rt: RefCounted, f: Dictionary, conv: Dictionary, node: Dictionary) -> Variant:
	var t: Variant = _target(rt, node["target"], node.get("entry", null), node["uid"])
	if t == null or rt.stack.size() >= rt.max_depth:
		if t != null:
			rt.error("flow.stack_overflow", "calls nest deeper than %d" % rt.max_depth, node["uid"])
		f["phase"] = "call"
		return _return_to(rt, f, null)
	var callee: Dictionary = _bind(rt, {"frame": f, "conv": conv}, t["conv"], node.get("args", []), node.get("partner", null), node["uid"])
	callee["node"] = t["node"]
	f["phase"] = "call"
	rt.trace({"kind": "call", "conversation": t["conv"]["chunk"]["address"], "entry": node.get("entry", "start")})
	rt.stack.append(callee)
	return null


static func _jump(rt: RefCounted, f: Dictionary, conv: Dictionary, node: Dictionary) -> Variant:
	var target: String = node["target"]
	if target.begins_with("#"):
		go_to(f, target.substr(1))
		return null
	var t: Variant = _target(rt, target, node.get("entry", null), node["uid"])
	if t == null:
		return end_conversation(rt, null)
	var next: Dictionary = _bind(rt, {"frame": f, "conv": conv}, t["conv"], node.get("args", []), node.get("partner", null), node["uid"])
	next["node"] = t["node"]
	rt.trace({"kind": "jump", "conversation": t["conv"]["chunk"]["address"], "entry": node.get("entry", "start")})
	if f.get("resume", false):
		next["resume"] = true
	rt.stack[rt.stack.size() - 1] = next
	return null


## {conv, node} for a call or jump target, or null (reported).
static func _target(rt: RefCounted, address: String, entry: Variant, at: String) -> Variant:
	var uid: String = rt.program.conversation_uid(address)
	var conv: Variant = rt.program.conversation(uid) if uid != "" else null
	if conv == null:
		rt.error("flow.missing_conversation", "no conversation \"%s\"" % address, at)
		return null
	var entry_name: String = entry if entry != null else "start"
	var node: Variant = conv["chunk"]["entries"].get(entry_name, null)
	if node == null or not conv["nodes"].has(node):
		rt.error("flow.missing_node", "%s has no entry \"%s\"" % [address, entry_name], at)
		return null
	return {"conv": conv, "node": node}


## A new frame for `target`, its params and roles bound from args evaluated in `ctx`, in the
## order the pack lists them (a list of {name, value}, ascending by name). The partner passes on,
## unless the node hands over another (a failure leaves it unbound).
static func _bind(rt: RefCounted, ctx: Dictionary, target: Dictionary, args: Array, partner: Variant, at: String) -> Dictionary:
	var report: Callable = rt.reporter(at)
	var handed: Variant = ctx["frame"].get("partner", null)
	if partner != null:
		var v: Variant = Eval.eval_value(partner, Env.env(rt, ctx), report)
		var type: Variant = target["chunk"].get("partner", null)
		handed = null
		if v != null and v["t"] == "ref":
			var entry: Variant = rt.entities.entries.get(v["v"], null)
			if type == null or (entry != null and entry.get("type", "") == type):
				handed = v["v"]
		if v != null and handed == null:
			rt.error("eval.type", "the partner handed to %s is not a %s" % [target["chunk"]["address"], type], at)
	var frame: Dictionary = rt.new_frame(target, handed)
	for arg in args:
		var arg_name: String = arg["name"]
		var v: Variant = Eval.eval_value(arg["value"], Env.env(rt, ctx), report)
		if target["role_names"].has(arg_name):
			if v != null and v["t"] == "ref":
				frame["roles"][arg_name] = v["v"]
			continue
		var decl: Variant = target["chunk"].get("params", {}).get(arg_name, null)
		if decl == null:
			rt.error("eval.unresolved", "%s has no param or role \"%s\"" % [target["chunk"]["address"], arg_name], at)
			continue
		var c: Variant = V.coerce(rt.program.type(decl["type"]), v, rt.entities) if v != null else null
		var fallback: Variant = Env.param_default(rt, target["chunk"], arg_name)
		if c != null:
			frame["params"][arg_name] = c
		elif fallback != null:
			frame["params"][arg_name] = fallback
	return frame


## The current conversation ends (an End, a dead end, a topic set run dry): its caller
## continues, or the dialogue closes.
static func end_conversation(rt: RefCounted, result: Variant) -> Variant:
	var done: Variant = rt.stack.pop_back()
	var caller: Variant = rt.top()
	if caller == null:
		return Closing.finish(rt, result)
	var ev: Dictionary = {"kind": "return"}
	if result != null:
		ev["result"] = result
	rt.trace(ev)
	# the on_resume call ended: the resumed dialogue presents the step it rested on again
	if done != null and done.get("resume", false):
		return Interrupts.represent(rt, caller)
	return _return_to(rt, caller, result)


## The caller of a frame that ended continues: after a Call at its next (with result), after an
## include at its Choice.
static func _return_to(rt: RefCounted, caller: Dictionary, result: Variant) -> Variant:
	if caller["phase"] == "include":
		go_to(caller, caller["node"])
		return null
	var node: Variant = rt.node_of(caller)
	var next: Variant = node.get("next", null) if node != null else null
	go_to(caller, next)
	if next != null:
		caller["result"] = {"node": next, "value": result if result != null else ""}
	return null


static func dead_end(rt: RefCounted, f: Dictionary, message: String, code: String = "flow.dead_end") -> Variant:
	rt.error(code, message, f["node"])
	return end_conversation(rt, null)


## Move a frame to a node (phase enter), clearing what it rested on.
static func go_to(f: Dictionary, uid: Variant) -> void:
	for k in RESTING_KEYS:
		f.erase(k)
	f["phase"] = "enter"
	f["node"] = uid if uid != null else ""


# ───────────────────────── actions ─────────────────────────

## An assignment (compound operators were spelled out at build: `to` already reads the target).
static func _do_set(rt: RefCounted, ctx: Dictionary, t: Dictionary, to: Dictionary, at: String) -> void:
	var report: Callable = rt.reporter(at)
	var e: RefCounted = Env.env(rt, ctx)
	var vr: Variant = null
	match t.get("k", ""):
		"var", "game":
			vr = rt.vars.ref(t["name"])
		"entity_var", "entity_game":
			var id: Variant = e.entity(t["of"])
			if e.failed:
				report.call(e.fail_code, e.fail_message)
				return
			vr = rt.vars.entity_ref(id, t["name"])
	if vr == null:
		report.call("state.not_writable", "the set target is not a variable")
		return
	var value: Variant = Eval.eval_value(to, Env.env(rt, ctx), report)
	if value == null:
		return
	var w: RefCounted = Env.env(rt, ctx)
	if not rt.vars.write(vr, value, t["k"] == "game" or t["k"] == "entity_game", w):
		report.call(w.fail_code, w.fail_message)


## A command with its arguments evaluated (in the order the pack lists them: the command's
## declaration order) and checked against the declaration; null (reported) when it is skipped.
## The call's args are a list of {name, value}, in that order.
static func _command(rt: RefCounted, ctx: Dictionary, cmd: String, args: Array, wait: bool, is_deferred: bool, at: String) -> Variant:
	var decl: Variant = rt.program.schema_commands.get(cmd, null)
	if decl == null:
		rt.error("command.unknown", "no command \"%s\"" % cmd, at)
		return null
	var out: Array = []
	for arg in args:
		var arg_name: String = arg["name"]
		var v: Variant = Eval.eval_value(arg["value"], Env.env(rt, ctx), rt.reporter(at))
		if v == null:
			return null
		var type_name: Variant = V.arg_type(decl.get("args", []), arg_name)
		var c: Variant = V.coerce(rt.program.type(type_name), v, rt.entities) if type_name != null else null
		if c == null:
			rt.error("eval.type", "argument \"%s\" of %s does not fit its type" % [arg_name, cmd], at)
			return null
		out.append({"name": arg_name, "value": c["v"]})
	# a deferred blocking command keeps wait: it is awaited when the dialogue reaches its End
	return {"cmd": cmd, "args": out, "wait": wait and rt.mode == "dialogue", "deferred": is_deferred, "node": at}


static func _pick(rt: RefCounted, key: String, mode: String, passing: Array, weights: Variant) -> int:
	var r: Dictionary = Pick.pick_index(mode, passing, weights, rt.picks.get(key, null), rt.rng)
	if r.has("state"):
		rt.picks[key] = r["state"]
	return r["index"]
