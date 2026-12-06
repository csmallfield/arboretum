# =============================================================================
# tests/ui_smoke.gd — drives the sample game without a person, through its
# own view and controller code (the signals the buttons emit, the methods the
# panels call).
#
#   godot --headless --path godot -s res://tests/ui_smoke.gd
#   BDF_SHOTS=/tmp/shots xvfb-run -a -s "-screen 0 1100x720x24" \
#       godot --path godot --rendering-driver opengl3 -s res://tests/ui_smoke.gd
#
# It talks to every authored NPC through dispatch and plays each startable
# conversation to an end; buys an ale (a blocking play_anim held until its
# handler finishes, give_item changing the inventory) and forces a check;
# registers a generated pedlar and talks to it; interrupts Marta with the
# raid (parked, another scene, Resume through on_resume) and is refused by
# Bryn (interrupt: never); saves and loads mid-conversation; runs the
# event-system panel; and runs the in-game permutation check. Screenshots go
# to $BDF_SHOTS when it is set. A watchdog quits with an error if a script
# error stops the run. Exit code 0 only if every check held.
# =============================================================================
extends SceneTree

const TIMEOUT_SECONDS: float = 300.0

var _shots: String = OS.get_environment("BDF_SHOTS")
var _elapsed: float = 0.0
var _problems: Array = []
var _checks: int = 0
var main: Node


func _initialize() -> void:
	_run.call_deferred()


# A script error aborts the coroutine below without quitting; never hang.
func _process(delta: float) -> bool:
	_elapsed += delta
	if _elapsed > TIMEOUT_SECONDS:
		printerr("UI SMOKE FAIL: timed out (a script error above probably stopped the run)")
		quit(1)
	return false


func _frames(n: int) -> void:
	for i in n:
		await process_frame


func _shot(shot_name: String) -> void:
	if _shots == "":
		return
	await _frames(4)
	var img: Image = root.get_viewport().get_texture().get_image()
	if img != null:
		img.save_png(_shots.path_join(shot_name + ".png"))


func _expect(ok: bool, what: String) -> void:
	_checks += 1
	if not ok:
		_problems.append(what)
		printerr("UI SMOKE FAIL: ", what)


func _step() -> Dictionary:
	return main.runtime.step


## Wait (in real time) until the runtime leaves `step`, at most `seconds`.
func _wait_leave(step: Dictionary, seconds: float) -> bool:
	var until: int = Time.get_ticks_msec() + int(seconds * 1000.0)
	while is_same(main.runtime.step, step) and Time.get_ticks_msec() < until:
		await process_frame
	return not is_same(main.runtime.step, step)


## Play the current dialogue to its end through the view: lines continue, menus take the last
## open option (by convention the way out), checks are accepted, blocking commands finish by
## themselves (or Done is pressed). Returns the final step kind.
func _play_to_end(label: String) -> String:
	var view: Node = main._view
	for guard in 300:
		var s: Dictionary = _step()
		match s["kind"]:
			"line":
				view.continue_pressed.emit()
			"options":
				var pick: int = -1
				for i in s["options"].size():
					if not s["options"][i]["locked"]:
						pick = i
				view._choose(pick)
			"check":
				view.check_accepted.emit()
			"command":
				if not await _wait_leave(s, 4.0):
					view.command_done_pressed.emit()
			_:
				return s["kind"]
		await process_frame
	_expect(false, "%s did not reach an end in 300 steps" % label)
	return _step()["kind"]


func _option_index(text_start: String) -> int:
	var s: Dictionary = _step()
	if s["kind"] != "options":
		return -1
	for i in s["options"].size():
		if String(s["options"][i]["text"]).begins_with(text_start):
			return i
	return -1


func _errors_with(code: String, since: int) -> int:
	var n: int = 0
	for i in range(since, main.runtime.errors.size()):
		if main.runtime.errors[i]["code"] == code:
			n += 1
	return n


func _run() -> void:
	main = (load("res://main.tscn") as PackedScene).instantiate()
	root.add_child(main)
	await _frames(6)
	_expect(main.runtime != null, "the Wayside pack loaded")
	await _shot("01-start")

	# ── Marta, scripted: a blocking command with a handler, then a check ──
	main.talk_to("marta")
	await process_frame
	_expect(main._view._title.text.contains("inn/marta_greeting"), "dispatch sends Marta to inn/marta_greeting")
	main._view.continue_pressed.emit()
	await process_frame
	_expect(_step()["kind"] == "options", "Marta's hub is a menu")
	var locked: int = 0
	for o in _step().get("options", []):
		if o["locked"]:
			locked += 1
	_expect(locked > 0, "the hub shows a locked option")
	await _shot("02-options")
	var ale: int = _option_index("Pour me an ale")
	main._view._choose(ale)
	await process_frame
	var waiting: Dictionary = _step()
	_expect(waiting["kind"] == "command" and waiting["command"]["cmd"] == "play_anim", "pouring an ale waits on the blocking play_anim")
	await _frames(3)
	_expect(is_same(_step(), waiting), "the dialogue is still held a few frames later")
	await _shot("03-command-waiting")
	_expect(await _wait_leave(waiting, 4.0), "play_anim's handler finished the command by itself")
	_expect(main.world.item_count("ale") == 1, "give_item put an ale in the inventory")
	main._view.continue_pressed.emit()
	await process_frame
	main._view._choose(_option_index("I need a room"))
	await process_frame
	main._view.continue_pressed.emit()
	await process_frame
	main._view._choose(_option_index("Six?"))
	await process_frame
	_expect(_step()["kind"] == "check", "haggling is a check")
	await _shot("04-check")
	main._view.check_forced.emit("success")
	await process_frame
	_expect(main.runtime.checks.size() > 0, "the forced outcome is remembered")
	_expect(await _play_to_end("Marta (scripted)") == "end", "Marta's greeting ends")

	# ── every authored NPC through dispatch ──
	for entity_id in main.speakers():
		if main.runtime.entities.registered.has(entity_id):
			continue
		var found: Variant = main.peek_talk(entity_id)
		if found == null:
			continue
		main.talk_to(entity_id)
		await process_frame
		_expect(await _play_to_end("talk to " + entity_id) == "end", "talking to %s reaches an end" % entity_id)
		main.bark(entity_id)

	# ── every startable conversation ──
	var started: int = 0
	for item in main.startable():
		main.start_conversation(item["address"], item["options"])
		await process_frame
		_expect(await _play_to_end(item["address"]) == "end", "%s reaches an end" % item["address"])
		started += 1
	_expect(started >= 7, "every scene and bark can be started (%d)" % started)

	# ── a generated NPC, through the generic conversations ──
	main.world.raid_stage = "quiet"
	main.world.notify()
	main.register_generated(false)
	await process_frame
	var pedlar: String = ""
	for entity_id in main.runtime.entities.registered:
		pedlar = entity_id
	_expect(pedlar.begins_with("gen:pedlar_"), "a pedlar was registered")
	main.talk_to(pedlar)
	await process_frame
	_expect(main._view._title.text.contains("road/wandering_pedlar"), "dispatch sends the generated pedlar to road/wandering_pedlar")
	main._view.continue_pressed.emit()
	await _shot("05-generated-npc")
	_expect(await _play_to_end("the pedlar") == "end", "the pedlar's conversation ends")
	main.register_generated(true)
	await process_frame
	var wren: String = ""
	for entity_id in main.runtime.entities.registered:
		wren = entity_id
	_expect(main.runtime.entities.is_ephemeral(wren), "an ephemeral pedlar was registered")
	main.unregister_generated(wren)
	_expect(not main.runtime.entities.entries.has(wren), "and unregistered")

	# ── interruptions: suspend + resume through on_resume, and a refusal ──
	main.world.raid_stage = "quiet"
	main.world.notify()
	main.talk_to("marta")
	await process_frame
	main.interrupt_raid()
	await process_frame
	_expect(main.runtime.parked != null, "the raid parks Marta's greeting (interrupt: suspend)")
	_expect(main._view._title.text.begins_with("Raid!"), "another scene plays while it is parked")
	await _shot("06-interrupted")
	_expect(await _play_to_end("the raid scene") == "end", "the interrupting scene ends")
	_expect(not main._view._resume_btn.disabled, "Resume is offered")
	main.resume_parked()
	await process_frame
	_expect(main.runtime.parked == null and main.runtime.is_running(), "resume() brings Marta back")
	await _shot("07-resumed")
	_expect(await _play_to_end("Marta resumed") == "end", "the resumed greeting ends")
	main.world.raid_stage = "quiet"
	main.world.notify()
	main.talk_to("bryn")
	await process_frame
	var before: int = main.runtime.errors.size()
	main.interrupt_raid()
	_expect(_errors_with("interrupt.refused", before) == 1 and main.runtime.is_running(), "Bryn refuses the interruption (interrupt: never)")
	_expect(await _play_to_end("Bryn") == "end", "Bryn's deal ends")

	# ── save and load mid-conversation ──
	main.world.raid_stage = "quiet"
	main.world.notify()
	main.talk_to("marta")
	await process_frame
	main._view.continue_pressed.emit()
	await process_frame
	var saved_step: Dictionary = _step()
	main.save_game()
	var coins_at_save: int = main.world.coins
	main._view._choose(_option_index("Pour me an ale"))
	await process_frame
	main.world.coins = 99
	main.load_game()
	await process_frame
	var loaded: Dictionary = _step()
	_expect(loaded["kind"] == "options" and str(loaded["options"]) == str(saved_step["options"]), "loading restores the menu the save was made at")
	_expect(main.world.coins == coins_at_save, "loading restores the game's own world state too")
	await _shot("08-loaded")
	_expect(await _play_to_end("Marta after load") == "end", "the loaded conversation plays on to its end")

	# ── the event-system corner ──
	main._side.current_tab = 2
	await process_frame
	main.world.raid_stage = "spotted"
	main.world.notify()
	for b in main._side._events_box.find_children("*", "Button", true, false):
		(b as Button).pressed.emit()
	await process_frame
	var events: String = main._side.event_text()
	_expect(events.contains("raid_news() = true"), "evaluate raid_news() through the panel")
	_expect(events.contains("haggle_bonus(") and events.contains("run inn/raid_reaction"), "evaluate haggle_bonus and run raid_reaction through the panel")
	main._state._edit_toggle.button_pressed = true
	main.trace_on = true
	main.start_conversation("shared/barter", {})
	await _shot("09-events-trace-edit")
	main._state._edit_toggle.button_pressed = false
	main.trace_on = false
	main._side.current_tab = 0

	# ── the in-game permutation check ──
	main.run_permutations()
	var waited: int = 0
	while main._conformance.running and waited < 20000:
		waited += 1
		await process_frame
	_expect(not main._conformance.running, "the in-game permutation run finished")
	_expect(main._conformance.cases.size() == 199 and main._conformance.failures.is_empty(), "in-game: %d cases, %d failures" % [main._conformance.cases.size(), main._conformance.failures.size()])
	await _shot("10-permutations")

	print("ui smoke: %d checks, %d problems, %d runtime errors in the session" % [_checks, _problems.size(), main.runtime.errors.size()])
	quit(1 if _problems.size() > 0 else 0)
