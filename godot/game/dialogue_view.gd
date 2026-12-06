# =============================================================================
# game/dialogue_view.gd — what the player sees of a dialogue: a scrolling
# log, the controls for the step the runtime rests on, and the command log.
#
# The view only displays steps and reports what the player did (signals);
# main.gd calls the runtime. Step by step (addons/bdf/bdf_host.gd):
#
#   line       speaker name + text                → Continue (Space / Enter)
#   options    numbered buttons; locked ones disabled and tagged  → 1–9
#   check      input vs difficulty, the roll and the proposed outcome →
#              Accept (Enter) or Force <outcome>
#   command    a blocking command holds the dialogue: "waiting for …" with a
#              Done button (D); main.gd also finishes it when the handler is
#              done or after a short timer
#   end        the result, or "abandoned"
#   suspended  parked by an interruption; Resume (in the title bar)
# =============================================================================
extends VBoxContainer

signal continue_pressed
signal option_chosen(index: int)
signal check_accepted
signal check_forced(outcome: String)
signal command_done_pressed
signal interrupt_pressed
signal resume_pressed

const UiTheme = preload("res://game/ui_theme.gd")

var _title: Label
var _interrupt_btn: Button
var _resume_btn: Button
var _log: RichTextLabel
var _controls: VBoxContainer
var _commands: RichTextLabel
var _step: Dictionary = {"kind": "end"}
## entity id → display name (main.gd supplies it: an entity's `name` field)
var name_of: Callable = func(id: Variant) -> String: return str(id)


func _ready() -> void:
	size_flags_horizontal = Control.SIZE_EXPAND_FILL
	size_flags_vertical = Control.SIZE_EXPAND_FILL
	add_theme_constant_override("separation", 8)

	var bar: HBoxContainer = HBoxContainer.new()
	add_child(bar)
	_title = Label.new()
	_title.text = "Talk to someone on the left."
	_title.add_theme_font_size_override("font_size", 19)
	_title.add_theme_color_override("font_color", UiTheme.ACCENT)
	_title.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_title.clip_text = true
	_title.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	_title.custom_minimum_size = Vector2(60, 0)
	bar.add_child(_title)
	_interrupt_btn = _bar_button(bar, "Interrupt (raid!)", func() -> void: interrupt_pressed.emit())
	_interrupt_btn.tooltip_text = "The raid reaches the gates: interrupt() the running dialogue.\nIts outermost conversation decides: abandon, suspend (parked; Resume later) or never (refused)."
	_resume_btn = _bar_button(bar, "Resume", func() -> void: resume_pressed.emit())
	_resume_btn.tooltip_text = "resume() the parked dialogue"

	var log_panel: PanelContainer = PanelContainer.new()
	log_panel.size_flags_vertical = Control.SIZE_EXPAND_FILL
	add_child(log_panel)
	_log = RichTextLabel.new()
	_log.bbcode_enabled = true
	_log.scroll_following = true
	_log.selection_enabled = true
	_log.size_flags_vertical = Control.SIZE_EXPAND_FILL
	_log.add_theme_constant_override("line_separation", 4)
	log_panel.add_child(_log)

	_controls = VBoxContainer.new()
	_controls.add_theme_constant_override("separation", 4)
	add_child(_controls)

	var cmd_title: Label = Label.new()
	cmd_title.text = "Commands  (! delivered   !! blocking   !> deferred, at the close)"
	cmd_title.add_theme_color_override("font_color", UiTheme.MUTED)
	cmd_title.add_theme_font_size_override("font_size", 13)
	add_child(cmd_title)
	var cmd_panel: PanelContainer = PanelContainer.new()
	cmd_panel.custom_minimum_size = Vector2(0, 96)
	add_child(cmd_panel)
	_commands = RichTextLabel.new()
	_commands.bbcode_enabled = true
	_commands.scroll_following = true
	_commands.add_theme_font_size_override("normal_font_size", 13)
	cmd_panel.add_child(_commands)


func _bar_button(parent: Control, text: String, callback: Callable) -> Button:
	var b: Button = Button.new()
	b.text = text
	b.focus_mode = Control.FOCUS_NONE
	b.pressed.connect(callback)
	parent.add_child(b)
	return b


func set_title(text: String) -> void:
	_title.text = text


## Enable Interrupt while a dialogue runs and Resume while one is parked and none runs.
func set_flow_buttons(can_interrupt: bool, can_resume: bool) -> void:
	_interrupt_btn.disabled = not can_interrupt
	_resume_btn.disabled = not can_resume


func clear_log() -> void:
	_log.clear()


func note(text: String, color: Color = UiTheme.MUTED) -> void:
	_log.append_text("[color=%s][i]%s[/i][/color]\n" % [UiTheme.hex(color), UiTheme.esc(text)])


func log_command(call: Dictionary, how: String) -> void:
	var mark: String = ("!!>" if call["wait"] else "!>") if call["deferred"] else ("!!" if call["wait"] else "!")
	var args: PackedStringArray = []
	for a in call["args"]:                  # in the command's declaration order
		args.append("%s=%s" % [a["name"], str(a["value"])])
	var tag: String = "" if how == "handled" else "   [color=%s](stub: no handler)[/color]" % UiTheme.hex(UiTheme.MUTED)
	_commands.append_text("[color=%s]%s %s[/color] %s%s\n" % [UiTheme.hex(UiTheme.COMMAND), mark, call["cmd"], UiTheme.esc(" ".join(args)), tag])


func clear_commands() -> void:
	_commands.clear()


func current_step() -> Dictionary:
	return _step


## Nothing is running (a new pack): no controls, nothing in the log.
func reset() -> void:
	_step = {"kind": "end"}
	for c in _controls.get_children():
		_controls.remove_child(c)
		c.queue_free()


## Show the step the runtime now rests on.
func show_step(step: Dictionary) -> void:
	_step = step
	for c in _controls.get_children():
		_controls.remove_child(c)
		c.queue_free()
	match step["kind"]:
		"line":
			var who: String = "—" if step["speaker"] == null else name_of.call(step["speaker"])
			_log.append_text("[color=%s][b]%s[/b][/color]  %s\n" % [UiTheme.hex(UiTheme.SPEAKER), UiTheme.esc(who), UiTheme.esc(String(step["text"]))])
			var b: Button = _button("Continue   (Space)", func() -> void: continue_pressed.emit())
			UiTheme.focus_later(b)
		"options":
			var options: Array = step["options"]
			var first: Button = null
			for i in options.size():
				var o: Dictionary = options[i]
				var prefix: String = (str(i + 1) + ".  ") if i < 9 else ""
				var b: Button = _button(prefix + String(o["text"]) + ("    [locked]" if o["locked"] else ""), _choose.bind(i))
				b.alignment = HORIZONTAL_ALIGNMENT_LEFT
				b.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
				b.disabled = o["locked"]
				if o["locked"]:
					b.tooltip_text = "Its condition does not hold right now (if_unavailable: lock)."
				if first == null and not o["locked"]:
					first = b
			UiTheme.focus_later(first)
		"check":
			var rolled: String = ""
			if step.has("roll"):
				var dice: PackedStringArray = []
				for d in step["dice"]:
					dice.append(str(d))
				rolled = ", rolled %d (dice %s)" % [step["roll"], ", ".join(dice)]
			var remembered: String = "  — remembered from before" if step["remembered"] else ""
			note("Check %s: input %s vs difficulty %s%s → proposes %s%s" % [step["model"], _num(step["input"]), _num(step["difficulty"]), rolled, step["outcome"], remembered], UiTheme.WARN)
			var row: HBoxContainer = HBoxContainer.new()
			_controls.add_child(row)
			var accept: Button = _button("Accept: %s   (Enter)" % step["outcome"], func() -> void: check_accepted.emit(), row)
			for o in step["outcomes"]:
				if step["remembered"]:
					break
				_button("Force " + String(o), func() -> void: check_forced.emit(o), row)
			UiTheme.focus_later(accept)
		"command":
			var c: Dictionary = step["command"]
			var args: PackedStringArray = []
			for a in c["args"]:
				args.append("%s=%s" % [a["name"], str(a["value"])])
			var what: String = "%s %s" % [c["cmd"], " ".join(args)]
			note("Waiting for %s%s …" % [what, " (after the End)" if c["deferred"] else ""], UiTheme.COMMAND)
			var b: Button = _button("Done   (D)", func() -> void: command_done_pressed.emit())
			UiTheme.focus_later(b)
		"end":
			if step.get("abandoned", false):
				note("— abandoned —", UiTheme.ERROR)
			elif step.has("result"):
				note("— end: %s —" % step["result"], UiTheme.OK)
			else:
				note("— end —", UiTheme.OK)
		"suspended":
			note("— parked: the dialogue is suspended; Resume brings it back —", UiTheme.WARN)


func _choose(index: int) -> void:
	if _step["kind"] != "options":
		return
	var o: Dictionary = _step["options"][index]
	_log.append_text("[color=%s]   » %s[/color]\n" % [UiTheme.hex(UiTheme.PLAYER), UiTheme.esc(String(o["text"]))])
	option_chosen.emit(index)


func _num(v: Variant) -> String:
	return str(v) if typeof(v) == TYPE_INT else String.num(float(v), 2).trim_suffix(".0")


func _button(text: String, callback: Callable, parent: Control = null) -> Button:
	var b: Button = Button.new()
	b.text = text
	b.pressed.connect(callback)
	(parent if parent != null else _controls).add_child(b)
	return b


func _unhandled_input(event: InputEvent) -> void:
	if not is_visible_in_tree():
		return
	var key: InputEventKey = event as InputEventKey
	if key == null or not key.pressed or key.echo:
		return
	var kind: String = _step["kind"]
	var enter: bool = key.keycode == KEY_ENTER or key.keycode == KEY_KP_ENTER
	if kind == "line" and (key.keycode == KEY_SPACE or enter):
		get_viewport().set_input_as_handled()
		continue_pressed.emit()
	elif kind == "options" and key.keycode >= KEY_1 and key.keycode <= KEY_9:
		var index: int = key.keycode - KEY_1
		var options: Array = _step["options"]
		if index < options.size() and not options[index]["locked"]:
			get_viewport().set_input_as_handled()
			_choose(index)
	elif kind == "check" and enter:
		get_viewport().set_input_as_handled()
		check_accepted.emit()
	elif kind == "command" and key.keycode == KEY_D:
		get_viewport().set_input_as_handled()
		command_done_pressed.emit()
