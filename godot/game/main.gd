# =============================================================================
# game/main.gd — the sample game: a host implementation of the BDF 0.4
# contract around the runtime in addons/bdf/, built in code (main.tscn is
# just this script on a Control).
#
# It is deliberately small; it exists to show an engine programmer every part
# of the contract in use:
#
#   load a pack .................. load_pack()          BdfProgram + BdfRuntime + the host
#   the host ..................... game/wayside_host.gd game-owned state, functions, commands
#   command handlers by name ..... _register_command_handlers()
#   game-owned state ............. game/world.gd        edited in the state panel
#   dispatch (find) .............. talk_to()            "Talk" in the side panel
#   barks ........................ bark()
#   the step loop ................ _show() + the view's signals → advance / choose /
#                                  check_done / command_done
#   blocking commands ............ _await_command()     held until the handler (or the
#                                  player, or a short timer) finishes them
#   interruptions ................ interrupt_raid(), resume_parked()
#   save / load .................. save_game(), load_game()   the blob + the world + the
#                                  game's ephemeral NPCs, in user://
#   generated NPCs ............... register_generated(), unregister_generated()
#   rules and logic graphs ....... evaluate_rule(), run_logic()   the "Events" tab
#   conformance in-engine ........ run_permutations()
#   another pack ................. "Open pack…"
#
# The pull-loop is driven by signals here (a UI waits for clicks); README.md
# shows the same loop written with await.
# =============================================================================
extends Control

const UiTheme = preload("res://game/ui_theme.gd")
const BdfProgramScript = preload("res://addons/bdf/bdf_program.gd")
const BdfRuntimeScript = preload("res://addons/bdf/bdf_runtime.gd")
const BdfValueScript = preload("res://addons/bdf/bdf_value.gd")
const BdfHostScript = preload("res://addons/bdf/bdf_host.gd")
const World = preload("res://game/world.gd")
const WaysideHost = preload("res://game/wayside_host.gd")
const DialogueView = preload("res://game/dialogue_view.gd")
const StatePanel = preload("res://game/state_panel.gd")
const SidePanel = preload("res://game/side_panel.gd")
const ConformanceView = preload("res://game/conformance_view.gd")

const DEFAULT_PACK: String = "res://data/wayside.bdfpack"
const DEFAULT_EXPECTED: String = "res://data/wayside.expected.json"
const SAVE_PATH: String = "user://wayside_save.json"
## Wayside has no raid scene of its own: when the raid parks a dialogue, the cellar brawl
## plays as the scene that pushed in front of it.
const INTERRUPTER: Dictionary = {"conversation": "inn/cellar_dispute", "options": {"roles": {"brawler": "dov"}}}
## an unhandled blocking command finishes by itself after this long (or when Done is clicked)
const AUTO_FINISH_SECONDS: float = 1.2
const PEDLARS: Array = ["Ansel", "Wren", "Tamsin", "Corwin", "Ilse", "Dace"]

var program: RefCounted = null        # BdfProgram
var runtime: RefCounted = null        # BdfRuntime
var host: RefCounted = null           # game/wayside_host.gd
var world: RefCounted = null          # game/world.gd
var pack_path: String = ""
var trace_on: bool = false

var _view: DialogueView
var _state: StatePanel
var _side: SidePanel
var _conformance: ConformanceView
var _pack_label: Label
var _perm_btn: Button
var _fade: ColorRect
var _file_dialog: FileDialog
var _generated: int = 0
var _anim: Tween = null


func _ready() -> void:
	theme = UiTheme.build()
	_build_ui()
	load_pack(DEFAULT_PACK)


# =============================================================================
# === LAYOUT ===
# =============================================================================

func _build_ui() -> void:
	var bg: Panel = Panel.new()
	bg.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	add_child(bg)
	var margin: MarginContainer = MarginContainer.new()
	margin.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	for side in ["margin_left", "margin_right", "margin_top", "margin_bottom"]:
		margin.add_theme_constant_override(side, 10)
	add_child(margin)
	var root: VBoxContainer = VBoxContainer.new()
	root.add_theme_constant_override("separation", 8)
	margin.add_child(root)

	var bar: HBoxContainer = HBoxContainer.new()
	root.add_child(bar)
	var title: Label = Label.new()
	title.text = "BDF · Wayside"
	title.add_theme_font_size_override("font_size", 20)
	title.add_theme_color_override("font_color", UiTheme.ACCENT)
	bar.add_child(title)
	_pack_label = Label.new()
	_pack_label.add_theme_color_override("font_color", UiTheme.MUTED)
	_pack_label.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_pack_label.clip_text = true
	bar.add_child(_pack_label)
	_bar_button(bar, "Save", save_game)
	_bar_button(bar, "Load", load_game)
	_bar_button(bar, "Open pack…", func() -> void: _file_dialog.popup_centered_ratio(0.7))
	_perm_btn = _bar_button(bar, "Run all permutations", run_permutations)
	var trace: CheckButton = CheckButton.new()
	trace.text = "Trace"
	trace.focus_mode = Control.FOCUS_NONE
	trace.tooltip_text = "Show runtime errors and call/return/jump events in the dialogue log"
	trace.toggled.connect(func(on: bool) -> void: trace_on = on)
	bar.add_child(trace)

	var body: HBoxContainer = HBoxContainer.new()
	body.size_flags_vertical = Control.SIZE_EXPAND_FILL
	body.add_theme_constant_override("separation", 10)
	root.add_child(body)

	_side = SidePanel.new()
	_side.controller = self
	_side.custom_minimum_size = Vector2(290, 0)
	body.add_child(_side)

	var center: VBoxContainer = VBoxContainer.new()
	center.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	center.custom_minimum_size = Vector2(380, 0)
	body.add_child(center)
	_view = DialogueView.new()
	_view.name_of = display_name
	center.add_child(_view)
	_view.continue_pressed.connect(func() -> void: _show(runtime.advance()))
	_view.option_chosen.connect(func(i: int) -> void: _show(runtime.choose(i)))
	_view.check_accepted.connect(func() -> void: _show(runtime.check_done()))
	_view.check_forced.connect(func(o: String) -> void: _show(runtime.check_done(o)))
	_view.command_done_pressed.connect(finish_command)
	_view.interrupt_pressed.connect(interrupt_raid)
	_view.resume_pressed.connect(resume_parked)
	_conformance = ConformanceView.new()
	_conformance.visible = false
	_conformance.back_requested.connect(func() -> void: _show_dialogue())
	center.add_child(_conformance)

	var right: PanelContainer = PanelContainer.new()
	right.custom_minimum_size = Vector2(290, 0)
	body.add_child(right)
	var scroll: ScrollContainer = ScrollContainer.new()
	scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	right.add_child(scroll)
	_state = StatePanel.new()
	_state.controller = self
	scroll.add_child(_state)

	# a full-screen overlay the `fade` command dims (it lets clicks through)
	_fade = ColorRect.new()
	_fade.color = Color(0, 0, 0, 0)
	_fade.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_fade.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	add_child(_fade)

	_file_dialog = FileDialog.new()
	_file_dialog.file_mode = FileDialog.FILE_MODE_OPEN_DIR
	_file_dialog.access = FileDialog.ACCESS_FILESYSTEM
	_file_dialog.title = "Open a built BDF pack (a .bdfpack folder with index.json)"
	_file_dialog.dir_selected.connect(load_pack)
	add_child(_file_dialog)


func _bar_button(parent: Control, text: String, callback: Callable) -> Button:
	var b: Button = Button.new()
	b.text = text
	b.focus_mode = Control.FOCUS_NONE      # keep Space / Enter / digits for the dialogue
	b.pressed.connect(callback)
	parent.add_child(b)
	return b


# =============================================================================
# === THE PACK, THE HOST AND THE RUNTIME ===
# =============================================================================

## Load a built pack and make a fresh runtime (and world) for it.
func load_pack(path: String) -> void:
	var p: RefCounted = BdfProgramScript.new()
	if not p.load_dir(path):
		_view.note("Could not open %s: %s" % [path, p.load_error], UiTheme.ERROR)
		return
	program = p
	pack_path = path
	world = World.new()
	world.changed.connect(refresh)
	host = WaysideHost.new(program, world)
	# seed: a game would use a random one; a fixed one keeps this sample reproducible
	runtime = BdfRuntimeScript.new(program, host, {"seed": 7, "trace": _on_trace})
	host.bind_entities(runtime.entities)
	host.command_logged.connect(_view.log_command)
	host.command_finished.connect(_on_command_finished)
	host.dialogue_ended.connect(_on_dialogue_ended)
	_register_command_handlers()
	var is_wayside: bool = path == DEFAULT_PACK
	_perm_btn.disabled = not is_wayside
	_perm_btn.tooltip_text = "Replay the reference transcripts in-engine" if is_wayside else "Only for the bundled Wayside pack (it has recorded transcripts)"
	_pack_label.text = "  %s — %s" % [program.index.get("name", "?"), path]
	_view.clear_log()
	_view.clear_commands()
	_view.set_title("Talk to someone on the left.")
	_view.reset()
	_show_dialogue()
	refresh()


## The command handlers: registered BY NAME, as the schema declares the commands.
## give_item / take_item change the inventory, fade dims the screen, play_anim plays a
## toy animation; camera, start_combat and play_sound have no handler and are logged as stubs.
func _register_command_handlers() -> void:
	host.register_command("give_item", func(call: Dictionary) -> void: world.add_item(BdfHostScript.arg(call, "item"), int(BdfHostScript.arg(call, "count", 0))))
	host.register_command("take_item", func(call: Dictionary) -> void: world.add_item(BdfHostScript.arg(call, "item"), -int(BdfHostScript.arg(call, "count", 0))))
	host.register_command("fade", _cmd_fade)
	host.register_command("play_anim", _cmd_play_anim)


## fade (blocking): dim the screen for `seconds`, then tell the runtime it is done.
func _cmd_fade(call: Dictionary) -> void:
	var seconds: float = float(BdfHostScript.arg(call, "seconds", 1.0))
	var tween: Tween = create_tween()
	tween.tween_property(_fade, "color:a", 0.75, seconds * 0.5)
	tween.tween_property(_fade, "color:a", 0.0, seconds * 0.5)
	tween.finished.connect(func() -> void: host.finish_command(call))


## play_anim (blocking): a toy animation — the dialogue log pulses for a second.
func _cmd_play_anim(call: Dictionary) -> void:
	_view.note("(%s plays %s)" % [display_name(BdfHostScript.arg(call, "actor", "?")), BdfHostScript.arg(call, "clip", "?")], UiTheme.COMMAND)
	_anim = create_tween()
	_anim.tween_property(_view, "modulate", Color(1.0, 0.85, 0.6), 0.5)
	_anim.tween_property(_view, "modulate", Color.WHITE, 0.5)
	_anim.finished.connect(func() -> void: host.finish_command(call))


# =============================================================================
# === THE STEP LOOP ===
# =============================================================================

## Show the step the runtime rests on, and keep everything around it in sync.
func _show(step: Dictionary) -> void:
	_view.show_step(step)
	if step["kind"] == "command":
		_await_command(step["command"])
	refresh()


## A blocking command holds the dialogue. A handled one finishes when its handler calls
## host.finish_command(); one with no handler finishes after a short timer; Done finishes either.
func _await_command(call: Dictionary, restarted: bool = false) -> void:
	if host.handlers.has(call["cmd"]) and not restarted:
		return
	get_tree().create_timer(AUTO_FINISH_SECONDS).timeout.connect(func() -> void: _on_command_finished(call))


func _on_command_finished(call: Dictionary) -> void:
	var step: Dictionary = runtime.step
	if step["kind"] == "command" and is_same(step["command"], call):
		_show(runtime.command_done())


## Done (or D): finish the command the dialogue waits for now.
func finish_command() -> void:
	if runtime.step["kind"] == "command":
		_show(runtime.command_done())


func _on_dialogue_ended(end: Dictionary) -> void:
	if end.get("abandoned", false):
		_view.note("(the host is told: abandoned)", UiTheme.ERROR)


func _on_trace(e: Dictionary) -> void:
	if not trace_on:
		return
	match e["kind"]:
		"error":
			_view.note("# %s %s" % [e["error"]["code"], e["error"]["message"]], UiTheme.ERROR)
		"call", "jump":
			_view.note("%s %s %s" % ["+ call" if e["kind"] == "call" else "~ jump", e["conversation"], e["entry"]])
		"include":
			_view.note("+ include " + String(e["conversation"]))
		"return":
			_view.note("- return " + String(e.get("result", "")))
		"check":
			_view.note("% auto check → " + String(e["check"]["outcome"]))


# =============================================================================
# === WHAT THE PLAYER (AND THE GAME) CAN DO ===
# =============================================================================

## Talk to an entity: dispatch picks the conversation (§8), the entity is its partner.
func talk_to(entity_id: String) -> void:
	_show_dialogue()
	var found: Variant = runtime.find(entity_id, "talk")
	if found == null:
		_view.note("%s has nothing to say." % display_name(entity_id))
		return
	_start(String(found["conversation"]), {"partner": entity_id}, "%s — %s" % [display_name(entity_id), found["conversation"]])


func start_conversation(address: String, options: Dictionary) -> void:
	_show_dialogue()
	_start(address, options, address)


func _start(address: String, options: Dictionary, title: String) -> void:
	var before: int = runtime.errors.size()
	_view.set_title(title)
	_view.note("start " + address)
	var step: Dictionary = runtime.start(address, options)
	for i in range(before, runtime.errors.size()):
		var e: Dictionary = runtime.errors[i]
		if e["code"] == "start.refused":
			_view.note("refused: " + String(e["message"]), UiTheme.ERROR)
	_show(step)


## A bark plays beside whatever runs and returns its lines (§10.1).
func bark(entity_id: String) -> void:
	var r: Variant = runtime.bark(entity_id, "bark")
	if r == null:
		_view.note("%s has no bark right now." % display_name(entity_id))
	else:
		for line in r["lines"]:
			_view.note("(bark) %s: %s" % [display_name(line["speaker"]) if line["speaker"] != null else "—", line["text"]], UiTheme.SPEAKER)
	refresh()


## The raid reaches the gates: interrupt() the running dialogue (§10.11). Its outermost
## conversation decides: abandon → it closes; suspend → it is parked and another scene plays,
## Resume brings it back; never → refused.
func interrupt_raid() -> void:
	world.raid_stage = "at_gates"
	world.notify()
	var before: int = runtime.errors.size()
	var was_running: bool = runtime.is_running()
	var step: Dictionary = runtime.interrupt()
	for i in range(before, runtime.errors.size()):
		var e: Dictionary = runtime.errors[i]
		if e["code"] == "interrupt.refused":
			_view.note("The raid cannot cut in — refused: " + String(e["message"]), UiTheme.ERROR)
			return
	if step["kind"] == "suspended":
		_view.show_step(step)
		_view.note("Raiders at the gates! The conversation is parked; Resume picks it up later.", UiTheme.WARN)
		_start(INTERRUPTER["conversation"], INTERRUPTER["options"], "Raid! — " + String(INTERRUPTER["conversation"]))
		return
	if was_running:
		_view.note("Raiders at the gates! The conversation is abandoned.", UiTheme.WARN)
	_show(step)


func resume_parked() -> void:
	_show_dialogue()
	_view.note("resume")
	_show(runtime.resume())


## Save: the runtime's blob (dialogue-owned state), the world (game-owned state) and the
## ephemeral NPCs the game made up (they are the game's, never in the blob).
func save_game() -> void:
	var ephemeral: Array = []
	for entity_id in runtime.entities.registered:
		if runtime.entities.is_ephemeral(entity_id):
			var e: Dictionary = runtime.entities.entries[entity_id]
			ephemeral.append({"id": entity_id, "type": e["type"], "fields": e.get("fields", {}), "variables": e.get("variables", {})})
	var blob: Variant = runtime.save()
	if blob == null:
		_view.note("The dialogue is busy; save between steps.", UiTheme.ERROR)
		return
	var data: Dictionary = {"format": "wayside-save", "bdf": blob, "world": world.to_dict(), "ephemeral": ephemeral}
	var f: FileAccess = FileAccess.open(SAVE_PATH, FileAccess.WRITE)
	if f == null:
		_view.note("Could not write " + SAVE_PATH, UiTheme.ERROR)
		return
	# nothing in a save depends on key order (spec §4), so Godot's default sorted keys are fine
	f.store_string(JSON.stringify(data, "  "))
	f.close()
	_view.note("Saved to %s (%s)." % [SAVE_PATH, runtime.step["kind"]], UiTheme.OK)


## Load: the world first, the game's ephemeral NPCs registered again, then the blob.
func load_game() -> void:
	if not FileAccess.file_exists(SAVE_PATH):
		_view.note("No save yet.", UiTheme.ERROR)
		return
	var data: Variant = JSON.parse_string(FileAccess.get_file_as_string(SAVE_PATH))
	if typeof(data) != TYPE_DICTIONARY or data.get("format", "") != "wayside-save":
		_view.note("Not a Wayside save.", UiTheme.ERROR)
		return
	_show_dialogue()
	if _anim != null and _anim.is_valid():
		_anim.kill()          # an effect of the abandoned present; a game would stop its own
	_view.modulate = Color.WHITE
	world.from_dict(data.get("world", {}))
	for e in data.get("ephemeral", []):
		if not runtime.entities.entries.has(e["id"]):
			runtime.register(e["id"], e["type"], e.get("fields", {}), e.get("variables", {}), true)
	var report: Dictionary = runtime.restore(data["bdf"])
	_view.clear_log()
	_view.note("Loaded %s%s." % [SAVE_PATH, " — made with another pack" if report["content_changed"] else ""], UiTheme.OK)
	for e in report["errors"]:
		_view.note("restore: %s %s" % [e["code"], e["message"]], UiTheme.ERROR)
	var step: Dictionary = report["step"]
	_view.show_step(step)
	if step["kind"] == "command":
		# restored waiting on a command: the host was not running it any more, so wait again
		_await_command(step["command"], true)
	refresh()


## The game makes up a pedlar and registers it (§10.10): persistent or ephemeral.
func register_generated(ephemeral: bool) -> void:
	_generated += 1
	var person: String = PEDLARS[(_generated - 1) % PEDLARS.size()]
	var entity_id: String = "gen:pedlar_%s_%d" % [person.to_lower(), _generated]
	var r: Dictionary = runtime.register(entity_id, "Character", {"name": person + " the pedlar", "voice": "gen_%d" % _generated}, {"sells": true}, ephemeral)
	if r["ok"]:
		_view.note("registered %s (%s)" % [entity_id, "ephemeral" if ephemeral else "persistent"])
	else:
		_view.note("register refused: " + String(r["error"]["message"]), UiTheme.ERROR)
	refresh()


func unregister_generated(entity_id: String) -> void:
	var r: Dictionary = runtime.unregister(entity_id)
	if r["ok"]:
		_view.note("unregistered " + entity_id)
	else:
		_view.note("unregister refused: " + String(r["error"]["message"]), UiTheme.ERROR)
	refresh()


## evaluate() a rule for the game's own systems (§10.12).
func evaluate_rule(rule: String, args: Dictionary) -> String:
	var r: Dictionary = runtime.evaluate(rule, args)
	var shown: PackedStringArray = []
	for k in BdfValueScript.sorted_keys(args):
		shown.append(String(args[k]))
	var call_text: String = "%s(%s)" % [rule, ", ".join(shown)]
	refresh()
	if r["ok"]:
		var returns: String = program.schema_rules.get(rule, {}).get("returns", "?")
		var v: Variant = BdfValueScript.from_json(program.type(returns), r["value"], program, runtime.entities)
		var printed: Variant = BdfValueScript.format_value(v) if v != null else null
		return "%s = [b]%s[/b]" % [call_text, printed if printed != null else str(r["value"])]
	return "%s → error %s" % [call_text, r["error"]["code"]]


## run() a logic graph: its result and the commands it returned (not delivered: the game decides).
func run_logic(logic: String, options: Dictionary) -> String:
	var r: Dictionary = runtime.run(logic, options)
	var cmds: PackedStringArray = []
	for c in r["commands"]:
		cmds.append(String(c["cmd"]))
	var errs: PackedStringArray = []
	for e in r["errors"]:
		errs.append(String(e["code"]))
	refresh()
	return "run %s (%s) → result [b]%s[/b]%s%s" % [logic, options.get("partner", ""), r.get("result", "none"),
		("; commands: " + ", ".join(cmds)) if not cmds.is_empty() else "", ("; errors: " + ", ".join(errs)) if not errs.is_empty() else ""]


func run_permutations() -> void:
	_view.visible = false
	_conformance.visible = true
	_conformance.start(program, DEFAULT_EXPECTED)


func _show_dialogue() -> void:
	_conformance.visible = false
	_view.visible = true


func state_edited() -> void:
	refresh()


# =============================================================================
# === WHAT THE PANELS READ ===
# =============================================================================

func refresh() -> void:
	if runtime == null:
		return
	_view.set_flow_buttons(runtime.is_running(), runtime.parked != null and not runtime.is_running())
	_side.refresh()
	_state.refresh()


## An entity as players see it: its `name` field, else its id.
func display_name(entity_id: Variant) -> String:
	if entity_id == null:
		return "—"
	return _entity_name(String(entity_id))


func _entity_name(entity_id: String) -> String:
	var e: Variant = runtime.entities.entries.get(entity_id, null) if runtime != null else null
	if e != null and typeof(e.get("fields", {}).get("name", null)) == TYPE_STRING:
		return e["fields"]["name"]
	return entity_id


## Entities that can speak (types with speaks: true), the player excepted, authored then registered.
func speakers() -> Array:
	var out: Array = []
	for entity_id in runtime.entities.entries:
		var e: Dictionary = runtime.entities.entries[entity_id]
		if entity_id != runtime.entities.player and program.schema_types.get(e.get("type", ""), {}).get("speaks", false):
			out.append(entity_id)
	return out


## What dispatch would start for an entity right now (without starting it).
func peek_talk(entity_id: String) -> Variant:
	return runtime.find(entity_id, "talk")


## Conversations that can be started directly, with a partner and roles of the declared types.
func startable() -> Array:
	var out: Array = []
	var convs: Dictionary = program.index.get("conversations", {})
	for address in convs:
		var conv: Variant = program.conversation(convs[address])
		if conv == null:
			continue
		var chunk: Dictionary = conv["chunk"]
		if chunk.get("kind", "scene") in ["topic", "logic"]:
			continue
		var options: Dictionary = {}
		var with: PackedStringArray = []
		if chunk.has("partner"):
			var partner: String = _dispatch_entity(convs[address])
			if partner == "":
				partner = _first_of_type(String(chunk["partner"]).trim_prefix("ref:"))
			if partner != "":
				options["partner"] = partner
				with.append(display_name(partner))
		var roles: Dictionary = {}
		for role in chunk.get("roles", {}):
			var id: String = "dov" if role == "brawler" and runtime.entities.entries.has("dov") else _first_of_type(String(chunk["roles"][role]).trim_prefix("ref:"))
			if id != "":
				roles[role] = id
				with.append("%s: %s" % [role, display_name(id)])
		if not roles.is_empty():
			options["roles"] = roles
		out.append({"address": address, "options": options, "label": address + ("   — " + ", ".join(with) if not with.is_empty() else "")})
	return out


## The entity id a conversation is dispatched for, if it names one.
func _dispatch_entity(conv_uid: String) -> String:
	var dispatch: Dictionary = program.index.get("dispatch", {})
	for tag in dispatch:
		for c in dispatch[tag]:
			if c["conversation"] == conv_uid and c.get("specificity", "") == "entity":
				return c["entity"]
	return ""


func _first_of_type(type_name: String) -> String:
	for entity_id in runtime.entities.entries:
		if entity_id != runtime.entities.player and runtime.entities.entries[entity_id].get("type", "") == type_name:
			return entity_id
	return ""
