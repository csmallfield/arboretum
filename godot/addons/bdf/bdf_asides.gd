# =============================================================================
# bdf_asides.gd — playing a conversation beside the dialogue: bark() and
# run() (spec §10.1, §10.12). Mirrors src/bdf4/asides.ts.
#
# Both swap in a private stack, deferred queue and fresh run scope, play to
# the end synchronously, and put the dialogue's state back, so a running or
# parked dialogue is not disturbed. A Check is resolved without yielding
# (remembered, the host's resolve_check, or rolled — the proposal is taken)
# and traced. Anything an aside cannot present ends it there (bark.stopped /
# run.stopped). Both are refused from inside a host callback while the
# machine runs (bdf_core.gd busy()).
#
#   bark(entity, tag)   find() then play Lines and non-blocking commands, collecting
#                       the lines; deferred commands are delivered at its end; the host
#                       is not told it ended; reports its End's result.
#                       → {conversation, lines: [line steps], result?} or null
#   run(logic, opts)    started like start(); commands are RETURNED, not delivered, in
#                       the order they ran, the deferred ones last.
#                       → {result?, commands: [command calls], errors: [errors]}
# =============================================================================
class_name BdfAsides
extends RefCounted

const Closing = preload("bdf_closing.gd")
const Machine = preload("bdf_machine.gd")
const Steps = preload("bdf_steps.gd")
const Dispatch = preload("bdf_dispatch.gd")


## Run a bark: find(entity, tag), then play it to its end without entering dialogue mode.
## `on_line` (optional Callable(line step)) sees each line as it plays.
static func bark(rt: RefCounted, entity: String, tag: String, on_line: Callable = Callable()) -> Variant:
	if rt.busy("bark"):
		return null
	var found: Variant = Dispatch.find(rt, entity, tag)
	if found == null:
		return null
	var conv: Variant = rt.program.conversation(found["uid"])
	if conv == null:
		return null
	var lines: Array = []
	var frame: Dictionary = rt.new_frame(conv, entity)
	frame["node"] = conv["chunk"]["entries"]["start"]
	var handle: Callable = func(s: Dictionary) -> Variant:
		if s["kind"] != "line":
			return null
		lines.append(s)
		if on_line.is_valid():
			on_line.call(s)
		return Steps.advance(rt)
	var end: Dictionary = _aside(rt, "bark", frame, handle, null)
	var out: Dictionary = {"conversation": found["conversation"], "lines": lines}
	if end.has("result"):
		out["result"] = end["result"]
	return out


## Run a logic graph to its End, synchronously. options: entry, args, roles, partner.
static func run(rt: RefCounted, logic: String, options: Dictionary = {}) -> Dictionary:
	var before: int = rt.errors.size()
	var commands: Array = []
	if rt.busy("run"):
		return _done(rt, before, commands, null)
	var uid: String = rt.program.conversation_uid(logic)
	var conv: Variant = rt.program.conversation(uid) if uid != "" else null
	if conv == null:
		rt.error("flow.missing_conversation", "no conversation \"%s\"" % logic)
		return _done(rt, before, commands, null)
	var kind: String = conv["chunk"].get("kind", "scene")
	var refused: String = ("%s is a %s, not a logic graph" % [conv["chunk"]["address"], kind]) if kind != "logic" else Steps.partner_refusal(rt, conv, options.get("partner", null))
	if refused != "":
		rt.error("run.refused", refused)
		return _done(rt, before, commands, null)
	var opts: Dictionary = options.duplicate()
	opts.erase("node")
	var frame: Variant = Steps.top_frame(rt, conv, opts)
	if frame == null:
		return _done(rt, before, commands, null)
	var end: Dictionary = _aside(rt, "run", frame, func(_s: Dictionary) -> Variant: return null, commands)
	return _done(rt, before, commands, end.get("result", null))


static func _done(rt: RefCounted, before: int, commands: Array, result: Variant) -> Dictionary:
	var out: Dictionary = {}
	if result != null:
		out["result"] = result
	out["commands"] = commands
	out["errors"] = rt.errors.slice(before)
	return out


## Play `frame` to its end beside whatever the host is running, with its own stack, deferred
## queue and a fresh run scope, all put back afterwards. `handle` takes the steps the mode can
## take (a bark's lines); a Check is resolved without yielding; anything else stops the play.
## In a run() the commands go to `collect` instead of the host.
static func _aside(rt: RefCounted, mode: String, frame: Dictionary, handle: Callable, collect: Variant) -> Dictionary:
	var saved: Dictionary = {"stack": rt.stack, "step": rt.step, "deferred": rt.deferred, "closing": rt.closing, "mode": rt.mode, "collected": rt.collected}
	var run_scope: Dictionary = rt.vars.take_run()
	rt.stack = [frame]
	rt.deferred = []
	rt.closing = null
	rt.mode = mode
	rt.collected = collect
	var s: Dictionary = Machine.pump(rt)
	while s["kind"] != "end":
		var next: Variant = handle.call(s)
		if next != null:
			s = next
			continue
		if s["kind"] == "check":
			rt.trace({"kind": "check", "check": s})
			s = Steps.check_done(rt)
			continue
		var what: String = "present options" if s["kind"] == "options" else ("present a line" if s["kind"] == "line" else "wait")
		var top: Variant = rt.top()
		rt.error("bark.stopped" if mode == "bark" else "run.stopped", "a %s cannot %s; it ends here" % ["bark" if mode == "bark" else "logic run", what], top["node"] if top != null else "")
		s = Closing.finish(rt, null)
	rt.vars.restore_run(run_scope)
	rt.stack = saved["stack"]
	rt.step = saved["step"]
	rt.deferred = saved["deferred"]
	rt.closing = saved["closing"]
	rt.mode = saved["mode"]
	rt.collected = saved["collected"]
	return s
