# =============================================================================
# tests/run_conformance.gd — headless acceptance test for the BDF 0.4 Godot port.
#
#   godot --headless --path godot -s res://tests/run_conformance.gd
#
# Two parts, so a failure points at the right layer:
#   1. direct unit checks — evaluator node kinds and the failure rule, number
#      printing, LCG states for a seed, each pick mode's order for a known
#      seed, plural/select rendering — with expected values computed by the
#      TypeScript reference (src/bdf4), not guessed;
#   2. every conformance case in res://data/wayside.expected.json replayed
#      against res://data/wayside.bdfpack, compared line by line.
#
# Prints a per-group pass summary (by conversation/feature) and, for the first
# 15 failing cases, the case name and the first differing line (index,
# expected, actual). Exit code 0 only when everything passes.
#
# Scripts run with -s may start before Godot has built its global class
# cache, so everything is reached through preload() constants.
# =============================================================================
extends SceneTree

const BdfProgramScript = preload("res://addons/bdf/bdf_program.gd")
const BdfConformanceScript = preload("res://addons/bdf/bdf_conformance.gd")
const UnitChecks = preload("res://tests/unit_checks.gd")

const PACK_PATH: String = "res://data/wayside.bdfpack"
const EXPECTED_PATH: String = "res://data/wayside.expected.json"
const MAX_REPORTED: int = 15


func _init() -> void:
	var program: BdfProgramScript = BdfProgramScript.new()
	if not program.load_dir(PACK_PATH):
		printerr("cannot load the pack: ", program.load_error)
		quit(1)
		return
	var units: Dictionary = UnitChecks.run(program)
	print("unit checks: %d passed, %d failed" % [units["passed"], units["failed"]])
	for f in units["failures"]:
		print("  UNIT FAIL  ", f)
	var cases_ok: bool = _run_cases(program)
	print("")
	if units["failed"] == 0 and cases_ok:
		print("ALL PASSED")
		quit(0)
	else:
		print("FAILED (unit checks: %s, conformance: %s)" % ["ok" if units["failed"] == 0 else "FAIL", "ok" if cases_ok else "FAIL"])
		quit(1)


## The group a case is summarised under: its conversation or feature (the label before " [").
static func group_of(case_name: String) -> String:
	var cut: int = case_name.find(" [")
	return case_name.substr(0, cut) if cut >= 0 else case_name


## The first line where two transcripts differ: {index, expected, actual}, or {} when equal.
static func first_difference(expected: Array, actual: Array) -> Dictionary:
	var n: int = maxi(expected.size(), actual.size())
	for i in n:
		var e: String = String(expected[i]) if i < expected.size() else "<end of transcript>"
		var a: String = String(actual[i]) if i < actual.size() else "<end of transcript>"
		if e != a:
			return {"index": i, "expected": e, "actual": a}
	return {}


func _run_cases(program: RefCounted) -> bool:
	var text: String = FileAccess.get_file_as_string(EXPECTED_PATH)
	var data: Variant = JSON.parse_string(text)
	if typeof(data) != TYPE_DICTIONARY:
		printerr("cannot read ", EXPECTED_PATH)
		return false
	if data.get("content", "") != program.content_hash:
		print("note: the expected file was made with another pack index (content hash differs)")
	var cases: Array = data["cases"]
	var groups: Dictionary = {}
	var failures: Array = []
	var started: int = Time.get_ticks_msec()
	for c in cases:
		var got: Array = BdfConformanceScript.run_script(program, c)["transcript"]
		var diff: Dictionary = first_difference(c["transcript"], got)
		var g: String = group_of(c["name"])
		if not groups.has(g):
			groups[g] = [0, 0]
		groups[g][1] += 1
		if diff.is_empty():
			groups[g][0] += 1
		else:
			failures.append([c["name"], diff])
	print("")
	print("conformance: %d cases in %d ms" % [cases.size(), Time.get_ticks_msec() - started])
	for g in groups:
		var mark: String = "ok  " if groups[g][0] == groups[g][1] else "FAIL"
		print("  %s %3d/%-3d %s" % [mark, groups[g][0], groups[g][1], g])
	for i in mini(failures.size(), MAX_REPORTED):
		var f: Array = failures[i]
		print("")
		print("FAIL: ", f[0])
		print("  line %d" % f[1]["index"])
		print("  expected: ", f[1]["expected"])
		print("  actual:   ", f[1]["actual"])
	print("")
	var lines: int = 0
	for c in cases:
		lines += (c["transcript"] as Array).size()
	print("%d of %d cases match the reference (%d transcript lines compared)" % [cases.size() - failures.size(), cases.size(), lines])
	return failures.is_empty()
