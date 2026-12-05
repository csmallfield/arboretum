# =============================================================================
# game/dialogue_view.gd — plays one conversation on a shared BdfRuntime.
#
# This is the "game" half of the sample: a scrolling transcript of lines and
# picks, plus the controls for whatever step the runtime is resting on
# (Continue, a menu, a check, or the end). It is deliberately a thin host —
# every decision comes from the runtime, so what you see here is exactly what
# the conformance transcripts describe.
#
# Keyboard: Space / Enter continues a line (the focused button), 1-9 pick a
# menu option.
# =============================================================================
extends VBoxContainer

signal state_changed
signal back_requested

const UiTheme = preload("res://game/ui_theme.gd")
const BdfExprScript = preload("res://addons/bdf/bdf_expr.gd")
const BdfRuntimeScript = preload("res://addons/bdf/bdf_runtime.gd")

var runtime: BdfRuntimeScript = null
var conv_key: String = ""
var conv_title: String = ""

var _title: Label
var _log: RichTextLabel
var _controls: VBoxContainer
var _trace_seen: int = 0


func _ready() -> void:
	size_flags_horizontal = Control.SIZE_EXPAND_FILL
	size_flags_vertical = Control.SIZE_EXPAND_FILL
	add_theme_constant_override("separation", 12)

	_title = Label.new()
	_title.add_theme_font_size_override("font_size", 22)
	_title.add_theme_color_override("font_color", UiTheme.ACCENT)
	add_child(_title)

	var log_panel: PanelContainer = PanelContainer.new()
	log_panel.size_flags_vertical = Control.SIZE_EXPAND_FILL
	add_child(log_panel)
	_log = RichTextLabel.new()
	_log.bbcode_enabled = true
	_log.scroll_active = true
	_log.scroll_following = true
	_log.selection_enabled = true
	_log.size_flags_vertical = Control.SIZE_EXPAND_FILL
	_log.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_log.add_theme_font_size_override("normal_font_size", 19)
	_log.add_theme_font_size_override("bold_font_size", 19)
	_log.add_theme_constant_override("line_separation", 6)
	log_panel.add_child(_log)

	_controls = VBoxContainer.new()
	_controls.add_theme_constant_override("separation", 6)
	add_child(_controls)


## Start (or restart) a conversation on the shared runtime.
func play(p_runtime: BdfRuntimeScript, p_conv_key: String, p_title: String) -> void:
	runtime = p_runtime
	conv_key = p_conv_key
	conv_title = p_title
	_title.text = p_title
	_log.clear()
	_trace_seen = runtime.trace.size()
	_show(runtime.start_conversation(conv_key))


func _unhandled_input(event: InputEvent) -> void:
	if not is_visible_in_tree() or runtime == null:
		return
	var key: InputEventKey = event as InputEventKey
	if key == null or not key.pressed or key.echo:
		return
	var step: Dictionary = runtime.step
	if step["type"] == "line" and (key.keycode == KEY_SPACE or key.keycode == KEY_ENTER or key.keycode == KEY_KP_ENTER):
		get_viewport().set_input_as_handled()
		_on_continue()
		return
	if step["type"] == "menu" and key.keycode >= KEY_1 and key.keycode <= KEY_9:
		var index: int = key.keycode - KEY_1
		var options: Array = step["options"]
		if index < options.size() and not options[index]["locked"]:
			get_viewport().set_input_as_handled()
			_on_choose(index)


# =============================================================================
# === STEP DISPLAY ===
# =============================================================================

func _show(step: Dictionary) -> void:
	_flush_events()
	for c in _controls.get_children():
		_controls.remove_child(c)
		c.queue_free()
	var t: String = step["type"]
	if t == "line":
		var speaker: Variant = step["speaker"]
		var who: String = "Narration" if typeof(speaker) == TYPE_NIL else String(speaker)
		_append("[color=%s][b]%s[/b][/color]  %s" % [UiTheme.hex(UiTheme.SPEAKER), UiTheme.esc(who), UiTheme.esc(String(step["text"]))])
		var b: Button = _button("Continue   (Space)", _on_continue)
		b.grab_focus.call_deferred()
	elif t == "menu":
		var options: Array = step["options"]
		var first: Button = null
		for i in range(options.size()):
			var o: Dictionary = options[i]
			var label: String = String(o["text"])
			if label == "":
				label = "(empty option)"
			var prefix: String = (str(i + 1) + ".  ") if i < 9 else ""
			var b: Button = _button(prefix + label + ("   — locked" if o["locked"] else ""), _on_choose.bind(i))
			b.disabled = o["locked"]
			b.alignment = HORIZONTAL_ALIGNMENT_LEFT
			if first == null and not o["locked"]:
				first = b
		if first != null:
			first.grab_focus.call_deferred()
	elif t == "check":
		var c: Dictionary = step["check"]
		var info: String = "Check — %s = %s  vs  difficulty %s   (%s, roll %s)" % [
			BdfExprScript.to_text(c["input"]), BdfExprScript.to_text(c["input_value"]),
			BdfExprScript.to_text(c["difficulty"]), BdfExprScript.to_text(c["resolution"]),
			BdfExprScript.to_text(c["roll_fn"])]
		_append("[color=%s]%s[/color]" % [UiTheme.hex(UiTheme.MUTED), UiTheme.esc(info)])
		var row: HBoxContainer = HBoxContainer.new()
		_controls.add_child(row)
		var roll: Button = _button("Roll", _on_roll, row)
		_button("Force success", _on_force.bind(true), row)
		_button("Force failure", _on_force.bind(false), row)
		roll.grab_focus.call_deferred()
	elif t == "end":
		var reason: String = String(step["reason"])
		var color: Color = UiTheme.MUTED if reason == "ends_conversation" else UiTheme.ERROR
		var msg: String = "— end: %s —" % reason
		if reason != "ends_conversation":
			msg += "  " + String(step["message"])
		_append("[color=%s][i]%s[/i][/color]" % [UiTheme.hex(color), UiTheme.esc(msg)])
		var row2: HBoxContainer = HBoxContainer.new()
		_controls.add_child(row2)
		var again: Button = _button("Play again", _on_play_again, row2)
		_button("Back to list", _on_back, row2)
		again.grab_focus.call_deferred()
	state_changed.emit()


func _append(bbcode: String) -> void:
	_log.append_text(bbcode + "\n")


func _button(text: String, callback: Callable, parent: Control = null) -> Button:
	var b: Button = Button.new()
	b.text = text
	b.pressed.connect(callback)
	if parent == null:
		_controls.add_child(b)
	else:
		parent.add_child(b)
	return b


## Engine events (silent entries with text) as they happen.
func _flush_events() -> void:
	while _trace_seen < runtime.trace.size():
		var ev: Dictionary = runtime.trace[_trace_seen]
		_trace_seen += 1
		if ev["kind"] == "event":
			_append("[color=%s]  * event: %s[/color]" % [UiTheme.hex(UiTheme.EVENT), UiTheme.esc(String(ev["message"]))])
		elif ev["kind"] == "error":
			_append("[color=%s]  ! %s[/color]" % [UiTheme.hex(UiTheme.ERROR), UiTheme.esc(String(ev["message"]))])


# =============================================================================
# === ACTIONS ===
# =============================================================================

func _on_continue() -> void:
	if runtime.step["type"] != "line":
		return
	_show(runtime.advance())


func _on_choose(index: int) -> void:
	var step: Dictionary = runtime.step
	if step["type"] != "menu":
		return
	var options: Array = step["options"]
	if index < 0 or index >= options.size() or options[index]["locked"]:
		return
	var o: Dictionary = options[index]
	var who: String = "You" if typeof(o["speaker"]) == TYPE_NIL else String(o["speaker"])
	_append("[color=%s]  » %s: %s[/color]" % [UiTheme.hex(UiTheme.PLAYER), UiTheme.esc(who), UiTheme.esc(String(o["text"]))])
	_show(runtime.choose(index))


func _on_roll() -> void:
	if runtime.step["type"] != "check":
		return
	var r: Dictionary = runtime.roll_check()
	var color: Color = UiTheme.OK if r["success"] else UiTheme.ERROR
	_append("[color=%s]  roll: %s  =>  %s[/color]" % [UiTheme.hex(color), UiTheme.esc(String(r["detail"])), "success" if r["success"] else "failure"])
	_show(runtime.resolve_check(r["success"]))


func _on_force(success: bool) -> void:
	if runtime.step["type"] != "check":
		return
	var color: Color = UiTheme.OK if success else UiTheme.ERROR
	_append("[color=%s]  forced %s[/color]" % [UiTheme.hex(color), "success" if success else "failure"])
	_show(runtime.resolve_check(success))


func _on_play_again() -> void:
	play(runtime, conv_key, conv_title)


func _on_back() -> void:
	back_requested.emit()
