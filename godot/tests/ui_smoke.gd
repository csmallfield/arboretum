# =============================================================================
# tests/ui_smoke.gd — drives the sample player without a person.
#
# The conformance runner proves the runtime; this proves the game around it at
# least starts, plays every conversation to an end through the same view code a
# player uses, and runs the in-game permutation check. Run it with a display
# (it saves screenshots when BDF_SHOTS is set to a folder) or headless:
#
#   godot --headless --path godot -s res://tests/ui_smoke.gd
#
# Exit code 0 only if every conversation reached an end and the in-game
# conformance run reported no failures.
# =============================================================================
extends SceneTree

var _shots: String = OS.get_environment("BDF_SHOTS")


var _elapsed: float = 0.0


func _initialize() -> void:
	_run.call_deferred()


# A script error aborts the coroutine below without quitting; never hang.
func _process(delta: float) -> bool:
	_elapsed += delta
	if _elapsed > 120.0:
		printerr("UI SMOKE FAIL: timed out (a script error above probably stopped the run)")
		quit(1)
	return false


func _frames(n: int) -> void:
	for i in n:
		await process_frame


func _shot(name: String) -> void:
	if _shots == "":
		return
	await _frames(3)
	var img: Image = root.get_viewport().get_texture().get_image()
	if img != null:
		img.save_png(_shots.path_join(name + ".png"))


func _run() -> void:
	var main: Node = (load("res://main.tscn") as PackedScene).instantiate()
	root.add_child(main)
	await _frames(5)
	await _shot("1-list")

	var failed: Array = []
	var keys: Array = main.project.conversation_keys()
	for conv_key in keys:
		main._play(conv_key)
		await _frames(2)
		var view: Node = main._dialogue
		var guard: int = 0
		while guard < 200:
			guard += 1
			var step: Dictionary = main.runtime.step
			var kind: String = str(step.get("type", ""))
			if kind == "line":
				view._on_continue()
			elif kind == "menu":
				var pick: int = -1
				var options: Array = step.get("options", [])
				# take the last open option: by convention the way out of a loop
				for i in options.size():
					if not options[i].get("locked", false):
						pick = i
				if pick < 0:
					break
				view._on_choose(pick)
			elif kind == "check":
				view._on_roll()
			else:
				break
			await process_frame
		var end_step: Dictionary = main.runtime.step
		if str(end_step.get("type", "")) != "end" or str(end_step.get("reason", "")) != "ends_conversation":
			failed.append("%s ended as %s" % [conv_key, str(end_step)])
		if conv_key == "sampler:300" or conv_key == "sampler:600":
			await _shot("2-played-" + str(conv_key).replace(":", "_"))

	# a menu and a check, left open for the screenshot
	main._play("sampler:300")
	main._dialogue._on_continue()
	await _shot("3-menu")
	main._play("sampler:600")
	main._dialogue._on_continue()
	main._dialogue._on_choose(0)
	await _shot("4-check")

	main._on_conformance_pressed()
	var waited: int = 0
	while main._conformance._running and waited < 2000:
		waited += 1
		await process_frame
	await _shot("5-conformance")
	if main._conformance._running:
		failed.append("in-game conformance run did not finish")
	if main._conformance._failures.size() > 0:
		failed.append("in-game conformance: %d failures" % main._conformance._failures.size())

	for f in failed:
		printerr("UI SMOKE FAIL: ", f)
	print("ui smoke: %d conversations played, %d problems" % [keys.size(), failed.size()])
	quit(1 if failed.size() > 0 else 0)
