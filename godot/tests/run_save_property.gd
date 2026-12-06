# =============================================================================
# tests/run_save_property.gd — the save/restore property, in Godot.
#
#   godot --headless --path godot -s res://tests/run_save_property.gd
#
# Port of the reference's property (src/bdf4/__tests__/save.test.ts): at
# EVERY step of EVERY Wayside conformance case, save, restore into a fresh
# runtime over a copy of the game state (the save goes through JSON, as it
# would through a file), finish the case, and require the identical
# remaining transcript. Restoring presents the resting step again, rendering
# its text now, which may read the host again: host `read` and `call` counts
# are the one part of a transcript a restore may change, so — exactly as the
# reference does — those lines are ignored and nothing else.
#
# Also required, as in the reference: more than three restores per case on
# average; restores while resting on a blocking command inside an option's
# `do` both in an included and in a called conversation; and restores while
# a dialogue is parked (alone and beside a running one), while waiting on a
# blocking deferred command, and with registered entities in the save.
# Exit code 0 only when all of it holds.
# =============================================================================
extends SceneTree

const BdfProgramScript = preload("res://addons/bdf/bdf_program.gd")
const BdfConformanceScript = preload("res://addons/bdf/bdf_conformance.gd")

const PACK_PATH: String = "res://data/wayside.bdfpack"
const EXPECTED_PATH: String = "res://data/wayside.expected.json"
const MAX_REPORTED: int = 15


static func hostless(t: Array) -> Array:
	var out: Array = []
	for line in t:
		var s: String = line
		if not (s.begins_with("read ") or s.begins_with("call ")):
			out.append(s)
	return out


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
			var want: Array = hostless(c["transcript"])
			var got: Array = hostless(resumed.out)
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
				if top["phase"] == "command" and top.has("option"):
					in_option_do[stack[stack.size() - 2]["phase"]] = true
	var ms: int = Time.get_ticks_msec() - started
	print("save/restore property: %d cases, %d restores in %d ms" % [cases.size(), restores, ms])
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


static func _first_difference(expected: Array, actual: Array) -> Dictionary:
	var n: int = maxi(expected.size(), actual.size())
	for i in n:
		var e: String = String(expected[i]) if i < expected.size() else "<end of transcript>"
		var a: String = String(actual[i]) if i < actual.size() else "<end of transcript>"
		if e != a:
			return {"index": i, "expected": e, "actual": a}
	return {}
