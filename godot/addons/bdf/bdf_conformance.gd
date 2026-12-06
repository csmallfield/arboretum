# =============================================================================
# bdf_conformance.gd — scripted playthroughs as plain-text transcripts
# (spec §17). Mirrors the Runner of src/bdf4/conformance.ts: given the same
# pack, setup and inputs, it prints the reference's transcript byte for byte.
#
# A case is {name, setup?, runs, transcript}; setup = {seed?, variables?,
# functions? (canonical call keys), seen? (memory keys)}; runs are played in
# order on the same state:
#
#   {start: {conversation, entry?, node?, partner?, roles?, args?}, inputs}
#   {find: {entity, tag}, inputs}        find(), then start the match with partner = entity
#   {bark: {entity, tag}}                bark()
#   {evaluate: {rule, args?}}            evaluate(rule, args)
#   {run: {conversation, entry?, partner?, roles?, args?}}   run() a logic graph
#   {register: {id, type, fields?, variables?, ephemeral?}}  register()
#   {unregister: id}                     unregister()
#   {resume: {}, inputs}                 resume() and play on
#   {stop: "parked"}                     stop("parked")
#
# Inputs answer decisions only (lines advance and blocking commands finish by
# themselves): an option index, an outcome name (impose it), "roll" (accept
# the proposal), "reload" (save, restore into a fresh runtime over the same
# game state), "stop", "leave" or "interrupt". JSON gives indexes as floats;
# they are read as ints.
#
#   var r := BdfConformance.Runner.new(program, case_dict)
#   while r.tick(): pass
#   r.out   # the transcript lines
#
# snapshot() / Runner.new(program, case, snapshot) let the save/restore
# property stop anywhere, save, and continue in a fresh runtime. Transcript
# lines are collected in `out` through Callables that capture only that
# Array, never the Runner, so runner, host and runtime form no reference
# cycle.
# =============================================================================
class_name BdfConformance
extends RefCounted

const V = preload("bdf_value.gd")
const RuntimeScript = preload("bdf_runtime.gd")
const MockHostScript = preload("bdf_mock_host.gd")

const MAX_STEPS: int = 400
const CONTROL: Array = ["reload", "stop", "leave", "interrupt"]


## A value as a transcript prints it: format_value, or `?` for a float the printer refuses (§17).
static func shown(v: Dictionary) -> String:
	var s: Variant = V.format_value(v)
	return s if s != null else "?"


static func _float_text(x: Variant) -> String:
	var s: Variant = V.format_float(float(x))
	return s if s != null else "?"


## A JSON scalar as a transcript prints it: as a value of its declared type when that is known
## and the scalar fits it; otherwise a number prints as an int when it is integral (within the int
## range), else as a float.
static func scalar_text(program: RefCounted, entities: RefCounted, j: Variant, type_name: Variant) -> String:
	if type_name != null:
		var v: Variant = V.from_json(program.type(type_name), j, program, entities)
		if v != null:
			return shown(v)
	if typeof(j) == TYPE_INT or typeof(j) == TYPE_FLOAT:
		return V.format_int(int(j)) if V.is_integral(j) else _float_text(j)
	if typeof(j) == TYPE_BOOL:
		return "true" if j else "false"
	return str(j)


## `! cmd a=1 …`: a delivered (or returned) command, its arguments printed by their declared types.
static func command_line(c: Dictionary, program: RefCounted, entities: RefCounted) -> String:
	var prefix: String = ("!!>" if c["wait"] else "!>") if c["deferred"] else ("!!" if c["wait"] else "!")
	var s: String = prefix + " " + String(c["cmd"])
	var types: Array = program.schema_commands.get(c["cmd"], {}).get("args", [])
	for a in c["args"]:
		s += " %s=%s" % [a["name"], scalar_text(program, entities, a["value"], V.arg_type(types, a["name"]))]
	return s


static func check_text(s: Dictionary) -> String:
	var t: String = "%s %s input=%s difficulty=%s" % [s["node"], s["model"], _float_text(s["input"]), _float_text(s["difficulty"])]
	if s.has("roll"):
		var dice: PackedStringArray = []
		for d in s.get("dice", []):
			dice.append(str(int(d)))
		t += " roll=%d dice=%s" % [int(s["roll"]), ",".join(dice)]
	if s["remembered"]:
		t += " remembered"
	return t + " -> " + String(s["outcome"])


static func trace_line(e: Dictionary) -> String:
	match e["kind"]:
		"call":
			return "+ call %s %s" % [e["conversation"], e["entry"]]
		"include":
			return "+ include %s" % e["conversation"]
		"jump":
			return "~ jump %s %s" % [e["conversation"], e["entry"]]
		"return":
			return "- return" + ((" " + String(e["result"])) if e.has("result") else "")
		"error":
			var err: Dictionary = e["error"]
			return "# " + String(err["code"]) + ((" " + String(err["uid"])) if err.has("uid") else "")
		"check":
			return "% auto " + check_text(e["check"])
	return "? " + str(e)


static func start_text(s: Dictionary, program: RefCounted, entities: RefCounted) -> String:
	var t: String = String(s["conversation"])
	if s.get("entry", "") != "":
		t += " entry=" + String(s["entry"])
	if s.get("node", "") != "":
		t += " node=" + String(s["node"])
	if s.get("partner", "") != "":
		t += " partner=" + String(s["partner"])
	var roles: Dictionary = s.get("roles", {})
	for k in V.sorted_keys(roles):
		t += " role.%s=%s" % [k, roles[k]]
	var uid: String = program.conversation_uid(s["conversation"])
	var conv: Variant = program.conversation(uid) if uid != "" else null
	var params: Dictionary = conv["chunk"].get("params", {}) if conv != null else {}
	var args: Dictionary = s.get("args", {})
	for k in V.sorted_keys(args):
		t += " arg.%s=%s" % [k, scalar_text(program, entities, args[k], params.get(k, {}).get("type", null))]
	return t


static func line_text(s: Dictionary) -> String:
	return "> %s %s: %s" % [s["speaker"] if s["speaker"] != null else "?", s["uid"], s["text"]]


## A deep copy through JSON, as a save written to disk and read back (every number a float),
## with Godot's default writer, which sorts keys: nothing may depend on their order (spec §4).
static func json_clone(v: Variant) -> Variant:
	return JSON.parse_string(JSON.stringify(v))


## The final `var` lines (spec §17): every dialogue-owned variable whose value at the end of
## the case differs from its value at the start (after the setup; a per-entity variable of an
## entity registered during the case from its starting value). Compared as printed; sorted.
static func changed_variables(rt: RefCounted, baseline: Dictionary) -> Array:
	var out: Array = []
	for pair in rt.vars.dump():
		var now: String = shown(pair[1]) if pair[1] != null else "-"
		var before: Variant = baseline.get(pair[0], null)
		if before == null:
			var r: Variant = rt.vars.ref(pair[0])
			var start_v: Variant = rt.vars.start(r) if r != null else null
			before = shown(start_v) if start_v != null else "-"
		if now != before:
			out.append([pair[0], now])
	return out


## Apply a setup to a fresh runtime and its mock host; returns the keys that could not be applied.
static func apply_setup(rt: RefCounted, host: RefCounted, setup: Dictionary) -> Array:
	var problems: Array = []
	var variables: Dictionary = setup.get("variables", {})
	for key in variables:
		var r: Variant = rt.vars.ref(key)
		if r != null and r["decl"].get("owner", "dialogue") == "game":
			var v: Variant = V.from_json(rt.program.type(r["decl"]["type"]), variables[key], rt.program, rt.entities)
			if v != null:
				host.values[r["key"]] = V.to_json(v)
			else:
				problems.append(key)
		elif not rt.set_variable(key, variables[key]):
			problems.append(key)
	var functions: Dictionary = setup.get("functions", {})
	for key in functions:
		host.functions[key] = functions[key]      # canonical keys, stored as written
	for key in setup.get("seen", []):
		if rt.program.check_memory_key(key, rt.entities) == "ok":
			rt.mark_seen(key)
		else:
			problems.append(key)
	return problems


## Play a case to its end (or until its inputs run out): {transcript, pending}.
static func run_script(program: RefCounted, c: Dictionary) -> Dictionary:
	var r: Runner = Runner.new(program, c)
	while r.tick():
		pass
	return {"transcript": r.out, "pending": r.pending}


class Runner:
	extends RefCounted

	var program: RefCounted
	var c: Dictionary
	var out: Array = []
	var pending: Array = []
	var host: RefCounted
	var rt: RefCounted
	var run_index: int = 0
	var input_index: int = 0
	var started: bool = false
	var step: Dictionary = {"kind": "end"}
	var steps: int = 0
	var done: bool = false
	## every dialogue-owned variable as printed right after the setup (changed_variables)
	var baseline: Dictionary = {}
	## [the current runtime's entity registry], for the host's command callback (no reference cycle)
	var ents: Array = [null]

	## A runner for a case; with a snapshot (snapshot()), it continues from there in a fresh
	## runtime over the snapshot's host.
	func _init(p_program: RefCounted, p_case: Dictionary, snapshot: Variant = null) -> void:
		program = p_program
		c = p_case
		host = snapshot["host"] if snapshot != null else BdfConformance.MockHostScript.new(program)
		var lines: Array = out
		var prog: RefCounted = program
		var holder: Array = ents
		host.on_command = func(cmd: Dictionary) -> void: lines.append(BdfConformance.command_line(cmd, prog, holder[0]))
		host.on_ended = func(e: Dictionary) -> void:
			if e.get("abandoned", false):
				lines.append("= ABANDONED")
		rt = _runtime()
		if snapshot != null:
			out.append_array(snapshot["out"])
			run_index = snapshot["run"]
			input_index = snapshot["input"]
			started = snapshot["started"]
			baseline = (snapshot["baseline"] as Dictionary).duplicate()
			step = rt.restore(snapshot["blob"])["step"]
		else:
			BdfConformance.apply_setup(rt, host, c.get("setup", {}))
			for pair in rt.vars.dump():
				baseline[pair[0]] = BdfConformance.shown(pair[1]) if pair[1] != null else "-"

	## A fresh runtime over the host, with the ephemeral entities the game has registered.
	func _runtime() -> RefCounted:
		var lines: Array = out
		var options: Dictionary = {
			"seed": int(c.get("setup", {}).get("seed", 1)),
			"trace": func(e: Dictionary) -> void: lines.append(BdfConformance.trace_line(e)),
		}
		var r: RefCounted = BdfConformance.RuntimeScript.new(program, host, options)
		for e in host.ephemeral.values():
			r.register(e["id"], e["type"], e.get("fields", {}), e.get("variables", {}), true)
		host.entities = r.entities
		ents[0] = r.entities
		return r

	func snapshot() -> Dictionary:
		return {
			"blob": BdfConformance.json_clone(rt.save()), "host": host.clone(), "baseline": baseline.duplicate(),
			"out": out.duplicate(), "run": run_index, "input": input_index, "started": started,
		}

	## The kind of step the runner rests on (meaningful once a run has started).
	func resting() -> String:
		return step["kind"]

	## Handle one step; false when the case is over.
	func tick() -> bool:
		if done:
			return false
		var runs: Array = c["runs"]
		if run_index >= runs.size():
			_finish()
			return false
		var run: Dictionary = runs[run_index]
		if not started:
			_begin(run)
			return true
		steps += 1
		if steps > MAX_STEPS:
			_cut([])
			return false
		var s: Dictionary = step
		var inputs: Array = run.get("inputs", [])
		match s["kind"]:
			"line":
				out.append(BdfConformance.line_text(s))
				step = rt.advance()
				return true
			"command":
				step = rt.command_done()
				return true
			"suspended":
				_next_run()
				return true
			"end":
				# an abandonment was printed when the host was told (= ABANDONED)
				if not s.get("abandoned", false):
					out.append("= END" + ((" " + String(s["result"])) if s.has("result") else ""))
				_next_run()
				return true
			"options":
				var options: Array = s["options"]
				var open: Array = []
				for i in options.size():
					var o: Dictionary = options[i]
					out.append("? %d %s%s %s" % [i, o["uid"], " (locked)" if o["locked"] else "", o["text"]])
					if not o["locked"]:
						open.append(i)
				var pick: Variant = _decision(inputs, open)
				if pick == null:
					return false
				if typeof(pick) == TYPE_STRING and CONTROL.has(pick):
					return true
				var index: int = pick if typeof(pick) == TYPE_INT else -1
				var uid: String = options[index]["uid"] if index >= 0 and index < options.size() else "?"
				out.append("* %s %s" % [str(pick), uid])
				step = rt.choose(index)
				return true
			"check":
				out.append("% check " + BdfConformance.check_text(s))
				var offered: Array = ["roll"] if s["remembered"] else (s["outcomes"] as Array) + ["roll"]
				var how: Variant = _decision(inputs, offered)
				if how == null:
					return false
				if typeof(how) == TYPE_STRING and CONTROL.has(how):
					return true
				var how_text: String = str(how)
				# printed before the runtime moves on; a refused outcome is not printed
				if how_text == "roll" or (s["outcomes"] as Array).has(how_text):
					out.append("% " + (String(s["outcome"]) if how_text == "roll" else how_text))
				step = rt.check_done() if how_text == "roll" else rt.check_done(how_text if how_text != "" else "?")
				return true
		return false

	## The next input, or null (case cut, pending set) when none is left; handles the control inputs.
	func _decision(inputs: Array, offered: Array) -> Variant:
		if input_index >= inputs.size():
			_cut(offered)
			return null
		var i: Variant = inputs[input_index]
		if typeof(i) == TYPE_FLOAT and float(i) == floor(float(i)):
			i = int(i)
		input_index += 1
		if typeof(i) != TYPE_STRING:
			return i
		match i:
			"reload":
				out.append("@ reload")
				var blob: Variant = BdfConformance.json_clone(rt.save())
				rt = _runtime()
				step = rt.restore(blob)["step"]
			"stop":
				out.append("@ stop")
				step = rt.stop()
			"leave":
				out.append("@ leave")
				_next_run()
			"interrupt":
				out.append("@ interrupt")
				step = rt.interrupt()
				if step["kind"] == "suspended":
					out.append("= SUSPENDED")
					_next_run()
		return i

	func _begin(run: Dictionary) -> void:
		started = true
		input_index = 0
		steps = 0
		if run.has("evaluate"):
			var spec: Dictionary = run["evaluate"]
			var args: Dictionary = spec.get("args", {})
			var decl: Dictionary = program.schema_rules.get(spec["rule"], {})
			var params: Array = decl.get("params", [])
			var line: String = "@ evaluate " + String(spec["rule"])
			for k in V.sorted_keys(args):
				line += " %s=%s" % [k, _scalar(args[k], V.arg_type(params, k))]
			out.append(line)
			var r: Dictionary = rt.evaluate(spec["rule"], args)
			out.append(("= VALUE " + _scalar(r["value"], decl.get("returns", null))) if r["ok"] else ("= ERROR " + String(r["error"]["code"])))
			_next_run()
			return
		if run.has("bark"):
			var spec: Dictionary = run["bark"]
			var found: Variant = rt.find(spec["entity"], spec["tag"])
			out.append("@ bark %s %s -> %s" % [spec["entity"], spec["tag"], found["conversation"] if found != null else "none"])
			if found != null:
				var lines: Array = out
				var r: Variant = rt.bark(spec["entity"], spec["tag"], func(l: Dictionary) -> void: lines.append(BdfConformance.line_text(l)))
				if r != null:
					out.append("= END" + ((" " + String(r["result"])) if r.has("result") else ""))
			_next_run()
			return
		if run.has("resume"):
			out.append("@ resume")
			var ok: bool = rt.parked != null and not rt.is_running()
			step = rt.resume()
			if not ok:
				_next_run()
			return
		if run.has("stop"):
			out.append("@ stop parked")
			rt.stop("parked")
			_next_run()
			return
		if run.has("register"):
			var e: Dictionary = run["register"]
			out.append("@ register %s %s%s" % [e["id"], e["type"], " ephemeral" if e.get("ephemeral", false) else ""])
			var r: Dictionary = rt.register(e["id"], e["type"], e.get("fields", {}), e.get("variables", {}), e.get("ephemeral", false))
			if r["ok"] and e.get("ephemeral", false):
				host.ephemeral[e["id"]] = e
			_next_run()
			return
		if run.has("unregister"):
			out.append("@ unregister " + String(run["unregister"]))
			if rt.unregister(run["unregister"])["ok"]:
				host.ephemeral.erase(run["unregister"])
			_next_run()
			return
		if run.has("run"):
			var spec: Dictionary = run["run"]
			out.append("@ run " + BdfConformance.start_text(spec, program, rt.entities))
			var opts: Dictionary = spec.duplicate()
			opts.erase("conversation")
			var r: Dictionary = rt.run(spec["conversation"], opts)
			for cmd in r["commands"]:
				out.append(BdfConformance.command_line(cmd, program, rt.entities))
			out.append("= END" + ((" " + String(r["result"])) if r.has("result") else ""))
			_next_run()
			return
		var start: Dictionary
		if run.has("find"):
			var spec: Dictionary = run["find"]
			var found: Variant = rt.find(spec["entity"], spec["tag"])
			out.append("@ find %s %s -> %s" % [spec["entity"], spec["tag"], found["conversation"] if found != null else "none"])
			if found == null:
				_next_run()
				return
			start = {"conversation": found["conversation"], "partner": spec["entity"]}
		else:
			start = run["start"]
			out.append("@ start " + BdfConformance.start_text(start, program, rt.entities))
		var opts: Dictionary = start.duplicate()
		opts.erase("conversation")
		step = rt.start(start["conversation"], opts)

	func _scalar(j: Variant, type_name: Variant) -> String:
		return BdfConformance.scalar_text(program, rt.entities, j, type_name)

	func _next_run() -> void:
		run_index += 1
		started = false

	func _cut(offered: Array) -> void:
		out.append("= END cut")
		pending = offered
		_finish()

	func _finish() -> void:
		if done:
			return
		done = true
		var errors: int = 0
		for l in out:
			if String(l).begins_with("# "):
				errors += 1
		out.append("errors=%d" % errors)
		for pair in BdfConformance.changed_variables(rt, baseline):
			out.append("var %s=%s" % [pair[0], pair[1]])
		for k in _sorted_keys(rt.seen):
			if int(rt.seen[k]) > 0:
				out.append("seen %s=%d" % [k, int(rt.seen[k])])
		for k in _sorted_keys(rt.checks):
			out.append("check %s=%s" % [k, rt.checks[k]["outcome"]])
		for k in _sorted_keys(host.reads):
			out.append("read " + String(k))
		for k in _sorted_keys(host.calls):
			out.append("call " + String(k))
		for w in host.write_log:
			out.append("write %s=%s" % [w[0], _scalar(w[1], w[2])])

	static func _sorted_keys(d: Dictionary) -> Array:
		var keys: Array = d.keys()
		keys.sort()
		return keys
