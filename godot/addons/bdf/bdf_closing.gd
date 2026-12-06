# =============================================================================
# bdf_closing.gd — how a dialogue closes, and the deferred queue (spec §10.1,
# §10.2). Mirrors src/bdf4/closing.ts.
#
# A dialogue closes when it reaches its final End (or a dead end with no
# caller) — a normal close — or when it is abandoned: by start() over it, by
# stop(), or by interrupt() under `abandon`. On every close, in order: the
# deferred queue is delivered in queue order; run-scope variables are reset;
# the host is told (host.ended: the End's result, or abandoned); the runtime
# rests on "end".
#
#   finish()   a normal close: each blocking deferred command is delivered with
#              wait and awaited as a "command" step (drain); the dialogue is
#              `closing` meanwhile — still running, its stack empty;
#   leave()    the host leaves the running dialogue (start(), stop()): it is
#              abandoned, or, if closing, the wait is cut short and it closes with
#              its End's result;
#   close()    the close itself; nothing is waited for (an abandonment hands a
#              blocking deferred command over with wait false).
#
# In a bark or a run() nothing is waited for, run scope is the aside's own
# and the host is not told.
# =============================================================================
class_name BdfClosing
extends RefCounted


static func _end_step(result: Variant, abandoned: bool) -> Dictionary:
	if abandoned:
		return {"kind": "end", "abandoned": true}
	if result != null:
		return {"kind": "end", "result": result}
	return {"kind": "end"}


## The dialogue reached its final End (or a dead end with no caller): it closes normally,
## awaiting each blocking deferred command first. A bark or a run() never waits.
static func finish(rt: RefCounted, result: Variant) -> Dictionary:
	rt.stack = []
	if rt.mode != "dialogue":
		return close(rt, result, false)
	rt.closing = {} if result == null else {"result": result}
	return drain(rt)


## Deliver the closing dialogue's deferred queue up to the next blocking command (a step),
## else close it.
static func drain(rt: RefCounted) -> Dictionary:
	var closing: Dictionary = rt.closing
	while not rt.deferred.is_empty():
		var call: Dictionary = (rt.deferred.pop_front() as Dictionary).duplicate()
		call["deferred"] = true
		rt.host.command(call)
		if call["wait"]:
			closing["waiting"] = call
			return rt.set_step({"kind": "command", "command": call})
	rt.closing = null
	return close(rt, closing.get("result", null), false)


## The host leaves the running dialogue (start() over it, stop()): abandoned — unless it is
## closing, in which case the wait is cut short and it closes with its End's result.
static func leave(rt: RefCounted) -> Dictionary:
	if rt.closing != null:
		var result: Variant = rt.closing.get("result", null)
		rt.closing = null
		return close(rt, result, false)
	if rt.is_running():
		return close(rt, null, true)
	return rt.step


## Close the dialogue: deliver what is left of the deferred queue without waiting, reset run
## scope, tell the host, rest on "end". A bark or a run() keeps its scope and tells no one.
static func close(rt: RefCounted, result: Variant, abandoned: bool) -> Dictionary:
	rt.stack = []
	var queued: Array = rt.deferred
	rt.deferred = []
	for d in queued:
		var call: Dictionary = (d as Dictionary).duplicate()
		call["wait"] = false
		call["deferred"] = true
		deliver(rt, call)
	if rt.mode != "dialogue":
		return rt.set_step(_end_step(result, false))
	rt.vars.reset("run")
	var step: Dictionary = _end_step(result, abandoned)
	rt.host.ended(step)
	return rt.set_step(step)


## Hand a command over: to the host, or in a run() to the caller's list.
static func deliver(rt: RefCounted, call: Dictionary) -> void:
	if rt.collected != null:
		rt.collected.append(call)
	else:
		rt.host.command(call)
