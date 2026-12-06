# =============================================================================
# tests/run_save_property.gd — the save/restore property, in Godot.
#
#   godot --headless --path godot -s res://tests/run_save_property.gd
#
# Port of the reference's property (src/bdf4/__tests__/save.test.ts): at
# EVERY step of EVERY Wayside conformance case, save, restore into a fresh
# runtime over a copy of the game state (the save goes through JSON, as it
# would through a file), finish the case, and require the identical
# remaining transcript, every line of it. Restoring presents the resting step
# again, rendering its text now, which may read the host again; transcripts
# record which host values were read, not how often (spec §17), so nothing
# is ignored.
#
# Also required, as in the reference: more than three restores per case on
# average; restores while resting on a blocking command inside an option's
# `do` both in an included and in a called conversation; and restores while
# a dialogue is parked (alone and beside a running one), while waiting on a
# blocking deferred command, and with registered entities in the save.
#
# Cross-implementation (spec §10.4: both implementations read and write the
# same blob): for every point of data/wayside.saves.json — (case, step, from,
# blob), made by the reference — this runtime's own blob at that step must
# equal the reference's (as JSON values), and the reference's blob, restored
# here, must continue the case with the reference transcript. The blobs this
# runtime made at those points are written to res://.godot/wayside.saves.godot.json,
# which the reference's tests restore in turn (src/bdf4/__tests__/examples.test.ts).
# Also: retry: after_change compares a check's input and difficulty as the
# value printer prints them (spec §5.6), so a non-terminating float input
# (1/3, data/after_change.pack.json, made by the reference from
# src/bdf4/__tests__/after-change-case.ts) survives a save, a JSON round trip
# through Godot's writer (15 significant digits) and a restore, and an input
# an ulp away, without re-rolling.
# Exit code 0 only when all of it holds.
# =============================================================================
extends SceneTree

const BdfProgramScript = preload("res://addons/bdf/bdf_program.gd")
const BdfConformanceScript = preload("res://addons/bdf/bdf_conformance.gd")
const BdfRuntimeScript = preload("res://addons/bdf/bdf_runtime.gd")
const BdfMockHostScript = preload("res://addons/bdf/bdf_mock_host.gd")

const PACK_PATH: String = "res://data/wayside.bdfpack"
const EXPECTED_PATH: String = "res://data/wayside.expected.json"
const SAVES_PATH: String = "res://data/wayside.saves.json"
const AFTER_CHANGE_PATH: String = "res://data/after_change.pack.json"
const FROM_GODOT_PATH: String = "res://.godot/wayside.saves.godot.json"
const MAX_REPORTED: int = 15


func _init() -> void:
	var program: BdfProgramScript = BdfProgramScript.new()
	if not program.load_dir(PACK_PATH):
		printerr("cannot load the pack: ", program.load_error)
		quit(1)
		return
	var data: Variant = JSON.parse_string(FileAccess.get_file_as_string(EXPECTED_PATH))
	var cases: Array = data["cases"]
	var started: int = Time.get_ticks_msec()
	var restores: int = 0
	var failures: Array = []
	var in_option_do: Dictionary = {}
	var states: Dictionary = {}
	for c in cases:
		var r: RefCounted = BdfConformanceScript.Runner.new(program, c)
		var snapshots: Array = []
		while true:
			# a save after the dialogue ended restores to an end step without its result (the host
			# already had it), so the property is checked at every other step
			if r.resting() != "end":
				snapshots.append(r.snapshot())
			if not r.tick():
				break
		if r.out != c["transcript"]:
			failures.append([c["name"], "straight replay", r.out.size()])
			continue
		for s in snapshots:
			var at_line: int = (s["out"] as Array).size()
			var blob: Dictionary = s["blob"]
			var resumed: RefCounted = BdfConformanceScript.Runner.new(program, c, s)
			while resumed.tick():
				pass
			restores += 1
			var want: Array = c["transcript"]
			var got: Array = resumed.out
			if want != got:
				failures.append([c["name"], "restored after %d lines" % at_line, _first_difference(want, got)])
			# where the save rested
			if blob.has("parked"):
				states["parked beside a running dialogue" if not (blob["stack"] as Array).is_empty() else "parked"] = true
			if blob.has("closing") and blob["closing"].has("waiting"):
				states["waiting on a deferred blocking command"] = true
			if not (blob["entities"] as Array).is_empty():
				states["registered entities"] = true
			var stack: Array = blob["stack"]
			if stack.size() > 1:
				var top: Dictionary = stack[stack.size() - 1]
				var rest: Dictionary = top.get("rest", {})
				if rest.get("kind", "") == "command" and rest.get("in", "") == "option":
					# the caller waits; its node says on what: a Call (a call) or a Choice (an include)
					var below: Dictionary = stack[stack.size() - 2]
					var node: Variant = program.conversation(below["conversation"])["nodes"].get(below["node"], {})
					in_option_do["call" if node.get("type", "") == "call" else "include"] = true
	var ms: int = Time.get_ticks_msec() - started
	print("save/restore property: %d cases, %d restores in %d ms" % [cases.size(), restores, ms])
	var cross: Dictionary = _cross_implementation(program, cases, failures)
	var retry_problem: String = _after_change_survives_reload()
	if retry_problem != "":
		failures.append(["retry: after_change across a save", retry_problem, 0])
	else:
		print("retry: after_change with a float input of 1/3: not re-rolled after save, JSON round trip and restore, nor an ulp away")
	var refused: Array = _save_refused_inside_callbacks(program, cases)
	if refused.is_empty() or refused.has(false):
		failures.append(["save() inside a host callback", "was not refused: %s" % str(refused), 0])
	else:
		print("save() from inside a host callback: refused all %d times (save.refused)" % refused.size())
	print("cross-implementation: %d reference blobs equal this runtime's and restore here; written to %s" % [cross["points"], FROM_GODOT_PATH])
	var problems: Array = []
	if restores <= cases.size() * 3:
		problems.append("only %d restores for %d cases" % [restores, cases.size()])
	var where: Array = in_option_do.keys()
	where.sort()
	if where != ["call", "include"]:
		problems.append("restores inside an option's blocking command happened under %s, not [call, include]" % str(where))
	var kinds: Array = states.keys()
	kinds.sort()
	var want_kinds: Array = ["parked", "parked beside a running dialogue", "registered entities", "waiting on a deferred blocking command"]
	if kinds != want_kinds:
		problems.append("saves rested in %s, not all of %s" % [str(kinds), str(want_kinds)])
	print("  rested inside an option's blocking command under: %s" % str(where))
	print("  rested: %s" % ", ".join(PackedStringArray(kinds)))
	for i in mini(failures.size(), MAX_REPORTED):
		var f: Array = failures[i]
		print("")
		print("FAIL: %s (%s)" % [f[0], f[1]])
		if typeof(f[2]) == TYPE_DICTIONARY:
			print("  line %d" % f[2]["index"])
			print("  expected: ", f[2]["expected"])
			print("  actual:   ", f[2]["actual"])
	for p in problems:
		print("FAIL: ", p)
	print("")
	if failures.is_empty() and problems.is_empty():
		print("ALL PASSED")
		quit(0)
	else:
		print("FAILED (%d failing restores, %d other problems)" % [failures.size(), problems.size()])
		quit(1)


## The after_change check (see the header): "" when it holds, else what went wrong.
func _after_change_survives_reload() -> String:
	var files: Variant = JSON.parse_string(FileAccess.get_file_as_string(AFTER_CHANGE_PATH))
	var program: RefCounted = BdfProgramScript.new()
	if typeof(files) != TYPE_DICTIONARY or not program.load_files(files):
		return "cannot load " + AFTER_CHANGE_PATH
	var host_a: RefCounted = BdfMockHostScript.new(program)
	var a: RefCounted = BdfRuntimeScript.new(program, host_a)
	host_a.entities = a.entities
	var first: Dictionary = a.start("main")
	if first.get("kind", "") != "check" or first.get("remembered", true):
		return "the first visit should propose a fresh check, got %s" % str(first)
	a.check_done("tails")
	var blob: Variant = JSON.parse_string(JSON.stringify(a.save()))      # Godot's writer: 15 significant digits
	var rec: Variant = blob["checks"].values()[0] if not (blob["checks"] as Dictionary).is_empty() else null
	if rec == null or rec.get("input", null) != "0.3333" or rec.get("difficulty", null) != "0.25":
		return "the saved check should keep its values as printed text, got %s" % str(rec)
	var host_b: RefCounted = BdfMockHostScript.new(program)
	var b: RefCounted = BdfRuntimeScript.new(program, host_b)
	host_b.entities = b.entities
	var report: Dictionary = b.restore(blob)
	if not report.get("ok", false) or not (report.get("errors", []) as Array).is_empty():
		return "restore: %s" % str(report)
	# the game's float comes back an ulp away: grit = 3 · (1/3 + 1 ulp)
	var bytes: PackedByteArray = PackedByteArray()
	bytes.resize(8)
	bytes.encode_double(0, 1.0 / 3.0)
	bytes.encode_s64(0, bytes.decode_s64(0) + 1)
	var off: float = bytes.decode_double(0)
	if off == 1.0 / 3.0:
		return "could not make a value an ulp away"
	host_b.values["grit"] = off * 3.0
	var again: Dictionary = b.choose(0)
	if again.get("kind", "") != "check" or not again.get("remembered", false) or again.get("outcome", "") != "tails":
		return "after the reload the check re-rolled: %s" % str(again)
	b.check_done()
	host_b.values["grit"] = 2.0
	var changed: Dictionary = b.choose(0)
	if changed.get("kind", "") != "check" or changed.get("remembered", true):
		return "a value that prints differently should be a change: %s" % str(changed)
	return ""


## save() from inside the host's command callback must be refused (null): the runtime is not resting.
func _save_refused_inside_callbacks(program: RefCounted, cases: Array) -> Array:
	var results: Array = []
	for c in cases:
		var r: RefCounted = BdfConformanceScript.Runner.new(program, c)
		var holder: Array = [r]
		var printing: Callable = r.host.on_command
		r.host.on_command = func(cmd: Dictionary) -> void:
			printing.call(cmd)
			results.append(holder[0].rt.save() == null)
		while r.tick():
			pass
		r.host.on_command = Callable()      # break the cycle runner → host → callback → runner
		holder.clear()
		if results.size() >= 20:
			break
	return results


## The shared fixture: at each point, this runtime's blob equals the reference's, and the
## reference's blob continues the case here. This runtime's blobs are written out for the reverse.
func _cross_implementation(program: RefCounted, cases: Array, failures: Array) -> Dictionary:
	var fixture: Variant = JSON.parse_string(FileAccess.get_file_as_string(SAVES_PATH))
	if typeof(fixture) != TYPE_DICTIONARY:
		failures.append(["cross-implementation", "cannot read " + SAVES_PATH, 0])
		return {"points": 0}
	if fixture.get("content", "") != program.content_hash:
		failures.append(["cross-implementation", "the fixture was made with another pack", 0])
	var mine: Array = []
	var points: Array = fixture.get("points", [])
	for p in points:
		var c: Dictionary = cases[int(p["case"])]
		var label: String = "%s, step %d" % [c["name"], int(p["step"])]
		var r: RefCounted = BdfConformanceScript.Runner.new(program, c)
		for i in int(p["step"]):
			r.tick()
		var snap: Dictionary = r.snapshot()
		if (snap["out"] as Array).size() != int(p["from"]):
			failures.append([label, "cross: %d lines printed at the step, the reference %d" % [(snap["out"] as Array).size(), int(p["from"])], 0])
			continue
		var own: Variant = snap["blob"]
		if not _same_json(own, p["blob"]):
			failures.append([label, "cross: this runtime's blob differs from the reference's", {"index": 0, "expected": JSON.stringify(p["blob"]), "actual": JSON.stringify(own)}])
		var theirs: Dictionary = snap.duplicate()
		theirs["blob"] = BdfConformanceScript.json_clone(p["blob"])
		var resumed: RefCounted = BdfConformanceScript.Runner.new(program, c, theirs)
		while resumed.tick():
			pass
		if resumed.out != c["transcript"]:
			failures.append([label, "cross: the reference's blob restored here", _first_difference(c["transcript"], resumed.out)])
		mine.append({"case": int(p["case"]), "name": c["name"], "step": int(p["step"]), "from": int(p["from"]), "blob": own})
	var f: FileAccess = FileAccess.open(FROM_GODOT_PATH, FileAccess.WRITE)
	if f != null:
		f.store_string(JSON.stringify({"format": "bdf-save-cases", "version": 1, "content": program.content_hash, "points": mine}, " "))
		f.close()
	return {"points": points.size()}


## Equal as JSON values: numbers by value (JSON gives Godot floats, the runtime keeps ints),
## floats to within what a JSON round trip keeps — how a float is written is the JSON library's
## business (spec §10.4), and Godot's writer keeps 15 significant digits while its reader is not
## correctly rounded for 16–17, so 1/3 comes back an ulp or a digit away. (Nothing a transcript
## prints can tell: floats print with at most four fractional digits, §10.6.)
static func _same_json(a: Variant, b: Variant) -> bool:
	var na: bool = typeof(a) == TYPE_INT or typeof(a) == TYPE_FLOAT
	var nb: bool = typeof(b) == TYPE_INT or typeof(b) == TYPE_FLOAT
	if na or nb:
		return na and nb and absf(float(a) - float(b)) <= 1e-13 * maxf(1.0, maxf(absf(float(a)), absf(float(b))))
	if typeof(a) != typeof(b):
		return false
	if typeof(a) == TYPE_ARRAY:
		if (a as Array).size() != (b as Array).size():
			return false
		for i in (a as Array).size():
			if not _same_json(a[i], b[i]):
				return false
		return true
	if typeof(a) == TYPE_DICTIONARY:
		if (a as Dictionary).size() != (b as Dictionary).size():
			return false
		for k in a:
			if not (b as Dictionary).has(k) or not _same_json(a[k], b[k]):
				return false
		return true
	return a == b


static func _first_difference(expected: Array, actual: Array) -> Dictionary:
	var n: int = maxi(expected.size(), actual.size())
	for i in n:
		var e: String = String(expected[i]) if i < expected.size() else "<end of transcript>"
		var a: String = String(actual[i]) if i < actual.size() else "<end of transcript>"
		if e != a:
			return {"index": i, "expected": e, "actual": a}
	return {}
