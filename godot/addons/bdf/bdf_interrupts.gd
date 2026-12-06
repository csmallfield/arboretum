# =============================================================================
# bdf_interrupts.gd — interrupt(), resume() and stop("parked") (spec §10.11).
# Mirrors src/bdf4/interrupts.ts.
#
# The policy of the running dialogue's OUTERMOST conversation (the bottom
# frame, read when interrupt() is called) decides:
#
#   abandon   it closes as abandoned, as by stop() (bdf_closing.gd);
#   suspend   it is parked — stack, deferred queue and run scope kept, nothing
#             delivered, the host not told — and the runtime rests on a
#             "suspended" step. At most one dialogue is parked;
#   never     refused (interrupt.refused); the dialogue goes on.
#
# resume() puts the parked dialogue back, plays its outermost conversation's
# on_resume entry as a call (same partner, roles and params; its End returns
# to the parked step), then presents the resting step again: a line is shown
# again (text rendered now), a menu is rebuilt from the current state, a
# waited-for command is waited for again (not delivered again), a check
# proposes the same outcome. stop("parked") abandons the parked dialogue.
# =============================================================================
class_name BdfInterrupts
extends RefCounted

const Closing = preload("bdf_closing.gd")
const Machine = preload("bdf_machine.gd")
const Steps = preload("bdf_steps.gd")


## Interrupt the running dialogue. With nothing running it does nothing; a dialogue already
## past its End (closing) has its wait cut short instead, as by stop().
static func interrupt(rt: RefCounted) -> Dictionary:
	if rt.busy("interrupt"):
		return rt.step
	if not rt.is_running():
		return rt.step
	if rt.closing != null:
		return Closing.leave(rt)
	var policy: String = rt.policy()
	if policy == "abandon":
		return Closing.close(rt, null, true)
	if policy == "never":
		rt.error("interrupt.refused", "%s cannot be interrupted" % rt.program.address_of(rt.stack[0]["conversation"]))
		return rt.step
	if rt.parked != null:
		rt.error("interrupt.refused", "another dialogue is already parked")
		return rt.step
	rt.parked = {"stack": rt.stack, "deferred": rt.deferred, "run": rt.vars.take_run()}
	rt.stack = []
	rt.deferred = []
	return rt.set_step({"kind": "suspended"})


## Resume the parked dialogue; refused (resume.refused) when nothing is parked or a dialogue runs.
static func resume(rt: RefCounted) -> Dictionary:
	if rt.busy("resume"):
		return rt.step
	var p: Variant = rt.parked
	if p == null or rt.is_running():
		rt.error("resume.refused", "a dialogue is running" if p != null else "no dialogue is parked")
		return rt.step
	rt.parked = null
	rt.stack = p["stack"]
	rt.deferred = p["deferred"]
	rt.vars.restore_run(p["run"])
	var outer: Dictionary = rt.stack[0]
	var conv: Variant = rt.program.conversation(outer["conversation"])
	if conv != null and conv["chunk"].has("on_resume"):
		var entry: String = conv["chunk"]["on_resume"]
		var node: Variant = conv["chunk"]["entries"].get(entry, null)
		if node != null and conv["nodes"].has(node) and rt.stack.size() < rt.max_depth:
			rt.trace({"kind": "call", "conversation": conv["chunk"]["address"], "entry": entry})
			var f: Dictionary = rt.new_frame(conv, outer.get("partner", null))
			f["roles"] = (outer["roles"] as Dictionary).duplicate()
			f["params"] = (outer["params"] as Dictionary).duplicate()
			f["node"] = node
			f["resume"] = true
			rt.stack.append(f)
			return Machine.pump(rt)
		rt.error("flow.missing_node", "%s has no entry \"%s\" to resume with" % [conv["chunk"]["address"], entry], outer["node"])
	return represent(rt, rt.top())


## Abandon the parked dialogue: its deferred queue is delivered (never awaited), its run scope
## dropped, the host told. Whatever runs is untouched.
static func abandon_parked(rt: RefCounted) -> Dictionary:
	var p: Variant = rt.parked
	if p == null:
		return rt.step
	rt.parked = null
	for d in p["deferred"]:
		var call: Dictionary = (d as Dictionary).duplicate()
		call["wait"] = false
		call["deferred"] = true
		Closing.deliver(rt, call)
	var end: Dictionary = {"kind": "end", "abandoned": true}
	rt.host.ended(end)
	return rt.step if rt.is_running() else rt.set_step(end)


## Present a resting frame again after an interruption: options are evaluated again (taking
## otherwise, or ending, if none is open now); a line, a waited-for command and a check are
## presented as they were. A frame that is not resting (after a stale restore) just continues.
static func represent(rt: RefCounted, f: Dictionary) -> Dictionary:
	if f["phase"] == "options":
		var conv: Variant = rt.program.conversation(f["conversation"])
		var node: Variant = conv["nodes"].get(f["node"], null) if conv != null else null
		if node != null and node["type"] == "choice":
			var s: Variant = Steps.offer(rt, f, conv, node)
			return s if s != null else Machine.pump(rt)
	if f["phase"] in ["line", "command", "check", "options"]:
		return Steps.present(rt, f)
	return Machine.pump(rt)
